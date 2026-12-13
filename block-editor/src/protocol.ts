export type EditorTheme = 'light' | 'dark';

export interface EditorInitAction {
    action: 'init';
    id: string;
    accessToken: string;
    theme: EditorTheme;
}

export interface EditorUpdateAccessTokenAction {
    action: 'updateAccessToken';
    accessToken: string;
}

export interface EditorUpdateThemeAction {
    action: 'updateTheme';
    theme: EditorTheme;
}

// Editor sidebars (README "Editor sidebars"): layout only, never document data.
// The host computes the layout of a declared editor sidebar together with its
// own sidebars and sends the result whenever it changes.
export interface EditorSidebarLayoutAction {
    action: 'sidebarLayout';
    /** How the editor renders its sidebar now. */
    presentation: 'docked' | 'rail' | 'overlay';
    /** The host's layout mode: in `overlay` mode, opening means an overlay. */
    mode: 'docked' | 'overlay';
    /** Width while docked or as overlay, in px. */
    width: number;
    /** Largest width the docked sidebar may be resized to now, in px. */
    maxWidth: number;
}

export type EditorAction =
    | EditorInitAction
    | EditorUpdateAccessTokenAction
    | EditorUpdateThemeAction
    | EditorSidebarLayoutAction;

export interface EditorReadyEvent {
    event: 'ready';
}

export interface EditorOpenItemEvent {
    event: 'openItem';
    id: string;
    newTab: boolean;
}

/** The editor's stored sidebar preferences (it owns and persists them). */
export interface EditorSidebarPreference {
    side: 'left';
    open: boolean;
    /** Preferred width in px, within the sidebar bounds (220–560). */
    width: number;
}

// Declares the editor's sidebar, or that it has none (null). Sent after init
// and whenever the stored preferences change.
export interface EditorSidebarEvent {
    event: 'sidebar';
    sidebar: EditorSidebarPreference | null;
}

// Asks the host to open or close the sidebar's overlay (the user clicked the
// rail, or closed the overlay). The host decides; the answer is sidebarLayout.
export interface EditorSidebarOverlayEvent {
    event: 'sidebarOverlay';
    open: boolean;
}

export type EditorEvent =
    | EditorReadyEvent
    | EditorOpenItemEvent
    | EditorSidebarEvent
    | EditorSidebarOverlayEvent;
