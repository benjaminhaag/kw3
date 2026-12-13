import { useSyncExternalStore } from 'react';
import type { EditorEvent, EditorSidebarLayoutAction, EditorSidebarPreference } from './protocol';
import { getHostOrigin } from './useEditorHost';
import { SIDEBAR_MAX_WIDTH } from './outline/outlineLayout';

// The editor's side of the sidebar layout contract (README "Editor sidebars"):
// the editor declares its sidebar and its stored preferences, the host lays it
// out with its own sidebars and answers with the effective layout. Layout only:
// nothing about the document is sent. Without a host (opened directly, test
// fixtures) every function is a no-op and the editor lays itself out.

export type HostSidebarLayout = Omit<EditorSidebarLayoutAction, 'action'>;

const origin = getHostOrigin();
const hosted = origin !== null && window.parent !== window;

function post(event: EditorEvent): void {
    if (hosted && origin) window.parent.postMessage(event, origin);
}

function parseLayout(value: unknown): HostSidebarLayout | null {
    if (!value || typeof value !== 'object') return null;
    const { action, presentation, mode, width, maxWidth } = value as Record<string, unknown>;
    const size = (number: unknown): number is number =>
        typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= SIDEBAR_MAX_WIDTH;
    if (action !== 'sidebarLayout' || (presentation !== 'docked' && presentation !== 'rail' && presentation !== 'overlay') ||
        (mode !== 'docked' && mode !== 'overlay') || !size(width) || !size(maxWidth)) return null;
    return { presentation, mode, width, maxWidth };
}

let layout: HostSidebarLayout | null = null;
const listeners = new Set<() => void>();

function setLayout(next: HostSidebarLayout | null): void {
    if (JSON.stringify(next) === JSON.stringify(layout)) return;
    layout = next;
    listeners.forEach(listener => listener());
}

if (hosted) {
    window.addEventListener('message', event => {
        if (event.origin !== origin || event.source !== window.parent) return;
        // The host accepts declarations only after init: declare (again) then.
        if ((event.data as { action?: unknown } | null)?.action === 'init') {
            sent = null;
            if (pending !== null || declared) declareSidebar(pending);
            return;
        }
        const next = parseLayout(event.data);
        // Only while a sidebar is declared: a late answer after "none" is stale.
        if (next && declared) setLayout(next);
    });
}

let declared = false;
let pending: EditorSidebarPreference | null = null;
let sent: string | null = null;
let frame = 0;

/**
 * Declares the editor's sidebar with its stored preferences, or none (null).
 * Coalesced per frame (resizing) and only sent when it changed.
 */
export function declareSidebar(sidebar: EditorSidebarPreference | null): void {
    if (!hosted) return;
    pending = sidebar;
    frame ||= requestAnimationFrame(() => {
        frame = 0;
        const serialized = JSON.stringify(pending);
        if (serialized === sent) return;
        sent = serialized;
        declared = pending !== null;
        if (!declared) setLayout(null);
        post({ event: 'sidebar', sidebar: pending });
    });
}

/** Asks the host to open or close the sidebar's overlay; the host decides. */
export function requestSidebarOverlay(open: boolean): void {
    post({ event: 'sidebarOverlay', open });
}

/** Whether a host lays out the sidebar. */
export const hasHost = hosted;

/** The host's effective layout of the sidebar, or null before its first answer or without a host. */
export function useHostSidebarLayout(): HostSidebarLayout | null {
    return useSyncExternalStore(listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => layout);
}
