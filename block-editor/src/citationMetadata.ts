import { FileApiError, getEntry, type EntryMetadata } from './fileApi';
import { parseItemUrl } from './itemUrl';

export const CITATION_FILTER = { extensions: ['cite'] } as const;

export function citationId(id: string): string | undefined {
    return parseItemUrl('kw3-item:' + id);
}

export function citationLabel(entry: EntryMetadata): string | undefined {
    if (entry.type === 'file' && /.+\.cite$/i.test(entry.name)) {
        return entry.name.slice(0, -5);
    }
}

type CitationState = { label: string } | 'loading' | 'unresolved' | 'error';
type CitationEntry = {
    value: CitationState;
    listeners: Set<() => void>;
    request?: AbortController;
};

export class CitationMetadata {
    private readonly entries = new Map<string, CitationEntry>();
    private readonly token: () => string;

    constructor(token: () => string) {
        this.token = token;
    }

    get(id: string): CitationState {
        return this.entries.get(id)?.value ?? 'loading';
    }

    subscribe(id: string, listener: () => void): () => void {
        let entry = this.entries.get(id);
        if (!entry) {
            entry = { value: 'loading', listeners: new Set() };
            this.entries.set(id, entry);
        }
        entry.listeners.add(listener);
        if (entry.value === 'loading') this.refresh(id);

        return () => {
            entry.listeners.delete(listener);
            // React can replace a node view within a single render.
            queueMicrotask(() => {
                if (entry.listeners.size || this.entries.get(id) !== entry) return;
                entry.request?.abort();
                this.entries.delete(id);
            });
        };
    }

    refresh = (id: string): void => {
        const entry = this.entries.get(id);
        if (!entry || entry.request) return;

        const request = new AbortController();
        const token = this.token();
        entry.request = request;

        const update = (value: CitationState) => {
            if (request.signal.aborted) return;
            if (typeof value !== 'string' && typeof entry.value !== 'string' &&
                value.label === entry.value.label) return;
            if (value === entry.value) return;
            entry.value = value;
            for (const listener of entry.listeners) listener();
        };

        void getEntry(id, token, request.signal, 'no-store').then(
            result => {
                const label = citationLabel(result);
                update(label ? { label } : 'unresolved');
            },
            error => update(error instanceof FileApiError && [401, 403, 404, 410].includes(error.status)
                ? 'unresolved' : 'error'),
        ).finally(() => {
            if (entry.request === request) entry.request = undefined;
        });
    };

    refreshVisible = (): void => {
        if (document.visibilityState !== 'visible') return;
        for (const id of this.entries.keys()) this.refresh(id);
    };
}
