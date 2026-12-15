import { createContext, useContext, useLayoutEffect } from 'react';
import type { EntryMetadata, MetadataDocument, MetadataField } from '@/api/fileApi';
import type { Changes, Draft, UnsupportedField } from './metadataModel';

/** The host context a page reports for the Properties Sidebar. */
export interface ActiveContext {
    searching?: boolean;
    entry: { id: string; type: string };
    verified: boolean;
    readOnly: boolean;
}

export type LoadState = 'loading' | 'ready' | 'error' | 'missing' | 'forbidden';
export type SaveState = 'idle' | 'saving' | 'saved' | 'error' | 'locked' | 'checking' | 'uncertain';
export type ConflictReason = 'stale' | 'remote' | 'uncertain';

export type Conflict =
    | { state: 'loading'; reason: ConflictReason }
    | { state: 'error'; reason: ConflictReason; message: string }
    | { state: 'ready'; reason: ConflictReason; server: MetadataDocument; etag: string };

/** One metadata editing session, bound to a single entry UUID. */
export interface Session {
    key: number;
    entryId: string;
    entryType: string;
    readOnly: boolean;
    load: LoadState;
    loadMessage: string | null;
    /** The last refresh failed: the shown state is not verified. */
    refreshFailed: boolean;
    baseline: MetadataDocument | null;
    etag: string | null;
    draft: Draft | null;
    descriptor: EntryMetadata | null;
    save: { state: SaveState; message?: string };
    serverErrors: Record<string, string>;
    conflict: Conflict | null;
    /** The server changed while the draft was dirty. Not applied. */
    remote: { server: MetadataDocument; etag: string } | null;
}

export interface SessionView {
    session: Session;
    fields: MetadataField[];
    unsupported: UnsupportedField[];
    changes: Changes | null;
    dirty: boolean;
    invalid: boolean;
    /** The session is not the active host context (kept for its draft). */
    pinned: boolean;
    /** The host context of this session is verified (or checked by its own GET). */
    verified: boolean;
    editable: boolean;
    canSave: boolean;
    canDiscard: boolean;
}

export interface PropertiesValue {
    active: ActiveContext | null;
    view: SessionView | null;
    updateDraft: (update: (draft: Draft) => Draft) => void;
    save: () => Promise<boolean>;
    discard: () => void;
    reload: () => void;
    reviewConflict: () => void;
    keepLocalChanges: () => void;
    useServerVersion: () => void;
    checkSaveOutcome: () => void;
    open: boolean;
    setOpen: (open: boolean) => void;
    width: number;
    setWidth: (width: number) => void;
}

export const PropertiesContext = createContext<PropertiesValue | null>(null);

export function useProperties(): PropertiesValue {
    const value = useContext(PropertiesContext);
    if (!value) throw new Error('useProperties must be used within PropertiesProvider');
    return value;
}

export const ReportContext = createContext<((owner: object, context: ActiveContext | null) => void) | null>(null);

/** Pages report their EntryContext; the latest reporter wins until it unmounts. */
export function useReportEntryContext(context: ActiveContext | null): void {
    const report = useContext(ReportContext);
    const id = context?.entry.id;
    const type = context?.entry.type;
    const verified = context?.verified;
    const readOnly = context?.readOnly;
    const searching = context?.searching;
    useLayoutEffect(() => {
        if (!report) return;
        const owner = {};
        report(owner, id && type
            ? { entry: { id, type }, searching, verified: verified === true, readOnly: readOnly === true }
            : null);
        return () => report(owner, null);
    }, [report, id, type, verified, readOnly, searching]);
}

/** Fired after a confirmed metadata save, so listings can refresh. */
export const metadataEvents = new EventTarget();
