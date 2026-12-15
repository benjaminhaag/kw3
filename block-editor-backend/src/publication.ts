export type DocumentType = 'block' | 'publication';

export const DOCUMENT_TYPES: readonly DocumentType[] = ['block', 'publication'];

export function isDocumentType(value: unknown): value is DocumentType {
    return value === 'block' || value === 'publication';
}

// Keep in sync with block-editor/src/publication/structure.ts.
export const PUBLICATION_BLOCK_TYPES = new Set([
    'publicationHeading',
    'blockImport',
    'paragraph',
]);

export interface SerializedBlock {
    id?: unknown;
    type?: unknown;
    props?: unknown;
    content?: unknown;
    children?: unknown;
}

const PUBLICATION_HEADING = 'publicationHeading';
const BLOCK_IMPORT = 'blockImport';

function hasChildren(block: SerializedBlock): boolean {
    return Array.isArray(block.children) && block.children.length > 0;
}

export function inlineText(content: unknown): string {
    if (typeof content === 'string') {
        return content;
    }

    return Array.isArray(content)
        ? content.map(item => typeof item?.text === 'string' ? item.text : '').join('')
        : '';
}

function isInputLineText(text: string): boolean {
    return text === '' || text.startsWith('/');
}

// Empty paragraphs and slash menu queries are the editor's input lines.
export function isInputLine(block: SerializedBlock): boolean {
    return block.type === 'paragraph' &&
        isInputLineText(inlineText(block.content)) &&
        !hasChildren(block);
}

// Editor blocks -> stored publication; must match the client's
// serializePublication exactly (block-editor/src/publication/structure.ts),
// since both sides hash it. Titles move from inline content to props.title,
// input lines are dropped, anything else is kept as it is.
export function serializePublication(blocks: readonly SerializedBlock[]): SerializedBlock[] {
    return blocks
        .filter(block => !isInputLine(block))
        .map(block => {
            const children = Array.isArray(block.children)
                ? serializePublication(block.children)
                : block.children;
            const props = (block.props ?? {}) as Record<string, unknown>;

            if (block.type === PUBLICATION_HEADING) {
                const { content: _content, ...rest } = block;

                return { ...rest, props: { title: inlineText(block.content) }, children };
            }

            if (block.type === BLOCK_IMPORT) {
                const { content: _content, ...rest } = block;

                return {
                    ...rest,
                    props: {
                        fileId: typeof props.fileId === 'string' ? props.fileId : '',
                        title: inlineText(block.content),
                        ...(props.showHeading === false ? { showHeading: false } : {}),
                    },
                    children,
                };
            }

            return { ...block, children };
        });
}

// Stored publication -> editor blocks: props.title becomes the inline title.
export function publicationToEditorBlocks(blocks: readonly SerializedBlock[]): SerializedBlock[] {
    return blocks.map(block => {
        const children = Array.isArray(block.children)
            ? publicationToEditorBlocks(block.children)
            : block.children;

        if (block.type !== PUBLICATION_HEADING && block.type !== BLOCK_IMPORT) {
            return { ...block, children };
        }

        const { title, ...props } = (block.props ?? {}) as Record<string, unknown>;

        return {
            ...block,
            props,
            content: typeof title === 'string' ? title : '',
            children,
        };
    });
}

// Rejects block types the publication schema cannot represent. Loading them
// would drop content, so the room refuses to open such a file instead.
export function assertPublicationBlocks(blocks: unknown): asserts blocks is SerializedBlock[] {
    if (!Array.isArray(blocks)) {
        throw new Error('Invalid publication content');
    }

    for (const block of blocks) {
        if (
            typeof block !== 'object' ||
            block === null ||
            !PUBLICATION_BLOCK_TYPES.has((block as SerializedBlock).type as string)
        ) {
            throw new Error('Unsupported publication content');
        }

        const { props, children, content } = block as SerializedBlock;

        if (props !== undefined && (typeof props !== 'object' || props === null)) {
            throw new Error('Invalid publication block properties');
        }

        for (const key of ['title', 'fileId']) {
            const value = (props as Record<string, unknown> | undefined)?.[key];

            if (value !== undefined && typeof value !== 'string') {
                throw new Error('Invalid publication block properties');
            }
        }

        const showHeading = (props as Record<string, unknown> | undefined)?.showHeading;
        if (
            (block as SerializedBlock).type === BLOCK_IMPORT &&
            showHeading !== undefined && typeof showHeading !== 'boolean'
        ) {
            throw new Error('Invalid publication block properties');
        }

        if (
            (block as SerializedBlock).type !== 'paragraph' &&
            content !== undefined &&
            !(Array.isArray(content) && content.length === 0)
        ) {
            throw new Error('Invalid publication block content');
        }

        if (children !== undefined) {
            assertPublicationBlocks(children);
        }
    }
}
