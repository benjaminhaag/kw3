import { type DragEvent } from 'react';
import { Link } from 'react-router';
import { Folder, Pencil, Trash2 } from 'lucide-react';
import { type EntryMetadata } from '@/api/fileApi';
import { getDisplayName, getFileType } from '@/lib/fileTypes';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '../ui/context-menu';

interface FileExplorerEntryProps {
    entry: EntryMetadata;
    isDropTarget: boolean;
    onDragStart: (event: DragEvent, id: string) => void;
    onDragEnd: () => void;
    onDragOver: (event: DragEvent, id: string) => void;
    onDragLeave: () => void;
    onDrop: (event: DragEvent, id: string) => void;
    onDelete: (entry: EntryMetadata) => void;
    onRename: (entry: EntryMetadata) => void;
}

export function FileExplorerEntry({
    entry,
    isDropTarget,
    onDragStart,
    onDragEnd,
    onDragOver,
    onDragLeave,
    onDrop,
    onDelete,
    onRename
}: FileExplorerEntryProps) {

    const isDirectory = entry.type === 'directory';

    const Icon = isDirectory
        ? Folder
        : getFileType(entry.name).icon;

    const displayName = isDirectory
        ? entry.name
        : getDisplayName(entry.name);

    return (
        <ContextMenu>
            <ContextMenuTrigger render={<div />}>
                <div
                    draggable
                    onDragStart={event => onDragStart(event, entry.id)}
                    onDragEnd={onDragEnd}
                >
                    <div
                        draggable
                        onDragStart={event => onDragStart(event, entry.id)}
                        onDragEnd={onDragEnd}
                    >
                        <Link
                            draggable={false}
                            to={isDirectory
                                ? `/files/${entry.id}`
                                : `/editor/${entry.id}`
                            }
                            target={isDirectory ? undefined : '_blank'}
                            rel={isDirectory ? undefined : 'noopener noreferrer'}
                            className={`flex w-28 flex-col items-center gap-2
                                rounded-lg p-3 hover:bg-gray-500/10 cursor-pointer
                                ${isDropTarget ? 'bg-accent ring-2 ring-primary' : ''}
                            `}
                            onDragOver={isDirectory
                                ? event => onDragOver(event, entry.id)
                                : undefined
                            }
                            onDragLeave={onDragLeave}
                            onDrop={isDirectory
                                ? event => onDrop(event, entry.id)
                                : undefined
                            }
                        >
                            <Icon size={64} strokeWidth={1.2} />

                            <span className="w-full break-all text-center text-sm">
                                {displayName}
                            </span>
                        </Link>
                    </div>
                </div>
            </ContextMenuTrigger>

            <ContextMenuContent className="w-48">
                <ContextMenuItem onClick={() => onRename(entry)}>
                    <Pencil />
                    Rename
                </ContextMenuItem>

                <ContextMenuSeparator />

                <ContextMenuItem
                    variant="destructive"
                    onClick={() => onDelete(entry)}
                >
                    <Trash2 />
                    Delete
                </ContextMenuItem>
            </ContextMenuContent>
        </ContextMenu>
    );
}