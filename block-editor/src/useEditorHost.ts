import { useEffect, useState } from 'react';
import type { EditorTheme, EditorEvent } from './protocol';
import { config } from './config';

const HOST_ORIGINS = config.HOST_ORIGINS;

export function getHostOrigin(): string | null {
    const origin = new URLSearchParams(window.location.search).get('hostOrigin');
    return origin && HOST_ORIGINS.includes(origin) ? origin : null;
}

// The host owns navigation: it opens the item here or, for newTab, in a new
// browser tab. Opening the tab from the host avoids the iframe's Shift state,
// which browsers would turn into a new window.
export function openLinkedItem(id: string, newTab: boolean): void {
    const origin = getHostOrigin();
    if (origin && window.parent !== window) {
        const event: EditorEvent = { event: 'openItem', id, newTab };
        window.parent.postMessage(event, origin);
    }
}

export interface EditorSession {
    id: string;
    accessToken: string;
    theme: EditorTheme;
}

export type SaveStatus =
    | 'saved'
    | 'dirty'
    | 'saving'
    | 'error'
    | 'conflict';

export interface AutosaveState {
    status: SaveStatus;
    lastSavedAt: number | null;
    hasUnsavedChanges: boolean;
}

export function useEditorHost(): EditorSession | null {
    const [session, setSession] = useState<EditorSession | null>(null);

    useEffect(() => {
        const hostOrigin = getHostOrigin();

        if (!hostOrigin) {
            console.error('[Editor] Invalid host origin');
            return;
        }

        const handleMessage = (event: MessageEvent) => {
            if (
                event.origin !== hostOrigin ||
                event.source !== window.parent
            ) {
                return;
            }

            const message = event.data;

            if (!message || typeof message !== 'object') {
                return;
            }

            switch (message.action) {
                case 'init':
                    if (
                        typeof message.id !== 'string' ||
                        !message.id ||
                        typeof message.accessToken !== 'string' ||
                        !message.accessToken ||
                        (message.theme !== 'light' &&
                            message.theme !== 'dark')
                    ) {
                        return;
                    }

                    setSession({
                        id: message.id,
                        accessToken: message.accessToken,
                        theme: message.theme,
                    });
                    break;

                case 'updateAccessToken':
                    if (
                        typeof message.accessToken !== 'string' ||
                        !message.accessToken
                    ) {
                        return;
                    }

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
            }
        };

        window.addEventListener('message', handleMessage);

        const readyEvent: EditorEvent = {
            event: 'ready',
        };

        window.parent.postMessage(readyEvent, hostOrigin);

        return () => {
            window.removeEventListener('message', handleMessage);
        };
    }, []);

    return session;
}
