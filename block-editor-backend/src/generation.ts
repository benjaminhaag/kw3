import { randomUUID } from 'node:crypto';
import type { Doc } from 'yjs';
import { decodeStateVector } from 'yjs';

import type { FileMetadata } from './fileApi.ts';
import { isDocumentType } from './publication.ts';
import type { DocumentType } from './publication.ts';

export const GENERATION_MISMATCH =
    'document-generation-mismatch';

export const INVALID_GENERATION_HANDSHAKE =
    'invalid-generation-handshake';

export const DOCUMENT_TYPE_MISMATCH =
    'document-type-mismatch';

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface DocumentGeneration {
    readonly generation: string;
    readonly restoreEpoch: string;
    readonly documentType: DocumentType;
    readonly initialMetadata: Readonly<FileMetadata & { initialContentHash: string }>;
}

const generations =
    new WeakMap<Doc, DocumentGeneration>();

export interface AuthenticationMessage {
    accessToken: string;
    generation: string | null;
    documentType: DocumentType;
}

export function parseAuthenticationMessage(
    token: string,
): AuthenticationMessage {
    const message: unknown = JSON.parse(token);

    if (
        typeof message !== 'object' ||
        message === null ||
        !('accessToken' in message) ||
        !('generation' in message)
    ) {
        throw new Error('Invalid authentication message');
    }

    if (
        typeof message.accessToken !== 'string' ||
        message.accessToken.trim() === ''
    ) {
        throw new Error('Invalid access token');
    }

    if (
        message.generation !== null &&
        (
            typeof message.generation !== 'string' ||
            !UUID_PATTERN.test(message.generation)
        )
    ) {
        throw new Error('Invalid document generation');
    }

    // Clients from before publication mode only open block documents.
    const documentType = 'documentType' in message
        ? message.documentType
        : 'block';

    if (!isDocumentType(documentType)) {
        throw new Error('Invalid document type');
    }

    return {
        accessToken: message.accessToken,
        generation: message.generation,
        documentType,
    };
}

export function registerGeneration(
    document: Doc,
    metadata: FileMetadata,
    initialContentHash: string,
    documentType: DocumentType,
    restoreEpoch = 'none',
): DocumentGeneration {
    if (generations.has(document)) {
        throw new Error('Document already initialized');
    }

    const generation: DocumentGeneration = Object.freeze({
        generation: randomUUID(),
        restoreEpoch,
        documentType,

        initialMetadata: Object.freeze({
            etag: metadata.etag,
            initialContentHash,
            modifiedDate: metadata.modifiedDate,
        }),
    });

    generations.set(document, generation);

    return generation;
}

export function getGeneration(
    document: Doc,
): DocumentGeneration {
    const generation = generations.get(document);

    if (generation === undefined) {
        throw new Error('Document generation unavailable');
    }

    return generation;
}

export function verifyInitialSync(
    document: Doc,
    expectedGeneration: string | null,
    expectedDocumentType: DocumentType,
    type: number,
    payload: Uint8Array,
): DocumentGeneration {
    const generation = getGeneration(document);

    // An editor in the wrong mode would apply its own schema to the room and
    // could drop content, so it never synchronizes.
    if (expectedDocumentType !== generation.documentType) {
        throw {
            code: 4400,
            reason: DOCUMENT_TYPE_MISMATCH,
        };
    }

    if (
        expectedGeneration !== null &&
        expectedGeneration !== generation.generation
    ) {
        throw {
            code: 4409,
            reason: GENERATION_MISMATCH,
        };
    }

    if (type !== 0) {
        throw {
            code: 4400,
            reason: INVALID_GENERATION_HANDSHAKE,
        };
    }

    if (
        expectedGeneration === null &&
        decodeStateVector(payload).size !== 0
    ) {
        throw {
            code: 4400,
            reason: INVALID_GENERATION_HANDSHAKE,
        };
    }

    return generation;
}

export function createGenerationMessage(
    generation: DocumentGeneration,
): string {
    return JSON.stringify({
        type: 'document-generation',
        generation: generation.generation,
        documentType: generation.documentType,
        initialMetadata: generation.initialMetadata,
    });
}
