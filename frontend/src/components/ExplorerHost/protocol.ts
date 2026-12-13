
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
        // Silent: the Explorer emits no select/open event when it applies this.
        action: 'setSelection';
        directoryId: string;
        entry: ExplorerEntry | null;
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

function uuid(value: unknown): value is string {
    return typeof value === 'string' &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

export function isExplorerEvent(data: unknown): data is ExplorerEvent {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    const message = data as Record<string, unknown>;
    if (message.event === 'ready') return true;
    if (!uuid(message.directoryId)) return false;
    switch (message.event) {
        case 'directoryChanged':
            return uuid(message.previousDirectoryId);
        case 'listingStatus':
            return message.status === 'ready' || message.status === 'loading' || message.status === 'error';
        case 'select':
        case 'open': {
            if ('newTab' in message && (message.event !== 'open' || message.newTab !== true)) return false;
            if (message.entry === null) return message.event === 'select';
            const entry = message.entry as Partial<ExplorerEntry> | undefined;
            return !!entry && typeof entry === 'object' && !Array.isArray(entry) &&
                uuid(entry.id) && entry.id !== '00000000-0000-0000-0000-000000000000' &&
                entry.id !== message.directoryId && typeof entry.type === 'string' &&
                /^[a-z0-9]+$/.test(entry.type) && entry.type !== 'file';
        }
        default:
            return false;
    }
}
