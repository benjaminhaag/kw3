import { config } from './config';

const base = config.FILE_API_URL.replace(/\/+$/, '');

export class FileError extends Error {
    readonly status: number;
    readonly retryAfter: number;

    constructor(status: number, retryAfter: number) {
        super('File API returned HTTP ' + status + '.');
        this.status = status;
        this.retryAfter = retryAfter;
    }
}

export async function requestContent(
    id: string, token: string, signal: AbortSignal,
    write?: { content: string; etag: string },
): Promise<Response> {
    const headers = new Headers({ Authorization: 'Bearer ' + token });
    if (write) {
        headers.set('Content-Type', 'application/octet-stream');
        headers.set('If-Match', write.etag);
    }
    const response = await fetch(base + '/files/' + encodeURIComponent(id) + '/content', {
        headers,
        method: write ? 'PUT' : 'GET',
        body: write?.content,
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
    if (!response.ok) {
        const retry = response.headers.get('Retry-After')?.trim() ?? '';
        const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
        void response.body?.cancel().catch(() => undefined);
        throw new FileError(response.status, Number.isFinite(delay) ? Math.max(0, delay) : 0);
    }
    if (!write) {
        const header = response.headers.get('X-File-Descriptor');
        const descriptor = header && JSON.parse(decodeURIComponent(header));
        if (descriptor?.id !== id || descriptor.type !== 'cite') {
            throw new Error('Invalid source descriptor.');
        }
    }
    return response;
}

export function readEtag(response: Response): string {
    const etag = response.headers.get('ETag');
    if (!etag) throw new Error('The server did not return a file ETag.');
    return etag;
}
