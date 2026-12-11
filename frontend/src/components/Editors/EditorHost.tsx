import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router';
import { authEvents, keycloak } from '@/auth';
import { useTheme } from '@/theme/ThemeContext';
import type { EditorAction, EditorEvent } from './protocol';

const ITEM_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

interface EditorHostProps {
    id: string;
    url: string;
    guardChanges: boolean;
}

export function EditorHost({ id, url, guardChanges }: EditorHostProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const navigate = useNavigate();

    const { resolvedTheme } = useTheme();
    const themeRef = useRef(resolvedTheme);

    const initializedRef = useRef(false);

    const [iframeUrl] = useState(() => {
        const initialUrl = new URL(url);

        initialUrl.searchParams.set(
            'theme',
            resolvedTheme,
        );

        initialUrl.searchParams.set(
            'hostOrigin',
            window.location.origin
        );

        return initialUrl.toString();
    });

    const origin = new URL(iframeUrl).origin;

    useLayoutEffect(() => {
        themeRef.current = resolvedTheme;

        if (!initializedRef.current) {
            return;
        }

        const message: EditorAction = {
            action: 'updateTheme',
            theme: resolvedTheme,
        };

        iframeRef.current?.contentWindow?.postMessage(
            message,
            origin,
        );
    }, [resolvedTheme, origin]);

    useLayoutEffect(() => {
        const handleMessage = (event: MessageEvent): void => {
            if (
                event.origin !== origin ||
                event.source !== iframeRef.current?.contentWindow
            ) {
                return;
            }

            const message: EditorEvent | undefined = event.data;

            if (message?.event === 'openItem') {
                if (!initializedRef.current || typeof message.id !== 'string' ||
                    !ITEM_ID.test(message.id)) {
                    return;
                }

                const path = `/editor/${message.id.toLowerCase()}`;

                if (message.newTab === true) {
                    // The click in the iframe also activates this window, so
                    // the tab opens without the iframe's modifier keys.
                    window.open(path, '_blank', 'noopener');
                } else if (message.id.toLowerCase() !== id.toLowerCase()) {
                    void navigate(path);
                }
                return;
            }

            if (message?.event !== 'ready') {
                return;
            }

            const accessToken = keycloak.token;

            if (!accessToken) {
                console.error('[EditorHost] Missing access token');
                return;
            }

            const response: EditorAction = {
                action: 'init',
                id,
                accessToken,
                theme: themeRef.current,
            };

            iframeRef.current?.contentWindow?.postMessage(
                response,
                origin,
            );

            initializedRef.current = true;
        };

        const handleTokenRefresh = (): void => {
            const accessToken = keycloak.token;

            if (!initializedRef.current || !accessToken) {
                return;
            }

            const message: EditorAction = {
                action: 'updateAccessToken',
                accessToken,
            };

            iframeRef.current?.contentWindow?.postMessage(
                message,
                origin,
            );
        };

        window.addEventListener('message', handleMessage);

        authEvents.addEventListener(
            'tokenRefreshed',
            handleTokenRefresh,
        );

        return () => {
            window.removeEventListener(
                'message',
                handleMessage,
            );

            authEvents.removeEventListener(
                'tokenRefreshed',
                handleTokenRefresh,
            );

            initializedRef.current = false;
        };
    }, [id, origin, navigate]);

    const blocker = useBlocker(guardChanges);
    const [leaveStatus, setLeaveStatus] = useState('checking');
    const requestId = useRef<string | null>(null);
    const timeout = useRef<number | undefined>(undefined);

    const sendLeave = useCallback((action: 'prepareLeave' | 'cancelLeave' | 'saveAndLeave') => {
        iframeRef.current?.contentWindow?.postMessage({
            action, requestId: requestId.current,
        }, origin);
    }, [origin]);

    useLayoutEffect(() => {
        if (blocker.state !== 'blocked') return;
        const id = crypto.randomUUID();
        requestId.current = id;
        setLeaveStatus('checking');
        const receive = (event: MessageEvent) => {
            if (event.origin !== origin || event.source !== iframeRef.current?.contentWindow ||
                event.data?.event !== 'leaveStatus' || event.data.requestId !== id) return;
            window.clearTimeout(timeout.current);
            if (event.data.status === 'saved') {
                blocker.proceed();
            } else {
                setLeaveStatus(event.data.status);
            }
        };
        window.addEventListener('message', receive);
        sendLeave('prepareLeave');
        timeout.current = window.setTimeout(() => setLeaveStatus('unavailable'), 3000);
        return () => {
            window.removeEventListener('message', receive);
            window.clearTimeout(timeout.current);
            requestId.current = null;
        };
    }, [blocker, origin, sendLeave]);

    return (
        <div className="relative h-full">
        {blocker.state === 'blocked' && (
            <div className="absolute inset-0 z-10 grid place-items-center bg-background/80">
                <div role="dialog" aria-label="Leave document" className="space-y-3 rounded border bg-background p-4">
                    <p>{leaveStatus === 'checking' ? 'Checking for unsaved changes?' :
                        leaveStatus === 'unavailable' ? 'The editor could not confirm that your changes are saved.' :
                        leaveStatus === 'saving' ? 'Waiting for the document to save?' :
                        leaveStatus === 'error' || leaveStatus === 'conflict' ? 'The document could not be saved.' :
                        'This document has unsaved changes.'}</p>
                    <div className="flex gap-4">
                        <button type="button" onClick={() => {
                            sendLeave('cancelLeave');
                            blocker.reset();
                        }}>Cancel</button>
                        {leaveStatus !== 'checking' && (
                            <button type="button" onClick={() => blocker.proceed()}>Discard changes</button>
                        )}
                        <button type="button" disabled={!['dirty', 'paused', 'error'].includes(leaveStatus)} onClick={() => {
                            setLeaveStatus('saving');
                            sendLeave('saveAndLeave');
                            timeout.current = window.setTimeout(() => setLeaveStatus('unavailable'), 35000);
                        }}>Save and leave</button>
                    </div>
                </div>
            </div>
        )}
        <iframe
            ref={iframeRef}
            src={iframeUrl}
            title="Document editor"
            className="block h-full w-full border-0 bg-background"
            style={{
                colorScheme: resolvedTheme,
            }}
        />
        </div>
    );
}
