import { config } from "@/config";

const FILE_API_URL = config.FILE_API_URL.replace(/\/+$/, '');

let accessToken: string | null = null;

export function setAccessToken(token: string): void {
    accessToken = token;
}

export function clearAccessToken(): void {
    accessToken = null;
}

export const ROOT_ID = '00000000-0000-0000-0000-000000000000';

export interface EntryMetadata {
  location?: { id: string; name: string }[];
  id: string;
  name: string;
  title: string | null;
  parentId: string;
  type: string;
}

const WRITE_RETRY_BUDGET = 15_000;
const WRITE_RETRY_INITIAL = 500;
const WRITE_RETRY_MAX = 3_000;

export class WriteLockedError extends Error {
    constructor() {
        super('This area is temporarily read-only. Please try again shortly.');
    }
}

function waitForRetry(delay: number, signal?: AbortSignal | null): Promise<void> {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
        }, delay);
        function abort() {
            clearTimeout(timer);
            reject(signal?.reason);
        }
        signal?.addEventListener('abort', abort, { once: true });
    });
}

async function fetchWithWriteRetry(url: string, options: RequestInit): Promise<Response> {
    const deadline = performance.now() + WRITE_RETRY_BUDGET;
    let backoff = WRITE_RETRY_INITIAL;
    while (true) {
        options.signal?.throwIfAborted();
        const response = await fetch(url, options);
        if (!options.method || options.method === 'GET' || response.status !== 423) {
            return response;
        }
        const payload = await response.json().catch(() => null);
        if (payload?.code !== 'WRITE_LOCKED') {
            return response;
        }
        const header = response.headers.get('Retry-After');
        const retryAfter = header && /^\d+$/.test(header)
            ? Number(header) * 1_000
            : header ? Date.parse(header) - Date.now() : 0;
        const delay = Math.max(backoff + Math.random() * 100, retryAfter || 0);
        if (performance.now() + delay >= deadline) {
            throw new WriteLockedError();
        }
        await waitForRetry(delay, options.signal);
        if (performance.now() >= deadline) {
            throw new WriteLockedError();
        }
        backoff = Math.min(backoff * 2, WRITE_RETRY_MAX);
    }
}

async function request<T>(
    path: string,
    options: RequestInit = {},
): Promise<T> {
    const headers = new Headers(options.headers);

    if (!accessToken) {
        throw new Error('Missing access token');
    }

    headers.set('Authorization', `Bearer ${accessToken}`);

    const response = await fetchWithWriteRetry(`${FILE_API_URL}${path}`, {
        ...options,
        headers,
    });

    if (!response.ok) {
        throw Object.assign(new Error(`File API: HTTP ${response.status}`), { status: response.status });
    }

    if (response.status === 204) {
        return undefined as T;
    }

    return response.json() as Promise<T>;
}

export function listDirectory(
  id: string = ROOT_ID,
): Promise<EntryMetadata[]> {
  return request<EntryMetadata[]>(`/files/${id}/children`);
}

export type CreateEntryRequest = {
  name: string;
  parentId: string;
  type: string;
};

export function createEntry(
  entry: CreateEntryRequest,
): Promise<EntryMetadata> {
  return request<EntryMetadata>('/files', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(entry),
  });
}

export function getEntry(id: string): Promise<EntryMetadata> {
  return request<EntryMetadata>(`/files/${id}`);
}

export function moveEntry(
  id: string,
  parentId: string,
  signal?: AbortSignal,
): Promise<EntryMetadata> {
  return request<EntryMetadata>(`/files/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ parentId }),
    signal,
  });
}

export function deleteEntry(id: string, signal?: AbortSignal): Promise<void> {
    return request<void>(`/files/${id}`, {
        method: 'DELETE',
        signal,
    });
}

export function renameEntry(
    id: string,
    name: string,
    signal?: AbortSignal,
): Promise<EntryMetadata> {
    return request<EntryMetadata>(`/files/${id}`, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name }),
        signal,
    });
}

type FieldBase = { key: string; label: string; description?: string; required?: boolean };
export type MetadataField = FieldBase & (
    | { type: 'string' | 'text'; default?: string; minLength?: number; maxLength?: number }
    | { type: 'select'; default?: string; options: { value: string; label: string }[] }
    | { type: 'number'; default?: number; min?: number; max?: number }
    | { type: 'boolean'; default?: boolean }
    | { type: 'date'; default?: string }
    | { type: 'stringSet'; valueProvider?: 'users'; default?: string[] }
);

export interface PublicFileTypeConfig {
    metadataFields?: readonly MetadataField[];
    label: string;
    icon: string;
    editor: string | null;
    exportFormats: readonly string[];
    defaultExportFormat: string;
}

export type FileTypeRegistry = Record<string, PublicFileTypeConfig>;

export function getFileTypes(): Promise<FileTypeRegistry> {
    return request<FileTypeRegistry>('/file-types');
}

export function searchEntries(query: import('../protocol').ExplorerSearch, signal: AbortSignal) {
    return request<{ entries: EntryMetadata[]; hasMore: boolean }>('/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query), signal,
    });
}
