import type { ReactNode } from 'react';
import { OutlineSidebar } from './OutlineSidebar';
import { useBlockOutline, usePublicationOutline } from './useOutline';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = any;

/**
 * The document beside its outline. The outline spans the frame's full height;
 * the document column (with the status bar) keeps the page padding and never
 * scrolls sideways.
 */
export function OutlineLayout({ outline, children }: { outline: ReactNode; children: ReactNode }) {
    return (
        <div className="kw-outline-layout flex w-full items-start">
            {outline}
            <div className="min-w-0 flex-1 px-[30px] py-[50px]">{children}</div>
        </div>
    );
}

export function BlockOutline({ editor }: { editor: AnyEditor }) {
    return <OutlineSidebar editor={editor} items={useBlockOutline(editor)} />;
}

/** Inside PublicationProvider: uses its numbering and sources. */
export function PublicationOutline({ editor }: { editor: AnyEditor }) {
    return <OutlineSidebar editor={editor} items={usePublicationOutline(editor)} />;
}
