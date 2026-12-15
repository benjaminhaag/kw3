import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.ts";
import { createFile, getFile, updateFile } from "../src/filestore.ts";
import { copyEntry, deleteEntry, updateEntry } from "../src/entrystore.ts";
import { createDirectory, listDirectory } from "../src/dirstore.ts";
import { acquireLock, releaseLock, WriteLocked } from "../src/writeLocks.ts";
import { getMetadata, patchMetadata } from "../src/metadataStore.ts";
import { getFileType } from "../src/filetyperegistry.ts";
import { validateFields, validator, resolve, empty } from "../src/metadataModel.ts";
import { restoreZip } from "../src/archiveRestore.ts";
import { ROOT_ID } from "../src/archiveSnapshot.ts";
import { ZipFile } from "yazl";

export async function testMetadata({ snapshot, zipMember, cursor, signal }) {
    const field = (type, options = {}) => ({ key: type, label: type, type, ...options });
    const fields = [field("text"), field("string", { minLength: 1, maxLength: 2 }),
        field("boolean", { default: false }), field("number"), field("date")];
    validateFields(fields);
    for (const bad of [[field("text"), field("text")], [field("json")],
        [field("boolean", { default: "true" })], [field("number", { min: 5, max: 1 })],
        [field("date", { default: "2023-02-29" })], [field("select", { options: [] })],
        [field("string", { minLength: -1 })], [field("select", { options: [
            { label: "a", value: "x" }, { label: "b", value: "x" }] })]]) {
        assert.throws(() => validateFields(bad));
    }
    assert.throws(() => resolve([field("text", { required: true })], empty));
    for (const metadata of [{ date: "0000-01-01" }, { date: "1900-02-29" }, { number: Infinity },
        { number: "9" }, { string: "abc" }, { boolean: 0 }, { nope: null }]) {
        assert.throws(() => resolve(fields, empty, { metadata }));
    }
    assert.equal(validator("i", "r", [field("date")]), validator("i", "r", [{ type: "date", key: "date", label: "date" }]));
    assert.notEqual(validator("i", "r", fields), validator("i", "r", [...fields, field("string2")]));

    const customType = getFileType("cite");
    const id = randomUUID();
    customType.metadataFields = [{ key: "reviewers", label: "Reviewers", type: "stringSet",
        valueProvider: "users", default: [id], required: true }];
    await assert.rejects(createFile("cite", "review", null, Buffer.from("data")),
        { status: 422, field: "metadata.reviewers" });
    const { register } = await import("../src/users.ts");
    await register({ issuer: "https://test.invalid", subject: "reviewer", username: null, displayName: null });
    const [reviewer] = (await db.execute(sql`SELECT id FROM users WHERE subject = 'reviewer'`)).rows;
    customType.metadataFields[0].default = [reviewer.id];
    const review = (await createFile("cite", "review", null, Buffer.from("data"))).descriptor;
    assert.deepEqual((await getMetadata(review.id)).data.metadata, { reviewers: [reviewer.id] });
    await deleteEntry(review.id);
    delete customType.metadataFields;

    const blockConfig = getFileType("block");
    const original = blockConfig.metadataFields;
    blockConfig.metadataFields = [{ key: "authors", type: "stringSet", label: "Authors" }];
    await testStringSets({ snapshot, cursor, signal });
    blockConfig.metadataFields = original;

    const dir = await createDirectory("folder", null);
    const pub = (await createFile("publication", "pub", dir.id, Buffer.from("[]"))).descriptor;
    const initial = await getMetadata(pub.id);
    assert.deepEqual(initial.data, { ...empty, metadata: { publicationType: "article" } });
    const set = (id, patch) => getMetadata(id).then(({ etag }) => patchMetadata(id, etag, patch));
    const version = async () => (await db.execute(sql`
        SELECT modified_date::text, metadata_revision, storage_key, restore_epoch, changed_revision, current_revision
        FROM entries, change_state WHERE id = ${pub.id}`)).rows[0];
    for (const publicationType of ["article", "handout", "blog", "wiki", "report", "book"]) {
        await set(pub.id, { metadata: { publicationType } });
        const { data } = await getMetadata(pub.id);
        assert.deepEqual(data.metadata, { publicationType });
    }
    await assert.rejects(set(pub.id, { metadata: { publicationType: null } }), { status: 422 });
    const before = await version();
    const explicit = await set(pub.id, { metadata: { publicationType: "article" }, title: "  title  ",
        description: "  ", tags: [" b ", "B", "b", "é", "é", "😀", "Ａ"] });
    assert.notEqual(explicit.etag, initial.etag);
    assert.deepEqual(explicit.data.tags, ["B", "b", "é", "é", "Ａ", "😀"]);
    assert.equal(explicit.data.title, "  title  ");
    assert.equal(explicit.data.description, null);
    assert.deepEqual(explicit.data.metadata, { publicationType: "article" });
    const changed = await version();
    assert.notEqual(before.modified_date, changed.modified_date);
    assert.notEqual(before.changed_revision, changed.changed_revision);
    assert.equal(changed.storage_key, before.storage_key);
    assert.equal(changed.restore_epoch, before.restore_epoch);
    assert.equal((await getFile(pub.id)).descriptor.etag, pub.etag);
    assert.equal((await listDirectory(dir.id))[0].title, explicit.data.title);
    for (const patch of [{}, { metadata: {} }, { description: "\n" }, { tags: explicit.data.tags.toReversed() }]) {
        assert.deepEqual(await set(pub.id, patch), explicit);
    }
    for (const patch of [{ tags: [" "] }, { tags: null }, { title: 9 }, { metadata: null },
        { title: "bad", metadata: { publicationType: "x" } }, { effectiveMetadata: {} }, { type: "block" }]) {
        await assert.rejects(set(pub.id, patch));
    }
    assert.deepEqual(await version(), changed);
    await assert.rejects(patchMetadata(pub.id, initial.etag, {}), { status: 412 });
    const lease = await acquireLock(dir.id, "test", "backup", 15);
    await assert.rejects(set(pub.id, { title: "locked" }), WriteLocked);
    await releaseLock(lease.id, "test");
    const attempts = await Promise.allSettled(["book", "blog"].map(publicationType =>
        patchMetadata(pub.id, explicit.etag, { metadata: { publicationType } })));
    assert.equal(attempts.filter(a => a.status === "fulfilled").length, 1);
    assert.equal(attempts.find(a => a.status === "rejected").reason.status, 412);
    const source = await getMetadata(pub.id);
    await set(dir.id, { title: "Folder title", tags: ["folder"] });
    const copy = await copyEntry(dir.id, null, "copy");
    assert.equal(copy.title, "Folder title");
    const [child] = await listDirectory(copy.id);
    assert.deepEqual((await getMetadata(child.id)).data, source.data);
    assert.notEqual((await getMetadata(child.id)).etag, source.etag);
    await updateEntry(child.id, { name: "moved", parentId: null });
    assert.deepEqual((await getMetadata(child.id)).data, source.data);
    await deleteEntry(child.id);
    await deleteEntry(copy.id);
    assert.equal((await db.execute(sql`SELECT 1 FROM entry_tags WHERE entry_id = ${child.id}`)).rows.length, 0);

    // Registry fixture in this isolated test process exercises all physical tables.
    const config = getFileType("cite");
    const preCreation = await version();
    config.metadataFields = [field("number", { default: "invalid" })];
    await assert.rejects(createFile("cite", "test", null, Buffer.from("abc")), { status: 422 });
    assert.deepEqual(await version(), preCreation);
    const defaults = { text: "notes", string: "a", boolean: false, number: 0, date: "2024-02-29" };
    config.metadataFields = fields.map(f => ({ ...f, default: defaults[f.key] }));
    config.metadataFields.push({ key: "extra", type: "text", label: "Extra" });
    const item = (await createFile("cite", "test", null, Buffer.from("abc"))).descriptor;
    assert.deepEqual((await getMetadata(item.id)).data.metadata, defaults);
    const unchanged = await version();
    config.metadataFields[0].default = "new";
    assert.deepEqual((await getMetadata(item.id)).data.metadata, defaults);
    assert.deepEqual(await version(), unchanged);
    const next = (await createFile("cite", "next", null, Buffer.from("abc"))).descriptor;
    assert.equal((await getMetadata(next.id)).data.metadata.text, "new");
    await set(next.id, { metadata: { text: null } });
    await set(next.id, { title: "Keep unset" });
    const copied = await copyEntry(next.id, null, "copy");
    assert.equal(Object.hasOwn((await getMetadata(copied.id)).data.metadata, "text"), false);
    await deleteEntry(copied.id);
    const long = randomUUID().repeat(10000);
    await set(item.id, { tags: [long, long + "x"], metadata: { text: long, string: "😀a", date: "2000-02-29", boolean: true } });
    await assert.rejects(db.execute(sql`INSERT INTO entry_tags VALUES (${item.id}, ${long})`),
        error => error.cause.code === "23P01");
    for (const number of [Number.MIN_VALUE, Number.MAX_VALUE, -0, -123.456, 1e-150]) {
        await set(item.id, { metadata: { number } });
        const saved = await getMetadata(item.id);
        assert.equal(saved.data.metadata.number, number === 0 ? 0 : number);
        assert.equal(saved.data.metadata.text, long);
        assert.equal(saved.data.metadata.date, "2000-02-29");
        assert.equal(saved.data.metadata.boolean, true);
    }
    const meta = await getMetadata(item.id);
    await updateFile(item.id, Buffer.from("other"), item.etag);
    assert.deepEqual(await getMetadata(item.id), meta);
    const optionalBackup = await snapshot(ROOT_ID);
    await set(next.id, { metadata: { text: "changed" } });
    await restoreZip(Readable.from(optionalBackup), ROOT_ID, true, signal);
    assert.equal(Object.hasOwn((await getMetadata(next.id)).data.metadata, "text"), false);
    await deleteEntry(next.id);
    const restored = await getMetadata(item.id);
    config.metadataFields = [...fields, field("select", { default: "a", options: [{ value: "a", label: "A" }] })];
    await assert.rejects(patchMetadata(item.id, restored.etag, {}), { status: 412 });
    await deleteEntry(item.id);
    delete config.metadataFields;

    const full = await snapshot(ROOT_ID);
    const partial = await snapshot(dir.id);
    const reset = await set(pub.id, { metadata: { publicationType: "article" }, tags: [], title: null });
    assert.deepEqual(reset.data, initial.data);
    const delta = await snapshot(ROOT_ID, await cursor(full));
    const partialDelta = await snapshot(dir.id, await cursor(partial));
    const [record] = JSON.parse(await zipMember(delta, "entries.json"));
    assert.deepEqual(record.metadata, { publicationType: "article" });
    assert.equal(record.title, null);
    assert.equal(record.id, pub.id);
    assert.equal("effectiveMetadata" in record, false);
    assert.equal("metadataRevision" in record, false);
    assert.equal((await zipMember(delta, record.contentPath)).toString(), "[]");
    assert.deepEqual(JSON.parse(await zipMember(partialDelta, "entries.json")), [record]);
    const apply = bytes => restoreZip(Readable.from(bytes), ROOT_ID, true, signal);
    await apply(full);
    assert.deepEqual((await getMetadata(pub.id)).data, source.data);
    assert.notEqual((await getMetadata(pub.id)).etag, source.etag);
    const revision = await version();
    const zip = new ZipFile();
    zip.addBuffer(await zipMember(delta, "manifest.json"), "manifest.json");
    zip.addBuffer(await zipMember(delta, "journal.json"), "journal.json");
    zip.addBuffer(await zipMember(delta, "users.json"), "users.json");
    zip.addBuffer(Buffer.from(JSON.stringify([{ ...record, metadata: { publicationType: "invalid" } }])), "entries.json");
    zip.addBuffer(Buffer.from("[]"), record.contentPath);
    zip.end();
    await assert.rejects(restoreZip(zip.outputStream, ROOT_ID, true, signal), { status: 400 });
    assert.deepEqual(await version(), revision);
    await apply(delta);
    assert.deepEqual((await getMetadata(pub.id)).data, reset.data);
    assert.notEqual((await getMetadata(pub.id)).etag, reset.etag);
    assert.notEqual((await version()).restore_epoch, revision.restore_epoch);
    // The metadata member may exceed both the old manifest limit and the per-blob limit.
    const large = "]{\\\"Ω".repeat(3_200_000);
    for (let i = 0; i < 3; i++) {
        const node = await createDirectory("large" + i, null);
        await set(node.id, { description: large });
    }
    const big = await snapshot(ROOT_ID);
    await apply(big);
    const largeEntry = (await listDirectory(null)).find(e => e.name === "large2");
    assert.equal((await getMetadata(largeEntry.id)).data.description, large);
    console.log("large: >50 MiB entries.json round-trip passed");
    console.log("metadata: typed storage, revisions, locks, copy, full + metadata-only delta and atomic rejection passed");
}

async function testStringSets({ snapshot, cursor, signal }) {
    const config = getFileType("cite");
    config.metadataFields = [{ key: "members", type: "stringSet", label: "Members", required: true, default: ["A"] }];
    const custom = (await createFile("cite", "custom", null, Buffer.from("data"))).descriptor;
    const initial = await getMetadata(custom.id);
    assert.deepEqual(initial.data.metadata, { members: ["A"] });
    for (const members of [null, []]) {
        await assert.rejects(patchMetadata(custom.id, initial.etag, { metadata: { members } }), { status: 422 });
    }
    await deleteEntry(custom.id);
    delete config.metadataFields;

    const { id } = (await createFile("block", "block", null, Buffer.from("[]"))).descriptor;
    const read = () => getMetadata(id);
    const set = async authors => patchMetadata(id, (await read()).etag, { metadata: { authors } });
    const version = async () => (await db.execute(sql`
        SELECT modified_date::text, metadata_revision, changed_revision, current_revision, journal_entries
        FROM entries, change_state WHERE id = ${id}`)).rows[0];
    assert.deepEqual((await read()).data.metadata, {});
    for (const name of ['"quoted", \path', 'NULL', '{array}', 'a'.repeat(10000)]) {
        await set([name]);
        assert.deepEqual((await read()).data.metadata, { authors: [name] });
    }
    await assert.rejects(db.execute(sql`UPDATE entry_metadata_string_set SET value = ARRAY[NULL]::text[]
        WHERE entry_id = ${id}`), error => error.cause.code === "23514");
    const names = ["Alice", "Bob", "alice", "é", "é"];
    const saved = await set([" Bob ", "Alice", "Bob", "é", "alice", "é"]);
    assert.deepEqual(saved.data.metadata, { authors: names });
    assert.deepEqual(await read(), saved);
    const before = await version();
    assert.deepEqual(await set(names.toReversed()), saved);
    for (const authors of ["a", 1, {}, [null], ["A", " "], [false], [["a"]], [""]]) {
        await assert.rejects(patchMetadata(id, saved.etag, { title: "never", metadata: { authors } }),
            { status: 422, field: "metadata.authors" });
    }
    assert.deepEqual(await version(), before);
    assert.deepEqual(await read(), saved);
    const folder = await createDirectory("people", null);
    const copy = await copyEntry(id, null, "copied");
    await updateEntry(copy.id, { parentId: folder.id, name: "renamed" });
    assert.deepEqual((await getMetadata(copy.id)).data, saved.data);
    await deleteEntry(copy.id);
    await deleteEntry(folder.id);
    assert.equal((await db.execute(sql`SELECT 1 FROM entry_metadata_string_set WHERE entry_id = ${copy.id}`)).rows.length, 0);
    const attempts = await Promise.allSettled(["A", "B"].map(name =>
        patchMetadata(id, saved.etag, { metadata: { authors: [name] } })));
    assert.equal(attempts.filter(a => a.status === "fulfilled").length, 1);
    assert.equal(attempts.find(a => a.status === "rejected").reason.status, 412);
    await set(names);
    const full = await snapshot(ROOT_ID);
    await set([]);
    const delta = await snapshot(ROOT_ID, await cursor(full));
    await set(null);
    const removed = await snapshot(ROOT_ID, await cursor(delta));
    for (const [bytes, expected] of [[full, { authors: names }], [delta, { authors: [] }], [removed, {}]]) {
        await restoreZip(Readable.from(bytes), ROOT_ID, true, signal);
        assert.deepEqual((await read()).data.metadata, expected);
    }
    await deleteEntry(id);
}
