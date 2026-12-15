// Hierarchical heading numbers of a publication (README "Heading numbering").
// Pure and deterministic: derived presentation state, never stored anywhere.
//
// - Sections and visible import headings are numbered by publication nesting:
//   root elements 1, 2, …; children extend their parent's number (2.1, 2.2).
// - Source headings attach to the nearest preceding heading of the same
//   import with a smaller effective level, else to the import heading or
//   enclosing section when the import heading is hidden.
//   Missing levels are skipped: no zeros, no invented headings.
// - Every import instance is numbered on its own; identities include the
//   import's block ID, so repeated imports of one source stay distinct.
// - Source headings are numbered whenever the source content is available.
// - Collapse state plays no part.

import { BLOCK_IMPORT, PUBLICATION_HEADING } from './structure.ts';

/** The publication's block tree, reduced to what numbering needs. */
export interface PublicationNode {
    id: string;
    type: string;
    /** The imported file (imports only). */
    fileId?: string;
    showHeading?: boolean;
    children: readonly PublicationNode[];
}

export type HeadingKind = 'section' | 'import' | 'source';

export interface NumberedHeading {
    /** Unique within the publication: a block ID, or `<import ID>/<source heading ID>`. */
    key: string;
    kind: HeadingKind;
    /** Block ID in the publication, or in the source document. */
    blockId: string;
    /** The import instance a source heading belongs to. */
    importKey: string | null;
    parentKey: string | null;
    /** Position in document order, from 0. */
    order: number;
    /** Rendered heading level, including the publication offset for source headings. */
    level: number;
    /** Number components, e.g. [2, 1, 3]. Their count is the logical depth. */
    number: readonly number[];
    /** "2.1.3" */
    label: string;
}

/** Content of an imported source as rendered, or null while unavailable. */
export type SourceLookup = (fileId: string) => readonly unknown[] | null;

/** Same limit as the rendering: deeper headings are paragraphs with ARIA levels. */
const NATIVE_HEADING_LEVELS = 6;

interface Parent {
    key: string | null;
    number: readonly number[];
    level: number;
    children: number;
}

interface SourceBlock {
    id?: unknown;
    type?: unknown;
    props?: unknown;
    children?: unknown;
}

function object(value: unknown): value is SourceBlock {
    return !!value && typeof value === 'object';
}

export function numberPublication(
    nodes: readonly PublicationNode[],
    sourceFor: SourceLookup,
): NumberedHeading[] {
    const result: NumberedHeading[] = [];

    function add(parent: Parent, heading: Omit<NumberedHeading, 'order' | 'number' | 'label' | 'parentKey'>): Parent {
        const number = [...parent.number, ++parent.children];
        result.push({ ...heading, parentKey: parent.key, order: result.length, number, label: number.join('.') });
        return { key: heading.key, number, level: heading.level, children: 0 };
    }

    function numberSource(parent: Parent, offset: number, importId: string, blocks: readonly unknown[]): void {
        // Open headings of this import, innermost last.
        const stack: Parent[] = [parent];
        let index = 0;

        function visit(items: readonly unknown[]): void {
            for (const block of items) {
                if (!object(block)) continue;
                const position = index++;
                if (block.type === 'heading') {
                    const props = (object(block.props) ? block.props : {}) as Record<string, unknown>;
                    const level = (typeof props.level === 'number' ? props.level : 1) + offset;
                    // Rendering keeps deep headings only when they have an ID.
                    if (level <= NATIVE_HEADING_LEVELS || typeof block.id === 'string') {
                        while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
                        const blockId = typeof block.id === 'string' ? block.id : `#${position}`;
                        stack.push(add(stack[stack.length - 1], {
                            key: `${importId}/${blockId}`, kind: 'source', blockId, importKey: importId, level,
                        }));
                    }
                }
                if (Array.isArray(block.children)) visit(block.children);
            }
        }

        visit(blocks);
    }

    function walk(items: readonly PublicationNode[], parent: Parent, depth: number): void {
        for (const node of items) {
            let next = parent;
            const headingless = node.type === BLOCK_IMPORT && node.showHeading === false;
            if (node.type === PUBLICATION_HEADING || (node.type === BLOCK_IMPORT && !headingless)) {
                const kind = node.type === BLOCK_IMPORT ? 'import' : 'section';
                next = add(parent, { key: node.id, kind, blockId: node.id, importKey: null, level: depth });
            }
            if (node.type === BLOCK_IMPORT && node.fileId) {
                const content = sourceFor(node.fileId);
                if (content) numberSource(next, sourceHeadingOffset(depth, node.showHeading), node.id, content);
            }
            // Children of other blocks (invalid structures) belong to the nearest heading.
            walk(node.children, next, depth + 1);
        }
    }

    walk(nodes, { key: null, number: [], level: 0, children: 0 }, 1);
    return result;
}

export function sourceHeadingOffset(importDepth: number, showHeading = true): number {
    return showHeading ? importDepth : importDepth - 1;
}

/** Labels of one import instance's source headings, in document order. */
export function sourceLabels(headings: readonly NumberedHeading[], importId: string): string[] {
    return headings.filter(heading => heading.importKey === importId).map(heading => heading.label);
}
