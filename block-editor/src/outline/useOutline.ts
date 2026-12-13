import { useMemo } from 'react';
import { useEditorState } from '@blocknote/react';
import type { Node } from 'prosemirror-model';
import { usePublicationNumbering } from '../publication/numberingContext';
import { usePublication } from '../publication/PublicationContext';
import { BLOCK_IMPORT, effectiveImportTitle, PUBLICATION_HEADING } from '../publication/structure';
import { fallbackTitle, SECTION_FALLBACK } from '../publication/titles';
import { blockOutline, publicationOutline, sourceHeadingTexts, type BlockHeading, type OutlineItem } from './outlineModel';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEditor = any;

/** Shown for a heading without text, like BlockNote's heading placeholder. */
function headingFallback(editor: AnyEditor): string {
    const placeholder = editor.dictionary?.placeholders?.heading;
    return typeof placeholder === 'string' && placeholder ? placeholder : 'Heading';
}

// Selectors return strings, so selection changes and unrelated edits do not
// re-render the outline. Every transaction (local, remote, undo) is seen.
function blockHeadings(doc: Node): string {
    const headings: BlockHeading[] = [];
    doc.descendants(node => {
        if (node.type.name === 'blockContainer' && node.firstChild?.type.name === 'heading') {
            const level = Number(node.firstChild.attrs.level);
            headings.push({ id: String(node.attrs.id), level: level > 0 ? level : 1, text: node.firstChild.textContent });
        }
        return true;
    });
    return JSON.stringify(headings);
}

/** All headings of a block document, in document order. */
export function useBlockOutline(editor: AnyEditor): OutlineItem[] {
    const key = useEditorState({
        editor,
        selector: ({ editor }: { editor: AnyEditor }) => blockHeadings(editor.prosemirrorState.doc),
    }) as string;
    const fallback = headingFallback(editor);
    return useMemo(() => blockOutline(JSON.parse(key) as BlockHeading[], fallback), [key, fallback]);
}

interface PublicationBlock {
    text: string;
    fileId?: string;
}

/** Current titles of sections and imports, by block ID. */
function publicationTitles(doc: Node): string {
    const titles: Record<string, PublicationBlock> = {};
    doc.descendants(node => {
        const content = node.firstChild;
        if (node.type.name === 'blockContainer' &&
            (content?.type.name === PUBLICATION_HEADING || content?.type.name === BLOCK_IMPORT)) {
            titles[String(node.attrs.id)] = {
                text: content.textContent,
                ...(typeof content.attrs.fileId === 'string' ? { fileId: content.attrs.fileId } : {}),
            };
        }
        return true;
    });
    return JSON.stringify(titles);
}

/**
 * The publication's numbered headings with current titles. Hierarchy, order
 * and keys come from the numbering; source content and titles from the
 * existing source subscriptions (the numbering changes with them).
 */
export function usePublicationOutline(editor: AnyEditor): OutlineItem[] {
    const { headings } = usePublicationNumbering();
    const { sources } = usePublication();
    const key = useEditorState({
        editor,
        selector: ({ editor }: { editor: AnyEditor }) => publicationTitles(editor.prosemirrorState.doc),
    }) as string;
    const fallback = headingFallback(editor);

    return useMemo(() => {
        const blocks = JSON.parse(key) as Record<string, PublicationBlock>;
        const texts = new Map<string, Map<string, string>>();
        return publicationOutline(headings, {
            block: blockId => {
                const block = blocks[blockId];
                if (!block?.fileId) return { text: block?.text ?? '', fallback: SECTION_FALLBACK };
                const source = sources.get(block.fileId);
                // As shown in the editor: an empty title shows the source's.
                const sourceName = 'title' in source && typeof source.title === 'string' ? source.title : '';
                return { text: effectiveImportTitle(block.text, sourceName), fallback: fallbackTitle(source) };
            },
            source: (importId, blockId) => {
                let byId = texts.get(importId);
                if (!byId) {
                    const fileId = blocks[importId]?.fileId;
                    const state = fileId ? sources.get(fileId) : null;
                    byId = state?.status === 'ready' ? sourceHeadingTexts(state.blocks) : new Map();
                    texts.set(importId, byId);
                }
                return byId.get(blockId) ?? '';
            },
            sourceFallback: fallback,
        });
    }, [headings, key, sources, fallback]);
}
