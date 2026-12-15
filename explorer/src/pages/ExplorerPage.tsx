import { getFileType } from '@/lib/fileTypes';
import { ExplorerLoading } from '@/components/Explorer/ExplorerLoading';

import {
    listDirectory, searchEntries,
    ROOT_ID,
    type EntryMetadata,
    renameEntry as renameEntryRequest,
    deleteEntry as deleteEntryRequest,
    getEntry,
    moveEntry,
    WriteLockedError,
} from '@/api/fileApi';
import { FolderUp } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { FileExplorerEntry } from '@/components/Explorer/FileExplorerEntry';
import { DeleteEntryDialog } from '@/components/Explorer/DeleteEntryDialog';
import { RenameEntryDialog } from '@/components/Explorer/RenameEntryDialog';
import { toast } from 'sonner';
import type { ExplorerEntry, ExplorerEvent, ExplorerFilter, ExplorerSearch } from '@/protocol';
import { matchesEntryFilter } from '@/lib/entryFilter';
import type { SelectionRequest } from '@/useExplorerHost';

interface ExplorerPageProps {
    directoryId: string;
    readOnly: boolean;
    refreshRevision: number;
    search?: ExplorerSearch | null;
    queryRevision?: number;
    filter?: ExplorerFilter;
    onNavigate: (id: string) => void;
    onEvent: (event: ExplorerEvent) => void;
    clearRequest: { directoryId: string; id: string } | null;
    selectionRequest?: SelectionRequest | null;
}

export default function ExplorerPage({
    directoryId: id,
    readOnly,
    refreshRevision, search, queryRevision,
    filter,
    onNavigate,
    onEvent,
    clearRequest,
    selectionRequest = null,
}: ExplorerPageProps) {
    const [listing, setListing] = useState<
        | { version: string; entries: EntryMetadata[]; hasMore?: boolean; parentId: string | null }
        | { version: string; error: string }
    >();

    const [deleteEntry, setDeleteEntry] =
        useState<EntryMetadata | null>(null);

    const [renameEntry, setRenameEntry] =
        useState<EntryMetadata | null>(null);

    const [revision, setRevision] = useState(0);
    // Both counters only increase for the lifetime of this directory view.
    const version = `${queryRevision}:${revision + refreshRevision}`;
    const currentListing = listing?.version === version ? listing : undefined;
    const [mutating, setMutating] = useState(false);
    const mutation = useRef<AbortController | null>(null);

    useEffect(() => {
        return () => mutation.current?.abort();
    }, [id, readOnly]);

    async function mutate(operation: (signal: AbortSignal) => Promise<void>, fallback: string) {
        if (mutation.current || readOnly) return;
        const controller = new AbortController();
        mutation.current = controller;
        setMutating(true);
        try {
            await operation(controller.signal);
            controller.signal.throwIfAborted();
            setRevision(previous => previous + 1);
        } catch (error) {
            if (!controller.signal.aborted) {
                toast.error(error instanceof WriteLockedError ? error.message : fallback);
            }
        } finally {
            mutation.current = null;
            setMutating(false);
        }
    }

    const [dropTarget, setDropTarget] =
        useState<string | null>(null);

    const selected = useRef<ExplorerEntry | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const emit = useRef(onEvent);
    useLayoutEffect(() => { emit.current = onEvent; });

    const select = useCallback((entry: ExplorerEntry | null) => {
        if (!entry && !selected.current) return;
        // React may batch successive activations. The second must see the first.
        selected.current = entry;
        setSelectedId(entry?.id ?? null);
        emit.current({ event: 'select', directoryId: id, entry });
    }, [id]);

    // Host-requested selection: no select/open event.
    const selectSilently = useCallback((entry: ExplorerEntry | null) => {
        selected.current = entry;
        setSelectedId(entry?.id ?? null);
    }, []);

    useLayoutEffect(() => {
        if (clearRequest?.directoryId === id && clearRequest.id === selected.current?.id) {
            select(null);
        }
    }, [clearRequest, id, select]);

    function handleActivate(row: EntryMetadata, immediate: boolean, newTab: boolean): void {
        const entry = { id: row.id, type: row.type };
        // The main host handles new tabs without changing a dirty selection.
        if (queryRevision !== undefined && newTab && entry.type !== 'directory') {
            onEvent({ event: 'open', directoryId: id, entry, newTab: true });
            return;
        }
        if (immediate || selected.current?.id !== entry.id) {
            select(entry);
            if (!immediate) return;
        }
        onEvent({
            event: 'open', directoryId: id, entry,
            ...(newTab && entry.type !== 'directory' ? { newTab: true } : {}),
        });
    }

    function handleDragStart(
        event: DragEvent,
        entryId: string,
    ): void {
        if (readOnly) {
            return;
        }

        event.dataTransfer.setData(
            'application/x-kw3-entry',
            entryId,
        );

        event.dataTransfer.effectAllowed = 'move';
    }

    function handleDragOver(
        event: DragEvent,
        targetId: string,
    ): void {
        if (readOnly) {
            return;
        }

        if (
            !event.dataTransfer.types.includes(
                'application/x-kw3-entry',
            )
        ) {
            return;
        }

        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropTarget(targetId);
    }

    async function handleDrop(
        event: DragEvent,
        targetId: string,
    ): Promise<void> {
        if (readOnly) {
            return;
        }

        event.preventDefault();
        setDropTarget(null);

        const entryId = event.dataTransfer.getData(
            'application/x-kw3-entry',
        );

        if (!entryId || entryId === targetId) {
            return;
        }

        await mutate(async signal => { await moveEntry(entryId, targetId, signal); }, 'Failed to move entry');
    }

    useLayoutEffect(() => {
        let cancelled = false;
        emit.current({ event: 'listingStatus', directoryId: id, status: 'loading' });

        const controller = new AbortController();
        const load = search ? searchEntries(search, controller.signal).then(result => ({
            ...result,
            parentId: null,
            // Only the presentation and selection use the registry fallback.
            entries: result.entries.map(row => row.type === 'directory' || getFileType(row.type).id === row.type
                ? row : { ...row, type: 'unknown' }),
        }))
            : Promise.all([
                listDirectory(id),
                id === ROOT_ID ? Promise.resolve(null) : getEntry(id),
            ]).then(([entries, directory]) => ({ entries, parentId: directory?.parentId ?? null }));
        load
            .then(result => {
                if (!cancelled) {
                    setListing({ version, ...result });
                }
            })
            .catch(error => {
                if (!cancelled) {
                    if (error?.status === 403 || error?.status === 404) select(null);
                    emit.current({ event: 'listingStatus', directoryId: id, status: 'error' });
                    setListing({
                        version,
                        error: error instanceof Error ? error.message : 'Failed to load directory',
                    });
                }
            });

        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [id, version, select, search]);

    // The host sets the selection silently, e.g. to restore its own context
    // after a cancelled change. A request waits for a successful listing.
    // An entry that is not (or no longer) visible here clears the selection
    // and the host is told through the ordinary select event.
    const appliedSelection = useRef(0);
    useLayoutEffect(() => {
        const request = selectionRequest;
        if (!request || request.revision <= appliedSelection.current || request.directoryId !== id) return;
        if (!currentListing || 'error' in currentListing) return;
        appliedSelection.current = request.revision;
        const target = request.entry;
        const valid = !target || currentListing.entries.some(entry => entry.id === target.id &&
            entry.type === target.type && matchesEntryFilter(entry, filter));
        selectSilently(valid ? target : null);
        if (!valid) emit.current({ event: 'select', directoryId: id, entry: null, ...(queryRevision !== undefined ? { invalidated: true as const } : {}) });
    }, [selectionRequest, currentListing, filter, id, queryRevision, selectSilently]);

    useLayoutEffect(() => {
        if (!currentListing || 'error' in currentListing) return;
        const current = selected.current;
        if (current && !currentListing.entries.some(entry => entry.id === current.id &&
            entry.type === current.type && matchesEntryFilter(entry, filter))) {
            selectSilently(null);
            emit.current({ event: 'select', directoryId: id, entry: null, ...(queryRevision !== undefined ? { invalidated: true as const } : {}) });
        }
        emit.current({ event: 'listingStatus', directoryId: id, status: 'ready',
            ...(search ? { hasMore: currentListing.hasMore, empty: !currentListing.entries.length } : {}) });
    }, [currentListing, filter, id, search, queryRevision, selectSilently]);

    if (!currentListing) {
        return <ExplorerLoading />;
    }

    if ('error' in currentListing) {
        return (
            <div className="p-4 text-red-500">
                {currentListing.error}
            </div>
        );
    }

    const { entries, parentId } = currentListing;
    if ((search || id === ROOT_ID) && entries.length === 0) {
        return (
            <div role="status" className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground">
                {search ? 'No matching entries.' : 'The root folder is empty.'}
            </div>
        );
    }

    const visibleEntries = entries.filter(
        entry => matchesEntryFilter(entry, filter),
    );

    return (
        <div className="h-full overflow-auto p-4" onClick={event => {
            if (event.target === event.currentTarget) select(null);
        }}>
            <div className={search ? 'flex flex-col gap-1' : 'flex flex-wrap content-start gap-4'} onClick={event => {
                if (event.target === event.currentTarget) select(null);
            }}>
                {id !== ROOT_ID && parentId && (
                    <button
                        type="button"
                        onClick={() => onNavigate(parentId)}
                        className={`flex w-28 flex-col items-center gap-2
                            rounded-lg p-3 hover:bg-gray-500/10 cursor-pointer
                            ${!readOnly && dropTarget === parentId
                                ? 'bg-accent ring-2 ring-primary'
                                : ''
                            }
                        `}
                        draggable={false}
                        onDragOver={readOnly
                            ? undefined
                            : event => handleDragOver(event, parentId)
                        }
                        onDragLeave={readOnly
                            ? undefined
                            : () => setDropTarget(null)
                        }
                        onDrop={readOnly
                            ? undefined
                            : event => void handleDrop(event, parentId)
                        }
                    >
                        <FolderUp size={64} strokeWidth={1.2} />

                        <span className="w-full text-center text-sm">
                            ..
                        </span>
                    </button>
                )}

                {visibleEntries.map(entry => (
                    <FileExplorerEntry
                        key={entry.id}
                        entry={entry}
                        selected={entry.id === selectedId}
                        readOnly={readOnly}
                        isDropTarget={dropTarget === entry.id}
                        onActivate={handleActivate}
                        onDragStart={handleDragStart}
                        onDragEnd={() => setDropTarget(null)}
                        onDragOver={handleDragOver}
                        onDragLeave={() => setDropTarget(null)}
                        onDrop={(event, id) => void handleDrop(event, id)}
                        onDelete={setDeleteEntry}
                        onRename={setRenameEntry}
                    />
                ))}
            </div>

            {!readOnly && deleteEntry && (
                <DeleteEntryDialog
                    name={deleteEntry.name}
                    open={true}
                    pending={mutating}
                    onOpenChange={open => {
                        if (!open) {
                            mutation.current?.abort();
                            setDeleteEntry(null);
                        }
                    }}
                    onDelete={async () => {
                        if (readOnly) {
                            return;
                        }

                        await mutate(async signal => {
                            await deleteEntryRequest(deleteEntry.id, signal);
                            signal.throwIfAborted();
                            setDeleteEntry(null);
                        }, 'Failed to delete entry');
                    }}
                />
            )}

            {!readOnly && renameEntry && (
                <RenameEntryDialog
                    open={true}
                    pending={mutating}
                    name={renameEntry.name}
                    onOpenChange={open => {
                        if (!open) {
                            mutation.current?.abort();
                            setRenameEntry(null);
                        }
                    }}
                    onRename={async name => {
                        if (readOnly) {
                            return;
                        }

                        await mutate(async signal => {
                            await renameEntryRequest(renameEntry.id, name, signal);
                            signal.throwIfAborted();
                            setRenameEntry(null);
                        }, 'Failed to rename entry');
                    }}
                />
            )}
        </div>
    );
}
