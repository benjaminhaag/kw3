import { config } from './config.ts';
import { documentTypeFromName } from './publication.ts';
import type { DocumentType } from './publication.ts';

const FILE_API_URL = config.FILE_API_URL.replace(/\/+$/, '');
const FILE_API_TIMEOUT = 30_000;

export interface FileMetadata {
    etag: string;
    modifiedDate: number;
}

export interface FileContent extends FileMetadata {
    content: string;
    restoreEpoch: string;
    documentType: DocumentType;
}

export async function readRestoreEpoch(id: string, accessToken: string): Promise<string | null> {
    const response = await fetch(`${FILE_API_URL}/files/${encodeURIComponent(id)}/restore-epoch`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
    });
    if (response.status === 404) {
        await response.body?.cancel();
        return null;
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error('Cannot check document restore epoch');
    }
    const { epoch } = await response.json();
    if (typeof epoch !== 'string') throw new Error('Missing document restore epoch');
    return epoch;
}

async function request(
    path: string,
    accessToken: string,
    signal: AbortSignal,
): Promise<Response> {
    const response = await fetch(`${FILE_API_URL}${path}`, {
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
        redirect: 'error',
        signal,
    });

    if (!response.ok) {
        await response.body?.cancel();

        throw new Error(
            `File API request failed: ${response.status}`,
        );
    }

    return response;
}

export async function loadFile(
    id: string,
    accessToken: string,
): Promise<FileContent> {
    const signal = AbortSignal.timeout(FILE_API_TIMEOUT);
    const path = `/files/${encodeURIComponent(id)}`;

    const entryResponse = await request(
        path,
        accessToken,
        signal,
    );

    const entry = await entryResponse.json();
    const documentType = typeof entry?.name === 'string'
        ? documentTypeFromName(entry.name)
        : undefined;

    if (
        !entry ||
        entry.id !== id ||
        entry.type !== 'file' ||
        documentType === undefined
    ) {
        throw new Error('Invalid block document');
    }

    const response = await request(
        `${path}/content`,
        accessToken,
        signal,
    );

    const etag = response.headers.get('ETag');
    const lastModified = response.headers.get('Last-Modified');

    if (!etag || !lastModified) {
        await response.body?.cancel();

        throw new Error('Missing file metadata');
    }

    const modifiedDate = Date.parse(lastModified);

    if (!Number.isFinite(modifiedDate)) {
        await response.body?.cancel();

        throw new Error('Invalid file modification date');
    }

    return {
        content: await response.text(),
        etag,
        modifiedDate,
        restoreEpoch: response.headers.get('X-Document-Restore-Epoch') ?? 'none',
        documentType,
    };
}
