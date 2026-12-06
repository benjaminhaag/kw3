import { useCallback, useEffect, useRef, useState } from 'react';
import {
    saveFile,
    FileApiError,
    FileConflictError,
    isRetryableFileError,
} from './fileApi';
import type { FileMetadata } from './fileApi';

const AUTOSAVE_DELAY = 500;
const MAX_AUTOSAVE_DELAY = 30_000;

const RETRY_DELAY = 1_000;
const MAX_RETRY_DELAY = 30_000;

export type SaveStatus =
    | 'saved'
    | 'dirty'
    | 'saving'
    | 'error'
    | 'conflict';

export interface AutosaveState {
    status: SaveStatus;
    lastSavedAt: number;
    hasUnsavedChanges: boolean;
}

export function useAutosave(
    id: string,
    accessToken: string,
    initialMetadata: FileMetadata,
) {
    const accessTokenRef = useRef(accessToken);
    const etagRef = useRef(initialMetadata.etag);

    const pendingRef = useRef<string | null>(null);
    const pendingSinceRef = useRef<number | null>(null);

    const savingRef = useRef(false);
    const blockedRef = useRef(false);
    const conflictRef = useRef(false);

    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const retryAttemptRef = useRef(0);

    const mountedRef = useRef(true);
    const abortControllerRef = useRef<AbortController | null>(null);

    const [state, setState] = useState<AutosaveState>({
        status: 'saved',
        lastSavedAt: initialMetadata.modifiedDate,
        hasUnsavedChanges: false,
    });

    useEffect(() => {
        accessTokenRef.current = accessToken;
    }, [accessToken]);

    const flush = useCallback(async () => {
        if (
            !mountedRef.current ||
            savingRef.current ||
            blockedRef.current ||
            retryTimerRef.current !== null ||
            pendingRef.current === null
        ) {
            return;
        }

        savingRef.current = true;

        setState(previous => ({
            ...previous,
            status: 'saving',
            hasUnsavedChanges: true,
        }));

        try {
            while (
                mountedRef.current &&
                pendingRef.current !== null
            ) {
                const content = pendingRef.current;

                pendingRef.current = null;
                pendingSinceRef.current = null;

                if (timerRef.current !== null) {
                    clearTimeout(timerRef.current);
                    timerRef.current = null;
                }

                const controller = new AbortController();

                abortControllerRef.current = controller;

                try {
                    const metadata = await saveFile(
                        id,
                        accessTokenRef.current,
                        content,
                        etagRef.current,
                        controller.signal,
                    );

                    if (
                        !mountedRef.current ||
                        controller.signal.aborted
                    ) {
                        return;
                    }

                    etagRef.current = metadata.etag;
                    retryAttemptRef.current = 0;

                    const hasPendingChanges =
                        pendingRef.current !== null;

                    setState({
                        status: hasPendingChanges
                            ? 'saving'
                            : 'saved',
                        lastSavedAt: metadata.modifiedDate,
                        hasUnsavedChanges: hasPendingChanges,
                    });
                } catch (error) {
                    if (
                        !mountedRef.current ||
                        controller.signal.aborted
                    ) {
                        return;
                    }

                    pendingRef.current ??= content;
                    pendingSinceRef.current ??= performance.now();

                    conflictRef.current =
                        error instanceof FileConflictError;

                    setState(previous => ({
                        ...previous,
                        status: conflictRef.current
                            ? 'conflict'
                            : 'error',
                        hasUnsavedChanges: true,
                    }));

                    console.error('[Autosave]', error);

                    if (isRetryableFileError(error)) {
                        const backoff = Math.min(
                            RETRY_DELAY * 2 ** retryAttemptRef.current,
                            MAX_RETRY_DELAY,
                        );

                        const retryAfter = error instanceof FileApiError
                            ? error.retryAfter ?? 0
                            : 0;

                        const delay = Math.min(
                            Math.max(backoff, retryAfter),
                            2_147_483_647,
                        );

                        retryAttemptRef.current++;

                        retryTimerRef.current = setTimeout(() => {
                            retryTimerRef.current = null;

                            void flush();
                        }, delay);
                    } else {
                        blockedRef.current = true;
                    }

                    break;
                } finally {
                    abortControllerRef.current = null;
                }
            }
        } finally {
            savingRef.current = false;
        }
    }, [id]);

    const scheduleSave = useCallback((content: string) => {
        pendingRef.current = content;
        pendingSinceRef.current ??= performance.now();

        setState(previous => ({
            ...previous,
            status: blockedRef.current ||
                retryTimerRef.current !== null
                ? previous.status
                : savingRef.current
                    ? 'saving'
                    : 'dirty',
            hasUnsavedChanges: true,
        }));

        if (
            blockedRef.current ||
            retryTimerRef.current !== null
        ) {
            return;
        }

        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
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
    }, [flush]);

    const retrySave = useCallback(() => {
        if (
            savingRef.current ||
            conflictRef.current ||
            pendingRef.current === null
        ) {
            return;
        }

        if (retryTimerRef.current !== null) {
            clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
        }

        blockedRef.current = false;
        retryAttemptRef.current = 0;

        void flush();
    }, [flush]);

    useEffect(() => {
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

            abortControllerRef.current?.abort();
        };
    }, []);

    useEffect(() => {
        if (!state.hasUnsavedChanges) {
            return;
        }

        const handleBeforeUnload = (event: BeforeUnloadEvent) => {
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