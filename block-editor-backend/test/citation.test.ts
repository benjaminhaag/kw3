import assert from 'node:assert/strict';
import test from 'node:test';
import { ServerBlockNoteEditor } from '@blocknote/server-util';
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs';
import { schema } from '../src/schema.ts';

test('citations keep only the file ID across collaborative updates and reload', () => {
    const editor = ServerBlockNoteEditor.create({ schema });
    const fileId = 'fae8d3f0-8543-590e-9c5b-e550ddfbb377';
    const citation = { type: 'citation' as const, props: { fileId } };
    const link = {
        type: 'link' as const,
        href: 'https://example.org',
        content: [{ type: 'text' as const, text: 'Link', styles: {} }],
    };
    const fragment = 'document-store';
    const first = editor.blocksToYDoc([
        { type: 'paragraph', content: ['Before ', citation, ' after ', link] },
        { type: 'image', props: { url: 'https://example.org/image.png' } },
    ], fragment);
    const second = new Doc();
    try {
        applyUpdate(second, encodeStateAsUpdate(first));
        const blocks = JSON.parse(JSON.stringify(editor.yDocToBlocks(second, fragment)));
        assert.deepEqual(blocks[0].content[1], citation);
        assert.equal(blocks[0].content[0].text, 'Before ');
        assert.equal(blocks[0].content[2].text, ' after ');
        assert.deepEqual(blocks[0].content[3], link);
        assert.equal(blocks[1].props.url, 'https://example.org/image.png');

        const reopened = editor.blocksToYDoc(blocks, fragment);
        try {
            const reopenedBlocks = editor.yDocToBlocks(reopened, fragment);
            const paragraph = reopenedBlocks[0];

            assert.ok(paragraph);
            assert.equal(paragraph.type, 'paragraph');
            assert.ok(Array.isArray(paragraph.content));
            assert.deepEqual(
                JSON.parse(JSON.stringify(paragraph.content[1])),
                citation,
            );
        } finally {
            reopened.destroy();
        }
    } finally {
        first.destroy();
        second.destroy();
    }
});
