import { initialSearch, isActive } from '@/search/query';
import { SearchBar } from '@/search/SearchBar';
import { EntryContext, directoryContext } from '@/entryContext';
import type { ExplorerEntry, ListingStatus, ExplorerSearch } from '@/components/ExplorerHost/protocol';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import {
    ROOT_ID, getEntry,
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
}

// Keyed only by the router's in-memory history entry. Reload starts fresh.
const historyViews = new Map<string, { query: ExplorerSearch; selected: ExplorerEntry | null }>();

function sameEntry(a: ExplorerEntry | null, b: ExplorerEntry | null): boolean {
    return a?.id === b?.id && a?.type === b?.type;
}

export default function ExplorerPage() {
    const { key } = useLocation();
    return <DirectoryPage key={key} historyKey={key} />;
}

function DirectoryPage({ historyKey }: { historyKey: string }) {
    const { id = ROOT_ID } = useParams();
    const restored = historyViews.get(historyKey);
    const [query, setQuery] = useState<ExplorerSearch>(() => restored?.query ?? initialSearch());
    const search = isActive(query) ? query : null;
    const [hasMore, setMore] = useState(false);
    const [origin, setOrigin] = useState(id === ROOT_ID ? 'Workspace root' : id);
    const searching = !!search;
    useEffect(() => {
        if (!searching || id === ROOT_ID) return;
        const controller = new AbortController();
        getEntry(id, controller.signal).then(entry => setOrigin(entry.name)).catch(() => {});
        return () => controller.abort();
    }, [id, searching]);
    const navigate = useNavigate();
    const guards = useLeaveGuards();
    const [selected, setSelected] = useState<ExplorerEntry | null>(restored?.selected ?? null);
    const [status, setStatus] = useState<ListingStatus>('loading');
    useLayoutEffect(() => {
        if (search) historyViews.set(historyKey, { query: search, selected });
        else historyViews.delete(historyKey);
    }, [historyKey, search, selected]);

    // Synchronous mirrors for message handlers. Messages can arrive in bursts.
    const selectedRef = useRef<ExplorerEntry | null>(null);
    const statusRef = useRef<ListingStatus>('loading');
    const pending = useRef<PendingSelection | null>(null);

    const [selectionSync, setSelectionSync] = useState<
        { revision: number; directoryId: string; entry: ExplorerEntry | null } | null
    >(null);

    useLayoutEffect(() => {
        selectedRef.current = selected;
        statusRef.current = status;
    });

    useEffect(() => () => {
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

    const refresh = () => setRefreshRevision(value => value + 1);
    useEffect(() => {
        const visible = () => { if (!document.hidden) refresh(); };
        document.addEventListener('visibilitychange', visible);
        return () => document.removeEventListener('visibilitychange', visible);
    }, []);

    async function transition(next: ExplorerSearch) {
        if (pending.current) return false;
        if (!search && !isActive(next)) {
            setQuery(next);
            return true;
        }
        const target = { entryId: id };
        if (guards.wouldBlock(target) && !await guards.request(target)) return false;
        commitSelection(null);
        setQuery(next);
        return true;
    }

    const context = directoryContext(id, selected, status === 'ready');
    useReportEntryContext({ ...context, searching });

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

    function handleSelect(entry: ExplorerEntry | null, invalidated = false): void {
        // The listing removed the entry (deleted, moved, filtered, 403/404, new
        // session) or rejected a restore. This is not a user choice: follow it.
        // A dirty properties draft stays pinned in the sidebar.
        if (entry === null && (statusRef.current !== 'ready' || invalidated)) {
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
        const next: PendingSelection = { entry, open: null };
        pending.current = next;
        void resolvePending(next);
    }

    function handleOpenFile(entry: ExplorerEntry, newTab: boolean): void {
        const entryId = entry.id;
        const current = pending.current;
        if (newTab) {
            openFile(entryId, true);
            if (!current && !guards.wouldBlock({ entryId })) {
                commitSelection(entry);
                restoreSelection();
            }
            return;
        }
        if (current && current.entry?.id === entryId) {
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
                <div className="flex max-h-[50%] w-full shrink-0 flex-wrap items-start gap-2 overflow-auto px-4 pt-3 pb-1">
                    <NewEntryButton destination={search ? origin : undefined} onCreate={entry => {
                        if (!action.current) setCreateEntry(entry);
                    }} />
                    <SearchBar query={query} directoryId={id} change={transition} refresh={refresh}
                        ready={status === 'ready'} hasMore={hasMore} />
                </div>

                <div className="min-h-0 flex-1">
                    <ExplorerHost
                        directoryId={id}
                        readOnly={false}
                        search={search}
                        selection={selected}
                        refreshRevision={refreshRevision}
                        selectionSync={selectionSync}
                        onDirectoryChanged={handleDirectoryChanged}
                        onSelect={handleSelect}
                        onStatus={(next, more, empty) => {
                            if (next === 'ready' && empty && search && search.offset > 0) {
                                setQuery({ ...search, offset: Math.max(0, search.offset - search.limit) });
                                return;
                            }
                            setMore(more === true);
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
