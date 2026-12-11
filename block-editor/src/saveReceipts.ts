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
): value is SaveReceipt {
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
        value.update instanceof Uint8Array &&
        value.update.byteLength > 0
    );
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

        // File API ETags are quoted SHA-256 digests of the exact PUT body.
        const etag = `"${contentHash}"`;
        const receipts = this.document.getMap<unknown>(SAVE_RECEIPTS_MAP);
        const existing = receipts.get(etag);
        if (isSaveReceipt(existing) && existing.etag === etag &&
            existing.contentHash === contentHash &&
            verify({ content: snapshot.content, update: existing.update })) {
            return;
        }

        const receipt: SaveReceipt = {
            etag,
            modifiedDate: Date.now(),
            contentHash,
            update: snapshot.update.slice(),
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

        const receipt = receipts.get(metadata.etag);

        if (
            !isSaveReceipt(receipt) ||
            receipt.etag !== metadata.etag ||
            receipt.contentHash !== contentHash
        ) {
            return null;
        }

        return {
            etag: receipt.etag,
            modifiedDate: receipt.modifiedDate,
            contentHash: receipt.contentHash,
            update: receipt.update.slice(),
        };
    }
}
