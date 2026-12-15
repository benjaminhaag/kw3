import { useEffect, useRef, useState } from 'react';
import { setAccessToken, clearAccessToken } from './api/fileApi';
import type {
    ExplorerEntry,
    ExplorerSession,
    ExplorerEvent,
    ExplorerFilter,
} from './protocol';
import { config } from './config';

const HOST_ORIGINS = config.HOST_ORIGINS;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isDirectoryId(value: unknown): value is string {
    return typeof value === 'string'
        && UUID_PATTERN.test(value);
}

export interface SelectionRequest {
    directoryId: string;
    entry: ExplorerEntry | null;
    revision: number;
}

function isEntry(value: unknown): value is ExplorerEntry {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const entry = value as Record<string, unknown>;
    return isDirectoryId(entry.id) && typeof entry.type === 'string' &&
        /^[a-z0-9]+$/.test(entry.type);
}

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value)
        && value.every(item =>
            typeof item === 'string' && item.length > 0
        );
}

function isFilter(
    value: unknown,
): value is ExplorerFilter | undefined {
    if (value === undefined) {
        return true;
    }

    if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value)
    ) {
        return false;
    }

    const filter = value as Record<string, unknown>;

    return (
        filter.types === undefined ||
        isStringArray(filter.types)
    ) && (
        filter.exportFormats === undefined ||
        isStringArray(filter.exportFormats)
    );
}

function validSearch(value: unknown): boolean {
    if (value === null) return true;
    if (!value || typeof value !== 'object') return false;
    const search = value as Partial<import('./protocol').ExplorerSearch>;
    return !!search.scope && isDirectoryId(search.scope.directoryId) &&
        ['workspace', 'children', 'recursive'].includes(search.scope.mode) &&
        typeof search.text === 'string' && Array.isArray(search.types) && Array.isArray(search.tags) &&
        Array.isArray(search.fields) && Number.isSafeInteger(search.offset) && Number.isSafeInteger(search.limit);
}

export function useExplorerHost() {
    const [session, setSession] =
        useState<ExplorerSession | null>(null);
    const [refreshRevision, setRefreshRevision] = useState(0);

    const [sessionRevision, setSessionRevision] = useState(0);
    const [clearRequest, setClearRequest] = useState<{ directoryId: string; id: string } | null>(null);
    const [selectionRequest, setSelectionRequest] = useState<SelectionRequest | null>(null);
    const queryRevision = useRef<number | undefined>(undefined);
    const selectionRevision = useRef(0);
    const hostOriginRef = useRef<string | null>(null);

    useEffect(() => {

        if (window.parent === window) {
            return;
        }

        const hostOrigin = new URLSearchParams(
            window.location.search,
        ).get('hostOrigin');

        if (
            !hostOrigin ||
            !HOST_ORIGINS.some(origin => origin === hostOrigin)
        ) {
            console.error('[Explorer] Invalid host origin');
            return;
        }

        function handleMessage(event: MessageEvent) {
            if (
                event.source !== window.parent ||
                event.origin !== hostOrigin
            ) {
                return;
            }

            if (
                hostOriginRef.current !== null &&
                hostOriginRef.current !== event.origin
            ) {
                return;
            }

            const message = event.data;

            if (!message || typeof message !== 'object') {
                return;
            }

            if (
                message.action !== 'init' &&
                hostOriginRef.current === null
            ) {
                return;
            }

            switch (message.action) {
                case 'init':
                    if (
                        typeof message.accessToken !== 'string' ||
                        typeof message.readOnly !== 'boolean' ||
                        !message.accessToken ||
                        !isDirectoryId(message.directoryId) ||
                        (message.theme !== 'light' &&
                            message.theme !== 'dark') ||
                        (message.queryRevision !== undefined && !Number.isSafeInteger(message.queryRevision)) ||
                        (message.search !== undefined && message.search !== null && (message.readOnly || !validSearch(message.search) || message.queryRevision === undefined)) ||
                        !isFilter(message.filter)
                    ) {
                        return;
                    }

                    hostOriginRef.current = event.origin;

                    setAccessToken(message.accessToken);

                    queryRevision.current = message.queryRevision;
                    setSessionRevision(n => n + 1);
                    setClearRequest(null);
                    setSelectionRequest(null);
                    setSession({
                        accessToken: message.accessToken,
                        search: message.search, queryRevision: message.queryRevision,
                        theme: message.theme,
                        directoryId: message.directoryId,
                        readOnly: message.readOnly,
                        filter: message.filter,
                    });
                    break;

                case 'setSearch':
                    if (queryRevision.current === undefined || !Number.isSafeInteger(message.queryRevision) ||
                        message.queryRevision <= queryRevision.current || !validSearch(message.search)) return;
                    queryRevision.current = message.queryRevision;
                    setSelectionRequest(null);
                    setSession(current => current && !current.readOnly && current.directoryId === message.directoryId
                        ? { ...current, search: message.search, queryRevision: message.queryRevision } : current);
                    break;
                case 'updateAccessToken':
                    if (
                        typeof message.accessToken !== 'string' ||
                        !message.accessToken
                    ) {
                        return;
                    }

                    setAccessToken(message.accessToken);

                    setSession(current => current
                        ? {
                            ...current,
                            accessToken: message.accessToken,
                        }
                        : null
                    );
                    break;

                case 'updateTheme':
                    if (
                        message.theme !== 'light' &&
                        message.theme !== 'dark'
                    ) {
                        return;
                    }

                    setSession(current => current
                        ? {
                            ...current,
                            theme: message.theme,
                        }
                        : null
                    );
                    break;

                case 'updateFilter':
                    if (!isFilter(message.filter)) {
                        return;
                    }

                    setSession(current => current
                        ? {
                            ...current,
                            filter: message.filter,
                        }
                        : null
                    );
                    break;

                case 'navigate':
                    if (!isDirectoryId(message.directoryId)) {
                        return;
                    }

                    // A directory change starts without selection. Drop requests
                    // that were addressed to the previous view.
                    setSelectionRequest(null);
                    setSession(current => current
                        ? {
                            ...current,
                            directoryId: message.directoryId,
                        }
                        : null
                    );
                    break;
                case 'clearSelection':
                    if (isDirectoryId(message.directoryId) && isDirectoryId(message.id)) {
                        setClearRequest({ directoryId: message.directoryId, id: message.id });
                    }
                    break;
                case 'setSelection':
                    if (isDirectoryId(message.directoryId) &&
                        (message.entry === null || isEntry(message.entry))) {
                        const entry = message.entry === null
                            ? null
                            : { id: message.entry.id, type: message.entry.type };
                        selectionRevision.current += 1;
                        setSelectionRequest({
                            directoryId: message.directoryId,
                            entry,
                            revision: selectionRevision.current,
                        });
                    }
                    break;
                case 'refresh':
                    setRefreshRevision(previous => previous + 1);
                    break;
            }
        }

        window.addEventListener('message', handleMessage);

        const readyEvent: ExplorerEvent = {
            event: 'ready',
        };

        window.parent.postMessage(readyEvent, hostOrigin);

        return () => {
            window.removeEventListener('message', handleMessage);
            hostOriginRef.current = null;
            clearAccessToken();
        };
    }, []);

    function sendEvent(event: ExplorerEvent): void {
        const origin = hostOriginRef.current;

        if (!origin) {
            return;
        }

        window.parent.postMessage(session?.queryRevision === undefined ? event
            : { ...event, queryRevision: session.queryRevision }, origin);
    }

    function navigate(directoryId: string): void {
        if (
            !hostOriginRef.current ||
            !isDirectoryId(directoryId) ||
            !session || directoryId === session.directoryId
        ) {
            return;
        }

        sendEvent({
            event: 'directoryChanged',
            previousDirectoryId: session.directoryId,
            directoryId,
        });
    }

    return {
        session,
        sendEvent,
        navigate,
        sessionRevision,
        clearRequest,
        selectionRequest,
        refreshRevision
    };
}