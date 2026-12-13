// The React views of publication blocks (see schema.tsx).
import { useEditorState } from '@blocknote/react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RiExternalLinkLine } from 'react-icons/ri';
import { wantsNewTab } from '../itemLinks';
import { usePublication, useSource } from './PublicationContext';
import { depthPluginKey } from './publicationStructure';
import { useHeadingNumber, useSourceLabels } from './numberingContext';
import { ReadOnlyBlocks } from './ReadOnlyBlocks';
import type { SourceState } from './sources';
import { effectiveImportTitle, inlineText } from './structure';
import { toggledState } from './toggledState';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBlock = any;

const NATIVE_HEADING_LEVELS = 6;

function useDepth(editor: AnyEditor, blockId: string): number {
    return useEditorState({
        editor,
        selector: ({ editor }: { editor: AnyEditor }) =>
            depthPluginKey.getState(editor.prosemirrorState)?.get(blockId) ?? 1,
    });
}

// The title of a section or import: the block's inline content, styled like
// a BlockNote heading of the level its depth gives. Levels above six keep
// their logical level through ARIA. An empty title shows its fallback.
function Title({
    depth,
    number,
    text,
    fallback,
    contentRef,
}: {
    depth: number;
    number: string | undefined;
    text: string;
    fallback: string;
    contentRef: (node: HTMLElement | null) => void;
}) {
    const empty = text.trim() === '';

    // The number is derived and outside the editable content: never stored.
    return (
        <div
            className="kw-publication-title"
            role="heading"
            aria-level={depth}
            aria-label={empty ? [number, fallback].filter(Boolean).join(' ') : undefined}
            data-level={Math.min(depth, NATIVE_HEADING_LEVELS)}
            data-kw-deep={depth > NATIVE_HEADING_LEVELS || undefined}
        >
            {number && <span className="kw-heading-number" contentEditable={false}>{`${number}\u00a0`}</span>}
            <div
                className="kw-publication-title-text"
                data-kw-empty={empty || undefined}
                data-kw-fallback={fallback}
            >
                <div ref={contentRef} />
            </div>
        </div>
    );
}

function useToggle(block: AnyBlock): [boolean, () => void] {
    const [open, setOpen] = useState(() => toggledState.get(block));
    const childCount: number = block.children?.length ?? 0;
    const previousCount = useRef(childCount);

    // Like BlockNote's toggles: a block that gains children opens.
    useEffect(() => {
        if (childCount > previousCount.current && !open) {
            toggledState.set(block, true);
            setOpen(true);
        }

        previousCount.current = childCount;
    }, [block, childCount, open]);

    return [open, () => {
        toggledState.set(block, !open);
        setOpen(!open);
    }];
}

// The markup and classes of BlockNote's toggle frame (createToggleFrame), so
// its styles and collapse rule apply: a closed frame hides its children.
function ToggleFrame({
    editor,
    open,
    toggle,
    slotRef,
    className,
    children,
}: {
    editor: AnyEditor;
    open: boolean;
    toggle: () => void;
    slotRef: (node: HTMLElement | null) => void;
    className?: string;
    children?: ReactNode;
}) {
    return (
        <div className={`bn-toggle-wrapper bn-toggle-frame ${className ?? ''}`}>
            <button
                type="button"
                className="bn-toggle-button"
                aria-label={editor.dictionary.toggle_blocks.toggle_button}
                aria-expanded={open}
                onMouseDown={event => event.preventDefault()}
                onClick={toggle}
            >
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="currentColor">
                    <path d="M320-200v-560l440 280-440 280Z" />
                </svg>
            </button>
            <div className="bn-toggle-slot" ref={slotRef} />
            {children}
        </div>
    );
}

export function SectionTitle({ block, editor, contentRef }: {
    block: AnyBlock;
    editor: AnyEditor;
    contentRef: (node: HTMLElement | null) => void;
}) {
    return (
        <Title
            depth={useDepth(editor, block.id)}
            number={useHeadingNumber(block.id)}
            text={inlineText(block.content)}
            fallback="Untitled section"
            contentRef={contentRef}
        />
    );
}

export function SectionFrame({ block, editor, slotRef }: {
    block: AnyBlock;
    editor: AnyEditor;
    slotRef: (node: HTMLElement | null) => void;
}) {
    const [open, toggle] = useToggle(block);
    const editable = useEditorState({ editor, selector: ({ editor }) => editor.isEditable as boolean });

    return (
        <ToggleFrame editor={editor} open={open} toggle={toggle} slotRef={slotRef}>
            {/* BlockNote's "Add block" button of an open, empty toggle. */}
            {open && editable && (block.children?.length ?? 0) === 0 && (
                <button
                    type="button"
                    className="bn-toggle-add-block-button"
                    contentEditable={false}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => editor.transact(() => {
                        const updated = editor.updateBlock(block.id, { children: [{}] });
                        editor.setTextCursorPosition(updated.children[0], 'end');
                        editor.focus();
                    })}
                >
                    {editor.dictionary.toggle_blocks.add_block_button}
                </button>
            )}
        </ToggleFrame>
    );
}

function fallbackTitle(source: SourceState): string {
    switch (source.status) {
        case 'loading':
            return 'Loading…';
        case 'invalid':
            return 'Unavailable block';
        case 'wrongType':
            return source.title ?? 'Unsupported item';
        default:
            return source.title ?? 'Unavailable block';
    }
}

const PROBLEMS: Partial<Record<SourceState['status'], string>> = {
    invalid: 'This import does not reference a valid block document.',
    missing: 'The source block document no longer exists or was not restored.',
    forbidden: 'You do not have access to the source block document.',
    wrongType: 'The referenced item is not a block document and cannot be imported.',
    malformed: 'The source block document cannot be displayed.',
    error: 'The source block document is temporarily unavailable.',
};

function ImportBody({ block, editor, source, depth }: {
    block: AnyBlock;
    editor: AnyEditor;
    source: SourceState;
    depth: number;
}) {
    const { sources, theme, resolveFileUrl, openItem } = usePublication();
    const numbers = useSourceLabels(block.id);
    const editable = useEditorState({ editor, selector: ({ editor }) => editor.isEditable as boolean });
    const fileId: string = block.props.fileId;
    const retry = <button type="button" onClick={() => sources.refresh(fileId)}>Retry</button>;
    const remove = editable && (
        <button type="button" onClick={() => editor.removeBlocks([block.id])}>Remove import</button>
    );
    const malformed = (
        <div className="kw-import-notice" role="alert">
            <span>{PROBLEMS.malformed}</span>
            {retry}
            {remove}
        </div>
    );

    if (source.status === 'loading') {
        return <p className="kw-import-notice" role="status">Loading block document…</p>;
    }

    if (source.status === 'ready') {
        return (
            <>
                {source.stale && (
                    <div className="kw-import-notice" role="status">
                        <span>Could not refresh this block. Showing the last loaded version.</span>
                        {retry}
                    </div>
                )}
                <ReadOnlyBlocks
                    key={`${source.etag}:${depth}`}
                    blocks={source.blocks}
                    headingOffset={depth}
                    numbers={numbers}
                    theme={theme}
                    resolveFileUrl={resolveFileUrl}
                    openItem={openItem}
                    fallback={malformed}
                />
            </>
        );
    }

    if (source.status === 'malformed') {
        return malformed;
    }

    return (
        <div className="kw-import-notice" role="alert">
            <span>{PROBLEMS[source.status]}</span>
            {source.status !== 'invalid' && source.status !== 'wrongType' && retry}
            {remove}
        </div>
    );
}

export function ImportTitle({ block, editor, contentRef }: {
    block: AnyBlock;
    editor: AnyEditor;
    contentRef: (node: HTMLElement | null) => void;
}) {
    const source = useSource(block.props.fileId);

    return (
        <Title
            depth={useDepth(editor, block.id)}
            number={useHeadingNumber(block.id)}
            text={inlineText(block.content)}
            fallback={fallbackTitle(source)}
            contentRef={contentRef}
        />
    );
}

// The imported content is frame chrome: ProseMirror leaves its events and
// DOM changes alone, so the nested read-only editor never acts on the
// publication.
export function ImportFrame({ block, editor, slotRef }: {
    block: AnyBlock;
    editor: AnyEditor;
    slotRef: (node: HTMLElement | null) => void;
}) {
    const { openItem } = usePublication();
    const [open, toggle] = useToggle(block);
    const depth = useDepth(editor, block.id);
    const source = useSource(block.props.fileId);
    const fileId: string = block.props.fileId;
    const title = effectiveImportTitle(inlineText(block.content), fallbackTitle(source));

    return (
        <ToggleFrame
            editor={editor}
            open={open}
            toggle={toggle}
            slotRef={slotRef}
            className="kw-import-frame"
        >
            <button
                type="button"
                className="kw-import-open"
                contentEditable={false}
                title="Open source"
                aria-label={`Open source block document of ${title}`}
                onMouseDown={event => event.preventDefault()}
                onClick={event => openItem(fileId, wantsNewTab(event))}
                onAuxClick={event => {
                    if (event.button === 1) {
                        openItem(fileId, true);
                    }
                }}
            >
                <RiExternalLinkLine />
            </button>
            {open && (
                <section
                    className="kw-import-body"
                    contentEditable={false}
                    aria-label={title}
                    data-kw-source-status={source.status}
                >
                    <ImportBody block={block} editor={editor} source={source} depth={depth} />
                </section>
            )}
        </ToggleFrame>
    );
}

