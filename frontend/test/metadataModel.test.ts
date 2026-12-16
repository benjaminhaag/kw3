// Run: docker exec kw3-frontend-1 node --test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MetadataDocument } from '../src/api/fileApi.ts';
import {
    addTag,
    applyPatch,
    classifyFields,
    compareUtf8,
    computeChanges,
    draftFromDocument,
    isCalendarDate,
    normalizeTags,
    parseField,
    rebaseDraft,
    sameExplicit,
    type Draft,
} from '../src/properties/metadataModel.ts';

const publicationType = {
    key: 'publicationType', type: 'select', label: 'Publication Type', required: true, default: 'article',
    options: [
        { value: 'article', label: 'Article' }, { value: 'handout', label: 'Handout' },
        { value: 'blog', label: 'Blog' }, { value: 'wiki', label: 'Wiki' },
        { value: 'report', label: 'Report' }, { value: 'book', label: 'Book' },
    ],
} as const;
const fields = [
    publicationType,
    { key: 'pages', type: 'number', label: 'Pages', min: 0, max: 1000 },
    { key: 'draft', type: 'boolean', label: 'Draft', default: true },
    { key: 'due', type: 'date', label: 'Due' },
    { key: 'subtitle', type: 'string', label: 'Subtitle', maxLength: 3 },
    { key: 'abstract', type: 'text', label: 'Abstract', minLength: 2 },
] as never[];

const empty: MetadataDocument = { title: null, description: null, tags: [], metadata: { publicationType: 'article' } };

function edit(change: (draft: Draft) => void, base = empty) {
    const draft = draftFromDocument(base, fields);
    change(draft);
    return computeChanges(base, draft, fields);
}

test('a loaded draft is clean and materializes no defaults', () => {
    const changes = edit(() => undefined);
    assert.equal(changes.dirty, false);
    assert.deepEqual(changes.patch, {});
    assert.deepEqual(changes.errors, {});
});

test('only changed generic fields are sent; whitespace-only text clears', () => {
    const base = { ...empty, title: 'Old', description: '  keep  ' };
    let changes = edit(draft => { draft.title = '  New '; }, base);
    assert.deepEqual(changes.patch, { title: '  New ' });
    changes = edit(draft => { draft.title = '   '; }, base);
    assert.deepEqual(changes.patch, { title: null });
    changes = edit(draft => { draft.description = '\n\t'; }, { ...empty });
    assert.equal(changes.dirty, false, 'whitespace-only equals null');
});

test('reverting to the baseline clears dirty state', () => {
    const changes = edit(draft => { draft.title = 'x'; draft.title = ''; });
    assert.equal(changes.dirty, false);
});

test('tags are trimmed, deduplicated case-sensitively and ordered by UTF-8 bytes', () => {
    assert.deepEqual(normalizeTags([' b', 'a ', 'A', 'a', '', '  ', 'é', 'z', '\u{1F600}', '￿']),
        ['A', 'a', 'b', 'z', 'é', '￿', '\u{1F600}']);
    // UTF-16 order would put U+1F600 (surrogates) before U+FFFF.
    assert.ok(compareUtf8('￿', '\u{1F600}') < 0);
    // No Unicode normalization: composed and decomposed forms differ.
    assert.equal(normalizeTags(['é', 'é']).length, 2);
    assert.deepEqual(addTag([], '   '), { error: 'A tag cannot be empty.' });
    assert.deepEqual(addTag(['KW3'], ' KW3 '), { tags: ['KW3'] });
    const changes = edit(draft => { draft.tags = ['x']; });
    assert.deepEqual(changes.patch, { tags: ['x'] });
    assert.deepEqual(edit(draft => { draft.tags = []; }, { ...empty, tags: ['x'] }).patch, { tags: [] });
});

test('defaults are ordinary values and only optional fields can be removed', () => {
    const stored = { ...empty, metadata: { publicationType: 'book', draft: true } };
    const reset = edit(draft => { draft.fields.publicationType = { explicit: true, input: 'article' }; }, stored);
    assert.deepEqual(reset.patch, { metadata: { publicationType: 'article' } });
    const removed = edit(draft => { draft.fields.publicationType = { explicit: false }; }, stored);
    assert.ok(removed.errors['metadata.publicationType']);
    const cleared = edit(draft => { draft.fields.draft = { explicit: false }; }, stored);
    assert.deepEqual(cleared.patch, { metadata: { draft: null } });
});

test('zero and false are real values', () => {
    const changes = edit(draft => {
        draft.fields.pages = { explicit: true, input: '0' };
        draft.fields.draft = { explicit: true, input: false };
    });
    assert.deepEqual(changes.patch, { metadata: { pages: 0, draft: false } });
    const base = { ...empty, metadata: { publicationType: 'article', pages: 0, draft: false } };
    assert.equal(edit(() => undefined, base).dirty, false);
    assert.equal(parseField(fields[1], { explicit: true, input: '-0' }).state, 'value');
    assert.ok(Object.is((parseField(fields[1], { explicit: true, input: '-0' }) as { value: number }).value, 0));
});

test('invalid numbers keep their text, are dirty and block the patch', () => {
    for (const input of ['abc', '1,5', 'Infinity', '0x10', '1e999', '-1', '1001', '']) {
        const changes = edit(draft => { draft.fields.pages = { explicit: true, input }; });
        assert.equal(changes.dirty, true, input);
        assert.ok(changes.errors['metadata.pages'], input);
        assert.equal(changes.patch.metadata?.pages, undefined);
    }
    assert.deepEqual(edit(draft => { draft.fields.pages = { explicit: true, input: ' 1.50 ' }; }).patch,
        { metadata: { pages: 1.5 } });
});

test('dates are calendar dates without timezone conversion', () => {
    assert.ok(isCalendarDate('2024-02-29'));
    assert.ok(isCalendarDate('0001-01-01'));
    for (const value of ['2023-02-29', '0000-01-01', '2024-1-01', '2024-13-01', '2024-01-01T00:00', '']) {
        assert.equal(isCalendarDate(value), false, value);
    }
    assert.deepEqual(edit(draft => { draft.fields.due = { explicit: true, input: '1999-12-31' }; }).patch,
        { metadata: { due: '1999-12-31' } });
});

test('select options use stable values, strings check code point length', () => {
    assert.equal(parseField(publicationType as never, { explicit: true, input: 'Book' }).state, 'invalid');
    assert.equal(parseField(fields[4], { explicit: true, input: '\u{1F600}\u{1F600}\u{1F600}' }).state, 'value');
    assert.equal(parseField(fields[4], { explicit: true, input: 'abcd' }).state, 'invalid');
    assert.equal(parseField(fields[5], { explicit: true, input: 'a' }).state, 'invalid');
});

test('required fields without default cannot be unset', () => {
    const strict = [{ key: 'kind', type: 'select', label: 'Kind', required: true, options: [{ value: 'a', label: 'A' }] }] as never[];
    const draft = draftFromDocument(empty, strict);
    const changes = computeChanges(empty, draft, strict);
    assert.ok(changes.errors['metadata.kind']);
});

test('unsupported registry fields are surfaced, not edited', () => {
    const { supported, unsupported } = classifyFields([...fields, { key: 'color', type: 'color', label: 'Color' },
        { key: 'bad', type: 'select', label: 'Bad', options: [] }]);
    assert.equal(supported.length, fields.length);
    assert.deepEqual(unsupported, [{ key: 'color', type: 'color' }, { key: 'bad', type: 'select' }]);
});

test('lost responses reconcile by comparing the explicit result', () => {
    const base = { ...empty, title: 'A', tags: ['x'] };
    const patch = { title: 'B', tags: ['y', ' x'], metadata: { publicationType: 'book', pages: null } };
    const expected = applyPatch({ ...base, metadata: { pages: 3 } }, patch);
    assert.deepEqual(expected, { title: 'B', description: null, tags: ['x', 'y'], metadata: { publicationType: 'book' } });
    assert.ok(sameExplicit(expected, structuredClone(expected)));
    assert.equal(sameExplicit(expected, { ...expected, tags: ['x'] }), false);
});

test('rebase keeps only locally modified fields, tags as a set, explicit state per key', () => {
    const base = { ...empty, title: 'A', tags: ['a'], metadata: { publicationType: 'book' } };
    const draft = draftFromDocument(base, fields);
    draft.tags = ['a', 'mine'];
    draft.fields.publicationType = { explicit: true, input: 'article' };
    const server = { ...empty, title: 'Server', description: 'D', tags: ['a', 'theirs'], metadata: { publicationType: 'blog', pages: 4 } };
    const rebased = rebaseDraft(base, draft, server, fields);
    assert.equal(rebased.title, 'Server');
    assert.equal(rebased.description, 'D');
    assert.deepEqual(rebased.tags, ['a', 'mine']);
    assert.deepEqual(rebased.fields.publicationType, { explicit: true, input: 'article' });
    assert.deepEqual(rebased.fields.pages, { explicit: true, input: '4' });
    assert.deepEqual(computeChanges(server, rebased, fields).patch,
        { tags: ['a', 'mine'], metadata: { publicationType: 'article' } });
});

test('string sets compare by normalized membership and distinguish removal from empty', () => {
    const sets = [{ key: 'people', type: 'stringSet', label: 'People' }] as never[];
    const base = { ...empty, metadata: { people: ['A', 'a', 'é'] } };
    const draft = draftFromDocument(base, sets);
    draft.fields.people = { explicit: true, input: ['é', ' a ', 'A', 'a'] };
    assert.equal(computeChanges(base, draft, sets).dirty, false);
    assert.ok(sameExplicit(base, structuredClone(base)));
    draft.fields.people = { explicit: true, input: [' '] };
    assert.ok(computeChanges(base, draft, sets).errors['metadata.people']);
    draft.fields.people = { explicit: true, input: [] };
    assert.deepEqual(computeChanges(base, draft, sets).patch, { metadata: { people: [] } });
    draft.fields.people = { explicit: false };
    assert.deepEqual(computeChanges(base, draft, sets).patch, { metadata: { people: null } });
});
