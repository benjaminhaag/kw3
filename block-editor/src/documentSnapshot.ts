import {
    Doc,
    snapshot,
    encodeSnapshot,
    decodeSnapshot,
    createDocFromSnapshot,
} from 'yjs';

import type { Snapshot } from 'yjs';

export interface CausalDocumentSnapshot {
    readonly content: string;
    readonly update: Uint8Array;
}

function includesStateVector(
    current: Snapshot,
    previous: Snapshot,
): boolean {
    for (const [clientId, clock] of previous.sv) {
        const currentClock =
            current.sv.get(clientId) ?? 0;

        if (currentClock < clock) {
            return false;
        }
    }

    return true;
}

function includesDeleteSet(
    current: Snapshot,
    previous: Snapshot,
): boolean {
    for (const [clientId, ranges] of previous.ds.clients) {
        const currentRanges =
            current.ds.clients.get(clientId);

        if (currentRanges === undefined) {
            return false;
        }

        let index = 0;

        for (const range of ranges) {
            let position = range.clock;

            const end =
                range.clock + range.len;

            while (position < end) {
                const currentRange =
                    currentRanges[index];

                if (currentRange === undefined) {
                    return false;
                }

                const currentEnd =
                    currentRange.clock +
                    currentRange.len;

                if (currentEnd <= position) {
                    index++;
                    continue;
                }

                if (currentRange.clock > position) {
                    return false;
                }

                position = Math.min(
                    currentEnd,
                    end,
                );
            }
        }
    }

    return true;
}

function includesDecodedSnapshot(
    current: Snapshot,
    previous: Snapshot,
): boolean {
    return (
        includesStateVector(current, previous) &&
        includesDeleteSet(current, previous)
    );
}

export function createDocumentSnapshot(
    document: Doc,
    content: string,
): CausalDocumentSnapshot {
    return {
        content,
        update: encodeSnapshot(
            snapshot(document),
        ),
    };
}

export function includesSnapshot(
    current: CausalDocumentSnapshot,
    previous: CausalDocumentSnapshot,
): boolean {
    return includesDecodedSnapshot(
        decodeSnapshot(current.update),
        decodeSnapshot(previous.update),
    );
}

export function verifySnapshotContent(
    document: Doc,
    previous: CausalDocumentSnapshot,
    serializeDocument: (document: Doc) => string,
): boolean {
    if (document.gc) {
        return false;
    }

    const historicalDocument = new Doc();

    try {
        const currentSnapshot = snapshot(document);

        const previousSnapshot =
            decodeSnapshot(previous.update);

        if (
            !includesDecodedSnapshot(
                currentSnapshot,
                previousSnapshot,
            )
        ) {
            return false;
        }

        createDocFromSnapshot(
            document,
            previousSnapshot,
            historicalDocument,
        );

        const content = serializeDocument(
            historicalDocument,
        );

        return content === previous.content;
    } catch (error) {
        console.warn(
            '[DocumentSnapshot] Verification failed',
            error,
        );

        return false;
    } finally {
        historicalDocument.destroy();
    }
}