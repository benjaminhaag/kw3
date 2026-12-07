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
    isRetryableFileError,
} from './fileApi';

import type { FileMetadata } from './fileApi';

import type {
    CausalDocumentSnapshot,
} from './documentSnapshot';

import type { SaveReceipts } from './saveReceipts';

const AUTOSAVE_DELAY = 500;
const MAX_AUTOSAVE_DELAY = 30_000;

const RETRY_DELAY = 1_000;
const MAX_RETRY_DELAY = 30_000;

const CONFLICT_RETRY_DELAY = 500;
const MAX_CONFLICT_RETRIES = 6;

export type SaveStatus =
    | 'saved'
    | 'dirty'
    | 'saving'
    | 'paused'
    | 'error'
    | 'conflict';

export interface AutosaveState {
    status: SaveStatus;
    lastSavedAt: number;
    hasUnsavedChanges: boolean;
}

interface AutosaveOptions {
    initialMetadata: FileMetadata;
    enabled: boolean;
    canPersist: () => boolean;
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

    const pendingRef = useRef(false);
    const pendingSinceRef = useRef<number | null>(null);

    const savingRef = useRef(false);
    const blockedRef = useRef(false);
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
        status: 'saved',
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
            optionsRef.current.canPersist()
        );
    }, []);

    const flush = useCallback(async () => {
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
            status: 'saving',
            hasUnsavedChanges: true,
        }));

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

                let candidate: CausalDocumentSnapshot =
                    currentOptions.captureSnapshot();

                let metadata: FileMetadata;

                if (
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

                    metadata = await saveFile(
                        id,
                        accessTokenRef.current,
                        candidate.content,
                        etagRef.current,
                        controller.signal,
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

                    if (!isActive()) {
                        return;
                    }

                    if (!canPersist()) {
                        pause();
                        break;
                    }

                    candidate =
                        currentOptions.captureSnapshot();

                    if (remote.content === candidate.content) {
                        metadata = remote;
                    } else {
                        const receipt =
                            await currentOptions.receipts.find(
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
                                metadata = await saveFile(
                                    id,
                                    accessTokenRef.current,
                                    candidate.content,
                                    remote.etag,
                                    controller.signal,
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

                etagRef.current = metadata.etag;

                persistedContentRef.current =
                    candidate.content;

                retryAttemptRef.current = 0;
                conflictAttemptRef.current = 0;

                try {
                    await currentOptions.receipts.publish(
                        metadata,
                        candidate,
                    );
                } catch (receiptError) {
                    console.warn(
                        '[Autosave] Failed to publish save receipt',
                        receiptError,
                    );
                }

                if (!isActive()) {
                    return;
                }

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

            pendingRef.current = true;
            pendingSinceRef.current ??= performance.now();

            conflictRef.current =
                error instanceof FileConflictError;

            console.error('[Autosave]', error);

            setState(previous => ({
                ...previous,

                status: conflictRef.current
                    ? 'conflict'
                    : 'error',

                hasUnsavedChanges: true,
            }));

            if (isRetryableFileError(error)) {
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
            savingRef.current = false;

            if (controllerRef.current === controller) {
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
            scheduleSave();
        }
    }, [options.enabled, scheduleSave]);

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
        ...state,
    };
}