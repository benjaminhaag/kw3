import { Component, useMemo } from 'react';
import type { ReactNode } from 'react';
import { createExtension } from '@blocknote/core';
import type { ExtensionOptions } from '@blocknote/core';
import { useCreateBlockNote } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { Plugin } from 'prosemirror-state';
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

interface ReadOnlyBlocksProps {
    blocks: readonly unknown[];
    headingOffset: number;
    theme: EditorTheme;
    resolveFileUrl: ResolveFileUrl;
    openItem: OpenItem;
}

// Renders persisted block document content with the block editor's own
// schema and renderers, without a collaboration session and without editing.
function ReadOnlyEditor({
    blocks,
    headingOffset,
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
        extensions: [deepHeadings({ levels: shifted.deepLevels })],
    }, [shifted]);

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
