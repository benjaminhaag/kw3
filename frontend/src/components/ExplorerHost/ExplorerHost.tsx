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
    onDirectoryChanged: (id: string) => void;
    onOpenEntry: (id: string, newTab: boolean) => void;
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

            if (!message || typeof message !== 'object') {
                return;
            }

            const current = propsRef.current;

            if (message.event === 'ready') {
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

            switch (message.event) {
                case 'directoryChanged':
                    if (typeof message.directoryId !== 'string') {
                        return;
                    }

                    directoryIdRef.current = message.directoryId;
                    current.onDirectoryChanged(message.directoryId);
                    break;

                case 'openEntry':
                    if (typeof message.id !== 'string') {
                        return;
                    }

                    current.onOpenEntry(message.id, message.newTab === true);
                    break;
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

    useEffect(() => {
        if (
            !initializedRef.current ||
            directoryIdRef.current === props.directoryId
        ) {
            return;
        }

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
