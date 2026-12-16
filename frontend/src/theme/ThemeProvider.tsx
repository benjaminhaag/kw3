import { useEffect, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ThemeContext } from './ThemeContext';
import type { Theme, ResolvedTheme } from './ThemeContext';

const STORAGE_KEY = 'kw3-theme';
const MEDIA_QUERY = '(prefers-color-scheme: dark)';

function getStoredTheme(): Theme {
    const stored = localStorage.getItem(STORAGE_KEY);

    if (
        stored === 'light' ||
        stored === 'dark' ||
        stored === 'system'
    ) {
        return stored;
    }

    return 'system';
}

function getSystemTheme(): ResolvedTheme {
    return window.matchMedia(MEDIA_QUERY).matches
        ? 'dark'
        : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
    const [theme, setTheme] = useState<Theme>(getStoredTheme);
    const [systemTheme, setSystemTheme] =
        useState<ResolvedTheme>(getSystemTheme);

    const resolvedTheme = theme === 'system'
        ? systemTheme
        : theme;

    useEffect(() => {
        const media = window.matchMedia(MEDIA_QUERY);

        const handleChange = (event: MediaQueryListEvent) => {
            setSystemTheme(event.matches ? 'dark' : 'light');
        };

        media.addEventListener('change', handleChange);

        return () => {
            media.removeEventListener('change', handleChange);
        };
    }, []);

    useLayoutEffect(() => {
        document.documentElement.classList.toggle(
            'dark',
            resolvedTheme === 'dark'
        );
        for (const icon of document.querySelectorAll<HTMLLinkElement>('link[data-kw3-icon]')) {
            icon.href = icon.href.replace(
                /(?:-light)?(\.(?:ico|svg))$/,
                resolvedTheme === 'light' ? '-light$1' : '$1',
            );
        }
    }, [resolvedTheme]);

    useEffect(() => {
        localStorage.setItem(STORAGE_KEY, theme);
    }, [theme]);

    return (
        <ThemeContext.Provider
            value={{
                theme,
                resolvedTheme,
                setTheme
            }}
        >
            {children}
        </ThemeContext.Provider>
    );
}
