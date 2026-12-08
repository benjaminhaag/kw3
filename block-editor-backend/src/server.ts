import { setTimeout, clearTimeout } from 'node:timers';
import { Server } from '@hocuspocus/server';
import type { Connection } from '@hocuspocus/server';
import { authenticate, isIdentityProviderUnavailable } from './auth.ts';
import type { AuthenticatedUser } from './auth.ts';
import { initializeDocument } from './document.ts';
import {
    parseAuthenticationMessage,
    verifyInitialSync,
    getGeneration,
    createGenerationMessage,
    GENERATION_MISMATCH,
} from './generation.ts';

interface ConnectionContext {
    user: AuthenticatedUser;
    accessToken: string;
    expectedGeneration: string | null;
    verifiedGeneration: string | null;
    expirationTimer?: ReturnType<typeof setTimeout>;
}

const PORT = 3000;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function clearExpirationTimer(
    context: ConnectionContext,
): void {
    if (context.expirationTimer !== undefined) {
        clearTimeout(context.expirationTimer);
        context.expirationTimer = undefined;
    }
}

function scheduleExpiration(
    connection: Connection<ConnectionContext>,
): void {
    const context = connection.context;

    clearExpirationTimer(context);

    const remaining =
        context.user.expiresAt * 1000 - Date.now();

    if (remaining <= 0) {
        connection.close();
        return;
    }

    context.expirationTimer = setTimeout(() => {
        scheduleExpiration(connection);
    }, Math.min(remaining, 2_147_483_647));

    context.expirationTimer.unref();
}

const server = new Server<ConnectionContext>({
    port: PORT,
    address: '0.0.0.0',
    unloadImmediately: true,
    flushDelay: 0,

    yDocOptions: {
        gc: false,
        gcFilter: () => false,
    },

    async onAuthenticate({ token, documentName }) {
        if (!UUID_PATTERN.test(documentName)) {
            throw new Error('Invalid document ID');
        }

        const message = parseAuthenticationMessage(token);
        const user = await authenticate(message.accessToken).catch(error => {
            if (isIdentityProviderUnavailable(error)) throw { reason: 'identity-provider-unavailable' };
            throw error;
        });

        return {
            user,
            accessToken: message.accessToken,
            expectedGeneration: message.generation,
            verifiedGeneration: null,
        };
    },

    async onRequest({ request, response, instance }) {
        if (
            request.method === 'GET' &&
            request.url === '/health'
        ) {
            response.writeHead(200, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            }).end(JSON.stringify({
                status: 'ok',
            }));

            return Promise.reject();
        }

        const match = /^\/rooms\/([a-f0-9-]+)\/write-permission$/.exec(request.url ?? '');
        if (request.method !== 'GET' || !match || !UUID_PATTERN.test(match[1])) {
            return;
        }

        const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
        let status = 401;
        if (token) {
            try {
                const user = await authenticate(token);
                const room = instance.documents.get(match[1]);
                const expected = request.headers['x-document-generation'];
                if (!room || room.isLoading || getGeneration(room).generation !== expected) {
                    status = 409;
                } else {
                    const connected = room.getConnections().some(connection => {
                        const context: ConnectionContext = connection.context;
                        return context.verifiedGeneration === expected &&
                            context.user.id === user.id && context.user.sessionId === user.sessionId &&
                            context.user.expiresAt * 1000 > Date.now();
                    });
                    status = connected ? 204 : 503;
                }
            } catch (error) {
                status = isIdentityProviderUnavailable(error) ? 503 : 401;
            }
        }
        response.writeHead(status, { 'Cache-Control': 'no-store' }).end();
        // Hocuspocus uses an empty rejection to skip its default HTTP response.
        return Promise.reject();
    },

    async onLoadDocument({
        document,
        documentName,
        context,
    }) {
        await initializeDocument(
            document,
            documentName,
            context.accessToken,
        );
    },

    async beforeSync({
        document,
        connection,
        type,
        payload,
    }) {
        const context = connection.context;

        if (context.verifiedGeneration !== null) {
            return;
        }

        const generation = verifyInitialSync(
            document,
            context.expectedGeneration,
            type,
            payload,
        );

        context.verifiedGeneration = generation.generation;

        connection.sendStateless(
            createGenerationMessage(generation),
        );
    },

    async connected({ connection }) {
        scheduleExpiration(connection);
    },

    async onTokenSync({ token, connection }) {
        try {
            const message = parseAuthenticationMessage(token);
            const user = await authenticate(message.accessToken);
            const context = connection.context;

            if (
                user.id !== context.user.id ||
                user.sessionId !== context.user.sessionId
            ) {
                throw new Error('Authentication identity changed');
            }

            const generation =
                context.verifiedGeneration ??
                context.expectedGeneration;

            if (message.generation !== generation) {
                connection.close({
                    code: 4409,
                    reason: GENERATION_MISMATCH,
                });

                return;
            }

            context.user = user;
            context.accessToken = message.accessToken;

            scheduleExpiration(connection);
        } catch (error) {
            connection.close();
            throw error;
        }
    },

    async beforeHandleMessage({ connection }) {
        if (
            connection.context.user.expiresAt * 1000 <= Date.now()
        ) {
            connection.close();
            throw new Error('Access token expired');
        }
    },

    async onDisconnect({ context }) {
        clearExpirationTimer(context);
    },
});

await server.listen();