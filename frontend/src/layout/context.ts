import { createContext, useContext, useLayoutEffect } from 'react';
import type { SidebarLayout, SidebarPreference } from './sidebarLayout';

export interface SidebarLayoutValue {
    layout: SidebarLayout;
    /** The sidebar shown as an overlay (overlay mode only). At most one. */
    overlay: string | null;
    setOverlay: (id: string | null) => void;
    register: (preference: SidebarPreference) => void;
    unregister: (id: string) => void;
}

export const SidebarLayoutContext = createContext<SidebarLayoutValue | null>(null);

export type SidebarPresentation = 'docked' | 'rail' | 'overlay';

/**
 * Registers a sidebar with the layout and returns how to render it. `open` and
 * `close` change the stored preference when docked and only the temporary
 * overlay otherwise.
 */
export function useSidebarLayout(preference: SidebarPreference & { setOpen: (open: boolean) => void }) {
    const context = useContext(SidebarLayoutContext);
    if (!context) throw new Error('useSidebarLayout outside SidebarLayoutProvider');
    const { id, side, open, width, setOpen } = preference;
    const { register, unregister } = context;
    useLayoutEffect(() => register({ id, side, open, width }), [register, id, side, open, width]);
    useLayoutEffect(() => () => unregister(id), [unregister, id]);

    const overlayMode = context.layout.mode === 'overlay';
    const presentation: SidebarPresentation = overlayMode
        ? context.overlay === id ? 'overlay' : 'rail'
        : open ? 'docked' : 'rail';
    return {
        presentation,
        overlayMode,
        width: context.layout.widths[id] ?? width,
        maxWidth: context.layout.maxWidths[id] ?? width,
        open: () => overlayMode ? context.setOverlay(id) : setOpen(true),
        close: () => overlayMode ? context.setOverlay(null) : setOpen(false),
    };
}
