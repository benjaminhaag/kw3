import { useState } from 'react';
import {
    useBlockNoteEditor,
    useComponentsContext,
} from '@blocknote/react';
import type { FilePanelProps } from '@blocknote/react';
import { useItemContext } from '../ItemContext';
import { ROOT_ID, getEntry } from '../fileApi';
import { createItemUrl } from '../itemUrl';
import { ExplorerHost } from './ExplorerHost/ExplorerHost';
import { getFileType, isImportableItemType } from '../itemTypes';
import type { ExplorerEntry, ExplorerFilter } from './ExplorerHost/protocol';

const ITEM_FILTER: ExplorerFilter = {
    exportFormats: ['svg'],
};

export function ItemTab({ blockId }: FilePanelProps) {
    const Components = useComponentsContext()!;
    const editor = useBlockNoteEditor();

    const { accessToken, theme, registry } = useItemContext();

    const [directoryId, setDirectoryId] = useState(ROOT_ID);

    const [error, setError] = useState(false);

    async function selectFile({ id, type: selectedType }: ExplorerEntry, signal: AbortSignal): Promise<boolean> {
        setError(false);
        try {
            const entry = await getEntry(id, accessToken, signal, 'no-store');
            if (signal.aborted) return false;
            const type = registry && getFileType(entry.type, registry);
            if (entry.id !== id || entry.type !== selectedType || !type || !isImportableItemType(type)) {
                setError(true);
                return false;
            }
        } catch {
            if (!signal.aborted) setError(true);
            return false;
        }
        const block = editor.getBlock(blockId);

        if (!editor.isEditable || !block || block.type !== 'image') {
            return false;
        }

        editor.updateBlock(block, {
            props: {
                url: createItemUrl(id),
            },
        });
        return true;
    }

    return (
        <Components.FilePanel.TabPanel>
            <div className="h-80 w-full min-w-0">
                {error && <p role="alert">The selected image is not available.</p>}
                <ExplorerHost
                    accessToken={accessToken}
                    theme={theme}
                    directoryId={directoryId}
                    readOnly={true}
                    filter={ITEM_FILTER}
                    onDirectoryChanged={setDirectoryId}
                    onSelectFile={selectFile}
                />
            </div>
        </Components.FilePanel.TabPanel>
    );
}
