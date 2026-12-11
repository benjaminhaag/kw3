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
  id: string;
  name: string;
  parentId: string;
  type: 'file' | 'directory';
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

    const response = await fetch(`${FILE_API_URL}${path}`, {
        ...options,
        headers,
    });

    if (!response.ok) {
        throw new Error(`File API: HTTP ${response.status}`);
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
} & (
  | { type: 'directory' }
  | { type: 'file'; template: string }
);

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

export interface PublicFileTypeConfig {
    label: string;
    icon: string;
    editor: string | null;
    hideExtension: boolean;
    exportFormats: readonly string[];
    defaultExportFormat: string;
}

export type FileTypeRegistry = Record<string, PublicFileTypeConfig>;

export function getFileTypes(): Promise<FileTypeRegistry> {
    return request<FileTypeRegistry>('/file-types');
}