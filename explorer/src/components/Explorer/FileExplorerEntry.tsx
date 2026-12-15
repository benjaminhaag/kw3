import type { DragEvent } from 'react';
import { Folder, Pencil, Trash2 } from 'lucide-react';
import type { EntryMetadata } from '@/api/fileApi';
import { getFileType } from '@/lib/fileTypes';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuTrigger,
} from '../ui/context-menu';

interface FileExplorerEntryProps {
    entry: EntryMetadata;
    readOnly: boolean;
    isDropTarget: boolean;
    selected: boolean;
    onActivate: (entry: EntryMetadata, immediate: boolean, newTab: boolean) => void;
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
    readOnly,
    isDropTarget,
    selected,
    onActivate,
    onDragStart,
    onDragEnd,
    onDragOver,
    onDragLeave,
    onDrop,
    onDelete,
    onRename,
}: FileExplorerEntryProps) {
    const isDirectory = entry.type === 'directory';

    const Icon = isDirectory
        ? Folder
        : getFileType(entry.type).icon;

    const displayName = entry.name;

    const content = (
        <button
            type="button"
            aria-pressed={selected}
            draggable={!readOnly}
            onClick={event => onActivate(
                entry,
                event.shiftKey || event.ctrlKey || event.metaKey,
                event.ctrlKey || event.metaKey,
            )}
            onDragStart={readOnly
                ? undefined
                : event => onDragStart(event, entry.id)
            }
            onDragEnd={readOnly
                ? undefined
                : onDragEnd
            }
            onDragOver={!readOnly && isDirectory
                ? event => onDragOver(event, entry.id)
                : undefined
            }
            onDragLeave={!readOnly && isDirectory
                ? onDragLeave
                : undefined
            }
            onDrop={!readOnly && isDirectory
                ? event => onDrop(event, entry.id)
                : undefined
            }
            className={`flex ${entry.location ? 'w-full text-left' : 'w-28 flex-col'} items-center gap-2
                rounded-lg p-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4
                ${selected
                    ? 'bg-blue-100 ring-2 ring-blue-600 dark:bg-blue-950 dark:ring-blue-400'
                    : 'hover:bg-gray-500/10'}
                ${!readOnly && isDropTarget
                    ? 'bg-accent ring-2 ring-primary'
                    : ''
                }
            `}
        >
            <Icon aria-label={isDirectory ? "Folder" : getFileType(entry.type).label} className="shrink-0" size={entry.location ? 28 : 64} strokeWidth={1.2} />

            <span className={entry.location ? 'min-w-0 break-all text-sm' : 'w-full break-all text-center text-sm'}>
                <span>{displayName}</span>
                {entry.location && <span className="block text-xs text-muted-foreground">
                    {isDirectory ? 'Folder' : getFileType(entry.type).label} · /{entry.location.map(parent => parent.name).join(' / ')}
                </span>}
            </span>
        </button>
    );

    if (readOnly) {
        return content;
    }

    return (
        <ContextMenu>
            <ContextMenuTrigger render={<div />}>
                {content}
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