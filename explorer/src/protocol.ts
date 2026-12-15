
export type ExplorerTheme = 'light' | 'dark';

export interface ExplorerFilter {
    types?: readonly string[];
    exportFormats?: readonly string[];
}

export interface ExplorerSearch {
    scope: { mode: 'workspace' | 'recursive' | 'children'; directoryId: string };
    text: string;
    types: string[];
    tags: string[];
    fields: Array<{ type: string; key: string; text?: string; values?: string[];
        value?: number | string | boolean; min?: number | string; max?: number | string }>;
    offset: number;
    limit: number;
}

export interface ExplorerSession {
    search?: ExplorerSearch | null;
    queryRevision?: number;
    accessToken: string;
    theme: ExplorerTheme;
    directoryId: string;
    readOnly: boolean;
    filter?: ExplorerFilter;
}

export type ExplorerAction =
    | ({
        action: 'init';
    } & ExplorerSession)
    | { action: 'setSearch'; directoryId: string; queryRevision: number; search: ExplorerSearch | null }
    | {
        action: 'updateAccessToken';
        accessToken: string;
    }
    | {
        action: 'updateTheme';
        theme: ExplorerTheme;
    }
    | {
        action: 'updateFilter';
        filter?: ExplorerFilter;
    }
    | {
        action: 'navigate';
        directoryId: string;
    }
    | {
        action: 'clearSelection';
        directoryId: string;
        id: string;
    }
    | {
        // Programmatic, silent: emits no select or open event when applied.
        action: 'setSelection';
        directoryId: string;
        entry: ExplorerEntry | null;
    }
    | {
        action: 'refresh';
    };

export type ExplorerEntry = { id: string; type: string };
export type ListingStatus = 'loading' | 'ready' | 'error';

export type ExplorerEvent = { queryRevision?: number } & (
    | { event: 'ready' }
    | { event: 'directoryChanged'; directoryId: string; previousDirectoryId: string }
    | { event: 'listingStatus'; directoryId: string; status: ListingStatus; hasMore?: boolean; empty?: boolean }
    | { event: 'select'; directoryId: string; entry: ExplorerEntry | null; invalidated?: true }
    | { event: 'open'; directoryId: string; entry: ExplorerEntry; newTab?: true });
