import { useEffect, useState } from 'react';
import type { EditorTheme, EditorEvent } from './protocol';
import { config } from './config';

const HOST_ORIGINS = config.HOST_ORIGINS;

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
        const hostOrigin = new URLSearchParams(
            window.location.search
        ).get('hostOrigin');

        if (!hostOrigin || !HOST_ORIGINS.includes(hostOrigin)) {
            console.log(HOST_ORIGINS);
            console.log(hostOrigin);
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