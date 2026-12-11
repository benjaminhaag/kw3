import { createHash } from 'node:crypto';
import { ServerBlockNoteEditor } from '@blocknote/server-util';
import { applyUpdate, encodeStateAsUpdate } from 'yjs';
import type { Doc } from 'yjs';
import { publicationSchema, schema } from './schema.ts';
import { loadFile } from './fileApi.ts';
import { registerGeneration } from './generation.ts';
import {
    assertPublicationBlocks,
    publicationToEditorBlocks,
    serializePublication,
} from './publication.ts';
import type { DocumentType, SerializedBlock } from './publication.ts';

const DOCUMENT_FRAGMENT = 'document-store';

const editor = ServerBlockNoteEditor.create({
    schema,
});

const publicationEditor = ServerBlockNoteEditor.create({
    schema: publicationSchema,
});

type DocumentBlocks = Parameters<typeof editor.blocksToYDoc>[0];
type PublicationBlocks = Parameters<typeof publicationEditor.blocksToYDoc>[0];

function parsePublication(content: string): PublicationBlocks {
    const blocks: unknown = content.trim() === '' ? [] : JSON.parse(content);

    assertPublicationBlocks(blocks);

    // BlockNote needs one block; the empty input line is never saved.
    return (blocks.length === 0
        ? [{ type: 'paragraph', content: '' }]
        : publicationToEditorBlocks(blocks)) as PublicationBlocks;
}

// The client hashes the same serialization to recognize unchanged content.
export function serializeDocument(
    documentType: DocumentType,
    document: Doc,
): string {
    return documentType === 'publication'
        ? JSON.stringify(serializePublication(
            publicationEditor.yDocToBlocks(document, DOCUMENT_FRAGMENT) as SerializedBlock[],
        ))
        : JSON.stringify(editor.yDocToBlocks(document, DOCUMENT_FRAGMENT));
}

export function createInitialDocument(
    documentType: DocumentType,
    content: string,
): Doc {
    return documentType === 'publication'
        ? publicationEditor.blocksToYDoc(parsePublication(content), DOCUMENT_FRAGMENT)
        : editor.blocksToYDoc(parseBlocks(content), DOCUMENT_FRAGMENT);
}

function parseBlocks(content: string): DocumentBlocks {
    if (content.trim() === '') {
        return [
            {
                type: 'paragraph',
                content: '',
            },
        ];
    }

    const blocks: unknown = JSON.parse(content);

    if (!Array.isArray(blocks)) {
        throw new Error('Invalid block document content');
    }

    if (blocks.length === 0) {
        return [
            {
                type: 'paragraph',
                content: '',
            },
        ];
    }

    return blocks as DocumentBlocks;
}

export async function initializeDocument(
    document: Doc,
    id: string,
    accessToken: string,
): Promise<void> {
    const file = await loadFile(id, accessToken);

    const initialDocument = createInitialDocument(
        file.documentType,
        file.content,
    );

    try {
        applyUpdate(
            document,
            encodeStateAsUpdate(initialDocument),
        );

        const initialContentHash = createHash('sha256')
            .update(serializeDocument(file.documentType, document))
            .digest('hex');
        registerGeneration(document, {
            etag: file.etag,
            modifiedDate: file.modifiedDate,
        }, initialContentHash, file.documentType, file.restoreEpoch);
    } finally {
        initialDocument.destroy();
    }
}
