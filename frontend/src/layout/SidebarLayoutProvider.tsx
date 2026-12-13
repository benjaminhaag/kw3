import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { SidebarLayoutContext } from './context';
import { computeLayout, type SidebarPreference } from './sidebarLayout';

function useViewportWidth(): number {
    const [width, setWidth] = useState(() => window.innerWidth);
    useEffect(() => {
        const onResize = () => setWidth(window.innerWidth);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    return width;
}

/**
 * Lays out the registered sidebars together. The overlay state is temporary:
 * it is never written to the sidebars' stored preferences.
 */
export function SidebarLayoutProvider({ children }: { children: ReactNode }) {
    const viewport = useViewportWidth();
    const [sidebars, setSidebars] = useState<SidebarPreference[]>([]);
    const [overlay, setOverlay] = useState<string | null>(null);

    const register = useCallback((preference: SidebarPreference) => {
        setSidebars(current => {
            const index = current.findIndex(item => item.id === preference.id);
            const previous = current[index];
            if (previous && previous.open === preference.open && previous.width === preference.width &&
                previous.side === preference.side) return current;
            const next = current.filter(item => item.id !== preference.id);
            next.push(preference);
            // Left before right: a stable order keeps the layout deterministic.
            return next.sort((a, b) => a.side.localeCompare(b.side) || a.id.localeCompare(b.id));
        });
    }, []);
    const unregister = useCallback((id: string) => {
        setSidebars(current => current.filter(item => item.id !== id));
        setOverlay(current => current === id ? null : current);
    }, []);

    const layout = useMemo(() => computeLayout(viewport, sidebars), [viewport, sidebars]);
    // Back to docked: overlays close, the stored layout applies again
    // (adjusted while rendering, as React recommends for derived state).
    const [mode, setMode] = useState(layout.mode);
    if (mode !== layout.mode) {
        setMode(layout.mode);
        if (layout.mode === 'docked') setOverlay(null);
    }

    const value = useMemo(() => ({
        layout, overlay: layout.mode === 'overlay' ? overlay : null, setOverlay, register, unregister,
    }), [layout, overlay, register, unregister]);
    return <SidebarLayoutContext value={value}>{children}</SidebarLayoutContext>;
}
