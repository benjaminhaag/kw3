import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLeaveGuard } from '@/navigation/leaveGuards';
import { authEvents, keycloak } from '@/auth';
import { useTheme } from '@/theme/ThemeContext';
import { SidebarLayoutContext } from '@/layout/context';
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@/layout/sidebarLayout';
import type { EditorAction, EditorEvent, EditorSidebarLayoutAction, EditorSidebarPreference } from './protocol';

const ITEM_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The editor's sidebar in the host's layout: generic, whatever the editor shows in it. */
export const EDITOR_SIDEBAR_ID = 'editor-sidebar-left';

/** A complete, valid sidebar declaration, null for "none", undefined if invalid. */
function parseSidebar(value: unknown): EditorSidebarPreference | null | undefined {
    if (value === null) return null;
    if (!value || typeof value !== 'object') return undefined;
    const { side, open, width } = value as Record<string, unknown>;
    if (side !== 'left' || typeof open !== 'boolean' || typeof width !== 'number' || !Number.isFinite(width) ||
        width < SIDEBAR_MIN_WIDTH || width > SIDEBAR_MAX_WIDTH) return undefined;
    return { side, open, width };
}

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

    // The editor's sidebar (README "Editor sidebars"): the editor declares it,
    // the host lays it out with its own sidebars and sends the result. Layout
    // only; the host never sees what the sidebar shows.
    const layout = useContext(SidebarLayoutContext);
    const [editorSidebar, setEditorSidebar] = useState<EditorSidebarPreference | null>(null);
    const layoutRef = useRef(layout);
    useLayoutEffect(() => {
        layoutRef.current = layout;
    });
    const register = layout?.register;
    const unregister = layout?.unregister;
    useLayoutEffect(() => {
        if (!register || !editorSidebar) return;
        register({ id: EDITOR_SIDEBAR_ID, side: editorSidebar.side, open: editorSidebar.open, width: editorSidebar.width });
    }, [register, editorSidebar]);
    const declared = editorSidebar !== null;
    useLayoutEffect(() => {
        if (!unregister || !declared) return;
        return () => unregister(EDITOR_SIDEBAR_ID);
    }, [unregister, declared]);

    const sidebarLayout = useMemo((): EditorSidebarLayoutAction | null => {
        if (!layout || !editorSidebar || layout.layout.widths[EDITOR_SIDEBAR_ID] === undefined) return null;
        const mode = layout.layout.mode;
        return {
            action: 'sidebarLayout',
            presentation: mode === 'overlay'
                ? layout.overlay === EDITOR_SIDEBAR_ID ? 'overlay' : 'rail'
                : editorSidebar.open ? 'docked' : 'rail',
            mode,
            width: layout.layout.widths[EDITOR_SIDEBAR_ID],
            maxWidth: layout.layout.maxWidths[EDITOR_SIDEBAR_ID] ?? layout.layout.widths[EDITOR_SIDEBAR_ID],
        };
    }, [layout, editorSidebar]);
    // Only changes are sent: no redundant messages, nothing to answer.
    const sentLayout = useRef<string | null>(null);
    useLayoutEffect(() => {
        if (!sidebarLayout || !initializedRef.current) return;
        const serialized = JSON.stringify(sidebarLayout);
        if (serialized === sentLayout.current) return;
        sentLayout.current = serialized;
        iframeRef.current?.contentWindow?.postMessage(sidebarLayout, origin);
    }, [sidebarLayout, origin]);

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

            if (message?.event === 'sidebar') {
                const sidebar = parseSidebar(message.sidebar);
                if (!initializedRef.current || sidebar === undefined) return;
                setEditorSidebar(current => current && sidebar && current.open === sidebar.open &&
                    current.width === sidebar.width ? current : sidebar);
                return;
            }

            if (message?.event === 'sidebarOverlay') {
                const context = layoutRef.current;
                if (!initializedRef.current || typeof message.open !== 'boolean' || !context) return;
                if (message.open) {
                    // Opens as the overlay in overlay mode, or when opening needs it.
                    if (context.layout.mode === 'overlay') context.setOverlay(EDITOR_SIDEBAR_ID);
                    else context.openSidebar(EDITOR_SIDEBAR_ID);
                } else if (context.overlay === EDITOR_SIDEBAR_ID) {
                    context.setOverlay(null);
                }
                return;
            }

            if (message?.event !== 'ready') {
                return;
            }

            // A new editor session (first load or reload): its sidebar is declared anew.
            setEditorSidebar(null);
            sentLayout.current = null;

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

    // The content guard is one of the application's leave guards. It runs
    // after the metadata guard and keeps the existing dialog and the
    // prepareLeave/saveAndLeave protocol with the editor.
    const guardChangesRef = useRef(guardChanges);
    useLayoutEffect(() => {
        guardChangesRef.current = guardChanges;
    });
    const [leave, setLeave] = useState<{ resolve: (proceed: boolean) => void } | null>(null);
    const [leaveStatus, setLeaveStatus] = useState('checking');
    const leaveRef = useRef(leave);
    useLayoutEffect(() => {
        leaveRef.current = leave;
    });
    useLayoutEffect(() => () => leaveRef.current?.resolve(false), []);
    useLeaveGuard(useMemo(() => ({
        order: 100,
        shouldBlock: () => guardChangesRef.current,
        confirm: () => new Promise<boolean>(resolve => {
            setLeaveStatus('checking');
            setLeave({ resolve });
        }),
    }), []));
    const finishLeave = useCallback((proceed: boolean) => {
        const current = leaveRef.current;
        if (!current) return;
        leaveRef.current = null;
        setLeave(null);
        current.resolve(proceed);
    }, []);

    const requestId = useRef<string | null>(null);
    const timeout = useRef<number | undefined>(undefined);

    const sendLeave = useCallback((action: 'prepareLeave' | 'cancelLeave' | 'saveAndLeave') => {
        iframeRef.current?.contentWindow?.postMessage({
            action, requestId: requestId.current,
        }, origin);
    }, [origin]);

    useLayoutEffect(() => {
        if (!leave) return;
        const id = crypto.randomUUID();
        requestId.current = id;
        const receive = (event: MessageEvent) => {
            if (event.origin !== origin || event.source !== iframeRef.current?.contentWindow ||
                event.data?.event !== 'leaveStatus' || event.data.requestId !== id) return;
            window.clearTimeout(timeout.current);
            if (event.data.status === 'saved') {
                finishLeave(true);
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
    }, [leave, origin, sendLeave, finishLeave]);

    return (
        <div className="relative h-full">
        {leave && (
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
                            finishLeave(false);
                        }}>Cancel</button>
                        {leaveStatus !== 'checking' && (
                            <button type="button" onClick={() => finishLeave(true)}>Discard changes</button>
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
