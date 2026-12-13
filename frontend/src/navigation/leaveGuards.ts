import { createContext, useContext, useLayoutEffect } from 'react';
import type { Location } from 'react-router';
import { ROOT_ID } from '@/api/fileApi';

/**
 * Where a pending change leads. `entryId` is the entry that becomes the
 * host context afterwards, or null when that is not known.
 */
export interface LeaveTarget {
    entryId: string | null;
}

/**
 * An independent guard. `shouldBlock` must be synchronous and side-effect
 * free. `confirm` asks the user and resolves true to continue, false to stay.
 * Guards run in ascending `order`, one at a time.
 */
export interface LeaveGuard {
    order: number;
    shouldBlock: (target: LeaveTarget) => boolean;
    confirm: (target: LeaveTarget) => Promise<boolean>;
}

export interface LeaveGuardsValue {
    register: (guard: LeaveGuard) => () => void;
    /** Synchronously tells whether any guard would ask before this change. */
    wouldBlock: (target: LeaveTarget) => boolean;
    /** Runs all applicable guards. Resolves false while another run is active. */
    request: (target: LeaveTarget) => Promise<boolean>;
}

export const LeaveGuardsContext = createContext<LeaveGuardsValue | null>(null);

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const EDITOR_PATH = new RegExp(`^/editor/(${UUID})/?$`, 'i');
const FILES_PATH = new RegExp(`^/files(?:/(${UUID}))?/?$`, 'i');

/** The host context a route leads to (editor entry or Explorer directory). */
export function targetForLocation(location: Pick<Location, 'pathname'>): LeaveTarget {
    const editor = EDITOR_PATH.exec(location.pathname);
    if (editor) return { entryId: editor[1].toLowerCase() };
    const files = FILES_PATH.exec(location.pathname);
    if (files) return { entryId: files[1]?.toLowerCase() ?? ROOT_ID };
    return { entryId: null };
}

export function useLeaveGuards(): LeaveGuardsValue {
    const value = useContext(LeaveGuardsContext);
    if (!value) throw new Error('useLeaveGuards must be used within a LeaveGuardProvider');
    return value;
}

/** Registers a guard for the lifetime of the component. Pass a stable object. */
export function useLeaveGuard(guard: LeaveGuard): void {
    const { register } = useLeaveGuards();
    useLayoutEffect(() => register(guard), [register, guard]);
}
