import { FileApiError, getEntry, loadFile } from '../fileApi';
import { parseItemUrl } from '../itemUrl';
import { sourceTitle } from './structure';

export type SourceState =
    | { status: 'loading' }
    | {
        status: 'ready';
        title: string;
        blocks: readonly unknown[];
        etag: string;
        // The last refresh failed; the content shown is the last good one.
        stale: boolean;
    }
    | { status: 'invalid' }
    // Failures keep the last known name, if any, for the title fallback.
    | { status: 'missing'; title?: string }
    | { status: 'forbidden'; title?: string }
    | { status: 'wrongType'; title?: string }
    | { status: 'malformed'; title: string }
    | { status: 'error'; title?: string };

interface SourceEntry {
    state: SourceState;
    listeners: Set<() => void>;
    request?: AbortController;
}

const LOADING: SourceState = Object.freeze({ status: 'loading' });
const INVALID: SourceState = Object.freeze({ status: 'invalid' });

interface EntryWithRevision {
    type: string;
    name: string;
    title: string | null;
    etag?: unknown;
}

// Persisted source documents of a publication, by file UUID. Every UUID has at
// most one request in flight, however often it is imported; a response only
// applies while its request is the current one, and requests end with the
// last subscriber. Nothing here writes to the publication.
export class PublicationSources {
    private readonly entries = new Map<string, SourceEntry>();
    private readonly token: () => string;

    constructor(token: () => string) {
        this.token = token;
    }

    get = (fileId: string): SourceState => {
        const id = parseItemUrl('kw3-item:' + fileId);

        if (!id) {
            return INVALID;
        }

        return this.entries.get(id)?.state ?? LOADING;
    };

    subscribe = (fileId: string, listener: () => void): (() => void) => {
        const id = parseItemUrl('kw3-item:' + fileId);

        if (!id) {
            return () => {};
        }

        let entry = this.entries.get(id);

        if (!entry) {
            entry = { state: LOADING, listeners: new Set() };
            this.entries.set(id, entry);
        }

        const current = entry;

        current.listeners.add(listener);

        if (current.state === LOADING && !current.request) {
            this.refresh(id);
        }

        return () => {
            current.listeners.delete(listener);

            // React can replace a node view within a single render.
            queueMicrotask(() => {
                if (current.listeners.size || this.entries.get(id) !== current) {
                    return;
                }

                current.request?.abort();
                this.entries.delete(id);
            });
        };
    };

    refresh = (fileId: string): void => {
        const id = parseItemUrl('kw3-item:' + fileId);
        const entry = id ? this.entries.get(id) : undefined;

        if (!id || !entry || entry.request) {
            return;
        }

        const request = new AbortController();
        entry.request = request;

        const update = (state: SourceState): void => {
            if (request.signal.aborted || entry.request !== request) {
                return;
            }

            entry.state = state;

            for (const listener of entry.listeners) {
                listener();
            }
        };

        void this.resolve(id, entry.state, request.signal).then(
            state => {
                if (state !== entry.state) {
                    update(state);
                }
            },
            error => {
                if (request.signal.aborted) {
                    return;
                }

                update(describeFailure(error, entry.state));
            },
        ).finally(() => {
            if (entry.request === request) {
                entry.request = undefined;
            }
        });
    };

    refreshVisible = (): void => {
        if (document.visibilityState !== 'visible') {
            return;
        }

        for (const id of this.entries.keys()) {
            this.refresh(id);
        }
    };

    dispose = (): void => {
        for (const entry of this.entries.values()) {
            entry.request?.abort();
        }

        this.entries.clear();
    };

    private async resolve(
        id: string,
        previous: SourceState,
        signal: AbortSignal,
    ): Promise<SourceState> {
        const entry = await getEntry(
            id,
            this.token(),
            signal,
            'no-store',
        ) as EntryWithRevision;

        if (entry.type !== 'block') {
            return {
                status: 'wrongType',
                title: entry.type !== 'directory' ? entry.name : undefined,
            };
        }

        const title = sourceTitle(entry.name, entry.title);

        // Renames and moves only change metadata: reuse the parsed content.
        if (
            previous.status === 'ready' &&
            typeof entry.etag === 'string' &&
            `"${entry.etag}"` === previous.etag
        ) {
            return previous.title === title && !previous.stale
                ? previous
                : { ...previous, title, stale: false };
        }

        const file = await loadFile(id, this.token(), signal);

        if (
            previous.status === 'ready' &&
            previous.etag === file.etag
        ) {
            return previous.title === title && !previous.stale
                ? previous
                : { ...previous, title, stale: false };
        }

        let blocks: unknown;

        try {
            blocks = file.content.trim() === ''
                ? []
                : JSON.parse(file.content);
        } catch {
            return { status: 'malformed', title };
        }

        if (!Array.isArray(blocks)) {
            return { status: 'malformed', title };
        }

        return {
            status: 'ready',
            title,
            blocks,
            etag: file.etag,
            stale: false,
        };
    }
}

function describeFailure(error: unknown, previous: SourceState): SourceState {
    const title = 'title' in previous ? previous.title : undefined;

    if (error instanceof FileApiError) {
        if (error.status === 404 || error.status === 410) {
            return { status: 'missing', title };
        }

        if (error.status === 401 || error.status === 403) {
            return { status: 'forbidden', title };
        }
    }

    // A temporary failure keeps the last content that could be loaded.
    if (previous.status === 'ready') {
        return previous.stale ? previous : { ...previous, stale: true };
    }

    return { status: 'error', title };
}
