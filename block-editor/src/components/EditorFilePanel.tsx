import {
    EmbedTab,
    FilePanel,
    useBlockNoteEditor,
} from '@blocknote/react';
import type { FilePanelProps } from '@blocknote/react';
import { ItemTab } from './ItemTab';

export function EditorFilePanel(props: FilePanelProps) {
    const editor = useBlockNoteEditor();
    const block = editor.getBlock(props.blockId);

    if (block?.type !== 'image') {
        return <FilePanel {...props} />;
    }

    return (
        <FilePanel
            {...props}
            defaultOpenTab="Select item"
            tabs={[
                {
                    name: 'Select item',
                    tabPanel: <ItemTab {...props} />,
                },
                {
                    name: 'Embed link',
                    tabPanel: <EmbedTab {...props} />,
                },
            ]}
        />
    );
}