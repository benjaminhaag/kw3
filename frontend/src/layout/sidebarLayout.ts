// Generic layout of the host's side panels (README "Sidebars"). Pure: no runtime imports.

export const RAIL_WIDTH = 40;
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 560;
export const SIDEBAR_DEFAULT_WIDTH = 280;
/** The central content keeps at least this width while sidebars are docked. */
export const MIN_CONTENT_WIDTH = 320;
/** Space an overlay leaves free so the page behind it stays recognizable. */
const OVERLAY_MARGIN = 48;

export type Side = 'left' | 'right';

export interface SidebarPreference {
    id: string;
    side: Side;
    /** Stored preference (docked layout). */
    open: boolean;
    /** Stored preferred width. */
    width: number;
}

export interface SidebarLayout {
    /** `overlay` when the docked sidebars at minimum width would leave too little content width. */
    mode: 'docked' | 'overlay';
    /** Rendered width of each sidebar while open (docked or overlay). */
    widths: Record<string, number>;
    /** Largest width a docked sidebar may be resized to now. */
    maxWidths: Record<string, number>;
}

export function clampWidth(width: number): number {
    return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

/**
 * Docked: every open sidebar gets its preferred width while the content keeps
 * MIN_CONTENT_WIDTH; if that does not fit, the open sidebars shrink evenly
 * (never below the minimum). If even the minimum does not fit, all sidebars
 * become rails with overlays. Preferences are never changed here.
 */
export function computeLayout(viewport: number, sidebars: readonly SidebarPreference[]): SidebarLayout {
    const open = sidebars.filter(sidebar => sidebar.open);
    const rails = (sidebars.length - open.length) * RAIL_WIDTH;
    const required = MIN_CONTENT_WIDTH + rails + open.length * SIDEBAR_MIN_WIDTH;
    if (viewport < required) {
        const overlay = Math.max(0, Math.min(SIDEBAR_MAX_WIDTH, viewport - OVERLAY_MARGIN));
        const widths = Object.fromEntries(sidebars.map(sidebar => [sidebar.id, Math.min(clampWidth(sidebar.width), overlay)]));
        return { mode: 'overlay', widths, maxWidths: widths };
    }

    const available = viewport - MIN_CONTENT_WIDTH - rails;
    const widths: Record<string, number> = {};
    // Water-filling: small preferences are kept, the rest share the remaining space.
    let remaining = available;
    const pending = [...open].sort((a, b) => clampWidth(a.width) - clampWidth(b.width));
    while (pending.length) {
        const share = remaining / pending.length;
        const sidebar = pending.shift()!;
        const width = Math.max(SIDEBAR_MIN_WIDTH, Math.floor(Math.min(clampWidth(sidebar.width), share)));
        widths[sidebar.id] = width;
        remaining -= width;
    }
    const total = Object.values(widths).reduce((sum, width) => sum + width, 0);
    const maxWidths = Object.fromEntries(open.map(sidebar => [
        sidebar.id,
        Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, available - (total - widths[sidebar.id]))),
    ]));
    for (const sidebar of sidebars) widths[sidebar.id] ??= Math.min(clampWidth(sidebar.width), SIDEBAR_MAX_WIDTH);
    return { mode: 'docked', widths, maxWidths };
}

/**
 * Whether opening a sidebar needs overlays: the layout with it open does not
 * fit docked. The sidebar then opens as the overlay rather than as a rail.
 */
export function opensAsOverlay(viewport: number, sidebars: readonly SidebarPreference[], id: string): boolean {
    if (!sidebars.some(sidebar => sidebar.id === id)) return false;
    return computeLayout(viewport, sidebars.map(sidebar => sidebar.id === id ? { ...sidebar, open: true } : sidebar))
        .mode === 'overlay';
}
