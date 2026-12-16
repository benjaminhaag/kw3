import { useEffect, useRef, useState } from 'react';
import type { EditorTheme } from './protocol';
import { config } from './config';

const FILE_API_URL = config.FILE_API_URL.replace(/\/+$/, '');
const DIAGRAM_EDITOR_URL = new URL(config.DIAGRAM_EDITOR_URL, window.location.origin);
const DIAGRAM_EDITOR_ORIGIN = DIAGRAM_EDITOR_URL.origin;

interface DiagramEditorProps {
    id: string;
    accessToken: string;
    theme: EditorTheme;
}

export function DiagramEditor({
    id,
    accessToken,
    theme,
}: DiagramEditorProps) {

    const iframeRef = useRef<HTMLIFrameElement>(null);
    const documentSent = useRef(false);
    const accessTokenRef = useRef(accessToken);
    const themeRef = useRef(theme);
    const initialTheme = useRef(theme);
    const [saveNotice, setSaveNotice] = useState<'locked' | 'restored' | 'removed' | null>(null);
    const [frameVersion, setFrameVersion] = useState(0);

    useEffect(() => {
        accessTokenRef.current = accessToken;

        iframeRef.current?.contentWindow?.postMessage(
            JSON.stringify({
                action: 'updateAccessToken',
                accessToken,
            }),
            DIAGRAM_EDITOR_ORIGIN
        );
    }, [accessToken]);

    useEffect(() => {
        themeRef.current = theme;

        iframeRef.current?.contentWindow?.postMessage(
            JSON.stringify({
                action: 'updateTheme',
                theme,
            }),
            DIAGRAM_EDITOR_ORIGIN
        );
    }, [theme]);

    useEffect(() => {
        const hostOrigin = new URLSearchParams(window.location.search).get('hostOrigin');
        const handleMessage = async (event: MessageEvent) => {
            if (hostOrigin && config.HOST_ORIGINS.includes(hostOrigin) &&
                event.origin === hostOrigin && event.source === window.parent &&
                ['prepareLeave', 'saveAndLeave'].includes(event.data?.action)) {
                if (!documentSent.current) {
                    window.parent.postMessage({
                        event: 'leaveStatus',
                        requestId: event.data.requestId,
                        status: 'saved',
                    }, hostOrigin);
                    return;
                }
                iframeRef.current?.contentWindow?.postMessage(JSON.stringify({
                    action: event.data.action === 'prepareLeave' ? 'kw3-prepare-leave' : 'kw3-save-and-leave',
                    requestId: event.data.requestId,
                }), DIAGRAM_EDITOR_ORIGIN);
                return;
            }
            if (
                event.origin !== DIAGRAM_EDITOR_ORIGIN ||
                event.source !== iframeRef.current?.contentWindow
            ) {
                return;
            }

            let message;
            try { message = JSON.parse(event.data); } catch { return; }
            if (!message || typeof message !== 'object') return;

            if (message.event === 'kw3-write-locked') { setSaveNotice('locked'); return; }
            if (message.event === 'kw3-write-saved') { setSaveNotice(null); return; }
            if (message.event === 'kw3-document-restored') { setSaveNotice('restored'); return; }
            if (message.event === 'kw3-document-removed') { setSaveNotice('removed'); return; }
            if (message.event === 'kw3-leave-status') {
                if (hostOrigin && config.HOST_ORIGINS.includes(hostOrigin)) {
                    window.parent.postMessage({
                        event: 'leaveStatus',
                        requestId: message.requestId,
                        status: message.status,
                    }, hostOrigin);
                }
                return;
            }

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
                    DIAGRAM_EDITOR_ORIGIN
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
                        if (res.status === 404) setSaveNotice('removed');
                        throw new Error(`HTTP ${res.status}`);
                    }

                    const header = res.headers.get('X-File-Descriptor');

                    if (!header) {
                        throw new Error('Missing file descriptor');
                    }

                    const descriptor = JSON.parse(
                        decodeURIComponent(header)
                    );

                    if (descriptor.id !== id || descriptor.type !== 'diagram') {
                        throw new Error('Invalid diagram descriptor');
                    }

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

                    documentSent.current = true;
                    (event.source as Window).postMessage(
                        JSON.stringify(response),
                        DIAGRAM_EDITOR_ORIGIN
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

    const diagramEditorUrl = new URL(DIAGRAM_EDITOR_URL);

    diagramEditorUrl.searchParams.set('embed', '1');
    diagramEditorUrl.searchParams.set('proto', 'json');
    diagramEditorUrl.searchParams.set('spin', '1');
    diagramEditorUrl.searchParams.set('configure', '1');
    diagramEditorUrl.searchParams.set('ui', 'sketch');
    diagramEditorUrl.searchParams.set('dark', initialTheme.current === 'dark' ? '1' : '0');
    diagramEditorUrl.searchParams.set('noSaveBtn', '1');
    diagramEditorUrl.searchParams.set('noExitBtn', '1');
    diagramEditorUrl.searchParams.set('saveAndExit', '0');

    return <div className="diagram-editor">
        {saveNotice && <div role="status" className="diagram-editor-status">
            {saveNotice === 'locked' && 'Saving is temporarily blocked. Changes are unsaved and will be retried.'}
            {saveNotice === 'removed' && 'This document was removed. Return to the Explorer.'}
            {saveNotice === 'restored' && <>
                This document was restored.
                <button type="button" onClick={() => {
                    if (window.confirm('Reopen and discard unsaved changes in this tab?')) {
                        documentSent.current = false;
                        initialTheme.current = theme;
                        setSaveNotice(null);
                        setFrameVersion(previous => previous + 1);
                    }
                }}>Reopen document from server</button>
            </>}
        </div>}
        <iframe
            key={frameVersion}
            title="kw3 Diagram Editor"
            ref={iframeRef}
            src={diagramEditorUrl.toString()}
        />
    </div>;
}
