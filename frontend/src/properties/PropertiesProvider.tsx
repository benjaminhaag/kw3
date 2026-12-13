import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react';
import {
    getEntry,
    getEntryMetadata,
    MetadataRequestError,
    patchEntryMetadata,
    WriteLockedError,
    type MetadataDocument,
    type MetadataPatch,
} from '@/api/fileApi';
import { getFileType } from '@/lib/fileTypes';
import { useLeaveGuard, type LeaveTarget } from '@/navigation/leaveGuards';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
    applyPatch,
    classifyFields,
    computeChanges,
    draftFromDocument,
    rebaseDraft,
    sameExplicit,
    type Draft,
} from './metadataModel';
import {
    metadataEvents,
    PropertiesContext,
    ReportContext,
    type ActiveContext,
    type ConflictReason,
    type PropertiesValue,
    type Session,
    type SessionView,
} from './context';

export const SIDEBAR_DEFAULT_WIDTH = 280;
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 560;
const OPEN_KEY = 'kw3.propertiesSidebar.open';
const WIDTH_KEY = 'kw3.propertiesSidebar.width';

function readPreference(key: string): string | null {
    try {
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writePreference(key: string, value: string): void {
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // Preferences are optional (e.g. storage disabled).
    }
}

function fieldsOf(type: string) {
    return classifyFields(type === 'directory' ? [] : getFileType(type).metadataFields);
}

function sessionChanges(session: Session) {
    if (!session.baseline || !session.draft) return null;
    return computeChanges(session.baseline, session.draft, fieldsOf(session.entryType).supported);
}

/** A session that must not be replaced: unsaved, saving or with an open outcome. */
function isBusy(session: Session | null): boolean {
    if (!session) return false;
    if (['saving', 'checking', 'uncertain'].includes(session.save.state)) return true;
    return sessionChanges(session)?.dirty === true;
}

const ERROR_MESSAGES: Record<number, string> = {
    401: 'Authentication is required. Your changes are kept. Sign in again, then retry.',
    403: 'You cannot change the properties of this entry.',
    404: 'This entry no longer exists.',
    413: 'The changes are too large to be stored.',
    415: 'The server did not accept the request format.',
    428: 'The server requires a validator. Reload and retry.',
};

function fieldMessage(code?: string): string {
    return code === 'INVALID_METADATA_VALUE'
        ? 'The server rejected this value.'
        : 'The server rejected this change.';
}

function loadMessage(error: unknown): string {
    if (error instanceof MetadataRequestError) {
        if (error.status === 0) return 'The server could not be reached.';
        return ERROR_MESSAGES[error.status] ?? `The properties could not be loaded (HTTP ${error.status}).`;
    }
    return 'The properties could not be loaded.';
}

let sessionKeys = 0;

export function PropertiesProvider({ children }: { children: ReactNode }) {
    // Active host context, reported by the current page.
    const [active, setActive] = useState<ActiveContext | null>(null);
    const activeRef = useRef<ActiveContext | null>(null);
    const activeOwner = useRef<object | null>(null);
    const report = useCallback((owner: object, context: ActiveContext | null) => {
        if (!context) {
            if (activeOwner.current !== owner) return;
            activeOwner.current = null;
        } else {
            activeOwner.current = owner;
        }
        activeRef.current = context;
        setActive(context);
    }, []);

    // The session is mirrored in a ref so guards and async handlers read it synchronously.
    const [session, setSession] = useState<Session | null>(null);
    const sessionRef = useRef<Session | null>(null);
    const update = useCallback((change: (current: Session | null) => Session | null) => {
        sessionRef.current = change(sessionRef.current);
        setSession(sessionRef.current);
    }, []);
    const updateSession = useCallback((key: number, change: (current: Session) => Session) => {
        update(current => current && current.key === key ? change(current) : current);
    }, [update]);

    const loadSequence = useRef(0);
    // One GET per session at a time. Triggers during a GET coalesce into one follow-up.
    const inflight = useRef<{ key: number; controller: AbortController; again: boolean } | null>(null);
    const saving = useRef(false);

    const refresh = useCallback(async () => {
        const current = sessionRef.current;
        if (!current) return;
        if (inflight.current?.key === current.key) {
            inflight.current.again = true;
            return;
        }
        if (['saving', 'checking'].includes(current.save.state)) return;
        const { key, entryId } = current;
        const sequence = ++loadSequence.current;
        const controller = new AbortController();
        const request = { key, controller, again: false };
        inflight.current = request;
        const [metadata, descriptor] = await Promise.allSettled([
            getEntryMetadata(entryId, controller.signal),
            getEntry(entryId, controller.signal),
        ]);
        if (inflight.current === request) inflight.current = null;
        // Late responses of an old session or an older request never apply.
        if (controller.signal.aborted || sequence !== loadSequence.current ||
            sessionRef.current?.key !== key) return;
        if (request.again) queueMicrotask(() => void refreshRef.current());
        updateSession(key, session => {
            const next = {
                ...session,
                descriptor: descriptor.status === 'fulfilled' ? descriptor.value : session.descriptor,
            };
            if (metadata.status === 'rejected') {
                const status = metadata.reason instanceof MetadataRequestError ? metadata.reason.status : 0;
                if (status === 404 || status === 403) {
                    return { ...next, load: status === 404 ? 'missing' : 'forbidden',
                        loadMessage: loadMessage(metadata.reason), refreshFailed: false };
                }
                return next.baseline
                    ? { ...next, refreshFailed: true, loadMessage: loadMessage(metadata.reason) }
                    : { ...next, load: 'error', loadMessage: loadMessage(metadata.reason) };
            }
            const { data, etag } = metadata.value;
            const fields = fieldsOf(session.entryType).supported;
            const ready = { ...next, load: 'ready' as const, loadMessage: null, refreshFailed: false };
            if (!isBusy(session) && !session.conflict) {
                return { ...ready, baseline: data, etag, draft: draftFromDocument(data, fields),
                    remote: null, serverErrors: {},
                    save: session.save.state === 'saved' ? session.save : { state: 'idle' } };
            }
            // Keep the draft and its base validator; only indicate the change.
            return { ...ready, remote: etag && etag !== session.etag ? { server: data, etag } : null };
        });
    }, [updateSession]);

    const refreshRef = useRef(refresh);
    useLayoutEffect(() => {
        refreshRef.current = refresh;
    });

    const pinnedChecked = useRef(new Set<number>());

    const syncWithContext = useCallback(() => {
        const current = sessionRef.current;
        const context = activeRef.current;
        if (current && current.entryId === context?.entry.id) {
            if (current.readOnly !== context.readOnly) {
                updateSession(current.key, session => ({ ...session, readOnly: context.readOnly }));
            }
            return;
        }
        if (isBusy(current)) {
            // Never drop a dirty draft because the context changed. Verify its entry once.
            if (current && !pinnedChecked.current.has(current.key)) {
                pinnedChecked.current.add(current.key);
                void refresh();
            }
            return;
        }
        inflight.current?.controller.abort();
        inflight.current = null;
        loadSequence.current++;
        if (!context) {
            update(() => null);
            return;
        }
        update(() => ({
            key: ++sessionKeys,
            entryId: context.entry.id,
            entryType: context.entry.type,
            readOnly: context.readOnly,
            load: 'loading',
            loadMessage: null,
            refreshFailed: false,
            baseline: null,
            etag: null,
            draft: null,
            descriptor: null,
            save: { state: 'idle' },
            serverErrors: {},
            conflict: null,
            remote: null,
        }));
        void refresh();
    }, [refresh, update, updateSession]);

    const activeId = active?.entry.id;
    const activeVerified = active?.verified;
    const activeReadOnly = active?.readOnly;
    useLayoutEffect(() => {
        syncWithContext();
    }, [activeId, activeReadOnly, syncWithContext]);

    // Explorer refresh and listing updates re-verify the context.
    const previousVerified = useRef<{ id?: string; verified?: boolean }>({});
    useEffect(() => {
        const previous = previousVerified.current;
        previousVerified.current = { id: activeId, verified: activeVerified };
        if (activeVerified && previous.id === activeId && previous.verified === false &&
            sessionRef.current?.entryId === activeId) {
            void refresh();
        }
    }, [activeId, activeVerified, refresh]);

    useEffect(() => {
        const onFocus = () => void refresh();
        const onVisibility = () => {
            if (document.visibilityState === 'visible') void refresh();
        };
        window.addEventListener('focus', onFocus);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            window.removeEventListener('focus', onFocus);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [refresh]);

    useEffect(() => {
        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            if (!isBusy(sessionRef.current)) return;
            event.preventDefault();
            event.returnValue = '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, []);

    const afterSave = useCallback((key: number, entryId: string) => {
        metadataEvents.dispatchEvent(new CustomEvent('saved', { detail: { id: entryId } }));
        // The descriptor carries title and modifiedDate.
        getEntry(entryId).then(descriptor => {
            updateSession(key, session => ({ ...session, descriptor }));
        }, () => undefined);
        syncWithContext();
    }, [syncWithContext, updateSession]);

    const fetchConflict = useCallback(async (key: number, reason: ConflictReason) => {
        const current = sessionRef.current;
        if (!current || current.key !== key) return;
        updateSession(key, session => ({ ...session, conflict: { state: 'loading', reason } }));
        try {
            const { data, etag } = await getEntryMetadata(current.entryId);
            if (!etag) throw new MetadataRequestError(0, 'MISSING_VALIDATOR');
            updateSession(key, session => ({
                ...session, remote: null, conflict: { state: 'ready', reason, server: data, etag },
            }));
        } catch (error) {
            updateSession(key, session => ({
                ...session, conflict: { state: 'error', reason, message: loadMessage(error) },
            }));
        }
    }, [updateSession]);

    /** Reads the server after a save without a confirmed result. Never resends. */
    const reconcile = useCallback(async (
        key: number, baseline: MetadataDocument, patch: MetadataPatch, sentEtag: string,
    ) => {
        const current = sessionRef.current;
        if (!current || current.key !== key) return false;
        updateSession(key, session => ({ ...session, save: { state: 'checking' } }));
        let result;
        try {
            result = await getEntryMetadata(current.entryId);
        } catch {
            updateSession(key, session => ({ ...session, save: { state: 'uncertain',
                message: 'The outcome of the save is unknown. Your changes are kept. Check again before saving.' } }));
            return false;
        }
        const { data, etag } = result;
        if (etag === sentEtag) {
            updateSession(key, session => ({ ...session, save: { state: 'error',
                message: 'The changes were not saved. Your changes are kept.' } }));
            return false;
        }
        if (etag && sameExplicit(applyPatch(baseline, patch), data)) {
            const fields = fieldsOf(current.entryType).supported;
            updateSession(key, session => ({
                ...session, baseline: data, etag, draft: draftFromDocument(data, fields),
                save: { state: 'saved' }, conflict: null, remote: null, refreshFailed: false,
            }));
            afterSave(key, current.entryId);
            return true;
        }
        updateSession(key, session => ({
            ...session, save: { state: 'idle' },
            conflict: etag
                ? { state: 'ready', reason: 'uncertain', server: data, etag }
                : { state: 'error', reason: 'uncertain', message: 'The server did not return a validator.' },
        }));
        return false;
    }, [afterSave, updateSession]);

    const view = useMemo<SessionView | null>(() => {
        if (!session) return null;
        const { supported, unsupported } = fieldsOf(session.entryType);
        const changes = sessionChanges(session);
        const dirty = changes?.dirty === true;
        const invalid = !!changes && Object.keys(changes.errors).length > 0;
        const pinned = session.entryId !== active?.entry.id;
        const verified = (pinned || active?.verified === true) && session.load === 'ready' &&
            !session.refreshFailed && session.etag !== null;
        const busySaving = ['saving', 'checking'].includes(session.save.state);
        const editable = !session.readOnly && session.load === 'ready' && session.draft !== null &&
            !busySaving && !session.conflict;
        return {
            session, fields: supported, unsupported, changes, dirty, invalid, pinned, verified, editable,
            canSave: editable && verified && dirty && !invalid,
            canDiscard: dirty && !busySaving,
        };
    }, [session, active]);

    const viewRef = useRef(view);
    useLayoutEffect(() => {
        viewRef.current = view;
    });

    const save = useCallback(async () => {
        const current = sessionRef.current;
        const currentView = viewRef.current;
        if (!current || saving.current || !currentView || currentView.session.key !== current.key ||
            !currentView.canSave || !current.baseline || !current.draft || !current.etag) return false;
        const changes = computeChanges(current.baseline, current.draft, fieldsOf(current.entryType).supported);
        if (!changes.dirty || Object.keys(changes.errors).length) return false;
        const { key, entryId, baseline, etag } = current;
        saving.current = true;
        loadSequence.current++;
        updateSession(key, session => ({ ...session, save: { state: 'saving' }, serverErrors: {} }));
        try {
            const result = await patchEntryMetadata(entryId, etag, changes.patch);
            if (!result.etag) return await reconcile(key, baseline, changes.patch, etag);
            const fields = fieldsOf(current.entryType).supported;
            updateSession(key, session => ({
                ...session, baseline: result.data, etag: result.etag, draft: draftFromDocument(result.data, fields),
                save: { state: 'saved' }, conflict: null, remote: null, refreshFailed: false, load: 'ready',
            }));
            afterSave(key, entryId);
            return true;
        } catch (error) {
            if (error instanceof WriteLockedError) {
                updateSession(key, session => ({ ...session, save: { state: 'locked', message: error.message } }));
                return false;
            }
            if (!(error instanceof MetadataRequestError) || error.status === 0 || error.status >= 500) {
                return await reconcile(key, baseline, changes.patch, etag);
            }
            const { status } = error;
            if (status === 412) {
                updateSession(key, session => ({ ...session, save: { state: 'idle' } }));
                void fetchConflict(key, 'stale');
                return false;
            }
            if (status === 400 || status === 422) {
                const field = error.field && error.field !== 'metadata' ? error.field : 'form';
                updateSession(key, session => ({
                    ...session, serverErrors: { [field]: fieldMessage(error.code) },
                    save: { state: 'error', message: 'The server rejected the changes. Your changes are kept.' },
                }));
                return false;
            }
            updateSession(key, session => ({
                ...session,
                ...(status === 404 ? { load: 'missing' as const, loadMessage: ERROR_MESSAGES[404] } : {}),
                ...(status === 403 ? { load: 'forbidden' as const, loadMessage: ERROR_MESSAGES[403] } : {}),
                save: { state: 'error', message: ERROR_MESSAGES[status] ??
                    `The changes could not be saved (HTTP ${status}). Your changes are kept.` },
            }));
            return false;
        } finally {
            saving.current = false;
        }
    }, [afterSave, fetchConflict, reconcile, updateSession]);

    const discard = useCallback(() => {
        const current = sessionRef.current;
        if (!current || ['saving', 'checking'].includes(current.save.state)) return;
        const fields = fieldsOf(current.entryType).supported;
        // The newest authoritative state known locally replaces the draft.
        const latest = current.conflict?.state === 'ready'
            ? { data: current.conflict.server, etag: current.conflict.etag }
            : current.remote ? { data: current.remote.server, etag: current.remote.etag }
                : current.baseline ? { data: current.baseline, etag: current.etag } : null;
        updateSession(current.key, session => ({
            ...session,
            baseline: latest?.data ?? null,
            etag: latest?.etag ?? null,
            draft: latest ? draftFromDocument(latest.data, fields) : null,
            save: { state: 'idle' }, serverErrors: {}, conflict: null, remote: null,
        }));
        syncWithContext();
    }, [syncWithContext, updateSession]);

    const updateDraft = useCallback((change: (draft: Draft) => Draft) => {
        if (!viewRef.current?.editable) return;
        update(current => current?.draft
            ? { ...current, draft: change(current.draft),
                save: current.save.state === 'saved' ? { state: 'idle' } : current.save }
            : current);
    }, [update]);

    const reload = useCallback(() => {
        updateSession(sessionRef.current?.key ?? -1, session =>
            session.baseline ? session : { ...session, load: 'loading', loadMessage: null });
        void refresh();
    }, [refresh, updateSession]);

    const reviewConflict = useCallback(() => {
        const current = sessionRef.current;
        if (!current) return;
        if (current.remote) {
            const { server, etag } = current.remote;
            updateSession(current.key, session => ({
                ...session, remote: null, conflict: { state: 'ready', reason: 'remote', server, etag },
            }));
        } else {
            void fetchConflict(current.key, current.conflict?.reason ?? 'remote');
        }
    }, [fetchConflict, updateSession]);

    const keepLocalChanges = useCallback(() => {
        const current = sessionRef.current;
        if (current?.conflict?.state !== 'ready' || !current.baseline || !current.draft) return;
        const { server, etag } = current.conflict;
        const fields = fieldsOf(current.entryType).supported;
        const draft = rebaseDraft(current.baseline, current.draft, server, fields);
        updateSession(current.key, session => ({
            ...session, baseline: server, etag, draft, conflict: null, remote: null,
            save: { state: 'idle' }, serverErrors: {},
        }));
    }, [updateSession]);

    const checkSaveOutcome = useCallback(() => {
        // Without the sent patch, a later check compares against the server
        // like a conflict: the user decides with the current server state.
        const current = sessionRef.current;
        if (!current) return;
        updateSession(current.key, session => ({ ...session, save: { state: 'idle' } }));
        void fetchConflict(current.key, 'uncertain');
    }, [fetchConflict, updateSession]);

    // Sidebar preferences.
    const [open, setOpenState] = useState(() => readPreference(OPEN_KEY) !== 'false');
    const [width, setWidthState] = useState(() => {
        const stored = Number(readPreference(WIDTH_KEY));
        return Number.isFinite(stored) && stored >= SIDEBAR_MIN_WIDTH && stored <= SIDEBAR_MAX_WIDTH
            ? stored
            : SIDEBAR_DEFAULT_WIDTH;
    });
    const setOpen = useCallback((value: boolean) => {
        setOpenState(value);
        writePreference(OPEN_KEY, String(value));
    }, []);
    const setWidth = useCallback((value: number) => {
        const next = Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, value)));
        setWidthState(next);
        writePreference(WIDTH_KEY, String(next));
    }, []);

    // Metadata leave guard: runs before the editor content guard.
    const [leave, setLeave] = useState<{ resolve: (proceed: boolean) => void } | null>(null);
    const leaveRef = useRef(leave);
    useLayoutEffect(() => {
        leaveRef.current = leave;
    });
    useLeaveGuard(useMemo(() => ({
        order: 0,
        shouldBlock: (target: LeaveTarget) => {
            const current = sessionRef.current;
            return !!current && isBusy(current) && target.entryId !== current.entryId;
        },
        confirm: () => new Promise<boolean>(resolve => setLeave({ resolve })),
    }), []));
    const finishLeave = useCallback((proceed: boolean) => {
        const current = leaveRef.current;
        if (!current) return;
        leaveRef.current = null;
        setLeave(null);
        current.resolve(proceed);
    }, []);
    useLayoutEffect(() => () => leaveRef.current?.resolve(false), []);

    // A save started before the dialog: continue once it is confirmed.
    useEffect(() => {
        if (leave && session && !isBusy(session)) finishLeave(true);
    }, [leave, session, finishLeave]);

    const value = useMemo<PropertiesValue>(() => ({
        active, view, updateDraft, save, discard, reload, reviewConflict, keepLocalChanges,
        useServerVersion: discard, checkSaveOutcome, open, setOpen, width, setWidth,
    }), [active, view, updateDraft, save, discard, reload, reviewConflict, keepLocalChanges,
        checkSaveOutcome, open, setOpen, width, setWidth]);

    return (
        <ReportContext.Provider value={report}>
            <PropertiesContext.Provider value={value}>
                {children}
                <LeaveDialog
                    open={leave !== null}
                    view={view}
                    onSave={async () => {
                        if (await save()) finishLeave(true);
                    }}
                    onDiscard={() => {
                        discard();
                        finishLeave(true);
                    }}
                    onCancel={() => finishLeave(false)}
                />
            </PropertiesContext.Provider>
        </ReportContext.Provider>
    );
}

function LeaveDialog({ open, view, onSave, onDiscard, onCancel }: {
    open: boolean;
    view: SessionView | null;
    onSave: () => void;
    onDiscard: () => void;
    onCancel: () => void;
}) {
    const session = view?.session;
    const name = session?.descriptor?.name || (session ? session.entryId : '');
    const busy = !!session && ['saving', 'checking'].includes(session.save.state);
    const problem = session?.conflict ? 'The properties were changed elsewhere. Resolve the conflict in the sidebar first.'
        : session?.load === 'missing' || session?.load === 'forbidden' ? session.loadMessage
            : session?.save.message && ['error', 'locked', 'uncertain'].includes(session.save.state)
                ? session.save.message : view?.invalid ? 'Some fields are invalid.' : null;
    return (
        <AlertDialog open={open} onOpenChange={next => {
            if (!next && !busy) onCancel();
        }}>
            <AlertDialogContent className="data-[size=default]:sm:max-w-md">
                <AlertDialogHeader>
                    <AlertDialogTitle>Unsaved properties</AlertDialogTitle>
                    <AlertDialogDescription className="[overflow-wrap:anywhere]">
                        {busy ? `Saving the properties of “${name}”…`
                            : `The properties of “${name}” have unsaved changes.`}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                {problem && !busy && (
                    <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{problem}</p>
                )}
                <AlertDialogFooter>
                    <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
                    <Button variant="destructive" onClick={onDiscard} disabled={busy}>Discard</Button>
                    <Button onClick={onSave} disabled={busy || !view?.canSave}>Save</Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
