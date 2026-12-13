// Bounds of the outline sidebar's stored width: the host's sidebar sizes
// (frontend/src/layout/sidebarLayout.ts). The layout itself (docked, rail,
// overlay and effective widths) is the host's decision (README "Editor
// sidebars"); without a host the outline is docked or a rail by preference.

export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 560;
export const SIDEBAR_DEFAULT_WIDTH = 280;

export function clampWidth(width: number): number {
    return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}
