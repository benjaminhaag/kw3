import { EntryContext, directoryContext } from '@/entryContext';
import type { ExplorerEntry, ListingStatus } from '@/components/ExplorerHost/protocol';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
    ROOT_ID,
    createEntry as createEntryRequest,
    WriteLockedError,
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
    const [selected, setSelected] = useState<ExplorerEntry | null>(null);
    const [status, setStatus] = useState<ListingStatus>('loading');
    const [directory, setDirectory] = useState(id);
    if (directory !== id) {
        setDirectory(id);
        setSelected(null);
        setStatus('loading');
    }

    const [createEntry, setCreateEntry] =
        useState<CreateEntryType | null>(null);

    const [refreshRevision, setRefreshRevision] = useState(0);
    const [busy, setBusy] = useState(false);
    const action = useRef<AbortController | null>(null);

    useEffect(() => () => {
        action.current?.abort();
        action.current = null;
    }, [id]);

    async function runAction(operation: (signal: AbortSignal) => Promise<void>, fallback: string) {
        if (action.current) return;
        const controller = new AbortController();
        action.current = controller;
        setBusy(true);
        try {
            await operation(controller.signal);
        } catch (error) {
            if (!controller.signal.aborted) {
                toast.error(error instanceof WriteLockedError ? error.message : fallback);
            }
        } finally {
            if (action.current === controller) {
                action.current = null;
                setBusy(false);
            }
        }
    }

    function handleDirectoryChanged(directoryId: string): void {
        setBusy(false);
        setCreateEntry(null);
        navigate(
            directoryId === ROOT_ID
                ? '/files'
                : `/files/${directoryId}`,
        );
    }

    function handleOpenFile(entryId: string, newTab: boolean): void {
        if (newTab) {
            window.open(`/editor/${entryId}`, '_blank', 'noopener');
        } else {
            navigate(`/editor/${entryId}`);
        }
    }

    return (
        <EntryContext.Provider value={directoryContext(id, selected, status === 'ready')}>
            <div className="flex h-full flex-col overflow-hidden">
                <div className="mx-auto flex w-full max-w-[1000px] shrink-0 items-center gap-2 px-4 pt-4">
                    <NewEntryButton onCreate={entry => {
                        if (!action.current) setCreateEntry(entry);
                    }} />
                </div>

                <div className="min-h-0 flex-1">
                    <ExplorerHost
                        directoryId={id}
                        readOnly={false}
                        refreshRevision={refreshRevision}
                        onDirectoryChanged={handleDirectoryChanged}
                        onSelect={setSelected}
                        onStatus={setStatus}
                        onOpenFile={handleOpenFile}
                    />
                </div>

                {createEntry && (
                    <CreateEntryDialog
                        open={true}
                        onOpenChange={open => {
                            if (!open) {
                                action.current?.abort();
                                setCreateEntry(null);
                            }
                        }}
                        pending={busy}
                        onCreate={name => {
                            void runAction(async signal => {
                                await createEntryRequest({
                                    ...createEntry,
                                    name,
                                    parentId: id,
                                }, signal);

                                signal.throwIfAborted();
                                setCreateEntry(null);
                                setRefreshRevision(previous => previous + 1);
                            }, 'Failed to create entry');
                        }}
                    />
                )}
            </div>
        </EntryContext.Provider>
    );
}
