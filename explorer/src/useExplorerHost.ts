import { useEffect, useRef, useState } from 'react';
import { setAccessToken, clearAccessToken } from './api/fileApi';
import type {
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

export function useExplorerHost() {
    const [session, setSession] =
        useState<ExplorerSession | null>(null);
    const [refreshRevision, setRefreshRevision] = useState(0);

    const [sessionRevision, setSessionRevision] = useState(0);
    const [clearRequest, setClearRequest] = useState<{ directoryId: string; id: string } | null>(null);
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
                        !isFilter(message.filter)
                    ) {
                        return;
                    }

                    hostOriginRef.current = event.origin;

                    setAccessToken(message.accessToken);

                    setSessionRevision(n => n + 1);
                    setClearRequest(null);
                    setSession({
                        accessToken: message.accessToken,
                        theme: message.theme,
                        directoryId: message.directoryId,
                        readOnly: message.readOnly,
                        filter: message.filter,
                    });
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

        window.parent.postMessage(event, origin);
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
        refreshRevision
    };
}