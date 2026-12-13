import { config } from './config';
import type { EditorTheme } from './protocol';

const FILE_API_URL = config.FILE_API_URL.replace(/\/+$/, '');
const FILE_API_TIMEOUT = 30_000;

export const ROOT_ID = '00000000-0000-0000-0000-000000000000';

export interface EntryMetadata {
    id: string;
    name: string;
    title: string | null;
    parentId: string;
    type: string;
}

export interface FileMetadata {
    etag: string;
    modifiedDate: number;
    restoreEpoch?: string | null;
}

export interface FileContent extends FileMetadata {
    content: string;
    restoreEpoch: string | null;
}

type FieldBase = { key: string; label: string; description?: string; required?: boolean };
export type MetadataField = FieldBase & (
    | { type: 'string' | 'text'; default?: string; minLength?: number; maxLength?: number }
    | { type: 'select'; default?: string; options: { value: string; label: string }[] }
    | { type: 'number'; default?: number; min?: number; max?: number }
    | { type: 'boolean'; default?: boolean }
    | { type: 'date'; default?: string }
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

export class FileConflictError extends Error {
    constructor() {
        super('File has been modified externally');

        this.name = 'FileConflictError';
    }
}

export class FileApiError extends Error {
    readonly status: number;
    readonly retryAfter: number | null;

    constructor(
        status: number,
        message: string,
        retryAfter: number | null = null,
    ) {
        super(message);

        this.name = 'FileApiError';
        this.status = status;
        this.retryAfter = retryAfter;
    }

    get retryable(): boolean {
        return (
            this.status === 408 ||
            this.status === 429 ||
            this.status === 500 ||
            this.status === 502 ||
            this.status === 503 ||
            this.status === 504
        );
    }
}

export class FileWriteLockedError extends FileApiError {
    constructor(retryAfter: number | null) {
        super(423, 'This file is temporarily read-only', retryAfter);
    }
}

export class FileRestoredError extends Error {}

export class FileNetworkError extends Error {
    constructor(cause: unknown) {
        super('File API network request failed', { cause });

        this.name = 'FileNetworkError';
    }
}

export class FileTimeoutError extends Error {
    constructor() {
        super('File API request timed out');

        this.name = 'FileTimeoutError';
    }
}

export function isRetryableFileError(error: unknown): boolean {
    return (
        error instanceof FileNetworkError ||
        error instanceof FileTimeoutError ||
        (error instanceof FileApiError && error.retryable)
    );
}

function readRetryAfter(response: Response): number | null {
    const value = response.headers.get('Retry-After')?.trim();

    if (!value) {
        return null;
    }

    if (/^\d+$/.test(value)) {
        const delay = Number(value) * 1_000;

        return Number.isFinite(delay) ? delay : null;
    }

    const timestamp = Date.parse(value);

    return Number.isFinite(timestamp)
        ? Math.max(0, timestamp - Date.now())
        : null;
}

function readFileMetadata(response: Response): FileMetadata {
    const etag = response.headers.get('ETag');

    if (!etag) {
        throw new Error('Missing file ETag');
    }

    const lastModified = response.headers.get('Last-Modified');

    if (!lastModified) {
        throw new Error('Missing Last-Modified header');
    }

    const modifiedDate = Date.parse(lastModified);

    if (!Number.isFinite(modifiedDate)) {
        throw new Error('Invalid Last-Modified header');
    }

    return {
        etag,
        modifiedDate,
        restoreEpoch: response.headers.get('X-Document-Restore-Epoch'),
    };
}

async function fileApiFetch(
    path: string,
    options: RequestInit,
    timeout = FILE_API_TIMEOUT,
): Promise<Response> {
    const timeoutSignal = AbortSignal.timeout(timeout);

    const signal = options.signal
        ? AbortSignal.any([options.signal, timeoutSignal])
        : timeoutSignal;

    try {
        return await fetch(`${FILE_API_URL}${path}`, {
            ...options,
            signal,
        });
    } catch (error) {
        if (options.signal?.aborted) {
            throw error;
        }

        if (timeoutSignal.aborted) {
            throw new FileTimeoutError();
        }

        if (error instanceof TypeError) {
            throw new FileNetworkError(error);
        }

        throw error;
    }
}

export async function loadFile(
    id: string,
    accessToken: string,
    signal?: AbortSignal,
): Promise<FileContent> {
    const response = await fileApiFetch(
        `/files/${encodeURIComponent(id)}/content`,
        {
            cache: 'no-store',
            headers: {
                Authorization: `Bearer ${accessToken}`,
            },
            signal,
        },
    );

    if (!response.ok) {
        throw new FileApiError(
            response.status,
            `Failed to load file: ${response.status}`,
            readRetryAfter(response),
        );
    }

    return {
        ...readFileMetadata(response),
        restoreEpoch: response.headers.get('X-Document-Restore-Epoch'),
        content: await response.text(),
    };
}

export async function saveFile(
    id: string,
    accessToken: string,
    content: string,
    etag: string,
    generation: string,
    signal?: AbortSignal,
): Promise<FileMetadata> {
    const response = await fileApiFetch(
        `/files/${encodeURIComponent(id)}/content`,
        {
            method: 'PUT',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/octet-stream',
                'If-Match': etag,
                'X-Document-Generation': generation,
            },
            body: content,
            signal,
        },
    );

    if (response.status === 412) {
        if ((await response.json().catch(() => null))?.code === 'DOCUMENT_RESTORED') {
            throw new FileRestoredError();
        }
        throw new FileConflictError();
    }

    if (response.status === 423 &&
        (await response.json().catch(() => null))?.code === 'WRITE_LOCKED') {
        throw new FileWriteLockedError(readRetryAfter(response));
    }

    if (!response.ok) {
        throw new FileApiError(
            response.status,
            `Failed to save file: ${response.status}`,
            readRetryAfter(response),
        );
    }

    return readFileMetadata(response);
}

export async function getFileTypes(
    accessToken: string,
    signal?: AbortSignal,
): Promise<FileTypeRegistry> {
    const response = await fileApiFetch('/file-types', {
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
        signal,
    });

    if (!response.ok) {
        throw new FileApiError(
            response.status,
            `Failed to get file types: ${response.status}`,
            readRetryAfter(response),
        );
    }

    return response.json();
}

export async function listDirectory(
    id: string,
    accessToken: string,
    signal?: AbortSignal,
): Promise<EntryMetadata[]> {
    const response = await fileApiFetch(
        `/files/${encodeURIComponent(id)}/children`,
        {
            headers: {
                Authorization: `Bearer ${accessToken}`,
            },
            signal,
        },
    );

    if (!response.ok) {
        throw new FileApiError(
            response.status,
            `Failed to list directory: ${response.status}`,
            readRetryAfter(response),
        );
    }

    return response.json();
}

export async function getEntry(
    id: string,
    accessToken: string,
    signal?: AbortSignal,
    cache?: RequestCache,
): Promise<EntryMetadata> {
    const response = await fileApiFetch(
        `/files/${encodeURIComponent(id)}`,
        {
            cache,
            headers: {
                Authorization: `Bearer ${accessToken}`,
            },
            signal,
        },
    );

    if (!response.ok) {
        throw new FileApiError(
            response.status,
            `Failed to get entry: ${response.status}`,
            readRetryAfter(response),
        );
    }

    return response.json();
}

export async function exportItem(
    id: string,
    format: string,
    theme: EditorTheme,
    accessToken: string,
    signal?: AbortSignal,
): Promise<Blob> {
    const query = new URLSearchParams({ theme });

    const response = await fileApiFetch(
        `/files/${encodeURIComponent(id)}/export/${encodeURIComponent(format)}?${query}`,
        {
            headers: {
                Authorization: `Bearer ${accessToken}`,
            },
            signal,
        },
        45_000,
    );

    if (!response.ok) {
        throw new FileApiError(
            response.status,
            `Failed to export item: ${response.status}`,
            readRetryAfter(response),
        );
    }

    const blob = await response.blob();

    if (
        format === 'svg' &&
        blob.type.split(';')[0] !== 'image/svg+xml'
    ) {
        throw new Error('Invalid SVG export content type');
    }

    return blob;
}
