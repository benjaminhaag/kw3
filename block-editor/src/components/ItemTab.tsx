
import { useState } from 'react';
import {
    useBlockNoteEditor,
    useComponentsContext,
} from '@blocknote/react';
import type { FilePanelProps } from '@blocknote/react';
import { useItemContext } from '../ItemContext';
import { ROOT_ID } from '../fileApi';
import { createItemUrl } from '../itemUrl';
import { ExplorerHost } from './ExplorerHost/ExplorerHost';
import type { ExplorerFilter } from './ExplorerHost/protocol';

const ITEM_FILTER: ExplorerFilter = {
    exportFormats: ['svg'],
};

export function ItemTab({ blockId }: FilePanelProps) {
    const Components = useComponentsContext()!;
    const editor = useBlockNoteEditor();

    const { accessToken, theme } = useItemContext();

    const [directoryId, setDirectoryId] = useState(ROOT_ID);

    function handleOpenEntry(id: string): void {
        const block = editor.getBlock(blockId);

        if (!block || block.type !== 'image') {
            return;
        }

        editor.updateBlock(block, {
            props: {
                url: createItemUrl(id),
            },
        });
    }

    return (
        <Components.FilePanel.TabPanel>
            <div className="h-80 w-full min-w-0">
                <ExplorerHost
                    accessToken={accessToken}
                    theme={theme}
                    directoryId={directoryId}
                    readOnly={true}
                    filter={ITEM_FILTER}
                    onDirectoryChanged={setDirectoryId}
                    onOpenEntry={handleOpenEntry}
                />
            </div>
        </Components.FilePanel.TabPanel>
    );
}
