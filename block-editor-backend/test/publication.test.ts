import assert from 'node:assert/strict';
import test from 'node:test';
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from 'yjs';
import { createInitialDocument, serializeDocument } from '../src/document.ts';
import {
    DOCUMENT_TYPE_MISMATCH,
    createGenerationMessage,
    parseAuthenticationMessage,
    registerGeneration,
    verifyInitialSync,
} from '../src/generation.ts';
import { isDocumentType, serializePublication } from '../src/publication.ts';

const source = (n: number) => `fae8d3f0-8543-590e-9c5b-e550ddfbb37${n}`;
const example = [
    { id: 'h1', type: 'publicationHeading', props: { title: 'Heading 1' }, children: [
        { id: 'i1', type: 'blockImport', props: { fileId: source(1), title: '' }, children: [] },
        { id: 'i2', type: 'blockImport', props: { fileId: source(2), title: 'Block 2' }, children: [] },
    ] },
    { id: 'i3', type: 'blockImport', props: { fileId: source(3), title: '' }, children: [] },
    { id: 'h2', type: 'publicationHeading', props: { title: 'Heading 1' }, children: [
        { id: 'h3', type: 'publicationHeading', props: { title: 'Heading 2' }, children: [
            { id: 'i4', type: 'blockImport', props: { fileId: source(4), title: '' }, children: [] },
            { id: 'i5', type: 'blockImport', props: { fileId: source(4), title: 'Again', showHeading: false }, children: [] },
        ] },
    ] },
];

test('only explicit collaborative types are valid', () => {
    assert.equal(isDocumentType('publication'), true);
    assert.equal(isDocumentType('block'), true);
    assert.equal(isDocumentType('Book.publication'), false);
    assert.equal(isDocumentType('cite'), false);
});

test('publication structure round-trips without content, names or levels', () => {
    const document = createInitialDocument('publication', JSON.stringify(example));
    const copy = new Doc();
    try {
        applyUpdate(copy, encodeStateAsUpdate(document));
        const serialized = serializeDocument('publication', copy);
        assert.deepEqual(JSON.parse(serialized), example);
        assert.doesNotMatch(serialized, /level|name|content|collapsed/);
        const reopened = createInitialDocument('publication', serialized);
        try {
            assert.equal(serializeDocument('publication', reopened), serialized);
        } finally {
            reopened.destroy();
        }
    } finally {
        document.destroy();
        copy.destroy();
    }
});

test('titles are inline text in the editor and props.title in the file', () => {
    const document = createInitialDocument('publication', JSON.stringify(example));
    try {
        const xml = document.getXmlFragment('document-store').toString();
        assert.match(xml, /<publicationheading[^>]*>Heading 1<\/publicationheading>/i);
        assert.match(xml, /<blockimport fileId="[^"]+"[^>]*>Block 2<\/blockimport>/i);
        assert.doesNotMatch(xml, /title=/);
    } finally {
        document.destroy();
    }
});

test('input lines are dropped, invalid content is kept', () => {
    const text = (value: string) => [{ type: 'text', text: value, styles: {} }];
    const blocks = [
        { id: 'p', type: 'paragraph', props: {}, content: [], children: [] },
        { id: 'q', type: 'paragraph', props: {}, content: text('/sec'), children: [] },
        { id: 'h', type: 'publicationHeading', props: {}, content: text('  '), children: [
            { id: 'r', type: 'paragraph', props: {}, content: [], children: [] },
        ] },
        { id: 'x', type: 'paragraph', props: {}, content: text('kept'), children: [] },
    ];
    assert.deepEqual(serializePublication(blocks), [
        { id: 'h', type: 'publicationHeading', props: { title: '  ' }, children: [] },
        blocks[3],
    ]);
});

test('the empty document placeholder is never stored', () => {
    for (const content of ['', '[]']) {
        const document = createInitialDocument('publication', content);
        try {
            assert.equal(serializeDocument('publication', document), '[]');
        } finally {
            document.destroy();
        }
    }
});

test('publication rooms refuse content the schema cannot represent', () => {
    for (const content of [
        '{}',
        JSON.stringify([{ type: 'image', props: { url: 'kw3-item:x' } }]),
        JSON.stringify([{ type: 'publicationHeading', children: [{ type: 'heading', content: 'x' }] }]),
        JSON.stringify([{ type: 'blockImport', props: { fileId: 7 } }]),
        JSON.stringify([{ type: 'blockImport', props: { showHeading: 'false' } }]),
    ]) {
        assert.throws(() => createInitialDocument('publication', content));
    }
});

test('block documents keep their existing serialization', () => {
    const blocks = [{ id: 'p', type: 'paragraph', props: {}, content: [], children: [] }];
    const document = createInitialDocument('block', JSON.stringify(blocks));
    try {
        assert.deepEqual(JSON.parse(serializeDocument('block', document)), blocks);
    } finally {
        document.destroy();
    }
});

test('editors in the wrong mode cannot join a room', () => {
    const document = new Doc();
    try {
        const generation = registerGeneration(document, { etag: '"e"', modifiedDate: 1 }, 'a'.repeat(64), 'publication');
        assert.equal(JSON.parse(createGenerationMessage(generation)).documentType, 'publication');
        const vector = encodeStateVector(new Doc());
        assert.throws(
            () => verifyInitialSync(document, null, 'block', 0, vector),
            (error: { reason?: string }) => error.reason === DOCUMENT_TYPE_MISMATCH,
        );
        assert.equal(verifyInitialSync(document, null, 'publication', 0, vector), generation);
    } finally {
        document.destroy();
    }
});

test('authentication messages default to block mode for older clients', () => {
    assert.equal(parseAuthenticationMessage(JSON.stringify({ accessToken: 't', generation: null })).documentType, 'block');
    assert.equal(parseAuthenticationMessage(JSON.stringify({ accessToken: 't', generation: null, documentType: 'publication' })).documentType, 'publication');
    assert.throws(() => parseAuthenticationMessage(JSON.stringify({ accessToken: 't', generation: null, documentType: 'diagram' })));
});
