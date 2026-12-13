import { setTimeout, clearTimeout } from 'node:timers';
import { Server } from '@hocuspocus/server';
import type { Connection } from '@hocuspocus/server';
import { authenticate, isIdentityProviderUnavailable } from './auth.ts';
import { config } from './config.ts';
import { createHealthReporter, httpHealthProbe, httpStatusFor, jwksProbe, readBuildInfo } from './health.ts';
import type { AuthenticatedUser } from './auth.ts';
import type { DocumentType } from './publication.ts';
import { initializeDocument } from './document.ts';
import { readRestoreEpoch } from './fileApi.ts';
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
    expectedDocumentType: DocumentType;
    verifiedGeneration: string | null;
    expirationTimer?: ReturnType<typeof setTimeout>;
}

const healthReporter = createHealthReporter({
    buildInfo: readBuildInfo('block-editor-backend'),
    checks: [
        { name: 'oidc', required: true, probe: jwksProbe(config.OIDC_JWKS_URL) },
        // Documents are loaded from and stored in the File API.
        { name: 'file-api', required: true, probe: httpHealthProbe(new URL('/health', config.FILE_API_URL).href) },
    ],
});

const PORT = 3000;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DOCUMENT_RESTORED = 'document-restored';
const DOCUMENT_REMOVED = 'document-removed';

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

    async onAuthenticate({ token, documentName, instance }) {
        if (!UUID_PATTERN.test(documentName)) {
            throw new Error('Invalid document ID');
        }

        const message = parseAuthenticationMessage(token);
        const user = await authenticate(message.accessToken).catch(error => {
            if (isIdentityProviderUnavailable(error)) throw { reason: 'identity-provider-unavailable' };
            throw error;
        });
        const room = instance.documents.get(documentName);
        if (room && !room.isLoading) {
            const current = await readRestoreEpoch(documentName, message.accessToken);
            if (current !== getGeneration(room).restoreEpoch) {
                const reason = current === null ? DOCUMENT_REMOVED : DOCUMENT_RESTORED;
                for (const connection of room.getConnections()) connection.close({ code: 4409, reason });
                throw { reason };
            }
        }

        return {
            user,
            accessToken: message.accessToken,
            expectedGeneration: message.generation,
            expectedDocumentType: message.documentType,
            verifiedGeneration: null,
        };
    },

    async onRequest({ request, response, instance }) {
        if (request.method === 'GET' && request.url === '/health') {
            // Minimal: the collaboration server accepts requests. Public, no details.
            response.writeHead(200, {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store',
            }).end(JSON.stringify({ status: 'healthy' }));

            return Promise.reject();
        }

        const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
        if (request.method === 'GET' && request.url === '/health/details') {
            let status = 401;
            let body = '';
            if (token) {
                try {
                    await authenticate(token);
                    const details = await healthReporter.details();
                    status = httpStatusFor(details.status);
                    body = JSON.stringify(details);
                } catch (error) {
                    status = isIdentityProviderUnavailable(error) ? 503 : 401;
                }
            }
            response.writeHead(status, {
                'Cache-Control': 'no-store',
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}),
            }).end(body);
            return Promise.reject();
        }
        if (request.method === 'POST' && request.url === '/rooms/check-restored') {
            let status = 401;
            if (token) {
                try {
                    await authenticate(token);
                    const rooms = [...instance.documents].slice(0, 1000);
                    const workers = Array.from({ length: 4 }, async () => {
                        while (rooms.length) {
                            const [id, room] = rooms.pop()!;
                            if (room.isLoading) continue;
                            const current = await readRestoreEpoch(id, token);
                            if (current !== getGeneration(room).restoreEpoch) {
                                const reason = current === null ? DOCUMENT_REMOVED : DOCUMENT_RESTORED;
                                for (const connection of room.getConnections()) connection.close({ code: 4409, reason });
                            }
                        }
                    });
                    const results = await Promise.allSettled(workers);
                    status = results.some(result => result.status === 'rejected') ? 503 : 204;
                } catch (error) {
                    status = isIdentityProviderUnavailable(error) ? 503 : 401;
                }
            }
            response.writeHead(status, { 'Cache-Control': 'no-store' }).end();
            return Promise.reject();
        }

        const match = /^\/rooms\/([a-f0-9-]+)\/write-permission$/.exec(request.url ?? '');
        if (request.method !== 'GET' || !match || !UUID_PATTERN.test(match[1])) {
            return;
        }

        let status = 401;
        if (token) {
            try {
                const user = await authenticate(token);
                const room = instance.documents.get(match[1]);
                const expected = request.headers['x-document-generation'];
                if (!room || room.isLoading || getGeneration(room).generation !== expected) {
                    status = 409;
                } else if ((request.headers['x-document-restore-epoch'] ?? 'none') !== getGeneration(room).restoreEpoch) {
                    status = 412;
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
            context.expectedDocumentType,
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

    async onTokenSync({ token, connection, documentName, document }) {
        try {
            const message = parseAuthenticationMessage(token);
            const user = await authenticate(message.accessToken);
            const context = connection.context;

            if (
                user.id !== context.user.id ||
                user.sessionId !== context.user.sessionId ||
                message.documentType !== context.expectedDocumentType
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

            const current = await readRestoreEpoch(documentName, message.accessToken);
            if (current !== getGeneration(document).restoreEpoch) {
                connection.close({
                    code: 4409,
                    reason: current === null ? DOCUMENT_REMOVED : DOCUMENT_RESTORED,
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
