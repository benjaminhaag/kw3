import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';

import {
    loadFile,
    saveFile,
    FileApiError,
    FileConflictError,
    FileWriteLockedError,
    FileRestoredError,
    isRetryableFileError,
} from './fileApi';

import type { FileMetadata } from './fileApi';

import type {
    CausalDocumentSnapshot,
} from './documentSnapshot';

import type { SaveReceipts } from './saveReceipts';
import { hashContent } from './saveReceipts';
import type { InitialMetadata } from './useCollaboration';

const AUTOSAVE_DELAY = 500;
const MAX_AUTOSAVE_DELAY = 30_000;

const RETRY_DELAY = 1_000;
const MAX_RETRY_DELAY = 30_000;

const CONFLICT_RETRY_DELAY = 500;
const MAX_CONFLICT_RETRIES = 6;
const MAX_SAVE_RETRIES = 6;
const WAIT_FOR_SYNC = Symbol('wait for sync');

export type SaveStatus =
    | 'checking'
    | 'saved'
    | 'dirty'
    | 'saving'
    | 'paused'
    | 'locked'
    | 'restored'
    | 'error'
    | 'conflict';

export interface AutosaveState {
    status: SaveStatus;
    lastSavedAt: number;
    hasUnsavedChanges: boolean;
}

interface AutosaveOptions {
    initialMetadata: InitialMetadata;
    enabled: boolean;
    writableGeneration: () => string | null;
    requireRecovery: () => void;
    captureSnapshot: () => CausalDocumentSnapshot;
    verifySnapshot: (
        snapshot: CausalDocumentSnapshot,
    ) => boolean;
    receipts: SaveReceipts;
}

export function useAutosave(
    id: string,
    accessToken: string,
    options: AutosaveOptions,
) {
    const accessTokenRef = useRef(accessToken);
    const optionsRef = useRef(options);

    const etagRef = useRef(
        options.initialMetadata.etag,
    );

    const persistedContentRef =
        useRef<string | null>(null);

    // A failed response can arrive after the server committed the PUT.
    // Keep that snapshot for reconciliation against the next conflict response.
    const unconfirmedRef = useRef<CausalDocumentSnapshot | null>(null);

    const needsInitialCheck = useRef(true);
    const pendingRef = useRef(true);
    const pendingSinceRef = useRef<number | null>(null);

    const savingRef = useRef(false);
    const blockedRef = useRef(false);
    const rejectedTokenRef = useRef<string | null>(null);
    const conflictRef = useRef(false);

    const retryAttemptRef = useRef(0);
    const conflictAttemptRef = useRef(0);

    const timerRef =
        useRef<ReturnType<typeof setTimeout> | null>(null);

    const retryTimerRef =
        useRef<ReturnType<typeof setTimeout> | null>(null);

    const controllerRef =
        useRef<AbortController | null>(null);

    const mountedRef = useRef(false);

    const [state, setState] = useState<AutosaveState>({
        status: 'checking',
        lastSavedAt: options.initialMetadata.modifiedDate,
        hasUnsavedChanges: false,
    });

    useLayoutEffect(() => {
        accessTokenRef.current = accessToken;
        optionsRef.current = options;
    }, [accessToken, options]);

    const canPersist = useCallback((): boolean => {
        return (
            mountedRef.current &&
            optionsRef.current.enabled &&
            optionsRef.current.writableGeneration() !== null
        );
    }, []);

    const flush = useCallback(async function flush() {
        if (
            !canPersist() ||
            savingRef.current ||
            blockedRef.current ||
            retryTimerRef.current !== null ||
            !pendingRef.current
        ) {
            return;
        }

        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }

        savingRef.current = true;

        const controller = new AbortController();

        controllerRef.current = controller;

        const isActive = (): boolean => {
            return (
                mountedRef.current &&
                !controller.signal.aborted
            );
        };

        async function writeCandidate(
            candidate: CausalDocumentSnapshot,
            etag: string,
        ): Promise<FileMetadata> {
            const currentOptions = optionsRef.current;
            const generation = currentOptions.writableGeneration();
            const stillWritable = () => isActive() && generation !== null &&
                currentOptions.writableGeneration() === generation;
            if (generation === null) throw WAIT_FOR_SYNC;

            await currentOptions.receipts.publish(
                candidate, stillWritable, currentOptions.verifySnapshot,
            );
            // Publishing is a Yjs update. The provider's live counter stays
            // nonzero until the server acknowledges all outstanding updates.
            if (!stillWritable()) throw WAIT_FOR_SYNC;
            const token = accessTokenRef.current;
            try {
                return await saveFile(
                    id, token, candidate.content,
                    etag, generation, controller.signal,
                );
            } catch (error) {
                if (error instanceof FileApiError && error.status === 401) {
                    rejectedTokenRef.current = token;
                }
                if (error instanceof FileApiError && error.status === 409 && isActive()) {
                    optionsRef.current.requireRecovery();
                }
                if (!(error instanceof FileConflictError || error instanceof FileRestoredError)) {
                    const rejected = error instanceof FileApiError &&
                        error.status >= 400 && error.status < 500 &&
                        error.status !== 408;
                    if (!rejected) {
                        unconfirmedRef.current = candidate;
                    }
                }
                throw error;
            }
        }

        const pause = (): void => {
            if (!isActive()) {
                return;
            }

            setState(previous => ({
                ...previous,
                status: 'paused',
                hasUnsavedChanges: true,
            }));
        };

        const scheduleRetry = (delay: number): void => {
            retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null;

                void flush();
            }, delay);
        };

        setState(previous => ({
            ...previous,
            status: needsInitialCheck.current ? 'checking' : 'saving',
            hasUnsavedChanges: previous.hasUnsavedChanges || !needsInitialCheck.current,
        }));

        const token = accessTokenRef.current;
        try {
            while (
                isActive() &&
                pendingRef.current &&
                !blockedRef.current
            ) {
                if (!canPersist()) {
                    pause();
                    break;
                }

                const currentOptions = optionsRef.current;

                if (needsInitialCheck.current) {
                    const remote = await loadFile(id, accessTokenRef.current, controller.signal);
                    if (!isActive()) return;
                    if (!canPersist()) {
                        pause();
                        break;
                    }
                    const observed = currentOptions.captureSnapshot().content;
                    const base = currentOptions.initialMetadata;
                    if (remote.restoreEpoch && remote.restoreEpoch !== 'none' &&
                        !base.etag.startsWith('"' + remote.restoreEpoch.replaceAll('-', ''))) {
                        throw new FileRestoredError();
                    }
                    const matches = remote.content === observed || (
                        remote.etag === base.etag &&
                        await hashContent(observed) === base.initialContentHash
                    );
                    if (!isActive()) return;
                    if (!canPersist()) {
                        pause();
                        break;
                    }
                    if (matches) {
                        persistedContentRef.current = observed;
                        etagRef.current = remote.etag;
                        setState(previous => ({ ...previous, lastSavedAt: remote.modifiedDate }));
                    }
                    // A different ETag with different content still has to pass
                    // the existing receipt and snapshot checks before a write.
                    needsInitialCheck.current = false;
                }

                let candidate: CausalDocumentSnapshot =
                    currentOptions.captureSnapshot();

                let metadata: FileMetadata;

                if (
                    unconfirmedRef.current === null &&
                    candidate.content ===
                    persistedContentRef.current
                ) {
                    pendingRef.current = false;
                    pendingSinceRef.current = null;

                    setState(previous => ({
                        ...previous,
                        status: 'saved',
                        hasUnsavedChanges: false,
                    }));

                    break;
                }

                try {
                    if (!canPersist()) {
                        pause();
                        break;
                    }

                    metadata = await writeCandidate(
                        candidate,
                        etagRef.current,
                    );
                } catch (error) {
                    if (!(error instanceof FileConflictError)) {
                        throw error;
                    }

                    if (!isActive()) {
                        return;
                    }

                    if (!canPersist()) {
                        pause();
                        break;
                    }

                    const remote = await loadFile(
                        id,
                        accessTokenRef.current,
                        controller.signal,
                    );
                    if (remote.restoreEpoch && remote.restoreEpoch !== 'none' &&
                        !etagRef.current.startsWith('"' + remote.restoreEpoch.replaceAll('-', ''))) {
                        throw new FileRestoredError();
                    }

                    if (!isActive()) {
                        return;
                    }

                    if (!canPersist()) {
                        pause();
                        break;
                    }

                    candidate = currentOptions.captureSnapshot();

                    if (remote.content === candidate.content) {
                        metadata = remote;
                    } else {
                        const uncertain = unconfirmedRef.current;
                        const receipt = uncertain?.content === remote.content
                            ? uncertain
                            : await currentOptions.receipts.find(
                                remote,
                                remote.content,
                            );

                        if (!isActive()) {
                            return;
                        }

                        if (!canPersist()) {
                            pause();
                            break;
                        }

                        const verified =
                            receipt !== null &&
                            currentOptions.verifySnapshot({
                                content: remote.content,
                                update: receipt.update,
                            });

                        if (!verified) {
                            if (
                                conflictAttemptRef.current <
                                MAX_CONFLICT_RETRIES
                            ) {
                                conflictAttemptRef.current++;

                                setState(previous => ({
                                    ...previous,
                                    status: 'saving',
                                    hasUnsavedChanges: true,
                                }));

                                scheduleRetry(
                                    CONFLICT_RETRY_DELAY,
                                );

                                break;
                            }

                            throw error;
                        }

                        candidate =
                            currentOptions.captureSnapshot();

                        if (!canPersist()) {
                            pause();
                            break;
                        }

                        if (
                            remote.content ===
                            candidate.content
                        ) {
                            metadata = remote;
                        } else {
                            try {
                                metadata = await writeCandidate(
                                    candidate,
                                    remote.etag,
                                );
                            } catch (retryError) {
                                if (
                                    retryError instanceof
                                        FileConflictError &&
                                    conflictAttemptRef.current <
                                        MAX_CONFLICT_RETRIES
                                ) {
                                    conflictAttemptRef.current++;

                                    scheduleRetry(
                                        CONFLICT_RETRY_DELAY,
                                    );

                                    break;
                                }

                                throw retryError;
                            }
                        }
                    }
                }

                if (!isActive()) {
                    return;
                }

                unconfirmedRef.current = null;
                etagRef.current = metadata.etag;

                persistedContentRef.current =
                    candidate.content;

                retryAttemptRef.current = 0;
                conflictAttemptRef.current = 0;

                const latest: CausalDocumentSnapshot =
                    currentOptions.captureSnapshot();

                pendingRef.current =
                    latest.content !== candidate.content;

                if (!pendingRef.current) {
                    pendingSinceRef.current = null;
                } else {
                    pendingSinceRef.current ??=
                        performance.now();
                }

                setState({
                    status: pendingRef.current
                        ? canPersist()
                            ? 'saving'
                            : 'paused'
                        : 'saved',

                    lastSavedAt: metadata.modifiedDate,
                    hasUnsavedChanges: pendingRef.current,
                });
            }
        } catch (error) {
            if (!isActive()) {
                return;
            }

            if (error === WAIT_FOR_SYNC) {
                pause();
                return;
            }

            if (error instanceof FileApiError && error.status === 401) {
                rejectedTokenRef.current ??= token;
                if (rejectedTokenRef.current !== accessTokenRef.current) {
                    rejectedTokenRef.current = null;
                    pause();
                    return;
                }
            }

            pendingRef.current = true;
            pendingSinceRef.current ??= performance.now();

            conflictRef.current = error instanceof FileConflictError || error instanceof FileRestoredError;

            if (error instanceof FileWriteLockedError) {
                const backoff = Math.min(RETRY_DELAY * 2 ** retryAttemptRef.current, MAX_RETRY_DELAY);
                retryAttemptRef.current = Math.min(retryAttemptRef.current + 1, MAX_SAVE_RETRIES);
                setState(previous => ({
                    ...previous,
                    status: 'locked',
                    hasUnsavedChanges: true,
                }));
                scheduleRetry(Math.min(Math.max(backoff, error.retryAfter ?? 0), MAX_RETRY_DELAY));
                return;
            }

            console.error('[Autosave]', error);

            setState(previous => ({
                ...previous,

                status: error instanceof FileRestoredError ? 'restored' : conflictRef.current
                    ? 'conflict'
                    : 'error',

                hasUnsavedChanges: true,
            }));

            if (isRetryableFileError(error) && retryAttemptRef.current < MAX_SAVE_RETRIES) {
                const backoff = Math.min(
                    RETRY_DELAY *
                        2 ** retryAttemptRef.current,
                    MAX_RETRY_DELAY,
                );

                const retryAfter =
                    error instanceof FileApiError
                        ? error.retryAfter ?? 0
                        : 0;

                retryAttemptRef.current++;

                scheduleRetry(
                    Math.min(
                        Math.max(backoff, retryAfter),
                        2_147_483_647,
                    ),
                );
            } else {
                blockedRef.current = true;
            }
        } finally {
            if (controllerRef.current === controller) {
                savingRef.current = false;
                controllerRef.current = null;
            }

            if (
                isActive() &&
                pendingRef.current &&
                !blockedRef.current &&
                retryTimerRef.current === null
            ) {
                retryTimerRef.current = setTimeout(() => {
                    retryTimerRef.current = null;

                    void flush();
                }, AUTOSAVE_DELAY);
            }
        }
    }, [id, canPersist]);

    const scheduleSave = useCallback(() => {
        pendingRef.current = true;
        pendingSinceRef.current ??= performance.now();

        setState(previous => ({
            ...previous,

            status:
                blockedRef.current ||
                retryTimerRef.current !== null
                    ? previous.status
                    : !canPersist()
                        ? 'paused'
                        : savingRef.current
                            ? 'saving'
                            : 'dirty',

            hasUnsavedChanges: true,
        }));

        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }

        if (
            !canPersist() ||
            blockedRef.current ||
            savingRef.current ||
            retryTimerRef.current !== null
        ) {
            return;
        }

        const elapsed =
            performance.now() - pendingSinceRef.current;

        const delay = Math.max(
            0,
            Math.min(
                AUTOSAVE_DELAY,
                MAX_AUTOSAVE_DELAY - elapsed,
            ),
        );

        timerRef.current = setTimeout(() => {
            timerRef.current = null;

            void flush();
        }, delay);
    }, [canPersist, flush]);

    const retrySave = useCallback(() => {
        if (
            !canPersist() ||
            savingRef.current ||
            conflictRef.current ||
            !pendingRef.current ||
            retryTimerRef.current !== null
        ) {
            return;
        }

        blockedRef.current = false;
        retryAttemptRef.current = 0;
        conflictAttemptRef.current = 0;

        void flush();
    }, [canPersist, flush]);

    useLayoutEffect(() => {
        mountedRef.current = true;

        return () => {
            mountedRef.current = false;

            if (timerRef.current !== null) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }

            if (retryTimerRef.current !== null) {
                clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
            }

            controllerRef.current?.abort();
            controllerRef.current = null;
            savingRef.current = false;
        };
    }, []);

    useLayoutEffect(() => {
        if (!options.enabled) {
            if (timerRef.current !== null) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }

            if (
                pendingRef.current &&
                !savingRef.current &&
                !blockedRef.current &&
                retryTimerRef.current === null
            ) {
                setState(previous => ({
                    ...previous,
                    status: 'paused',
                    hasUnsavedChanges: true,
                }));
            }

            return;
        }

        if (
            pendingRef.current &&
            !savingRef.current &&
            !blockedRef.current &&
            retryTimerRef.current === null
        ) {
            if (needsInitialCheck.current) {
                void flush();
            } else {
                scheduleSave();
            }
        }
    }, [options.enabled, scheduleSave, flush]);

    useLayoutEffect(() => {
        if (rejectedTokenRef.current !== null &&
            rejectedTokenRef.current !== accessToken) {
            rejectedTokenRef.current = null;
            blockedRef.current = false;
            scheduleSave();
        }
    }, [accessToken, scheduleSave]);

    useEffect(() => {
        if (!state.hasUnsavedChanges) {
            return;
        }

        const handleBeforeUnload = (
            event: BeforeUnloadEvent,
        ) => {
            event.preventDefault();
            event.returnValue = '';
        };

        window.addEventListener(
            'beforeunload',
            handleBeforeUnload,
        );

        return () => {
            window.removeEventListener(
                'beforeunload',
                handleBeforeUnload,
            );
        };
    }, [state.hasUnsavedChanges]);

    return {
        scheduleSave,
        retrySave,
        isPending: () => pendingRef.current,
        ...state,
    };
}
