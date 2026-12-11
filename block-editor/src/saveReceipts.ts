import type { Doc } from 'yjs';

import type { FileMetadata } from './fileApi';

import type {
    CausalDocumentSnapshot,
} from './documentSnapshot';

const SAVE_RECEIPTS_MAP = 'save-receipts';

const MAX_RECEIPTS = 128;

export interface SaveReceipt extends FileMetadata {
    readonly contentHash: string;
    readonly update: Uint8Array;
}

type StoredSaveReceipt = Omit<SaveReceipt, 'update'> & { readonly update: Uint8Array | string };

export async function hashContent(
    content: string,
): Promise<string> {
    const bytes = new TextEncoder().encode(content);

    const digest = await crypto.subtle.digest(
        'SHA-256',
        bytes,
    );

    return Array.from(
        new Uint8Array(digest),
        value => value.toString(16).padStart(2, '0'),
    ).join('');
}

function isSaveReceipt(
    value: unknown,
): value is StoredSaveReceipt {
    return (
        typeof value === 'object' &&
        value !== null &&
        'etag' in value &&
        typeof value.etag === 'string' &&
        value.etag.length > 0 &&
        'modifiedDate' in value &&
        typeof value.modifiedDate === 'number' &&
        Number.isFinite(value.modifiedDate) &&
        'contentHash' in value &&
        typeof value.contentHash === 'string' &&
        /^[0-9a-f]{64}$/.test(value.contentHash) &&
        'update' in value &&
        ((value.update instanceof Uint8Array && value.update.byteLength > 0) ||
            (typeof value.update === 'string' && value.update.length > 0))
    );
}

function decodeUpdate(update: StoredSaveReceipt['update']): Uint8Array | null {
    try {
        return update instanceof Uint8Array ? update.slice() : Uint8Array.from(atob(update), byte => byte.charCodeAt(0));
    } catch {
        return null;
    }
}

function encodeUpdate(update: Uint8Array): string {
    let bytes = '';
    for (let offset = 0; offset < update.length; offset += 8192) {
        bytes += String.fromCharCode(...update.subarray(offset, offset + 8192));
    }
    return btoa(bytes);
}

export class SaveReceipts {
    private readonly document: Doc;

    constructor(document: Doc) {
        this.document = document;
    }

    public async publish(
        snapshot: CausalDocumentSnapshot,
        canPublish: () => boolean,
        verify: (snapshot: CausalDocumentSnapshot) => boolean,
    ): Promise<void> {
        const contentHash = await hashContent(snapshot.content);
        if (!canPublish()) return;

        // Key by the byte hash so receipts also work with restore-epoch ETags.
        const etag = `"${contentHash}"`;
        const receipts = this.document.getMap<unknown>(SAVE_RECEIPTS_MAP);
        const existing = receipts.get(etag);
        if (isSaveReceipt(existing) && existing.etag === etag && existing.contentHash === contentHash) {
            const update = decodeUpdate(existing.update);
            if (update && verify({ content: snapshot.content, update })) return;
        }

        const receipt: StoredSaveReceipt = {
            etag,
            modifiedDate: Date.now(),
            contentHash,
            update: encodeUpdate(snapshot.update),
        };

        this.document.transact(() => {
            receipts.set(
                receipt.etag,
                receipt,
            );

            if (receipts.size <= MAX_RECEIPTS) {
                return;
            }

            const candidates = Array.from(
                receipts.entries(),
            )
                .filter(([etag]) => {
                    return etag !== receipt.etag;
                })
                .sort((first, second) => {
                    const firstDate =
                        isSaveReceipt(first[1])
                            ? first[1].modifiedDate
                            : 0;

                    const secondDate =
                        isSaveReceipt(second[1])
                            ? second[1].modifiedDate
                            : 0;

                    return (
                        firstDate - secondDate ||
                        first[0].localeCompare(second[0])
                    );
                });

            const excess =
                receipts.size - MAX_RECEIPTS;

            for (
                const [etag] of candidates.slice(0, excess)
            ) {
                receipts.delete(etag);
            }
        }, this);
    }

    public async find(
        metadata: FileMetadata,
        content: string,
    ): Promise<SaveReceipt | null> {
        const receipts =
            this.document.getMap<unknown>(
                SAVE_RECEIPTS_MAP,
            );

        const contentHash = await hashContent(content);

        const key = `"${contentHash}"`;
        const epoch = metadata.restoreEpoch?.replaceAll('-', '');
        const expected = epoch && epoch !== 'none'
            ? `"${epoch}${contentHash.slice(0, 32)}"`
            : key;
        if (metadata.etag !== expected) return null;
        const receipt = receipts.get(key);

        if (
            !isSaveReceipt(receipt) ||
            receipt.etag !== key ||
            receipt.contentHash !== contentHash
        ) {
            return null;
        }
        const update = decodeUpdate(receipt.update);
        if (!update?.length) return null;

        return {
            etag: metadata.etag,
            modifiedDate: receipt.modifiedDate,
            contentHash: receipt.contentHash,
            update,
        };
    }
}
