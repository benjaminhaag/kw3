import { useLayoutEffect, useRef, useState } from 'react';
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
    }, [id, origin]);

    return (
        <iframe
            ref={iframeRef}
            src={iframeUrl}
            title="Document editor"
            className="block h-full w-full border-0 bg-background"
            style={{
                colorScheme: resolvedTheme,
            }}
        />
    );
}