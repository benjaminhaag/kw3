
export type ExplorerTheme = 'light' | 'dark';

export interface ExplorerFilter {
    types?: readonly string[];
    exportFormats?: readonly string[];
}

export interface ExplorerSession {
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
        action: 'refresh';
    };

export type ExplorerEntry = { id: string; type: string };
export type ListingStatus = 'loading' | 'ready' | 'error';

export type ExplorerEvent =
    | { event: 'ready' }
    | { event: 'directoryChanged'; directoryId: string; previousDirectoryId: string }
    | { event: 'listingStatus'; directoryId: string; status: ListingStatus }
    | { event: 'select'; directoryId: string; entry: ExplorerEntry | null }
    | { event: 'open'; directoryId: string; entry: ExplorerEntry; newTab?: true };
