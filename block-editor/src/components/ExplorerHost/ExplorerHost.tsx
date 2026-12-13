import { isExplorerEvent, type ExplorerEntry } from './protocol';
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
    onSelectFile: (entry: ExplorerEntry, signal: AbortSignal) => boolean | Promise<boolean>;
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

    const verified = useRef(false);
    const pending = useRef<{ id: string; controller: AbortController } | null>(null);
    function cancelSelection() {
        pending.current?.controller.abort();
        pending.current = null;
    }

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

            if (!isExplorerEvent(message)) {
                return;
            }

            const current = propsRef.current;

            if (message.event === 'ready') {
                verified.current = false;
                cancelSelection();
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

            if (directoryIdRef.current !== current.directoryId) return;
            if (message.event === 'directoryChanged') {
                if (message.previousDirectoryId !== current.directoryId ||
                    message.directoryId === current.directoryId) return;
                // The host commits navigation and sends the new directory back.
                verified.current = false;
                cancelSelection();
                current.onDirectoryChanged(message.directoryId);
                return;
            }
            if (message.directoryId !== current.directoryId) return;
            if (message.event === 'listingStatus') {
                verified.current = message.status === 'ready';

                return;
            }
            const entry = message.entry;
            if (entry && !verified.current) return;
            if (message.event === 'open') {
                if (message.entry.type === 'directory') {
                    verified.current = false;
                    cancelSelection();
                    current.onDirectoryChanged(message.entry.id);
                }
                return;
            }
            if (!entry || entry.type === 'directory') {
                cancelSelection();
                return;
            }

            const reject = () => sendMessage({
                action: 'clearSelection', directoryId: current.directoryId, id: entry.id,
            });
            if (current.filter?.types && !current.filter.types.includes(entry.type)) {
                reject();
                return;
            }
            if (pending.current?.id === entry.id) return;
            cancelSelection();
            const controller = new AbortController();
            pending.current = { id: entry.id, controller };
            async function complete(file: ExplorerEntry) {
                try {
                    const accepted = await current.onSelectFile(file, controller.signal);
                    if (accepted || controller.signal.aborted) return;
                } catch (error) {
                    if (controller.signal.aborted) return;
                    console.error('File selection failed', error);
                }
                pending.current = null;
                reject();
            }
            void complete(entry);
        }

        window.addEventListener('message', handleMessage);

        return () => {
            window.removeEventListener('message', handleMessage);

            cancelSelection();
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

    useLayoutEffect(() => {
        if (
            !initializedRef.current ||
            directoryIdRef.current === props.directoryId
        ) {
            return;
        }

        verified.current = false;
        cancelSelection();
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