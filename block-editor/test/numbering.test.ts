import assert from 'node:assert/strict';
import test from 'node:test';
import { numberPublication, sourceLabels } from '../src/publication/numbering.ts';
import type { PublicationNode } from '../src/publication/numbering.ts';

const section = (id: string, ...children: PublicationNode[]): PublicationNode =>
    ({ id, type: 'publicationHeading', children });
const imported = (id: string, fileId: string): PublicationNode =>
    ({ id, type: 'blockImport', fileId, children: [] });
const heading = (id: string, level?: number, children: unknown[] = []) =>
    ({ id, type: 'heading', props: level === undefined ? {} : { level }, content: [], children });
const paragraph = (id: string, children: unknown[] = []) => ({ id, type: 'paragraph', props: {}, children });

function labels(nodes: PublicationNode[], sources: Record<string, unknown[] | null> = {}) {
    return numberPublication(nodes, fileId => sources[fileId] ?? null)
        .map(heading => `${heading.label} ${heading.key}`);
}

test('the example of the specification', () => {
    const result = labels([
        section('intro'),
        section('arch', imported('overview', 'src'), section('deploy')),
        section('end'),
    ], { src: [heading('components', 1), paragraph('p'), heading('interfaces', 1)] });
    assert.deepEqual(result, [
        '1 intro', '2 arch', '2.1 overview', '2.1.1 overview/components', '2.1.2 overview/interfaces',
        '2.2 deploy', '3 end',
    ]);
});

test('siblings, nesting and counter resets; paragraphs do not count', () => {
    assert.deepEqual(labels([
        section('a', section('a1', section('a1x')), section('a2')),
        { id: 'line', type: 'paragraph', children: [] },
        section('b', section('b1')),
    ]), ['1 a', '1.1 a1', '1.1.1 a1x', '1.2 a2', '2 b', '2.1 b1']);
    assert.deepEqual(labels([]), []);
});

test('source headings: missing first level, skipped and decreasing levels', () => {
    // Import 2.1 (depth 2): A, B are H2, C is H1, D is H3.
    const result = numberPublication([section('s0'), section('s', imported('imp', 'src'))], () => [
        heading('A', 2), heading('B', 2), heading('C', 1), heading('D', 3), heading('E', 2), heading('F', 1),
    ]);
    assert.deepEqual(result.map(h => [h.blockId, h.label, h.level, h.parentKey]), [
        ['s0', '1', 1, null],
        ['s', '2', 1, null],
        ['imp', '2.1', 2, 's'],
        ['A', '2.1.1', 4, 'imp'],
        ['B', '2.1.2', 4, 'imp'],
        ['C', '2.1.3', 3, 'imp'],
        ['D', '2.1.3.1', 5, 'imp/C'],
        ['E', '2.1.3.2', 4, 'imp/C'],
        ['F', '2.1.4', 3, 'imp'],
    ]);
});

test('nested source blocks are visited in document order; missing level means H1', () => {
    assert.deepEqual(labels([imported('i', 'src')], {
        src: [paragraph('p', [heading('x')]), heading('y', 2, [heading('z', 3)])],
    }), ['1 i', '1.1 i/x', '1.1.1 i/y', '1.1.1.1 i/z']);
});

test('repeated imports are numbered independently with distinct identities', () => {
    const result = numberPublication([
        imported('first', 'same'), section('s', imported('second', 'same')),
    ], () => [heading('h', 1)]);
    assert.deepEqual(result.map(h => `${h.label} ${h.key}`),
        ['1 first', '1.1 first/h', '2 s', '2.1 second', '2.1.1 second/h']);
    assert.deepEqual(sourceLabels(result, 'second'), ['2.1.1']);
    assert.equal(new Set(result.map(h => h.key)).size, result.length);
});

test('headingless imports share the surrounding counter and keep independent source hierarchies', () => {
    const hidden = (id: string, fileId: string): PublicationNode => ({
        ...imported(id, fileId), showHeading: false,
    });
    const result = numberPublication([
        hidden('root', 'src'),
        section('section', hidden('empty', 'empty'), hidden('nested', 'src'),
            imported('visible', 'src'), hidden('unavailable', 'missing'), section('after')),
    ], fileId => fileId === 'src' ? [
        heading('first', 1, [heading('skipped', 3)]), heading('second', 1),
    ] : fileId === 'empty' ? [paragraph('body')] : null);
    assert.deepEqual(result.map(h => [h.key, h.label, h.level, h.parentKey]), [
        ['root/first', '1', 1, null],
        ['root/skipped', '1.1', 3, 'root/first'],
        ['root/second', '2', 1, null],
        ['section', '3', 1, null],
        ['nested/first', '3.1', 2, 'section'],
        ['nested/skipped', '3.1.1', 4, 'nested/first'],
        ['nested/second', '3.2', 2, 'section'],
        ['visible', '3.3', 2, 'section'],
        ['visible/first', '3.3.1', 3, 'visible'],
        ['visible/skipped', '3.3.1.1', 5, 'visible/first'],
        ['visible/second', '3.3.2', 3, 'visible'],
        ['after', '3.4', 2, 'section'],
    ]);
});

test('depths beyond six: numbering and levels are not truncated', () => {
    let node = imported('imp', 'src');
    for (let index = 7; index >= 1; index--) node = section(`s${index}`, node);
    const result = numberPublication([node], () => [heading('deep', 3), heading('noId', 1)]);
    const deep = result.find(h => h.blockId === 'deep')!;
    assert.equal(deep.label, '1.1.1.1.1.1.1.1.1');
    assert.equal(deep.level, 11);
    assert.equal(result.find(h => h.blockId === 'imp')!.level, 8);
});

test('a deeply nested headingless import removes exactly one level', () => {
    let node: PublicationNode = { ...imported('imp', 'src'), showHeading: false };
    for (let index = 7; index >= 1; index--) node = section(`s${index}`, node);
    const result = numberPublication([node], () => [heading('deep', 3)]);
    assert.deepEqual(result.slice(-1).map(h => [h.key, h.label, h.level, h.parentKey]), [
        ['imp/deep', '1.1.1.1.1.1.1.1', 10, 's7'],
    ]);
});

test('deep source headings without an ID are not headings in the rendering either', () => {
    const result = numberPublication([section('a', section('b', section('c', section('d', section('e',
        imported('imp', 'src'))))))], () => [{ type: 'heading', props: { level: 1 } }, heading('ok', 1)]);
    assert.deepEqual(sourceLabels(result, 'imp'), ['1.1.1.1.1.1.1']);
});

test('loading, missing and failed sources: only the import is numbered; later numbers are stable', () => {
    const nodes = [section('a', imported('imp', 'src'), section('after')), section('b')];
    const unavailable = labels(nodes);
    assert.deepEqual(unavailable, ['1 a', '1.1 imp', '1.2 after', '2 b']);
    const loaded = labels(nodes, { src: [heading('h1', 1), heading('h2', 1)] });
    assert.deepEqual(loaded, ['1 a', '1.1 imp', '1.1.1 imp/h1', '1.1.2 imp/h2', '1.2 after', '2 b']);
    const changed = labels(nodes, { src: [heading('h2', 1)] });
    assert.deepEqual(changed, ['1 a', '1.1 imp', '1.1.1 imp/h2', '1.2 after', '2 b']);
    // An import without a file ID (invalid) is still numbered.
    assert.deepEqual(labels([{ id: 'bad', type: 'blockImport', children: [] }]), ['1 bad']);
});

test('collapse state is not an input; the result is deterministic', () => {
    const nodes = [section('a', section('b', imported('c', 'src')))];
    const lookup = () => [heading('h', 1)];
    assert.deepEqual(numberPublication(nodes, lookup), numberPublication(nodes, lookup));
});

test('invalid structures: children of other blocks belong to the nearest heading', () => {
    assert.deepEqual(labels([
        section('a', { id: 'p', type: 'paragraph', children: [section('inside')] }),
        { id: 'q', type: 'paragraph', children: [section('top')] },
    ]), ['1 a', '1.1 inside', '2 top']);
});
