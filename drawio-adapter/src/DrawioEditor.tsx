import { useEffect, useRef } from 'react';
import type { EditorTheme } from './protocol';
import { config } from './config';

const FILE_API_URL = config.FILE_API_URL.replace(/\/+$/, '');
const DRAWIO_URL = new URL(config.DRAWIO_URL, window.location.origin);
const DRAWIO_ORIGIN = DRAWIO_URL.origin;

interface DrawioEditorProps {
    id: string;
    accessToken: string;
    theme: EditorTheme;
}

export function DrawioEditor({
    id,
    accessToken,
    theme,
}: DrawioEditorProps) {

    const iframeRef = useRef<HTMLIFrameElement>(null);
    const accessTokenRef = useRef(accessToken);
    const themeRef = useRef(theme);

    useEffect(() => {
        accessTokenRef.current = accessToken;

        iframeRef.current?.contentWindow?.postMessage(
            JSON.stringify({
                action: 'updateAccessToken',
                accessToken,
            }),
            DRAWIO_ORIGIN
        );
    }, [accessToken]);

    useEffect(() => {
        themeRef.current = theme;

        iframeRef.current?.contentWindow?.postMessage(
            JSON.stringify({
                action: 'updateTheme',
                theme,
            }),
            DRAWIO_ORIGIN
        );
    }, [theme]);

    useEffect(() => {
        const handleMessage = async (event: MessageEvent) => {
            if (
                event.origin !== DRAWIO_ORIGIN ||
                event.source !== iframeRef.current?.contentWindow
            ) {
                return;
            }

            const message = JSON.parse(event.data);

            if (message.event === 'configure') {
                const response = {
                    action: 'configure',
                    config: {
                        override: true,
                        defaultVertexStyle: {
                            fillColor: '#dae8fc',
                            strokeColor: '#6c8ebf',
                            rounded: '1',
                        },
                    },
                };

                (event.source as Window).postMessage(
                    JSON.stringify(response),
                    DRAWIO_ORIGIN
                );
            }
            else if (message.event === 'init') {
                try {
                    const accessToken = accessTokenRef.current;

                    if (!accessToken) {
                        throw new Error('Missing access token');
                    }

                    const res = await fetch(
                        `${FILE_API_URL}/files/${id}/content`,
                        {
                            headers: {
                                Authorization: `Bearer ${accessToken}`,
                            },
                        }
                    );

                    if (!res.ok) {
                        throw new Error(`HTTP ${res.status}`);
                    }

                    const header = res.headers.get('X-File-Descriptor');

                    if (!header) {
                        throw new Error('Missing file descriptor');
                    }

                    const descriptor = JSON.parse(
                        decodeURIComponent(header)
                    );

                    const xml = await res.text();

                    const response = {
                        action: 'load',
                        xml,
                        fileApiDescriptor: descriptor,
                        accessToken: accessTokenRef.current,
                        dark: themeRef.current === 'dark',
                        autosave: false,
                        diffSync: false,
                    };

                    (event.source as Window).postMessage(
                        JSON.stringify(response),
                        DRAWIO_ORIGIN
                    );
                }
                catch (error) {
                    console.error('Failed to load file', error);
                }
            }
            else {
                console.error(`Unknown event: ${message.event}`);
                console.log(message);
            }
        };

        window.addEventListener('message', handleMessage);

        return () => {
            window.removeEventListener('message', handleMessage);
        };
    }, [id]);

    const drawioUrl = new URL(DRAWIO_URL);

    drawioUrl.searchParams.set('embed', '1');
    drawioUrl.searchParams.set('proto', 'json');
    drawioUrl.searchParams.set('spin', '1');
    drawioUrl.searchParams.set('configure', '1');
    drawioUrl.searchParams.set('ui', 'sketch');
    drawioUrl.searchParams.set('noSaveBtn', '1');
    drawioUrl.searchParams.set('noExitBtn', '1');
    drawioUrl.searchParams.set('saveAndExit', '0');

    return (
        <iframe
            className='block h-full w-full border-0'
            ref={iframeRef}
            src={drawioUrl.toString()}
        />
    );
}