import { useEffect, useRef } from 'react';
import { authEvents, keycloak } from '@/auth';
import { useTheme } from '@/theme/ThemeContext';
import type { EditorAction } from './protocol';

interface EditorHostProps {
    id: string;
    url: string;
}

export function EditorHost({ id, url }: EditorHostProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const { resolvedTheme } = useTheme();
    const themeRef = useRef(resolvedTheme);

    const origin = new URL(url).origin;

    useEffect(() => {
        themeRef.current = resolvedTheme;

        const message: EditorAction = {
            action: 'updateTheme',
            theme: resolvedTheme,
        };

        iframeRef.current?.contentWindow?.postMessage(
            message,
            origin
        );
    }, [resolvedTheme, origin]);

    useEffect(() => {
        const handleMessage = (event: MessageEvent) => {
            if (
                event.origin !== origin ||
                event.source !== iframeRef.current?.contentWindow
            ) {
                return;
            }

            const message = event.data;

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
                origin
            );
        };

        const handleTokenRefresh = () => {
            const accessToken = keycloak.token;

            if (!accessToken) {
                return;
            }

            const message: EditorAction = {
                action: 'updateAccessToken',
                accessToken,
            };

            iframeRef.current?.contentWindow?.postMessage(
                message,
                origin
            );
        };

        window.addEventListener('message', handleMessage);
        authEvents.addEventListener(
            'tokenRefreshed',
            handleTokenRefresh
        );

        return () => {
            window.removeEventListener('message', handleMessage);
            authEvents.removeEventListener(
                'tokenRefreshed',
                handleTokenRefresh
            );
        };
    }, [id, origin]);

    return (
        <iframe
            ref={iframeRef}
            src={url}
            title="Document editor"
            className="block h-full w-full border-0"
        />
    );
}