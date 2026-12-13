// The editor outline (README "Editor outline"). Pure: derived presentation
// state of the current document, never stored or synchronized.
//
// - Block documents: every heading in document order (also inside collapsed
//   or nested blocks). A heading's logical parent is the nearest preceding
//   heading with a strictly smaller level; missing levels are skipped.
// - Publications: the result of numberPublication(), unchanged in hierarchy,
//   order and keys. Titles are resolved separately, so title-only edits show
//   without renumbering.

import type { NumberedHeading } from '../publication/numbering.ts';

/** Where a row navigates to in the rendered document. */
export type OutlineTarget =
    /** A block of the edited document. */
    | { blockId: string }
    /** A heading of an import instance's rendered source. */
    | { importId: string; sourceBlockId: string | null; index: number };

export interface OutlineItem {
    /** Stable identity: the heading's block ID, or `<import ID>/<source heading>`. */
    key: string;
    /** The title as shown, or the fallback for an empty title. */
    title: string;
    untitled: boolean;
    /** Publication number ("2.1"); null in block documents. */
    number: string | null;
    /** Logical depth from 1. */
    depth: number;
    /** Rendered heading level. */
    level: number;
    target: OutlineTarget;
}

export interface BlockHeading {
    id: string;
    level: number;
    text: string;
}

/** Block documents: hierarchy from heading levels alone. */
export function blockOutline(headings: readonly BlockHeading[], fallback: string): OutlineItem[] {
    // Open headings, innermost last.
    const stack: { level: number; depth: number }[] = [];
    return headings.map(heading => {
        while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
        const depth = stack.length ? stack[stack.length - 1].depth + 1 : 1;
        stack.push({ level: heading.level, depth });
        return {
            key: heading.id,
            ...title(heading.text, fallback),
            number: null,
            depth,
            level: heading.level,
            target: { blockId: heading.id },
        };
    });
}

export interface PublicationTitles {
    /** Current title of a section or import, already with its fallback. */
    block: (blockId: string) => { text: string; fallback: string };
    /** Text of a rendered source heading, by the numbering's block ID. */
    source: (importId: string, blockId: string) => string;
    /** Fallback of an empty source heading. */
    sourceFallback: string;
}

/** Publications: the numbering's hierarchy with current titles. */
export function publicationOutline(headings: readonly NumberedHeading[], titles: PublicationTitles): OutlineItem[] {
    const indexes = new Map<string, number>();
    return headings.map(heading => {
        const common = { key: heading.key, number: heading.label, depth: heading.number.length, level: heading.level };
        if (heading.kind !== 'source' || !heading.importKey) {
            const { text, fallback } = titles.block(heading.blockId);
            return { ...common, ...title(text, fallback), target: { blockId: heading.blockId } };
        }
        const index = indexes.get(heading.importKey) ?? 0;
        indexes.set(heading.importKey, index + 1);
        return {
            ...common,
            ...title(titles.source(heading.importKey, heading.blockId), titles.sourceFallback),
            target: {
                importId: heading.importKey,
                sourceBlockId: heading.blockId.startsWith('#') ? null : heading.blockId,
                index,
            },
        };
    });
}

function title(text: string, fallback: string): { title: string; untitled: boolean } {
    const trimmed = text.replace(/\s+/g, ' ').trim();
    return trimmed ? { title: trimmed, untitled: false } : { title: fallback, untitled: true };
}

/** Plain text of BlockNote inline content, including link text. */
export function plainText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map(item => {
        if (!item || typeof item !== 'object') return '';
        const { text, content: nested } = item as { text?: unknown; content?: unknown };
        return typeof text === 'string' ? text : plainText(nested);
    }).join('');
}

/**
 * Source heading texts by the numbering's block IDs: the heading's ID, or
 * `#<position>` for one without (same preorder positions as the numbering).
 */
export function sourceHeadingTexts(blocks: readonly unknown[]): Map<string, string> {
    const texts = new Map<string, string>();
    let index = 0;
    function visit(items: readonly unknown[]): void {
        for (const block of items) {
            if (!block || typeof block !== 'object') continue;
            const position = index++;
            const { id, type, content, children } = block as Record<string, unknown>;
            if (type === 'heading') texts.set(typeof id === 'string' ? id : `#${position}`, plainText(content));
            if (Array.isArray(children)) visit(children);
        }
    }
    visit(blocks);
    return texts;
}
