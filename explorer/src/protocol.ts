
export type ExplorerTheme = 'light' | 'dark';

export interface ExplorerFilter {
    extensions?: readonly string[];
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
        action: 'refresh';
    };

export type ExplorerEvent =
    | {
        event: 'ready';
    }
    | {
        event: 'directoryChanged';
        directoryId: string;
    }
    | {
        event: 'openEntry';
        id: string;
        newTab?: boolean;
    };
