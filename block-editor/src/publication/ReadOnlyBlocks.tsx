import { Component, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { createExtension } from '@blocknote/core';
import type { ExtensionOptions } from '@blocknote/core';
import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { Node } from 'prosemirror-model';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { blockContentOptions } from '../blockRendering';
import type { ResolveFileUrl } from '../blockRendering';
import type { OpenItem } from '../itemLinks';
import type { EditorTheme } from '../protocol';
import { shiftHeadings } from './structure';

function deepHeadingDecorations(doc: Node, levels: ReadonlyMap<string, number>): DecorationSet {
    const decorations: Decoration[] = [];

    doc.descendants((node, position) => {
        const level = node.type.name === 'blockContainer'
            ? levels.get(node.attrs.id)
            : undefined;

        if (level !== undefined && node.firstChild) {
            decorations.push(Decoration.node(
                position + 1,
                position + 1 + node.firstChild.nodeSize,
                {
                    role: 'heading',
                    'aria-level': String(level),
                    'data-kw-heading-level': String(level),
                    class: 'kw-deep-heading',
                },
            ));
        }

        return true;
    });

    return DecorationSet.create(doc, decorations);
}

// Headings deeper than six have no native element. They render as paragraphs
// that keep their logical level for assistive technology and styling.
const deepHeadings = createExtension(({ options }: ExtensionOptions<{
    levels: ReadonlyMap<string, number>;
}>) => ({
    key: 'deepHeadings',
    prosemirrorPlugins: [
        new Plugin({
            props: {
                decorations: state => deepHeadingDecorations(state.doc, options.levels),
            },
        }),
    ],
}));

// Heading numbers of the import instance (see numbering.ts), shown before
// each heading's text. Decorations only: the content is never changed.
const numbersKey = new PluginKey<{ labels: readonly string[]; decorations: DecorationSet }>('importHeadingNumbers');

function numberDecorations(
    doc: Node,
    labels: readonly string[],
    deepLevels: ReadonlyMap<string, number>,
): DecorationSet {
    const decorations: Decoration[] = [];
    let index = 0;

    // Same headings, same order as numberPublication: native headings and
    // deep headings rendered as paragraphs.
    doc.descendants((node, position) => {
        if (node.type.name !== 'blockContainer' || !node.firstChild) {
            return true;
        }

        if (node.firstChild.type.name === 'heading' || deepLevels.has(node.attrs.id)) {
            const label = labels[index++];

            if (label) {
                decorations.push(Decoration.widget(position + 2, () => {
                    const span = document.createElement('span');
                    span.className = 'kw-heading-number';
                    span.contentEditable = 'false';
                    // The space separates number and title in the accessible name too.
                    span.textContent = `${label}\u00a0`;
                    return span;
                }, { side: -1, key: `${index}:${label}` }));
            }
        }

        return true;
    });

    return DecorationSet.create(doc, decorations);
}

const headingNumbers = createExtension(({ options }: ExtensionOptions<{
    labels: readonly string[];
    deepLevels: ReadonlyMap<string, number>;
}>) => ({
    key: 'headingNumbers',
    prosemirrorPlugins: [
        new Plugin({
            key: numbersKey,
            state: {
                init: (_config, state) => ({
                    labels: options.labels,
                    decorations: numberDecorations(state.doc, options.labels, options.deepLevels),
                }),
                apply: (transaction, value, _old, state) => {
                    const labels = transaction.getMeta(numbersKey) as readonly string[] | undefined;
                    return labels
                        ? { labels, decorations: numberDecorations(state.doc, labels, options.deepLevels) }
                        : value;
                },
            },
            props: {
                decorations: state => numbersKey.getState(state)?.decorations,
            },
        }),
    ],
}));

interface ReadOnlyBlocksProps {
    blocks: readonly unknown[];
    headingOffset: number;
    numbers: readonly string[];
    theme: EditorTheme;
    resolveFileUrl: ResolveFileUrl;
    openItem: OpenItem;
}

// Renders persisted block document content with the block editor's own
// schema and renderers, without a collaboration session and without editing.
function ReadOnlyEditor({
    blocks,
    headingOffset,
    numbers,
    theme,
    resolveFileUrl,
    openItem,
}: ReadOnlyBlocksProps) {
    const shifted = useMemo(
        () => shiftHeadings(blocks as Record<string, unknown>[], headingOffset),
        [blocks, headingOffset],
    );

    const editor = useCreateBlockNote({
        ...blockContentOptions(resolveFileUrl, openItem),
        // The content was validated by BlockNote when the editor is created;
        // a malformed document throws and is caught by the error boundary.
        initialContent: shifted.blocks as never,
        trailingBlock: false,
        extensions: [
            deepHeadings({ levels: shifted.deepLevels }),
            headingNumbers({ labels: numbers, deepLevels: shifted.deepLevels }),
        ],
        // Later number changes are applied below without recreating the editor.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shifted]);

    useEffect(() => {
        const view = editor.prosemirrorView;
        const current = view ? numbersKey.getState(view.state)?.labels : undefined;

        if (view && current && current.join(' ') !== numbers.join(' ')) {
            view.dispatch(view.state.tr.setMeta(numbersKey, numbers));
        }
    }, [editor, numbers]);

    return (
        <BlockNoteView
            editor={editor}
            theme={theme}
            editable={false}
            sideMenu={false}
            slashMenu={false}
            formattingToolbar={false}
            linkToolbar={false}
            filePanel={false}
            tableHandles={false}
            emojiPicker={false}
        />
    );
}

interface BoundaryProps {
    fallback: ReactNode;
    children: ReactNode;
}

class RenderBoundary extends Component<BoundaryProps, { failed: boolean }> {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch(error: unknown) {
        console.warn('[Publication] Imported content cannot be rendered', error);
    }

    render() {
        return this.state.failed ? this.props.fallback : this.props.children;
    }
}

export function ReadOnlyBlocks(props: ReadOnlyBlocksProps & { fallback: ReactNode }) {
    const { fallback, ...rest } = props;

    if (props.blocks.length === 0) {
        return <p className="kw-import-notice">This block document is empty.</p>;
    }

    return (
        <RenderBoundary fallback={fallback}>
            <ReadOnlyEditor {...rest} />
        </RenderBoundary>
    );
}
