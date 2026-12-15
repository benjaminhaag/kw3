import {
    useCallback,
    useLayoutEffect,
    useRef,
} from 'react';
import { exportItem, FileApiError } from './fileApi';
import { isItemUrl, parseItemUrl } from './itemUrl';
import type { EditorTheme } from './protocol';

const ERROR_IMAGE = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80"><rect width="320" height="80" fill="#eee"/><text x="160" y="45" text-anchor="middle" fill="#333">Item unavailable</text></svg>',
);

function wait(
    ms: number,
    signal: AbortSignal,
): Promise<void> {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();

        const timer = window.setTimeout(() => {
            signal.removeEventListener('abort', abort);
            resolve();
        }, ms);

        function abort(): void {
            window.clearTimeout(timer);
            reject(signal.reason);
        }

        signal.addEventListener('abort', abort, {
            once: true,
        });
    });
}

function createSession() {
    let tail = Promise.resolve();

    return {
        controller: new AbortController(),
        cache: new Map<string, Promise<string>>(),
        urls: new Set<string>(),
        enqueue(task: () => Promise<string>): Promise<string> {
            const result = tail.then(task);
            tail = result.then(
                () => undefined,
                () => undefined,
            );
            return result;
        },
    };
}

export function useItemResolver(
    accessToken: string,
    theme: EditorTheme,
) {
    const settings = useRef({
        accessToken,
        theme,
    });

    const sessionRef = useRef<
        ReturnType<typeof createSession> | null
    >(null);

    useLayoutEffect(() => {
        settings.current = {
            accessToken,
            theme,
        };
    }, [accessToken, theme]);

    useLayoutEffect(() => {
        return () => {
            const session = sessionRef.current;

            sessionRef.current = null;

            if (!session) {
                return;
            }

            session.controller.abort();

            for (const url of session.urls) {
                URL.revokeObjectURL(url);
            }

            session.cache.clear();
            session.urls.clear();
        };
    }, []);

    return useCallback(async (url: string): Promise<string> => {
        if (!isItemUrl(url)) {
            return url;
        }

        const id = parseItemUrl(url);

        if (!id) {
            return ERROR_IMAGE;
        }

        const currentTheme = settings.current.theme;
        const session = sessionRef.current ??= createSession();
        const key = `${id}:${currentTheme}`;

        const cached = session.cache.get(key);

        if (cached) {
            return cached;
        }

        const signal = session.controller.signal;

        const task = session.enqueue(async () => {
            let delay = 500;

            for (let attempt = 0; ; attempt++) {
                signal.throwIfAborted();

                try {
                    const blob = await exportItem(
                        id,
                        'svg',
                        currentTheme,
                        settings.current.accessToken,
                        signal,
                    );

                    signal.throwIfAborted();

                    const objectUrl = URL.createObjectURL(blob);

                    session.urls.add(objectUrl);

                    return objectUrl;
                } catch (error) {
                    if (
                        !(error instanceof FileApiError) ||
                        error.status !== 503 ||
                        attempt >= 5
                    ) {
                        throw error;
                    }

                    await wait(
                        Math.min(
                            2_147_483_647,
                            Math.max(
                                delay + Math.random() * 250,
                                error.retryAfter ?? 0,
                            ),
                        ),
                        signal,
                    );

                    delay = Math.min(delay * 2, 5_000);
                }
            }
        }).catch(error => {
            session.cache.delete(key);

            if (!signal.aborted) {
                console.error(
                    '[ItemResolver] Export failed',
                    error,
                );
            }

            return ERROR_IMAGE;
        });

        session.cache.set(key, task);

        return task;
    }, []);
}