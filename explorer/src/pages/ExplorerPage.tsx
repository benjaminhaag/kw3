
import {
    listDirectory,
    ROOT_ID,
    type EntryMetadata,
    renameEntry as renameEntryRequest,
    deleteEntry as deleteEntryRequest,
    getEntry,
    moveEntry,
    WriteLockedError,
} from '@/api/fileApi';
import { FolderUp } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { FileExplorerEntry } from '@/components/Explorer/FileExplorerEntry';
import { DeleteEntryDialog } from '@/components/Explorer/DeleteEntryDialog';
import { RenameEntryDialog } from '@/components/Explorer/RenameEntryDialog';
import { getDisplayName, getFileType } from '@/lib/fileTypes';
import { toast } from 'sonner';
import type { ExplorerFilter } from '@/protocol';
import { matchesEntryFilter } from '@/lib/entryFilter';

interface ExplorerPageProps {
    directoryId: string;
    readOnly: boolean;
    refreshRevision: number;
    filter?: ExplorerFilter;
    onNavigate: (id: string) => void;
    onOpenEntry: (id: string, newTab: boolean) => void;
}

export default function ExplorerPage({
    directoryId: id,
    readOnly,
    refreshRevision,
    filter,
    onNavigate,
    onOpenEntry,
}: ExplorerPageProps) {
    const [entries, setEntries] = useState<EntryMetadata[]>([]);
    const [parentId, setParentId] = useState<string | null>(null);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const [deleteEntry, setDeleteEntry] =
        useState<EntryMetadata | null>(null);

    const [renameEntry, setRenameEntry] =
        useState<EntryMetadata | null>(null);

    const [revision, setRevision] = useState(0);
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

    function handleActivate(entry: EntryMetadata, newTab: boolean): void {
        if (entry.type === 'directory') {
            onNavigate(entry.id);
        } else {
            onOpenEntry(entry.id, newTab);
        }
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

    useEffect(() => {
        let cancelled = false;

        setLoading(true);
        setError(null);
        setEntries([]);
        setParentId(null);

        Promise.all([
            listDirectory(id),
            id === ROOT_ID
                ? Promise.resolve(null)
                : getEntry(id),
        ])
            .then(([entries, directory]) => {
                if (!cancelled) {
                    setEntries(entries);
                    setParentId(directory?.parentId ?? null);
                }
            })
            .catch(error => {
                if (!cancelled) {
                    setError(
                        error instanceof Error
                            ? error.message
                            : 'Failed to load directory',
                    );
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [id, revision, refreshRevision]);

    if (loading) {
        return <div className="p-4">Loading...</div>;
    }

    if (error) {
        return (
            <div className="p-4 text-red-500">
                {error}
            </div>
        );
    }

    const visibleEntries = entries.filter(
        entry => matchesEntryFilter(entry, filter),
    );

    return (
        <div className="h-full overflow-auto p-4">
            <div className="flex flex-wrap content-start gap-4">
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
                    name={renameEntry.type === 'directory'
                        ? renameEntry.name
                        : getDisplayName(renameEntry.name)
                    }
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

                        if (renameEntry.type === 'file') {
                            const fileType = getFileType(renameEntry.name);

                            if (
                                fileType.hideExtension &&
                                !name.toLowerCase().endsWith(
                                    fileType.extension.toLowerCase(),
                                )
                            ) {
                                name += fileType.extension;
                            }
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
