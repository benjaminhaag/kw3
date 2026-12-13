import { getFileType } from '@/lib/fileTypes';
import { isExplorerEvent, type ExplorerEntry, type ListingStatus } from './protocol';
import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { authEvents, keycloak } from '@/auth';
import { useTheme } from '@/theme/ThemeContext';
import type {
    ExplorerAction,
    ExplorerFilter,
} from './protocol';
import { config } from '@/config';

const EXPLORER_URL = new URL(config.EXPLORER_URL, window.location.origin);
const EXPLORER_ORIGIN = EXPLORER_URL.origin;

interface ExplorerHostProps {
    directoryId: string;
    readOnly: boolean;
    filter?: ExplorerFilter;
    refreshRevision: number;
    /** Silently sets the Explorer selection, e.g. after a cancelled change. */
    selectionSync?: { revision: number; directoryId: string; entry: ExplorerEntry | null } | null;
    onDirectoryChanged: (id: string) => void;
    onSelect: (entry: ExplorerEntry | null) => void;
    onStatus: (status: ListingStatus) => void;
    onOpenFile: (id: string, newTab: boolean) => void;
}

export function ExplorerHost(props: ExplorerHostProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const { resolvedTheme } = useTheme();

    const [iframeUrl] = useState(() => {
        const initialUrl = new URL(EXPLORER_URL);

        initialUrl.searchParams.set(
            'hostOrigin',
            window.location.origin,
        );

        initialUrl.searchParams.set(
            'theme',
            resolvedTheme,
        );

        return initialUrl.toString();
    });

    const propsRef = useRef(props);
    const themeRef = useRef(resolvedTheme);

    const verified = useRef(false);
    const initializedRef = useRef(false);
    const directoryIdRef = useRef<string | null>(null);

    useLayoutEffect(() => {
        propsRef.current = props;
        themeRef.current = resolvedTheme;
    });

    function sendMessage(message: ExplorerAction): void {
        iframeRef.current?.contentWindow?.postMessage(
            message,
            EXPLORER_ORIGIN,
        );
    }

    useLayoutEffect(() => {
        function handleMessage(event: MessageEvent): void {
            if (
                event.origin !== EXPLORER_ORIGIN ||
                event.source !== iframeRef.current?.contentWindow
            ) {
                return;
            }

            const message = event.data;

            if (!isExplorerEvent(message)) {
                return;
            }

            const current = propsRef.current;

            if (message.event === 'ready') {
                verified.current = false;
                // A new session starts unverified and without selection.
                current.onStatus('loading');
                current.onSelect(null);
                const accessToken = keycloak.token;

                if (!accessToken) {
                    console.error('[ExplorerHost] Missing access token');
                    return;
                }

                sendMessage({
                    action: 'init',
                    accessToken,
                    theme: themeRef.current,
                    directoryId: current.directoryId,
                    readOnly: current.readOnly,
                    filter: current.filter,
                });

                initializedRef.current = true;
                directoryIdRef.current = current.directoryId;

                return;
            }

            if (!initializedRef.current) {
                return;
            }

            if (directoryIdRef.current !== current.directoryId) return;
            if (message.event === 'directoryChanged') {
                if (message.previousDirectoryId !== current.directoryId ||
                    message.directoryId === current.directoryId) return;
                // The host commits navigation and sends the new directory back.
                // Until then (or if a leave guard cancels it) the context stays.
                current.onDirectoryChanged(message.directoryId);
                return;
            }
            if (message.directoryId !== current.directoryId) return;
            if (message.event === 'listingStatus') {
                verified.current = message.status === 'ready';
                current.onStatus(message.status);
                return;
            }
            const entry = message.entry;
            if (entry && !verified.current) return;
            if (entry && entry.type !== 'directory' && getFileType(entry.type).id !== entry.type) return;
            if (message.event === 'select') {
                current.onSelect(entry);
            } else if (message.entry.type === 'directory') {
                current.onDirectoryChanged(message.entry.id);
            } else {
                current.onOpenFile(message.entry.id, message.newTab === true);
            }
        }

        function handleTokenRefresh(): void {
            const accessToken = keycloak.token;

            if (!initializedRef.current || !accessToken) {
                return;
            }

            sendMessage({
                action: 'updateAccessToken',
                accessToken,
            });
        }

        window.addEventListener('message', handleMessage);

        authEvents.addEventListener(
            'tokenRefreshed',
            handleTokenRefresh,
        );

        return () => {
            window.removeEventListener('message', handleMessage);

            authEvents.removeEventListener(
                'tokenRefreshed',
                handleTokenRefresh,
            );

            initializedRef.current = false;
            directoryIdRef.current = null;
        };
    }, []);

    useEffect(() => {
        if (!initializedRef.current) {
            return;
        }

        sendMessage({
            action: 'updateTheme',
            theme: resolvedTheme,
        });
    }, [resolvedTheme]);

    useLayoutEffect(() => {
        if (
            !initializedRef.current ||
            directoryIdRef.current === props.directoryId
        ) {
            return;
        }

        verified.current = false;
        directoryIdRef.current = props.directoryId;

        sendMessage({
            action: 'navigate',
            directoryId: props.directoryId,
        });
    }, [props.directoryId]);

    useEffect(() => {
        if (!initializedRef.current) {
            return;
        }

        sendMessage({
            action: 'updateFilter',
            filter: props.filter,
        });
    }, [props.filter]);

    useEffect(() => {
        if (!initializedRef.current) {
            return;
        }

        sendMessage({
            action: 'refresh',
        });
    }, [props.refreshRevision]);

    const selectionSync = props.selectionSync;
    useEffect(() => {
        if (!initializedRef.current || !selectionSync ||
            selectionSync.directoryId !== directoryIdRef.current) {
            return;
        }

        sendMessage({
            action: 'setSelection',
            directoryId: selectionSync.directoryId,
            entry: selectionSync.entry,
        });
    }, [selectionSync]);

    return (
        <iframe
            ref={iframeRef}
            src={iframeUrl}
            title="File explorer"
            className="block h-full w-full border-0 bg-background"
            style={{
                colorScheme: resolvedTheme,
            }}
        />
    );
}
