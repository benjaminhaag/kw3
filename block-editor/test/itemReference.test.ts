import assert from 'node:assert/strict';
import test from 'node:test';
import type { EntryMetadata, FileTypeRegistry } from '../src/fileApi.ts';
import {
    createReferenceUrl,
    describeReferenceTargetProblem,
    getLinkDialogTab,
    getReferenceName,
    getReferenceTargetProblem,
    getReferenceText,
    isReferenceTarget,
    LINK_TAB,
    normalizeLinkUrl,
    REFERENCE_TAB,
} from '../src/itemReference.ts';
import { isValidEditorLink } from '../src/itemUrl.ts';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PARENT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

function entry(overrides: Partial<EntryMetadata> = {}): EntryMetadata {
    return { id: ID, name: 'Guide.block', parentId: PARENT, type: 'file', ...overrides };
}

function fileType(hideExtension: boolean) {
    return {
        label: 'Type',
        icon: 'file',
        editor: null,
        hideExtension,
        exportFormats: [],
        defaultExportFormat: '',
    };
}

const registry: FileTypeRegistry = {
    block: fileType(true),
    txt: fileType(false),
};

test('the dialog opens on the Reference tab unless a URL link is edited', () => {
    assert.equal(getLinkDialogTab(''), REFERENCE_TAB);
    assert.equal(getLinkDialogTab(`kw3-item:${ID}`), REFERENCE_TAB);
    assert.equal(getLinkDialogTab('https://example.com'), LINK_TAB);
    assert.equal(getLinkDialogTab('kw3-item:not-a-uuid'), LINK_TAB);
});

test('the Link tab keeps BlockNote URL handling and leaves references intact', () => {
    assert.equal(normalizeLinkUrl('example.com'), 'https://example.com');
    assert.equal(normalizeLinkUrl('http://example.com'), 'http://example.com');
    assert.equal(normalizeLinkUrl('mailto:team@example.com'), 'mailto:team@example.com');
    assert.equal(normalizeLinkUrl(`kw3-item:${ID}`), `kw3-item:${ID}`);
    assert.equal(normalizeLinkUrl(` kw3-item:${ID.toUpperCase()} `), `kw3-item:${ID}`);
});

test('only block documents can be referenced', () => {
    assert.equal(isReferenceTarget(entry()), true);
    assert.equal(isReferenceTarget(entry({ name: 'GUIDE.BLOCK' })), true);
    assert.equal(isReferenceTarget(entry({ name: 'Diagram.drawio' })), false);
    assert.equal(isReferenceTarget(entry({ name: 'Folder.block', type: 'directory' })), false);
});

test('references use the item ID and survive renaming or moving the target', () => {
    const url = createReferenceUrl(entry());

    assert.equal(url, `kw3-item:${ID}`);
    assert.equal(createReferenceUrl(entry({ name: 'Renamed.block' })), url);
    assert.equal(createReferenceUrl(entry({ parentId: ID })), url);
    assert.equal(isValidEditorLink(url), true);
});

test('the link text defaults to the document name', () => {
    assert.equal(getReferenceName(entry(), registry), 'Guide');
    assert.equal(getReferenceName(entry(), null), 'Guide');
    assert.equal(getReferenceName(entry({ name: 'notes.txt' }), registry), 'notes.txt');
    assert.equal(getReferenceName(entry({ name: 'README' }), registry), 'README');

    assert.equal(getReferenceText('', 'Guide'), 'Guide');
    assert.equal(getReferenceText('   ', 'Guide'), 'Guide');
    assert.equal(getReferenceText('see the guide', 'Guide'), 'see the guide');
});

test('deleted and unreachable targets are reported', () => {
    const missing = Object.assign(new Error('Failed to get entry: 404'), { status: 404 });
    const failing = Object.assign(new Error('Failed to get entry: 503'), { status: 503 });

    assert.equal(getReferenceTargetProblem(missing), 'missing');
    assert.equal(getReferenceTargetProblem(failing), 'unavailable');
    assert.equal(getReferenceTargetProblem(new TypeError('Failed to fetch')), 'unavailable');
    assert.match(describeReferenceTargetProblem('missing'), /no longer exists/);
    assert.match(describeReferenceTargetProblem('unavailable'), /unavailable/);
});

test('editor links accept internal references and keep rejecting scripts', () => {
    assert.equal(isValidEditorLink(`kw3-item:${ID}`), true);
    assert.equal(isValidEditorLink('https://example.com'), true);
    assert.equal(isValidEditorLink('javascript:alert(1)'), false);
});
