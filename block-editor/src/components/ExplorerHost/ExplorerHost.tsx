import {
    useLayoutEffect,
    useRef,
    useEffect,
    useState,
} from 'react';
import type {
    ExplorerAction,
    ExplorerTheme,
    ExplorerFilter,
} from './protocol';
import { config } from '../../config';

const EXPLORER_URL = new URL(config.EXPLORER_URL, window.location.origin);
const EXPLORER_ORIGIN = EXPLORER_URL.origin;

interface ExplorerHostProps {
    accessToken: string;
    theme: ExplorerTheme;
    directoryId: string;
    readOnly: boolean;
    filter?: ExplorerFilter;
    onDirectoryChanged: (id: string) => void;
    onOpenEntry: (id: string) => void;
}

export function ExplorerHost(props: ExplorerHostProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const propsRef = useRef(props);

    const [iframeUrl] = useState(() => {
        const initialUrl = new URL(EXPLORER_URL);

        initialUrl.searchParams.set(
            'hostOrigin',
            window.location.origin,
        );

        initialUrl.searchParams.set(
            'theme',
            props.theme,
        );

        return initialUrl.toString();
    });

    const initializedRef = useRef(false);
    const directoryIdRef = useRef<string | null>(null);

    useLayoutEffect(() => {
        propsRef.current = props;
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
                sendMessage({
                    action: 'init',
                    accessToken: current.accessToken,
                    theme: current.theme,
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

                    current.onOpenEntry(message.id);
                    break;
            }
        }

        window.addEventListener('message', handleMessage);

        return () => {
            window.removeEventListener('message', handleMessage);

            initializedRef.current = false;
            directoryIdRef.current = null;
        };
    }, []);

    useEffect(() => {
        if (!initializedRef.current) {
            return;
        }

        sendMessage({
            action: 'updateAccessToken',
            accessToken: props.accessToken,
        });
    }, [props.accessToken]);

    useEffect(() => {
        if (!initializedRef.current) {
            return;
        }

        sendMessage({
            action: 'updateTheme',
            theme: props.theme,
        });
    }, [props.theme]);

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

    return (
        <iframe
            ref={iframeRef}
            src={iframeUrl}
            title="File explorer"
            className="block h-full w-full border-0 bg-background"
            style={{
                colorScheme: props.theme,
            }}
        />
    );
}