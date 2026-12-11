import { useLayoutEffect, useRef, useState } from 'react';
import { CITATION_FILTER } from '../citationMetadata';
import { ROOT_ID } from '../fileApi';
import { useItemContext } from '../ItemContext';
import { ExplorerHost } from './ExplorerHost/ExplorerHost';

export function CitationPicker({ select, cancel, error }: {
    select: (id: string) => void;
    cancel: () => void;
    error: string;
}) {
    const { accessToken, theme } = useItemContext();
    const [directoryId, setDirectoryId] = useState(ROOT_ID);
    const dialog = useRef<HTMLDialogElement>(null);

    useLayoutEffect(() => {
        const element = dialog.current!;
        element.showModal();
        return () => element.close();
    }, []);

    return (
        <dialog ref={dialog} aria-labelledby="citation-picker-title"
            className="m-auto w-[min(90vw,48rem)] rounded-md border bg-popover p-4 text-popover-foreground backdrop:bg-black/50"
            onCancel={event => { event.preventDefault(); cancel(); }}>
            <div className="mb-3 flex items-center justify-between gap-4">
                <h2 id="citation-picker-title" className="font-semibold">Select a source</h2>
                <button type="button" className="underline" onClick={cancel} autoFocus>Cancel</button>
            </div>
            {error && <p role="alert" className="mb-2 text-sm">{error}</p>}
            <div className="h-[min(60vh,26rem)]">
                <ExplorerHost accessToken={accessToken} theme={theme} directoryId={directoryId}
                    readOnly filter={CITATION_FILTER} onDirectoryChanged={setDirectoryId} onOpenEntry={select} />
            </div>
        </dialog>
    );
}
