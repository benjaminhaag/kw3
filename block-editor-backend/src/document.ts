import { createHash } from 'node:crypto';
import { ServerBlockNoteEditor } from '@blocknote/server-util';
import { applyUpdate, encodeStateAsUpdate } from 'yjs';
import type { Doc } from 'yjs';
import { schema } from './schema.ts';
import { loadFile } from './fileApi.ts';
import { registerGeneration } from './generation.ts';

const DOCUMENT_FRAGMENT = 'document-store';

const editor = ServerBlockNoteEditor.create({
    schema,
});

type DocumentBlocks = Parameters<typeof editor.blocksToYDoc>[0];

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
    const blocks = parseBlocks(file.content);

    const initialDocument = editor.blocksToYDoc(
        blocks,
        DOCUMENT_FRAGMENT,
    );

    try {
        applyUpdate(
            document,
            encodeStateAsUpdate(initialDocument),
        );

        const initialContentHash = createHash('sha256')
            .update(JSON.stringify(editor.yDocToBlocks(document, DOCUMENT_FRAGMENT)))
            .digest('hex');
        registerGeneration(document, {
            etag: file.etag,
            modifiedDate: file.modifiedDate,
        }, initialContentHash, file.restoreEpoch);
    } finally {
        initialDocument.destroy();
    }
}
