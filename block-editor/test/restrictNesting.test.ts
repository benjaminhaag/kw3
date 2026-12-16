import assert from 'node:assert/strict';
import test from 'node:test';
import { BlockNoteEditor } from '@blocknote/core';
import { Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { ySyncPluginKey } from 'y-prosemirror';
import { restrictNesting } from '../src/extensions/restrictNesting.ts';

const schema = new Schema({
    nodes: {
        doc: { content: 'blockContainer+' },
        blockContainer: { content: '(paragraph | bulletListItem) blockGroup?' },
        blockGroup: { content: 'blockContainer+' },
        paragraph: { content: 'text*' },
        bulletListItem: { content: 'text*' },
        text: {},
    },
});

for (const isUndoRedoOperation of [false, true]) {
    test(`accepts synchronized nesting (undo/redo: ${isUndoRedoOperation}) and preserves children on editing`, () => {
        const plugin = restrictNesting({ editor: BlockNoteEditor.create() }).prosemirrorPlugins![0];
        const child = schema.node('blockContainer', null, [
            schema.node('bulletListItem', null, schema.text('child')),
        ]);
        const group = schema.node('blockGroup', null, child);
        const state = EditorState.create({
            schema,
            plugins: [plugin],
            doc: schema.node('doc', null, schema.node('blockContainer', null, [
                schema.node('bulletListItem', null, schema.text('parent')),
                group,
            ])),
        });
        const change = () => state.tr.setNodeMarkup(1, schema.nodes.paragraph);
        assert.equal(state.apply(change()).doc.eq(state.doc), true);

        const synced = state.apply(change().setMeta(ySyncPluginKey, {
            isChangeOrigin: true,
            isUndoRedoOperation,
        }));
        assert.equal(synced.doc.firstChild?.firstChild?.type.name, 'paragraph');
        const edited = synced.apply(synced.tr.insertText('!', 8));
        assert.equal(edited.doc.textContent, 'parent!child');
    });
}
