import assert from 'node:assert/strict';
import test from 'node:test';
import { BlockNoteEditor } from '@blocknote/core';
import { Schema } from 'prosemirror-model';
import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { ySyncPluginKey } from 'y-prosemirror';
import {
    acceptsPublicationTransaction,
    publicationStructure,
} from '../src/publication/publicationStructure.ts';
import {
    computeDepths,
    countPublicationProblems,
    effectiveImportTitle,
    serializePublication,
    shiftHeadings,
    sourceTitle,
} from '../src/publication/structure.ts';
import { documentModeFromType } from '../src/documentMode.ts';

const schema = new Schema({
    nodes: {
        doc: { content: 'blockGroup' },
        blockGroup: { content: 'blockContainer+' },
        blockContainer: {
            content: '(paragraph | publicationHeading | blockImport | image) blockGroup?',
            attrs: { id: { default: null } },
        },
        paragraph: { content: 'text*' },
        publicationHeading: { content: 'text*' },
        blockImport: { content: 'text*', attrs: { fileId: { default: '' }, showHeading: { default: true } } },
        image: {},
        text: {},
    },
});

type Spec = [id: string, type: string, children?: Spec[] | string];

function container([id, type, children]: Spec): Node {
    const content = type === 'paragraph'
        ? schema.node('paragraph', null, typeof children === 'string' && children ? schema.text(children) : [])
        : schema.node(type);
    const nested = Array.isArray(children) && children.length
        ? [schema.node('blockGroup', null, children.map(container))]
        : [];

    return schema.node('blockContainer', { id }, [content, ...nested]);
}

function doc(...specs: Spec[]): Node {
    return schema.node('doc', null, schema.node('blockGroup', null, specs.map(container)));
}

// The example hierarchy of the specification.
const example = doc(
    ['h1', 'publicationHeading', [['b1', 'blockImport'], ['b2', 'blockImport']]],
    ['b3', 'blockImport'],
    ['h2', 'publicationHeading', [['h3', 'publicationHeading', [['b4', 'blockImport']]]]],
);

test('the example hierarchy is valid and levels follow the depth', () => {
    assert.equal(countPublicationProblems(example), 0);
    assert.deepEqual(Object.fromEntries(computeDepths(example)), {
        h1: 1, b1: 2, b2: 2, b3: 1, h2: 1, h3: 2, b4: 3,
    });
});

test('levels above six are not truncated', () => {
    let spec: Spec = ['leaf', 'blockImport'];
    for (let level = 9; level >= 1; level--) {
        spec = [`h${level}`, 'publicationHeading', [spec]];
    }
    const depths = computeDepths(doc(spec));
    assert.equal(depths.get('h9'), 9);
    assert.equal(depths.get('leaf'), 10);
});

test('imports are leaves and only structural blocks are allowed', () => {
    assert.equal(countPublicationProblems(doc(['b', 'blockImport', [['c', 'blockImport']]])), 1);
    assert.equal(countPublicationProblems(doc(['i', 'image'])), 1);
    assert.equal(countPublicationProblems(doc(['h', 'publicationHeading', [['i', 'image']]])), 1);
    assert.equal(countPublicationProblems(doc(['p', 'paragraph', 'text'])), 1);
    assert.equal(countPublicationProblems(doc(['p', 'paragraph', [['h', 'publicationHeading']]])), 1);
    // Input lines: empty lines anywhere and slash menu queries.
    assert.equal(countPublicationProblems(doc(['p', 'paragraph', ''])), 0);
    assert.equal(countPublicationProblems(doc(['h', 'publicationHeading'], ['p', 'paragraph', ''])), 0);
    assert.equal(countPublicationProblems(doc(['h', 'publicationHeading', [['p', 'paragraph', '/imp']]])), 0);
});

test('local edits cannot add invalid structure but may repair it', () => {
    const plugin = publicationStructure({ editor: BlockNoteEditor.create() })
        .prosemirrorPlugins!.find(plugin => plugin.spec.filterTransaction)!;
    const state = EditorState.create({ schema, plugins: [plugin], doc: example });
    // Typing into an import container is impossible: try to nest an import.
    const invalid = doc(['b3', 'blockImport', [['x', 'blockImport']]]);
    const replace = () => state.tr.replaceWith(0, state.doc.content.size, invalid.content);
    assert.equal(state.apply(replace()).doc.eq(state.doc), true);

    // Synchronized transactions (remote edits, undo and redo) always apply.
    const synced = state.apply(replace().setMeta(ySyncPluginKey, { isChangeOrigin: true }));
    assert.equal(synced.doc.eq(invalid), true);

    // Deleting the invalid child is allowed, adding another one is not.
    const two = doc(['b3', 'blockImport', [['x', 'blockImport'], ['y', 'blockImport']]]);
    assert.equal(acceptsPublicationTransaction(invalid, two), true);
    assert.equal(acceptsPublicationTransaction(invalid, doc(['b3', 'blockImport'])), true);
    assert.equal(acceptsPublicationTransaction(invalid, doc(['b3', 'blockImport', [['x', 'blockImport']]], ['i', 'image'])), false);
    assert.equal(acceptsPublicationTransaction(example, doc(['p', 'paragraph', 'Hello'])), false);
});

test('serialization stores titles as props and drops input lines', () => {
    const text = (value: string) => [{ type: 'text', text: value, styles: {} }];
    const blocks = [
        { id: 'p', type: 'paragraph', props: {}, content: [], children: [] },
        { id: 'h', type: 'publicationHeading', props: {}, content: text('A'), children: [
            { id: 'i', type: 'blockImport', props: { fileId: 'f', showHeading: false }, content: text('Kept'), children: [] },
            { id: 'j', type: 'blockImport', props: { fileId: 'f', showHeading: true }, content: [], children: [] },
            { id: 's', type: 'paragraph', props: {}, content: text('/section'), children: [] },
        ] },
        { id: 'q', type: 'paragraph', props: {}, content: text('kept'), children: [] },
    ];
    assert.deepEqual(serializePublication(blocks), [
        { id: 'h', type: 'publicationHeading', props: { title: 'A' }, children: [
            { id: 'i', type: 'blockImport', props: { fileId: 'f', title: 'Kept', showHeading: false }, children: [] },
            { id: 'j', type: 'blockImport', props: { fileId: 'f', title: '' }, children: [] },
        ] },
        blocks[2],
    ]);
    assert.deepEqual(serializePublication([blocks[0]]), []);
});

test('a hidden title cannot be edited in place, but the import can move or be removed', () => {
    function imported(title: string, showHeading = false) {
        return schema.node('blockContainer', { id: 'import' },
            schema.node('blockImport', { showHeading }, schema.text(title)));
    }
    const section = container(['section', 'publicationHeading']);
    const publication = (...blocks: Node[]) => schema.node('doc', null, schema.node('blockGroup', null, blocks));
    const original = imported('Kept title');
    const before = publication(original, section);
    assert.equal(acceptsPublicationTransaction(before, publication(imported('Edited title'), section)), false);
    assert.equal(acceptsPublicationTransaction(before, publication(section, original)), true);
    assert.equal(acceptsPublicationTransaction(before, publication(section)), true);
    assert.equal(acceptsPublicationTransaction(before, publication(imported('Kept title', true), section)), true);
});

test('title overrides fall back to the current source name', () => {
    assert.equal(sourceTitle('Architecture.block'), 'Architecture.block');
    assert.equal(sourceTitle('Notes.block.block'), 'Notes.block.block');
    assert.equal(sourceTitle('Readme.md'), 'Readme.md');
    assert.equal(effectiveImportTitle('', 'Architecture'), 'Architecture');
    assert.equal(effectiveImportTitle('  \t', 'Architecture'), 'Architecture');
    assert.equal(effectiveImportTitle('Overview', 'Architecture'), 'Overview');
});

test('source headings are offset by the import level without changing the source', () => {
    const source = [
        { id: 'a', type: 'heading', props: { level: 1 }, content: 'A', children: [] },
        { id: 'b', type: 'heading', props: { level: 2 }, content: 'B', children: [] },
        { id: 'l', type: 'bulletListItem', props: {}, content: 'L', children: [
            { id: 'c', type: 'heading', props: { level: 3 }, content: 'C', children: [] },
        ] },
    ];
    const snapshot = structuredClone(source);

    const atTwo = shiftHeadings(source, 2);
    assert.equal(atTwo.blocks[0].props.level, 3);
    assert.equal(atTwo.blocks[1].props.level, 4);
    assert.equal((atTwo.blocks[2].children as typeof source)[0].props.level, 5);
    assert.equal(atTwo.deepLevels.size, 0);

    const atFive = shiftHeadings(source, 5);
    assert.equal(atFive.blocks[0].props.level, 6);
    assert.equal(atFive.blocks[1].type, 'paragraph');
    assert.equal('level' in atFive.blocks[1].props, false);
    assert.equal(atFive.blocks[1].content, 'B');
    assert.deepEqual(Object.fromEntries(atFive.deepLevels), { b: 7, c: 8 });

    assert.deepEqual(source, snapshot);
});

test('the editor mode follows the stored type', () => {
    assert.equal(documentModeFromType('publication'), 'publication');
    assert.equal(documentModeFromType('block'), 'block');
    assert.equal(documentModeFromType('Book.publication.drawio'), undefined);
});
