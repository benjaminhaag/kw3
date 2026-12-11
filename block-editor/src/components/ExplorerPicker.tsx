import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ROOT_ID } from '../fileApi';
import { useItemContext } from '../ItemContext';
import { ExplorerHost } from './ExplorerHost/ExplorerHost';
import type { ExplorerFilter } from './ExplorerHost/protocol';

// Modal Explorer in selection mode. Directories stay navigable; the filter
// decides which files can be opened, i.e. selected.
export function ExplorerPicker({ title, filter, select, cancel, error }: {
    title: string;
    filter: ExplorerFilter;
    select: (id: string) => void;
    cancel: () => void;
    error: string;
}) {
    const { accessToken, theme } = useItemContext();
    const [directoryId, setDirectoryId] = useState(ROOT_ID);
    const dialog = useRef<HTMLDialogElement>(null);
    const titleId = useId();

    useLayoutEffect(() => {
        const element = dialog.current!;
        element.showModal();
        return () => element.close();
    }, []);

    return (
        <dialog ref={dialog} aria-labelledby={titleId}
            className="m-auto w-[min(90vw,48rem)] rounded-md border bg-popover p-4 text-popover-foreground backdrop:bg-black/50"
            onCancel={event => { event.preventDefault(); cancel(); }}>
            <div className="mb-3 flex items-center justify-between gap-4">
                <h2 id={titleId} className="font-semibold">{title}</h2>
                <button type="button" className="underline" onClick={cancel} autoFocus>Cancel</button>
            </div>
            {error && <p role="alert" className="mb-2 text-sm">{error}</p>}
            <div className="h-[min(60vh,26rem)]">
                <ExplorerHost accessToken={accessToken} theme={theme} directoryId={directoryId}
                    readOnly filter={filter} onDirectoryChanged={setDirectoryId} onOpenEntry={select} />
            </div>
        </dialog>
    );
}
