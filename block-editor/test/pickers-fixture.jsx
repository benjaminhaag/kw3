import '@blocknote/shadcn/style.css';
import '../src/index.css';
import { createRoot } from 'react-dom/client';
import { useCreateBlockNote, useComponentsContext } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { ItemProvider } from '../src/ItemProvider';
import { ReferenceTab } from '../src/components/ReferenceTab';
import { ItemTab } from '../src/components/ItemTab';
import { schema } from '../src/schema';

window.results = [];
const image = new URLSearchParams(location.search).has('image');

function Panel() {
    const Components = useComponentsContext();
    const tabPanel = image ? <ItemTab blockId="img" /> : <ReferenceTab
        url="" text="Manual text" showTextField={false}
        onSubmit={(url, text) => window.results.push({ url, text })} />;
    return <Components.FilePanel.Root defaultOpenTab="Choose" openTab="Choose"
        setOpenTab={() => {}} loading={false} tabs={[{ name: 'Choose', tabPanel }]} />;
}

export function Fixture() {
    const editor = useCreateBlockNote({
        schema,
        initialContent: [{ id: 'img', type: 'image' }],
        resolveFileUrl: async () => 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
    return <BlockNoteView editor={editor} filePanel={false} onChange={() => {
        const url = editor.getBlock('img')?.props.url;
        if (url) window.results.push({ url });
    }}>
        <Panel />
    </BlockNoteView>;
}

createRoot(document.getElementById('root')).render(
    <ItemProvider accessToken="test-token" theme="light"><Fixture /></ItemProvider>,
);
