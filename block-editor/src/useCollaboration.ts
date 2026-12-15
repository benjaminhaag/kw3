import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react';

import { HocuspocusProvider } from '@hocuspocus/provider';
import { Doc } from 'yjs';
import { config } from './config';
import type { DocumentMode } from './documentMode';

const COLLABORATION_URL = config.COLLABORATION_URL;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const DOCUMENT_FRAGMENT = 'document-store';

export type CollaborationStatus =
    | 'connecting'
    | 'synchronizing'
    | 'ready'
    | 'disconnected'
    | 'recovery'
    | 'error';

export interface InitialMetadata {
    readonly initialContentHash: string;
    readonly etag: string;
    readonly modifiedDate: number;
}

interface GenerationMessage {
    readonly generation: string;
    readonly initialMetadata: InitialMetadata;
}

export interface CollaborationSession {
    writableGeneration: () => string | null;
    requireRecovery: () => void;
    document: Doc;
    provider: HocuspocusProvider;
}

export interface CollaborationState {
    session: CollaborationSession | null;
    status: CollaborationStatus;
    generation: string | null;
    initialMetadata: InitialMetadata | null;
    hasUnsyncedChanges: boolean;
    error: string | null;
}

function createInitialState(): CollaborationState {
    return {
        session: null,
        status: 'connecting',
        generation: null,
        initialMetadata: null,
        hasUnsyncedChanges: false,
        error: null,
    };
}

function createCollaborationStore() {
    let state = createInitialState();
    const listeners = new Set<() => void>();

    function notify(): void {
        for (const listener of listeners) {
            listener();
        }
    }

    return {
        getSnapshot: (): CollaborationState => state,

        subscribe(listener: () => void): () => void {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },

        reset(): void {
            state = createInitialState();
            notify();
        },

        publish(patch: Partial<CollaborationState>): void {
            state = { ...state, ...patch };
            notify();
        },
    };
}

function parseGeneration(
    payload: string,
    mode: DocumentMode,
): GenerationMessage | null {
    const message: unknown = JSON.parse(payload);

    if (
        typeof message !== 'object' ||
        message === null ||
        !('type' in message) ||
        message.type !== 'document-generation'
    ) {
        return null;
    }

    if (
        !('generation' in message) ||
        typeof message.generation !== 'string' ||
        !UUID_PATTERN.test(message.generation)
    ) {
        throw new Error('Invalid document generation');
    }

    if (
        !('documentType' in message) ||
        message.documentType !== mode
    ) {
        throw new DocumentTypeMismatch();
    }

    if (
        !('initialMetadata' in message) ||
        typeof message.initialMetadata !== 'object' ||
        message.initialMetadata === null
    ) {
        throw new Error('Missing initial file metadata');
    }

    const metadata = message.initialMetadata;

    if (
        !('initialContentHash' in metadata) ||
        typeof metadata.initialContentHash !== 'string' ||
        !/^[0-9a-f]{64}$/.test(metadata.initialContentHash) ||
        !('etag' in metadata) ||
        typeof metadata.etag !== 'string' ||
        metadata.etag.trim() === '' ||
        !('modifiedDate' in metadata) ||
        typeof metadata.modifiedDate !== 'number' ||
        !Number.isFinite(metadata.modifiedDate)
    ) {
        throw new Error('Invalid initial file metadata');
    }

    return Object.freeze({
        generation: message.generation,
        initialMetadata: Object.freeze({
            initialContentHash: metadata.initialContentHash,
            etag: metadata.etag,
            modifiedDate: metadata.modifiedDate,
        }),
    });
}

class DocumentTypeMismatch extends Error {}

const DOCUMENT_TYPE_MISMATCH = 'The document type does not match this editor. Reopen the document.';

export function useCollaboration(
    id: string,
    accessToken: string,
    mode: DocumentMode,
): CollaborationState {
    const accessTokenRef = useRef(accessToken);

    const sessionRef =
        useRef<CollaborationSession | null>(null);

    const refreshTokenRef =
        useRef<(() => void) | null>(null);

    const [store] = useState(createCollaborationStore);
    const state = useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
    );

    useLayoutEffect(() => {
        accessTokenRef.current = accessToken;
        refreshTokenRef.current?.();
    }, [accessToken]);

    useEffect(() => {
        let active = true;
        let terminal = false;

        let authenticated = false;
        let generationConfirmed = false;
        let synchronized = false;

        let generation: string | null = null;
        let initialMetadata: InitialMetadata | null = null;
        let lastSentToken: string | null = null;
        let authRetries = 0;
        let authRetryTimer: ReturnType<typeof setTimeout> | undefined;

        const document = new Doc({
            gc: false,
        });

        store.reset();

        function publish(
            patch: Partial<CollaborationState>,
        ): void {
            if (!active) {
                return;
            }

            store.publish(patch);
        }

        function resetHandshake(): void {
            authenticated = false;
            generationConfirmed = false;
            synchronized = false;
        }

        function updateStatus(): void {
            if (!active || terminal) {
                return;
            }

            const ready =
                authenticated &&
                generationConfirmed &&
                synchronized &&
                generation !== null &&
                initialMetadata !== null;

            publish({
                status: ready
                    ? 'ready'
                    : 'synchronizing',
                generation,
                initialMetadata,
                error: null,
            });

            if (ready) {
                refreshTokenRef.current?.();
            }
        }

        function fail(
            status: 'error' | 'recovery',
            reason: string,
        ): void {
            if (!active || terminal) {
                return;
            }

            terminal = true;
            clearTimeout(authRetryTimer);

            resetHandshake();

            publish({
                status,
                error: reason,
            });

            sessionRef.current?.provider.disconnect();
        }

        const reconnectOptions = {
            maxAttempts: 6,
            onMaxAttemptsFailed: () => fail('error', 'Could not reconnect to collaboration'),
        };
        const provider = new HocuspocusProvider({
            ...reconnectOptions,
            url: COLLABORATION_URL,
            name: id,
            document,

            token: () => {
                const token = accessTokenRef.current;

                lastSentToken = token;

                return JSON.stringify({
                    accessToken: token,
                    generation,
                    documentType: mode,
                });
            },

            onOpen: () => {
                if (!active || terminal) {
                    return;
                }

                resetHandshake();

                publish({
                    status: 'synchronizing',
                    error: null,
                });
            },

            onAuthenticated: () => {
                if (!active || terminal) {
                    return;
                }

                authenticated = true;
                authRetries = 0;

                updateStatus();
            },

            onAuthenticationFailed: ({ reason }) => {
                if (!active || terminal) return;
                if (reason === 'document-restored' || reason === 'document-removed') {
                    fail(reason === 'document-restored' ? 'recovery' : 'error',
                        reason === 'document-restored' ? 'Document was restored' : 'Document was removed');
                    return;
                }
                if (reason === 'identity-provider-unavailable' && authRetries < 4) {
                    resetHandshake();
                    sessionRef.current?.provider.disconnect();
                    publish({ status: 'disconnected', error: 'Identity provider unavailable. Retrying…' });
                    clearTimeout(authRetryTimer);
                    authRetryTimer = setTimeout(() => {
                        if (active && !terminal) {
                            void sessionRef.current?.provider.connect().catch(() => {
                                fail('error', 'Could not reconnect to collaboration');
                            });
                        }
                    }, 1000 * 2 ** authRetries++);
                    return;
                }
                fail(
                    'error',
                    reason || 'Authentication failed',
                );
            },

            onStateless: ({ payload }) => {
                if (!active || terminal) {
                    return;
                }

                try {
                    const message = parseGeneration(payload, mode);

                    if (message === null) {
                        return;
                    }

                    if (
                        generation !== null &&
                        generation !== message.generation
                    ) {
                        fail(
                            'recovery',
                            'Document generation changed',
                        );

                        return;
                    }

                    if (
                        initialMetadata !== null &&
                        (
                            initialMetadata.initialContentHash !== message.initialMetadata.initialContentHash ||
                            initialMetadata.etag !==
                                message.initialMetadata.etag ||
                            initialMetadata.modifiedDate !==
                                message.initialMetadata.modifiedDate
                        )
                    ) {
                        fail(
                            'error',
                            'Document generation metadata changed',
                        );

                        return;
                    }

                    generation = message.generation;

                    initialMetadata ??=
                        message.initialMetadata;

                    generationConfirmed = true;

                    updateStatus();
                } catch (error) {
                    fail(
                        'error',
                        error instanceof DocumentTypeMismatch
                            ? DOCUMENT_TYPE_MISMATCH
                            : 'Invalid collaboration handshake',
                    );
                }
            },

            onSynced: ({ state: synced }) => {
                if (!active || terminal) {
                    return;
                }

                synchronized = synced;

                updateStatus();
            },

            onUnsyncedChanges: ({ number }) => {
                if (!active || terminal) {
                    return;
                }

                publish({
                    hasUnsyncedChanges: number > 0,
                });
            },

            onDisconnect: () => {
                if (!active || terminal) {
                    return;
                }

                resetHandshake();

                publish({
                    status: 'disconnected',
                });
            },

            onClose: ({ event }) => {
                if (!active || terminal) {
                    return;
                }

                resetHandshake();

                if (event.reason === 'document-restored' || event.reason === 'document-removed') {
                    fail(event.reason === 'document-restored' ? 'recovery' : 'error',
                        event.reason === 'document-restored' ? 'Document was restored' : 'Document was removed');
                    return;
                }

                if (
                    event.reason ===
                    'document-generation-mismatch'
                ) {
                    fail(
                        'recovery',
                        'Document generation changed',
                    );

                    return;
                }

                if (event.reason === 'document-type-mismatch') {
                    fail('error', DOCUMENT_TYPE_MISMATCH);

                    return;
                }

                if (
                    event.reason ===
                    'invalid-generation-handshake'
                ) {
                    fail(
                        'error',
                        'Invalid collaboration handshake',
                    );

                    return;
                }

                publish({
                    status: 'disconnected',
                });
            },
        });

        const session: CollaborationSession = {
            document,
            provider,
            writableGeneration: () => active && !terminal && authenticated &&
                generationConfirmed && synchronized && provider.isAuthenticated &&
                provider.isSynced && !provider.hasUnsyncedChanges ? generation : null,
            requireRecovery: () => fail('recovery', 'Document generation changed'),
        };

        sessionRef.current = session;

        refreshTokenRef.current = () => {
            if (
                !active ||
                terminal ||
                !authenticated ||
                !generationConfirmed ||
                !synchronized ||
                lastSentToken === accessTokenRef.current
            ) {
                return;
            }

            void provider.sendToken().catch(() => {
                fail(
                    'error',
                    'Failed to refresh collaboration token',
                );
            });
        };

        publish({
            session,
        });

        return () => {
            active = false;
            clearTimeout(authRetryTimer);

            refreshTokenRef.current = null;
            sessionRef.current = null;

            try {
                provider.destroy();
            } finally {
                document.destroy();
            }
        };
    }, [id, mode, store]);

    return state;
}
