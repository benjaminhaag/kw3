import '@blocknote/core/fonts/inter.css';
import '@blocknote/shadcn/style.css';
import '../src/index.css';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BlockNoteEditor } from '@blocknote/core';
import { blocksToYDoc, withCollaboration, yDocToBlocks } from '@blocknote/core/yjs';
import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs';
import { ItemProvider } from '../src/ItemProvider';
import { useItemContext } from '../src/ItemContext';
import { useItemResolver } from '../src/useItemResolver';
import { schema } from '../src/schema';
import { publicationDictionary, publicationSchema } from '../src/publication/schema';
import { publicationStructure } from '../src/publication/publicationStructure';
import { PublicationProvider } from '../src/publication/PublicationProvider';
import { PublicationView } from '../src/publication/PublicationView';
import { BlockOutline, OutlineLayout, PublicationOutline } from '../src/outline/Outline';

// The editor outline beside a block or publication editor (?mode=block|publication),
// wired like BlockEditor, with a second editor on a synchronized Yjs document
// for remote changes. Embedded in a host (?hostOrigin), it answers the editor
// protocol's handshake like an editor, so the host's overlay coordination applies.
const mode = new URLSearchParams(location.search).get('mode') === 'publication' ? 'publication' : 'block';
const editorSchema = mode === 'publication' ? publicationSchema : schema;
const fragment = 'document-store';
const seed = BlockNoteEditor.create({ schema: editorSchema });
const initial = blocksToYDoc(seed, [{ type: 'paragraph' }], fragment);
const docs = { first: new Doc(), second: new Doc() };
for (const doc of Object.values(docs)) applyUpdate(doc, encodeStateAsUpdate(initial));
initial.destroy();
window.updates = 0;
docs.first.on('update', (update, origin) => {
    window.updates++;
    if (origin !== 'remote') applyUpdate(docs.second, update, 'remote');
});
docs.second.on('update', (update, origin) => {
    window.updates++;
    if (origin !== 'remote') applyUpdate(docs.first, update, 'remote');
});

const hostOrigin = new URLSearchParams(location.search).get('hostOrigin');
if (hostOrigin && window.parent !== window) window.parent.postMessage({ event: 'ready' }, hostOrigin);

const statusBar = <div className="sticky top-0 z-10 h-9 border-b bg-background px-4 py-2 text-sm" role="status">Fixture</div>;

export function Editor({ name, outline }) {
    const doc = docs[name];
    const { theme, accessToken } = useItemContext();
    const resolveFileUrl = useItemResolver(accessToken, theme);
    const editor = useCreateBlockNote(withCollaboration({
        schema: editorSchema,
        ...(mode === 'publication' ? { extensions: [publicationStructure], dictionary: publicationDictionary } : {}),
        collaboration: { fragment: doc.getXmlFragment(fragment), user: { name, color: '#6600cc' } },
    }), [doc]);
    useEffect(() => {
        window[name] = editor;
        window[name + 'Serialized'] = () => JSON.stringify(yDocToBlocks(editor, doc, fragment));
    }, [editor, name, doc]);
    if (mode === 'publication') {
        const view = <PublicationView editor={editor} theme={theme} editable={true} />;
        return (
            <PublicationProvider editor={editor} resolveFileUrl={resolveFileUrl}>
                {outline ? <OutlineLayout outline={<PublicationOutline editor={editor} />}>{statusBar}{view}</OutlineLayout> : view}
            </PublicationProvider>
        );
    }
    const view = <BlockNoteView editor={editor} theme={theme} />;
    return outline ? <OutlineLayout outline={<BlockOutline editor={editor} />}>{statusBar}{view}</OutlineLayout> : view;
}

// The sticky status bar's height, as App.tsx publishes it.
document.documentElement.style.setProperty('--kw-chrome-top', '36px');

createRoot(document.getElementById('root')).render(
    <ItemProvider accessToken="test-token" theme="light">
        <section id="first"><Editor name="first" outline /></section>
        <section id="second" hidden><Editor name="second" /></section>
    </ItemProvider>,
);
