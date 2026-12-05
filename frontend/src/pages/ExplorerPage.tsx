import { listDirectory, ROOT_ID, type EntryMetadata } from '@/api/fileApi';
import { CreateEntryDialog } from '@/components/Explorer/CreateEntryDialog';
import { NewEntryButton, type CreateEntryType } from '@/components/Explorer/NewEntryButton';
import { FolderUp } from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import { useParams, Link } from 'react-router';
import { createEntry as createEntryRequest, renameEntry as renameEntryRequest, deleteEntry as deleteEntryRequest, getEntry, moveEntry } from '../api/fileApi';
import { FileExplorerEntry } from '@/components/Explorer/FileExplorerEntry';
import { DeleteEntryDialog } from '@/components/Explorer/DeleteEntryDialog';
import { RenameEntryDialog } from '@/components/Explorer/RenameEntryDialog';
import { getDisplayName, getFileType } from '@/lib/fileTypes';
import { toast } from 'sonner';

export default function ExplorerPage() {

    const { id = ROOT_ID } = useParams();

    const [entries, setEntries] = useState<EntryMetadata[]>([]);
    const [parentId, setParentId] = useState<string | null>(null);
    
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    
    const [createEntry, setCreateEntry] = useState<CreateEntryType | null>(null);
    const [deleteEntry, setDeleteEntry] = useState<EntryMetadata | null>(null);
    const [renameEntry, setRenameEntry] = useState<EntryMetadata | null>(null);

    const [revision, setRevision] = useState(0);

    const [dropTarget, setDropTarget] = useState<string | null>(null);

    function handleDragStart(event: DragEvent, entryId: string) {
        event.dataTransfer.setData('application/x-kw3-entry', entryId);
        event.dataTransfer.effectAllowed = 'move';
    }

    function handleDragOver(event: DragEvent, targetId: string) {
        if (!event.dataTransfer.types.includes('application/x-kw3-entry')) {
            return;
        }

        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropTarget(targetId);
    }

    async function handleDrop(event: DragEvent, targetId: string) {
        event.preventDefault();
        setDropTarget(null);

        const entryId = event.dataTransfer.getData('application/x-kw3-entry');

        if (!entryId || entryId === targetId) return;

        try {
            await moveEntry(entryId, targetId);
            setRevision(previous => previous + 1);
        } catch (error) {
            console.error('Failed to move entry', error);
        }
    }

    useEffect(() => {
        let cancelled = false;

        setLoading(true);
        setError(null);
        setEntries([]);

        Promise.all([
            listDirectory(id),
            id === ROOT_ID ? Promise.resolve(null) : getEntry(id)
        ])
            .then(([entries, directory]) => {
                if (!cancelled) {
                    setEntries(entries);
                    setParentId(directory?.parentId ?? null);
                }
            })
            .catch(error => {
                if (!cancelled) {
                    setError(error.message);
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
    }, [id, revision]);

    if (loading) {
        return <div className="p-4">Loading...</div>;
    }

    if (error) {
        return <div className="p-4 text-red-500">{error}</div>;
    }  



  return (
    <div className="h-full overflow-auto p-4">
        <div className="mb-4 flex items-center gap-2">
            <NewEntryButton onCreate={setCreateEntry} />
        </div>
      <div className="flex flex-wrap content-start gap-4">
        {id !== ROOT_ID && parentId && (
            <div
            >
                <Link
                    to={parentId === ROOT_ID ? '/files' : `/files/${parentId}`}
                    className={`flex w-28 flex-col items-center gap-2
                        rounded-lg p-3 hover:bg-gray-500/10 cursor-pointer
                        ${dropTarget === parentId ? 'bg-accent ring-2 ring-primary' : ''}
                    `}
                    draggable={false}
                    onDragOver={event => handleDragOver(event, parentId)}
                    onDragLeave={() => setDropTarget(null)}
                    onDrop={event => void handleDrop(event, parentId)}
                        >
                    <FolderUp size={64} strokeWidth={1.2} />

                    <span className="w-full text-center text-sm">
                    ..
                    </span>
                </Link>
            </div>
        )}
        {entries.map(entry => (
            <FileExplorerEntry
                key={entry.id}
                entry={entry}
                isDropTarget={dropTarget === entry.id}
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
        {createEntry && (
            <CreateEntryDialog
                open={true}
                onOpenChange={open => {
                    if (!open) setCreateEntry(null);
                }}
                
                onCreate={async name => {
                
                    if (createEntry.type === 'file') {
                        const extension = createEntry.template.slice(
                            createEntry.template.lastIndexOf('.')
                        );

                        if (!name.toLowerCase().endsWith(extension.toLowerCase())) {
                            name += extension;
                        }
                    }

                    try {
                        await createEntryRequest({
                            ...createEntry,
                            name,
                            parentId: id
                        });

                        setCreateEntry(null);
                        setRevision(previous => previous + 1);
                    } catch (error) {
                        console.error('Failed to create entry', error);
                        toast.error('Failed to create entry');
                    }
                }}
            />
        )}
        {deleteEntry && (
            <DeleteEntryDialog
                name={deleteEntry.name}
                open={true}
                onOpenChange={open => {
                    if (!open) setDeleteEntry(null);
                }}
                onDelete={async () => {
                    try {
                        await deleteEntryRequest(deleteEntry.id);

                        setDeleteEntry(null);
                        setRevision(previous => previous + 1);
                    } catch (error) {
                        console.error('Failed to delete entry', error);
                        toast.error('Failed to delete entry');
                    }
                }}
            />
        )}
        {renameEntry && (
            <RenameEntryDialog
                open={true}
                name={renameEntry.type === 'directory'
                    ? renameEntry.name
                    : getDisplayName(renameEntry.name)
                }
                onOpenChange={open => {
                    if (!open) setRenameEntry(null);
                }}
                onRename={async name => {
                    if (renameEntry.type === 'file') {
                        const fileType = getFileType(renameEntry.name);

                        if (
                            fileType.hideExtension &&
                            !name.toLowerCase().endsWith(
                                fileType.extension.toLowerCase()
                            )
                        ) {
                            name += fileType.extension;
                        }
                    }

                    try {
                        await renameEntryRequest(renameEntry.id, name);

                        setRenameEntry(null);
                        setRevision(previous => previous + 1);
                    } catch (error) {
                        console.error('Failed to rename entry', error);
                        toast.error('Failed to rename entry');
                    }
                }}
            />
        )}
    </div>
  );
}