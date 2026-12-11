import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDateInput, parseSourceDocument, sourceTypes } from '../src/source.ts';

test('each supported source type preserves name parts, partial dates and extra metadata', () => {
    for (const type of Object.keys(sourceTypes)) {
        const document = {
            formatVersion: 1,
            source: {
                type,
                title: 'Source',
                author: [{ given: 'Donald E.', family: 'Knuth' }, { literal: 'Example Press' }],
                editor: [{ family: 'Smith', suffix: 'Jr.' }],
                issued: { 'date-parts': [[1984, 10]], circa: true },
                'original-title': 'An earlier title',
            },
        };
        assert.deepEqual(parseSourceDocument(JSON.stringify(document)), document);
    }
});

test('partial dates and leap days validate without filling in missing parts', () => {
    assert.deepEqual(parseDateInput('1984'), [1984]);
    assert.deepEqual(parseDateInput('1984-10'), [1984, 10]);
    assert.deepEqual(parseDateInput('2024-02-29'), [2024, 2, 29]);
    assert.equal(parseDateInput('2023-02-29'), null);
    assert.equal(parseDateInput('1984-13'), null);
});

test('invalid JSON, versions and known field shapes are rejected', () => {
    assert.throws(() => parseSourceDocument('{'), SyntaxError);
    assert.throws(() => parseSourceDocument('{"formatVersion":2}'), /version/);
    assert.throws(() => parseSourceDocument('{"formatVersion":1,"source":{"type":"unknown"}}'), /source type/);
    assert.throws(() => parseSourceDocument('{"formatVersion":1,"source":{"type":"book","author":"Knuth"}}'), /author/);
});
