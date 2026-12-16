import assert from 'node:assert/strict';
import test from 'node:test';
import { applyUpdate, Doc, encodeStateAsUpdate, UndoManager, XmlElement, XmlText } from 'yjs';
import { createInitialDocument, serializeDocument } from '../src/document.ts';

const fragmentName = 'document-store';
const origin = Symbol('local edit');

function container(group: XmlElement, index: number): XmlElement {
    const node = group.get(index);
    assert.ok(node instanceof XmlElement);
    return node;
}

function root(doc: Doc): XmlElement {
    const node = doc.getXmlFragment(fragmentName).get(0);
    assert.ok(node instanceof XmlElement);
    return node;
}

test('nested remote edits survive undo, redo, serialization and reopening on both peers', () => {
    const a = createInitialDocument('block', JSON.stringify([
        { id: 'w', type: 'paragraph', content: 'W' },
        { id: 'x', type: 'bulletListItem', content: 'X', children: [
            { id: 'y', type: 'bulletListItem', content: 'Y' },
        ] },
    ]));
    const b = new Doc();
    const undo = new UndoManager(a.getXmlFragment(fragmentName), {
        captureTimeout: 0,
        trackedOrigins: new Set([origin]),
    });

    function sync(from: Doc, to: Doc): void {
        applyUpdate(to, encodeStateAsUpdate(from));
    }

    function snapshot(doc: Doc): string {
        const before = encodeStateAsUpdate(doc);
        const content = serializeDocument('block', doc);
        assert.deepEqual(encodeStateAsUpdate(doc), before, 'serialization must not change Yjs state');
        return content;
    }

    function expectBlocks(type: string, text: string): void {
        const expected = snapshot(a);
        assert.equal(snapshot(b), expected);
        const [parent, ...other] = JSON.parse(expected);
        assert.deepEqual(other, []);
        assert.equal(parent.id, 'w');
        assert.equal(parent.type, type);
        assert.equal(parent.content[0].text, 'W');
        assert.equal(parent.children[0].id, 'x');
        assert.equal(parent.children[0].content[0].text, text);
        assert.equal(parent.children[0].children[0].id, 'y');
        assert.equal(parent.children[0].children[0].content[0].text, 'Y');

        const reopened = createInitialDocument('block', expected);
        try {
            assert.equal(snapshot(reopened), expected);
        } finally {
            reopened.destroy();
        }
    }

    try {
        a.transact(() => {
            const parent = container(root(a), 0);
            const replacement = new XmlElement('bulletListItem');
            replacement.push([container(parent, 0).get(0).clone()]);
            parent.delete(0, 1);
            parent.insert(0, [replacement]);
        }, origin);
        sync(a, b);
        b.transact(() => {
            const group = root(b);
            const child = container(group, 1).clone();
            const nested = new XmlElement('blockGroup');
            nested.push([child]);
            group.delete(1, 1);
            container(group, 0).push([nested]);
        });
        sync(b, a);
        expectBlocks('bulletListItem', 'X');

        assert.ok(undo.undo());
        sync(a, b);
        expectBlocks('paragraph', 'X');

        // A collaborative edit before redo must still reach the same child.
        const parent = container(root(b), 0);
        const group = container(parent, 1);
        const text = container(container(group, 0), 0).get(0);
        assert.ok(text instanceof XmlText);
        text.insert(1, ' edited remotely');
        sync(b, a);

        assert.ok(undo.redo());
        sync(a, b);
        expectBlocks('bulletListItem', 'X edited remotely');
        assert.ok(undo.undo());
        sync(a, b);
        expectBlocks('paragraph', 'X edited remotely');
    } finally {
        undo.destroy();
        a.destroy();
        b.destroy();
    }
});
