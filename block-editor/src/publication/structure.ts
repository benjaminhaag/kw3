import type { Node } from 'prosemirror-model';

// Structural rules of publication mode. Keep the serialization in sync with
// block-editor-backend/src/publication.ts: the backend hashes the same
// representation to recognize unchanged content.

export const PUBLICATION_HEADING = 'publicationHeading';
export const BLOCK_IMPORT = 'blockImport';
const INPUT_LINE = 'paragraph';

export const SOURCE_EXTENSION = 'block';
export const SOURCE_FILTER = { extensions: [SOURCE_EXTENSION] } as const;

export interface SerializedBlock {
    type?: unknown;
    props?: unknown;
    content?: unknown;
    children?: unknown;
}

function hasChildren(block: SerializedBlock): boolean {
    return Array.isArray(block.children) && block.children.length > 0;
}

// The plain text of inline content (publication titles have no styles).
export function inlineText(content: unknown): string {
    if (typeof content === 'string') {
        return content;
    }

    return Array.isArray(content)
        ? content.map(item => typeof item?.text === 'string' ? item.text : '').join('')
        : '';
}

// Empty paragraphs are BlockNote's input lines: a new line, the line of an
// empty document, or a line holding a slash menu query ("/section"). They
// are how sections and imports are inserted and are never stored.
export function isInputLineText(text: string): boolean {
    return text === '' || text.startsWith('/');
}

export function isInputLine(block: SerializedBlock): boolean {
    return block.type === INPUT_LINE &&
        isInputLineText(inlineText(block.content)) &&
        !hasChildren(block);
}

// Editor blocks -> stored publication. Titles are the inline text of
// sections and imports in the editor and props.title in the file, so a
// publication stores only structure, titles, file IDs and title overrides.
// Input lines are dropped; anything else (e.g. invalid structures received
// through collaboration) is kept as it is.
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
                    },
                    children,
                };
            }

            return { ...block, children };
        });
}

function blockType(container: Node): string | undefined {
    return container.firstChild?.type.name;
}

function childGroup(container: Node): Node | undefined {
    return container.childCount > 1 &&
        container.lastChild?.type.name === 'blockGroup'
        ? container.lastChild
        : undefined;
}

// Whether a block container breaks the publication structure:
// - only sections, block imports and input lines exist,
// - block imports and input lines are leaves,
// - input lines hold no text other than a slash menu query.
// While the slash menu is open, its input line also holds the query text the
// menu was opened for without a "/" (BlockNote's side menu "+" button).
export function isInvalidContainer(node: Node, menuOpen = false): boolean {
    const type = blockType(node);

    if (type === PUBLICATION_HEADING) {
        return false;
    }

    if (type === BLOCK_IMPORT) {
        return childGroup(node) !== undefined;
    }

    if (type === INPUT_LINE) {
        return childGroup(node) !== undefined ||
            (!menuOpen && !isInputLineText(node.firstChild!.textContent));
    }

    return true;
}

export function countPublicationProblems(doc: Node, menuOpen = false): number {
    let problems = 0;

    doc.descendants(node => {
        if (node.type.name === 'blockContainer' && isInvalidContainer(node, menuOpen)) {
            problems++;
        }

        return true;
    });

    return problems;
}

// Structural levels follow the depth: root elements have level 1.
export function computeDepths(doc: Node): Map<string, number> {
    const depths = new Map<string, number>();

    function visit(group: Node, depth: number): void {
        group.forEach(container => {
            if (typeof container.attrs.id === 'string') {
                depths.set(container.attrs.id, depth);
            }

            const children = childGroup(container);

            if (children) {
                visit(children, depth + 1);
            }
        });
    }

    if (doc.firstChild) {
        visit(doc.firstChild, 1);
    }

    return depths;
}

// A missing, empty or whitespace-only override shows the source name.
export function effectiveImportTitle(
    override: string,
    sourceTitle: string,
): string {
    return override.trim() ? override : sourceTitle;
}

// Only the final .block extension is hidden.
export function sourceTitle(name: string): string {
    return name.replace(/\.block$/i, '');
}

export function isSourceName(name: string): boolean {
    return /.+\.block$/i.test(name);
}

interface SourceBlock {
    id?: unknown;
    type?: unknown;
    props?: unknown;
    content?: unknown;
    children?: unknown;
}

export interface ShiftedHeadings<T> {
    blocks: T[];
    // Effective levels above six, by block ID.
    deepLevels: Map<string, number>;
}

// An import at level N renders a source heading of level H at level H + N.
// Native headings stop at six; deeper headings are rendered as paragraphs that
// carry the logical level as an ARIA heading (see ReadOnlyBlocks). This only
// changes the in-memory copy used for display, never the source.
export function shiftHeadings<T extends SourceBlock>(
    blocks: readonly T[],
    offset: number,
): ShiftedHeadings<T> {
    const deepLevels = new Map<string, number>();

    function shift(items: readonly T[]): T[] {
        return items.map(block => {
            const children = Array.isArray(block.children)
                ? shift(block.children as T[])
                : block.children;

            if (block.type !== 'heading') {
                return { ...block, children };
            }

            const props = (block.props ?? {}) as Record<string, unknown>;
            const level = typeof props.level === 'number' ? props.level : 1;
            const effective = level + offset;

            if (effective <= 6) {
                return {
                    ...block,
                    props: { ...props, level: effective },
                    children,
                };
            }

            if (typeof block.id === 'string') {
                deepLevels.set(block.id, effective);
            }

            const { level: _level, ...paragraphProps } = props;

            return {
                ...block,
                type: 'paragraph',
                props: paragraphProps,
                children,
            };
        });
    }

    return { blocks: shift(blocks), deepLevels };
}
