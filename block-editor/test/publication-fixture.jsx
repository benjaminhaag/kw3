import '@blocknote/core/fonts/inter.css';
import '@blocknote/shadcn/style.css';
import '../src/index.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BlockNoteEditor } from '@blocknote/core';
import { blocksToYDoc, withCollaboration, yDocToBlocks } from '@blocknote/core/yjs';
import { useCreateBlockNote } from '@blocknote/react';
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs';
import { ItemProvider } from '../src/ItemProvider';
import { useItemContext } from '../src/ItemContext';
import { captureItemLinks } from '../src/itemLinks';
import { useItemResolver } from '../src/useItemResolver';
import { publicationDictionary, publicationSchema } from '../src/publication/schema';
import { publicationStructure } from '../src/publication/publicationStructure';
import { PublicationProvider } from '../src/publication/PublicationProvider';
import { PublicationView } from '../src/publication/PublicationView';
import { serializePublication } from '../src/publication/structure';

// Two publication editors on separately synchronized Yjs documents, wired
// like BlockEditor in publication mode but without a collaboration server.
const fragment = 'document-store';
const seed = BlockNoteEditor.create({ schema: publicationSchema });
const initial = blocksToYDoc(seed, [{ type: 'paragraph' }], fragment);
const docs = { first: new Doc(), second: new Doc() };
for (const doc of Object.values(docs)) applyUpdate(doc, encodeStateAsUpdate(initial));
initial.destroy();
window.connected = true;
window.updates = 0;
docs.first.on('update', (update, origin) => {
    window.updates++;
    if (window.connected && origin !== 'remote') applyUpdate(docs.second, update, 'remote');
});
docs.second.on('update', (update, origin) => {
    window.updates++;
    if (window.connected && origin !== 'remote') applyUpdate(docs.first, update, 'remote');
});
// Reconnect: exchange what the other side has not seen.
window.reconnect = () => {
    window.connected = true;
    applyUpdate(docs.second, encodeStateAsUpdate(docs.first), 'remote');
    applyUpdate(docs.first, encodeStateAsUpdate(docs.second), 'remote');
};

export function Editor({ name }) {
    const doc = docs[name];
    const { openItem, accessToken, theme } = useItemContext();
    const resolveFileUrl = useItemResolver(accessToken, theme);
    const [editable] = useState(true);
    const editor = useCreateBlockNote(withCollaboration({
        schema: publicationSchema,
        extensions: [publicationStructure],
        dictionary: publicationDictionary,
        collaboration: {
            fragment: doc.getXmlFragment(fragment),
            user: { name, color: '#6600cc' },
        },
    }), [doc]);
    useEffect(() => {
        window[name] = editor;
        window[name + 'Serialized'] = () => JSON.stringify(
            serializePublication(yDocToBlocks(editor, doc, fragment)),
        );
        if (name === 'first') return captureItemLinks(openItem);
    }, [editor, name, openItem, doc]);
    return (
        <section id={name}>
            <PublicationProvider editor={editor} resolveFileUrl={resolveFileUrl}>
                <PublicationView editor={editor} theme={theme} editable={editable} />
            </PublicationProvider>
        </section>
    );
}

createRoot(document.getElementById('root')).render(
    <ItemProvider accessToken="test-token" theme="light">
        <Editor name="first" />
        <Editor name="second" />
    </ItemProvider>,
);
