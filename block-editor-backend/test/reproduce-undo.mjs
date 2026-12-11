import { ServerBlockNoteEditor } from '@blocknote/server-util';
import { Doc, UndoManager, XmlElement, applyUpdate, encodeStateAsUpdate } from 'yjs';
import { schema } from '../src/schema.ts';

const editor = ServerBlockNoteEditor.create({ schema });
const a = editor.blocksToYDoc([
    { id: 'w', type: 'paragraph', content: 'W' },
    { id: 'x', type: 'bulletListItem', content: 'X' },
]);
const b = new Doc();
const fragment = a.getXmlFragment('prosemirror');
const undo = new UndoManager(fragment, { captureTimeout: 0 });

try {
    a.transact(() => {
        const parent = fragment.firstChild.get(0);
        const bullet = new XmlElement('bulletListItem');
        bullet.push([parent.get(0).get(0).clone()]);
        parent.delete(0, 1);
        parent.insert(0, [bullet]);
    });

    applyUpdate(b, encodeStateAsUpdate(a), 'remote');
    b.transact(() => {
        const group = b.getXmlFragment('prosemirror').firstChild;
        const child = group.get(1).clone();
        const nested = new XmlElement('blockGroup');
        nested.push([child]);
        group.delete(1, 1);
        group.get(0).push([nested]);
    });
    applyUpdate(a, encodeStateAsUpdate(b), 'remote');
    console.log('Before undo:', fragment.toString());
    undo.undo();
    console.log('After undo:', fragment.toString());
    const blocks = editor.yDocToBlocks(a);
    console.log('After serialization:', fragment.toString());
    if (!blocks.some(block => block.id === 'w') ||
        !blocks.some(block => block.id === 'x' || block.children.some(child => child.id === 'x'))) {
        console.error('BE-05 reproduced: serialization lost W or X.');
        process.exitCode = 1;
    }
} finally {
    undo.destroy();
    a.destroy();
    b.destroy();
}
