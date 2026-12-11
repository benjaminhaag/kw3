import assert from 'node:assert/strict';
import test from 'node:test';
import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs';
import { createDocumentSnapshot, verifySnapshotContent } from '../src/documentSnapshot.ts';
import { hashContent, SaveReceipts } from '../src/saveReceipts.ts';

test('a survivor can verify persisted bytes after the writer disappears', async () => {
    const writer = new Doc({ gc: false });
    const survivor = new Doc({ gc: false });
    try {
        const serialize = (doc: Doc) => doc.getText('document').toString();
        writer.getText('document').insert(0, 'persisted');
        const content = serialize(writer);
        const etag = `"${await hashContent(content)}"`;
        await new SaveReceipts(writer).publish(
            createDocumentSnapshot(writer, content), () => true, () => false,
        );
        applyUpdate(survivor, encodeStateAsUpdate(writer));
        survivor.getText('document').insert(content.length, ' plus edits');

        const receipts = new SaveReceipts(survivor);
        assert.equal(await receipts.find({ etag, modifiedDate: 0 }, 'external'), null);
        const proof = await receipts.find({ etag, modifiedDate: 0 }, content);
        assert.ok(proof);
        assert.equal(verifySnapshotContent(survivor, { content, update: proof.update }, serialize), true);
        assert.equal(verifySnapshotContent(survivor, { content: 'external', update: proof.update }, serialize), false);
    } finally {
        writer.destroy();
        survivor.destroy();
    }
});

test('revoked permission prevents publishing and a valid proof is reused', async () => {
    const doc = new Doc({ gc: false });
    try {
        const content = 'draft';
        doc.getText('document').insert(0, content);
        const snapshot = createDocumentSnapshot(doc, content);
        const receipts = new SaveReceipts(doc);
        const metadata = { etag: `"${await hashContent(content)}"`, modifiedDate: 0 };
        let allowed = true;
        const proof = receipts.publish(snapshot, () => allowed, () => false);
        allowed = false;
        await proof;
        assert.equal(await receipts.find(metadata, content), null);

        await receipts.publish(snapshot, () => true, () => true);
        const before = encodeStateAsUpdate(doc);
        await receipts.publish(snapshot, () => true, () => true);
        assert.deepEqual(encodeStateAsUpdate(doc), before);
    } finally {
        doc.destroy();
    }
});
