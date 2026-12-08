import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
    ROOT_ID,
    createEntry as createEntryRequest,
} from '@/api/fileApi';
import { CreateEntryDialog } from '@/components/Explorer/CreateEntryDialog';
import {
    NewEntryButton,
    type CreateEntryType,
} from '@/components/Explorer/NewEntryButton';
import { ExplorerHost } from '@/components/ExplorerHost/ExplorerHost';
import { toast } from 'sonner';

export default function ExplorerPage() {
    const { id = ROOT_ID } = useParams();
    const navigate = useNavigate();

    const [createEntry, setCreateEntry] =
        useState<CreateEntryType | null>(null);

    const [refreshRevision, setRefreshRevision] = useState(0);

    function handleDirectoryChanged(directoryId: string): void {
        navigate(
            directoryId === ROOT_ID
                ? '/files'
                : `/files/${directoryId}`,
        );
    }

    function handleOpenEntry(entryId: string): void {
        navigate(`/editor/${entryId}`);
    }

    return (
        <div className="flex h-full flex-col overflow-hidden">
            <div className="mx-auto flex w-full max-w-[1000px] shrink-0 items-center gap-2 px-4 pt-4">
                <NewEntryButton onCreate={setCreateEntry} />
            </div>

            <div className="min-h-0 flex-1">
                <ExplorerHost
                    directoryId={id}
                    readOnly={false}
                    refreshRevision={refreshRevision}
                    onDirectoryChanged={handleDirectoryChanged}
                    onOpenEntry={handleOpenEntry}
                />
            </div>

            {createEntry && (
                <CreateEntryDialog
                    open={true}
                    onOpenChange={open => {
                        if (!open) {
                            setCreateEntry(null);
                        }
                    }}
                    onCreate={async name => {
                        try {
                            await createEntryRequest({
                                ...createEntry,
                                name,
                                parentId: id,
                            });

                            setCreateEntry(null);
                            setRefreshRevision(previous => previous + 1);
                        } catch (error) {
                            console.error('Failed to create entry', error);
                            toast.error('Failed to create entry');
                        }
                    }}
                />
            )}
        </div>
    );
}