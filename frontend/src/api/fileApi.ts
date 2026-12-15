import { config } from '@/config';
import { keycloak } from '../auth';

const FILE_API_URL = config.FILE_API_URL.replace(/\/+$/, '');

export const ROOT_ID = '00000000-0000-0000-0000-000000000000';

export interface EntryMetadata {
  id: string;
  name: string;
  title: string | null;
  parentId: string;
  type: string;
  modifiedDate?: string | null;
  size?: number;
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

  if (!keycloak.token) {
    throw new Error('Missing access token');
  }

  headers.set('Authorization', `Bearer ${keycloak.token}`);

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
  signal?: AbortSignal,
): Promise<EntryMetadata> {
  return request<EntryMetadata>('/files', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(entry),
    signal,
  });
}

export function getEntry(id: string, signal?: AbortSignal): Promise<EntryMetadata> {
  return request<EntryMetadata>(`/files/${id}`, { signal, cache: 'no-store' });
}

export function moveEntry(
  id: string,
  parentId: string,
): Promise<EntryMetadata> {
  return request<EntryMetadata>(`/files/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ parentId }),
  });
}

export function deleteEntry(id: string): Promise<void> {
    return request<void>(`/files/${id}`, {
        method: 'DELETE',
    });
}

export function renameEntry(
    id: string,
    name: string,
): Promise<EntryMetadata> {
    return request<EntryMetadata>(`/files/${id}`, {
        method: 'PATCH',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name }),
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

export type MetadataValue = string | number | boolean | string[];

export interface MetadataDocument {
    title: string | null;
    description: string | null;
    tags: string[];
    metadata: Record<string, MetadataValue>;
}

export interface MetadataPatch {
    title?: string | null;
    description?: string | null;
    tags?: string[];
    metadata?: Record<string, MetadataValue | null>;
}

/** A response from the metadata endpoints. `etag` is null when the strong validator is missing. */
export interface MetadataResult {
    data: MetadataDocument;
    etag: string | null;
}

/** status 0: no response (network failure). `code` and `field` come from the error body. */
export class MetadataRequestError extends Error {
    readonly status: number;
    readonly code?: string;
    readonly field?: string;
    constructor(status: number, code?: string, field?: string) {
        super(status ? `File API: HTTP ${status}` : 'File API: no response');
        this.status = status;
        this.code = code;
        this.field = field;
    }
}

function metadataValues(value: unknown): value is Record<string, MetadataValue> {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
        Object.values(value).every(item => ['string', 'number', 'boolean'].includes(typeof item) ||
            (Array.isArray(item) && item.every(value => typeof value === 'string')));
}

function isMetadataDocument(value: unknown): value is MetadataDocument {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const data = value as Record<string, unknown>;
    return (data.title === null || typeof data.title === 'string') &&
        (data.description === null || typeof data.description === 'string') &&
        Array.isArray(data.tags) && data.tags.every(tag => typeof tag === 'string') &&
        metadataValues(data.metadata);
}

function strongValidator(response: Response): string | null {
    const etag = response.headers.get('ETag');
    return etag && /^"[^"]+"$/.test(etag) ? etag : null;
}

async function metadataRequest(id: string, options: RequestInit): Promise<MetadataResult> {
    if (!keycloak.token) throw new MetadataRequestError(401);
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${keycloak.token}`);
    let response: Response;
    try {
        response = await fetchWithWriteRetry(`${FILE_API_URL}/files/${id}/metadata`, {
            ...options, headers, cache: 'no-store',
        });
    } catch (error) {
        if (error instanceof WriteLockedError || options.signal?.aborted) throw error;
        throw new MetadataRequestError(0);
    }
    if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new MetadataRequestError(response.status,
            typeof body?.code === 'string' ? body.code : undefined,
            typeof body?.field === 'string' ? body.field : undefined);
    }
    const data: unknown = await response.json().catch(() => undefined);
    // A 2xx without a readable representation leaves the outcome open.
    if (!isMetadataDocument(data)) throw new MetadataRequestError(0, 'INVALID_RESPONSE');
    return { data, etag: strongValidator(response) };
}

export function getEntryMetadata(id: string, signal?: AbortSignal): Promise<MetadataResult> {
    return metadataRequest(id, { signal });
}

export function patchEntryMetadata(
    id: string, etag: string, patch: MetadataPatch, signal?: AbortSignal,
): Promise<MetadataResult> {
    return metadataRequest(id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'If-Match': etag },
        body: JSON.stringify(patch),
        signal,
    });
}

export interface DirectoryUser {
    id: string;
    username: string | null;
    displayName: string;
}

export function searchUsers(query: string, offset: number, signal: AbortSignal) {
    return request<{ users: DirectoryUser[]; hasMore: boolean }>('/users/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, offset, limit: 25 }), signal,
    });
}

export function resolveUsers(ids: string[], signal: AbortSignal) {
    return request<{ users: DirectoryUser[]; missingIds: string[] }>('/users/resolve', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }), signal,
    });
}

export type ValueSource = { kind: 'tags' } | { kind: 'field'; type: string; key: string };
export function searchValues(scope: import('@/components/ExplorerHost/protocol').ExplorerSearch['scope'],
    source: ValueSource, query: string, offset: number, signal: AbortSignal) {
    return request<{ values: string[]; hasMore: boolean }>('/search/values', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, source, query, offset }), signal,
    });
}
