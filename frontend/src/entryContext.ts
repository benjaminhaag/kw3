import { createContext } from 'react';
import { ROOT_ID } from '@/api/fileApi';
import type { ExplorerEntry } from '@/components/ExplorerHost/protocol';

export interface EntryContextValue {
    directoryId: string;
    selected: ExplorerEntry | null;
    entry: ExplorerEntry;
    verified: boolean;
    readOnly: boolean;
}

export const EntryContext = createContext<EntryContextValue | null>(null);

export function directoryContext(
    directoryId: string, selected: ExplorerEntry | null, verified: boolean,
): EntryContextValue {
    const entry = selected ?? { id: directoryId, type: 'directory' };
    return { directoryId, selected, entry, verified, readOnly: entry.id === ROOT_ID };
}
