import { EntryContext, directoryContext } from '@/entryContext';
import type { ExplorerEntry, ListingStatus } from '@/components/ExplorerHost/protocol';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
    ROOT_ID,
    createEntry as createEntryRequest,
    WriteLockedError,
} from '@/api/fileApi';
import { CreateEntryDialog } from '@/components/Explorer/CreateEntryDialog';
import {
    NewEntryButton,
    type CreateEntryType,
} from '@/components/Explorer/NewEntryButton';
import { ExplorerHost } from '@/components/ExplorerHost/ExplorerHost';
import { useLeaveGuards } from '@/navigation/leaveGuards';
import { metadataEvents, useReportEntryContext } from '@/properties/context';
import { toast } from 'sonner';

type PendingOpen =
    | { kind: 'file'; id: string; newTab: boolean }
    | { kind: 'directory'; id: string };

/** A selection change waiting for the leave guards (e.g. unsaved properties). */
interface PendingSelection {
    entry: ExplorerEntry | null;
    open: PendingOpen | null;
    timer: number;
    started: boolean;
}

// After the host restores the Explorer selection, a clearing select within
// this window is the Explorer's answer that the entry is no longer valid.
const SELECTION_SYNC_WINDOW = 1_000;

function sameEntry(a: ExplorerEntry | null, b: ExplorerEntry | null): boolean {
    return a?.id === b?.id && a?.type === b?.type;
}

export default function ExplorerPage() {
    const { id = ROOT_ID } = useParams();
    const navigate = useNavigate();
    const guards = useLeaveGuards();
    const [selected, setSelected] = useState<ExplorerEntry | null>(null);
    const [status, setStatus] = useState<ListingStatus>('loading');
    const [directory, setDirectory] = useState(id);
    if (directory !== id) {
        setDirectory(id);
        setSelected(null);
        setStatus('loading');
    }

    // Synchronous mirrors for message handlers. Messages can arrive in bursts.
    const selectedRef = useRef<ExplorerEntry | null>(null);
    const statusRef = useRef<ListingStatus>('loading');
    const pending = useRef<PendingSelection | null>(null);
    const syncUntil = useRef(0);
    const [selectionSync, setSelectionSync] = useState<
        { revision: number; directoryId: string; entry: ExplorerEntry | null } | null
    >(null);

    useLayoutEffect(() => {
        selectedRef.current = selected;
        statusRef.current = status;
    });

    useEffect(() => () => {
        const current = pending.current;
        if (current) window.clearTimeout(current.timer);
        pending.current = null;
    }, [id]);

    const [createEntry, setCreateEntry] =
        useState<CreateEntryType | null>(null);

    const [refreshRevision, setRefreshRevision] = useState(0);
    const [busy, setBusy] = useState(false);
    const action = useRef<AbortController | null>(null);

    useEffect(() => () => {
        action.current?.abort();
        action.current = null;
    }, [id]);

    // Confirmed metadata saves can change titles and modified dates.
    useEffect(() => {
        const onSaved = () => setRefreshRevision(previous => previous + 1);
        metadataEvents.addEventListener('saved', onSaved);
        return () => metadataEvents.removeEventListener('saved', onSaved);
    }, []);

    const context = directoryContext(id, selected, status === 'ready');
    useReportEntryContext(context);

    async function runAction(operation: (signal: AbortSignal) => Promise<void>, fallback: string) {
        if (action.current) return;
        const controller = new AbortController();
        action.current = controller;
        setBusy(true);
        try {
            await operation(controller.signal);
        } catch (error) {
            if (!controller.signal.aborted) {
                toast.error(error instanceof WriteLockedError ? error.message : fallback);
            }
        } finally {
            if (action.current === controller) {
                action.current = null;
                setBusy(false);
            }
        }
    }

    function commitSelection(entry: ExplorerEntry | null): void {
        selectedRef.current = entry;
        setSelected(entry);
    }

    function restoreSelection(): void {
        syncUntil.current = performance.now() + SELECTION_SYNC_WINDOW;
        setSelectionSync(previous => ({
            revision: (previous?.revision ?? 0) + 1,
            directoryId: id,
            entry: selectedRef.current,
        }));
    }

    function navigateToDirectory(directoryId: string): void {
        setBusy(false);
        setCreateEntry(null);
        navigate(
            directoryId === ROOT_ID
                ? '/files'
                : `/files/${directoryId}`,
        );
    }

    function openFile(entryId: string, newTab: boolean): void {
        if (newTab) {
            window.open(`/editor/${entryId}`, '_blank', 'noopener');
        } else {
            navigate(`/editor/${entryId}`);
        }
    }

    async function resolvePending(current: PendingSelection): Promise<void> {
        current.started = true;
        const proceed = await guards.request({ entryId: current.entry?.id ?? id });
        if (pending.current !== current) return;
        pending.current = null;
        if (!proceed) {
            // Cancel keeps the original context. Bring the Explorer highlight back.
            restoreSelection();
            return;
        }
        commitSelection(current.entry);
        if (current.open?.kind === 'file') openFile(current.open.id, current.open.newTab);
        if (current.open?.kind === 'directory') navigateToDirectory(current.open.id);
    }

    function handleSelect(entry: ExplorerEntry | null): void {
        const restoring = performance.now() < syncUntil.current;
        syncUntil.current = 0;
        // The listing removed the entry (deleted, moved, filtered, 403/404, new
        // session) or rejected a restore. This is not a user choice: follow it.
        // A dirty properties draft stays pinned in the sidebar.
        if (entry === null && (statusRef.current !== 'ready' || restoring)) {
            commitSelection(null);
            return;
        }
        const current = pending.current;
        if (current) {
            // The user changed the choice while the guard decides: latest wins.
            current.entry = entry;
            current.open = null;
            return;
        }
        if (sameEntry(entry, selectedRef.current)) return;
        if (!guards.wouldBlock({ entryId: entry?.id ?? id })) {
            commitSelection(entry);
            return;
        }
        const next: PendingSelection = { entry, open: null, timer: 0, started: false };
        pending.current = next;
        // A modified activation sends open right after select. Wait for it,
        // so that select + open produce one decision.
        next.timer = window.setTimeout(() => void resolvePending(next), 0);
    }

    function handleOpenFile(entryId: string, newTab: boolean): void {
        const current = pending.current;
        if (current && current.entry?.id === entryId) {
            if (newTab && !current.started) {
                // A new browser tab does not leave this context: keep the
                // draft and the current selection, open the tab directly.
                window.clearTimeout(current.timer);
                pending.current = null;
                openFile(entryId, true);
                restoreSelection();
                return;
            }
            current.open = { kind: 'file', id: entryId, newTab };
            return;
        }
        if (current) return;
        openFile(entryId, newTab);
    }

    function handleDirectoryChanged(directoryId: string): void {
        const current = pending.current;
        if (current) {
            if (current.entry?.id === directoryId) current.open = { kind: 'directory', id: directoryId };
            return;
        }
        // Route changes pass the application's leave guards.
        navigateToDirectory(directoryId);
    }

    return (
        <EntryContext.Provider value={context}>
            <div className="flex h-full flex-col overflow-hidden">
                <div className="mx-auto flex w-full max-w-[1000px] shrink-0 items-center gap-2 px-4 pt-4">
                    <NewEntryButton onCreate={entry => {
                        if (!action.current) setCreateEntry(entry);
                    }} />
                </div>

                <div className="min-h-0 flex-1">
                    <ExplorerHost
                        directoryId={id}
                        readOnly={false}
                        refreshRevision={refreshRevision}
                        selectionSync={selectionSync}
                        onDirectoryChanged={handleDirectoryChanged}
                        onSelect={handleSelect}
                        onStatus={next => {
                            statusRef.current = next;
                            setStatus(next);
                        }}
                        onOpenFile={handleOpenFile}
                    />
                </div>

                {createEntry && (
                    <CreateEntryDialog
                        open={true}
                        onOpenChange={open => {
                            if (!open) {
                                action.current?.abort();
                                setCreateEntry(null);
                            }
                        }}
                        pending={busy}
                        onCreate={name => {
                            void runAction(async signal => {
                                await createEntryRequest({
                                    ...createEntry,
                                    name,
                                    parentId: id,
                                }, signal);

                                signal.throwIfAborted();
                                setCreateEntry(null);
                                setRefreshRevision(previous => previous + 1);
                            }, 'Failed to create entry');
                        }}
                    />
                )}
            </div>
        </EntryContext.Provider>
    );
}
