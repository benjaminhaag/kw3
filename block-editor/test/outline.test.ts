import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { numberPublication, type PublicationNode } from '../src/publication/numbering.ts';
import {
    blockOutline,
    plainText,
    publicationOutline,
    sourceHeadingTexts,
    type OutlineItem,
    type PublicationTitles,
} from '../src/outline/outlineModel.ts';
import { clampWidth } from '../src/outline/outlineLayout.ts';

const rows = (items: readonly OutlineItem[]) =>
    items.map(item => `${'  '.repeat(item.depth - 1)}${item.number ? item.number + ' ' : ''}${item.title}`);

describe('block outline', () => {
    it('derives the hierarchy from levels and skips missing levels', () => {
        const items = blockOutline([
            { id: 'a', level: 2, text: 'Starts at two' },
            { id: 'b', level: 1, text: 'One' },
            { id: 'c', level: 3, text: 'Three' },
            { id: 'd', level: 2, text: 'Two' },
            { id: 'e', level: 3, text: 'Three again' },
            { id: 'f', level: 1, text: 'Back to one' },
        ], 'Heading');
        assert.deepEqual(rows(items), [
            'Starts at two', 'One', '  Three', '  Two', '    Three again', 'Back to one',
        ]);
        assert.deepEqual(items.map(item => item.number), [null, null, null, null, null, null]);
        assert.deepEqual(items[2].target, { blockId: 'c' });
        assert.equal(items[2].level, 3);
    });

    it('keeps identities stable and uses the fallback for empty titles', () => {
        const before = blockOutline([{ id: 'x', level: 1, text: '  ' }, { id: 'y', level: 2, text: 'Y\n text' }], 'Heading');
        const after = blockOutline([{ id: 'x', level: 1, text: 'Now titled' }, { id: 'y', level: 2, text: 'Y text' }], 'Heading');
        assert.deepEqual(before.map(item => item.key), after.map(item => item.key));
        assert.equal(before[0].title, 'Heading');
        assert.equal(before[0].untitled, true);
        assert.equal(before[1].title, 'Y text');
        assert.equal(after[0].untitled, false);
        assert.deepEqual(blockOutline([], 'Heading'), []);
    });
});

describe('publication outline', () => {
    const section = (id: string, children: PublicationNode[] = []): PublicationNode =>
        ({ id, type: 'publicationHeading', children });
    const imported = (id: string, fileId: string): PublicationNode =>
        ({ id, type: 'blockImport', fileId, children: [] });
    const heading = (id: string | undefined, level: number, text: string) =>
        ({ ...(id ? { id } : {}), type: 'heading', props: { level }, content: [{ type: 'text', text, styles: {} }] });
    const sources: Record<string, unknown[]> = {
        s: [heading('h1', 2, 'Late start'), heading('h2', 1, 'One'), heading(undefined, 3, 'No id')],
    };
    const titles = (blocks: Record<string, string>): PublicationTitles => ({
        block: id => ({ text: blocks[id] ?? '', fallback: id.startsWith('i') ? 'Source name' : 'Untitled section' }),
        source: (_importId, blockId) => sourceHeadingTexts(sources.s).get(blockId) ?? '',
        sourceFallback: 'Heading',
    });

    it('reuses the numbering hierarchy and keeps repeated imports apart', () => {
        const tree = [section('a', [imported('i1', 's')]), imported('i2', 's'), section('b')];
        const headings = numberPublication(tree, fileId => sources[fileId] ?? null);
        const items = publicationOutline(headings, titles({ a: 'Alpha', b: '' }));
        assert.deepEqual(rows(items), [
            '1 Alpha',
            '  1.1 Source name',
            '    1.1.1 Late start',
            '    1.1.2 One',
            '      1.1.2.1 No id',
            '2 Source name',
            '  2.1 Late start',
            '  2.2 One',
            '    2.2.1 No id',
            '3 Untitled section',
        ]);
        assert.deepEqual(items.map(item => item.key), headings.map(heading => heading.key));
        assert.deepEqual(items[2].target, { importId: 'i1', sourceBlockId: 'h1', index: 0 });
        assert.deepEqual(items[8].target, { importId: 'i2', sourceBlockId: null, index: 2 });
        assert.equal(items[9].untitled, true);
        // Rendered levels stay those of the numbering.
        assert.deepEqual(items.map(item => item.level), headings.map(heading => heading.level));
    });

    it('lists only the import while its source is unavailable', () => {
        const headings = numberPublication([imported('i1', 's'), section('b')], () => null);
        assert.deepEqual(rows(publicationOutline(headings, titles({ b: 'After' }))), ['1 Source name', '2 After']);
    });

    it('shows title-only changes without renumbering', () => {
        const headings = numberPublication([section('a'), section('b')], () => null);
        const first = publicationOutline(headings, titles({ a: 'Old', b: 'B' }));
        const second = publicationOutline(headings, titles({ a: 'New', b: 'B' }));
        assert.deepEqual(rows(first), ['1 Old', '2 B']);
        assert.deepEqual(rows(second), ['1 New', '2 B']);
    });

    it('supports depth beyond six', () => {
        let tree: PublicationNode[] = [section('s9')];
        for (let depth = 8; depth >= 1; depth--) tree = [section(`s${depth}`, tree)];
        const items = publicationOutline(numberPublication(tree, () => null), titles({}));
        assert.equal(items.length, 9);
        assert.equal(items[8].depth, 9);
        assert.equal(items[8].number, '1.1.1.1.1.1.1.1.1');
    });

    it('reads link text and ignores atoms', () => {
        assert.equal(plainText([
            { type: 'text', text: 'See ' },
            { type: 'link', href: 'x', content: [{ type: 'text', text: 'this' }] },
            { type: 'citation', props: {} },
        ]), 'See this');
        assert.deepEqual([...sourceHeadingTexts([
            { type: 'paragraph', children: [heading(undefined, 1, 'Nested')] },
        ])], [['#1', 'Nested']]);
    });
});

describe('outline width bounds', () => {
    it('keeps stored widths within the host sidebar bounds', () => {
        assert.equal(clampWidth(100), 220);
        assert.equal(clampWidth(300.4), 300);
        assert.equal(clampWidth(900), 560);
    });
});
