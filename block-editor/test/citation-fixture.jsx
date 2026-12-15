import '@blocknote/core/fonts/inter.css';
import '@blocknote/shadcn/style.css';
import '../src/index.css';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BlockNoteEditor } from '@blocknote/core';
import { blocksToYDoc, withCollaboration } from '@blocknote/core/yjs';
import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { TextSelection } from 'prosemirror-state';
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs';
import { EditorSlashMenu } from '../src/EditorSlashMenu';
import { ItemProvider } from '../src/ItemProvider';
import { useItemContext } from '../src/ItemContext';
import { captureItemLinks } from '../src/itemLinks';
import { schema } from '../src/schema';

const fragment = 'document-store';
const seed = BlockNoteEditor.create({ schema });
const initial = blocksToYDoc(seed, [{ type: 'paragraph', content: 'Before  after' }], fragment);
const first = new Doc();
const second = new Doc();
for (const doc of [first, second]) applyUpdate(doc, encodeStateAsUpdate(initial));
initial.destroy();
first.on('update', update => applyUpdate(second, update));
second.on('update', update => applyUpdate(first, update));

export function Editor({ name, doc }) {
    const { openItem } = useItemContext();
    const editor = useCreateBlockNote(withCollaboration({
        schema,
        collaboration: {
            fragment: doc.getXmlFragment(fragment),
            user: { name, color: '#6600cc' },
        },
    }), [doc]);
    useEffect(() => {
        window[name] = editor;
        if (name === 'first') return captureItemLinks(openItem);
    }, [editor, name, openItem]);
    return <section id={name}><BlockNoteView editor={editor} slashMenu={false}>
        <EditorSlashMenu />
    </BlockNoteView></section>;
}

window.placeCursor = (start, end = start) => {
    const view = window.first.prosemirrorView;
    let position;
    view.state.doc.descendants((node, offset) => {
        if (node.isTextblock && position === undefined) position = offset + 1;
    });
    view.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, position + start, position + end)));
};

createRoot(document.getElementById('root')).render(
    <ItemProvider accessToken="test-token" theme="light">
        <Editor name="first" doc={first} />
        <Editor name="second" doc={second} />
    </ItemProvider>,
);
