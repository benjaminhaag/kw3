import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.ts";
import { search } from "../src/search.ts";
import { ROOT_ID } from "../src/archiveSnapshot.ts";
import { getFileType } from "../src/filetyperegistry.ts";
import { createDirectory } from "../src/dirstore.ts";
import { createFile } from "../src/filestore.ts";
import { getMetadata, patchMetadata } from "../src/metadataStore.ts";
import { register } from "../src/users.ts";

export async function testSearch() {
    const field = (type, options = {}) => ({ type, key: type, label: type, ...options });
    const block = getFileType("block");
    block.metadataFields = [...block.metadataFields, ...["string","text","number","boolean","date","stringSet"].map(t => field(t)),
        field("select", { options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }] })];
    getFileType("cite").metadataFields = [field("text", { key: "string" })];
    const a = await createDirectory("A", null);
    const b = await createDirectory("B", a.id);
    await register({ issuer: "test", subject: "person", username: "test", displayName: "User" });
    const person = (await db.execute(sql`SELECT id FROM users`)).rows[0].id;
    const create = async (type, parent, metadata) => {
        const { id } = (await createFile(type, "Twin%_x", parent, Buffer.from("data"))).descriptor;
        await patchMetadata(id, (await getMetadata(id)).etag, { metadata, title: "Title", description: "A Needle", tags: ["Red","blue"] });
        return id;
    };
    const id = await create("block", b.id, { string: "Alpha", text: "Beta", number: 0, date: "2024-02-29", boolean: false,
        select: "x", stringSet: ["A", "B"], authors: [person] });
    await create("block", a.id, { stringSet: [] });
    await create("cite", null, { string: "Alpha" });
    await db.execute(sql`INSERT INTO entries(name,type,storage_key) VALUES ('Old','retired',gen_random_uuid())`);
    const scope = { mode: "workspace", directoryId: ROOT_ID };
    const run = body => search({ scope, ...body });
    const rows = async body => (await run(body)).entries;
    const version = async () => (await db.execute(sql`SELECT current_revision,journal_entries,metadata_revision,modified_date
        FROM entries,change_state WHERE id=${id}`)).rows;
    const before = await version();
    for (const text of [" %_ ", "twin", "titLE", "Needle"]) assert.equal((await rows({ text })).length, 3);
    assert.deepEqual(await rows({ text: "%z" }), []);
    assert.deepEqual(await rows({ text: "' OR 1=1 --" }), []);
    const all = await rows({ text: " " });
    assert.equal(all.length, 6);
    assert.equal(all[0].id, a.id);
    assert.equal((await run({ limit: 1 })).hasMore, true);
    assert.deepEqual(await rows({ limit: 2, offset: 2 }), all.slice(2, 4));
    assert.deepEqual(all.find(r => r.id === id).location, [{ id: a.id, name: "A" }, { id: b.id, name: "B" }]);
    assert.equal((await rows({ types: ["unknown"] }))[0].type, "retired");
    const local = { mode: "children", directoryId: a.id };
    assert.equal((await rows({ scope: local })).length, 2);
    assert.equal((await rows({ scope: { ...local, mode: "recursive" } })).length, 3);
    assert.equal(await run({ scope: { ...local, directoryId: randomUUID() } }), null);
    const f = (key, values) => ({ type: "block", key, ...values });
    const fields = [f("string", { text: "ph" }), f("text", { text: "et" }), f("number", { min: 0, max: 0 }),
        f("date", { min: "2024-02-29" }), f("boolean", { value: false }), f("select", { values: ["x","y"] }),
        f("stringSet", { values: ["A","B"] }), f("authors", { values: [person] })];
    for (const filter of [...fields, f("number", { value: 0 }), f("number", { max: 0 }), f("date", { value: "2024-02-29" })]) {
        assert.deepEqual((await rows({ fields: [filter] })).map(r => r.id), [id]);
    }
    assert.deepEqual((await rows({ types: ["cite","block"], text: "Twin", tags: ["Red","blue"], fields })).map(r => r.id), [id]);
    assert.deepEqual(await rows({ types: ["cite"], fields }), []);
    assert.deepEqual(await rows({ tags: ["red"] }), []);
    assert.deepEqual(await rows({ fields: [f("stringSet", { values: ["a"] })] }), []);
    const source = { kind: "field", type: "block", key: "stringSet" };
    assert.deepEqual(await search({ scope: local, source }, true), { values: [], hasMore: false });
    assert.deepEqual(await search({ scope, source, limit: 1 }, true), { values: ["A"], hasMore: true });
    assert.deepEqual(await search({ scope, source: { kind: "tags" }, query: "RE" }, true), { values: ["Red"], hasMore: false });
    for (const invalid of [f("select", { values: ["z"] }), f("date", { value: "2023-02-29" }), f("number", { min: 2, max: 1 }),
        f("boolean", { value: "true" }), f("authors", { values: ["name"] }), f("text", { operator: "like" }), f("bad", { value: 1 })]) {
        await assert.rejects(run({ fields: [invalid] }));
    }
    await assert.rejects(search({ scope, source: { ...source, key: "authors" } }, true));
    await assert.rejects(run({ fields: [fields[0], { type: "cite", key: "string", text: "alpha" }] }));
    await assert.rejects(run({ fields: [fields[0],fields[0]] }));
    await assert.rejects(run({ limit: 101 }));
    await assert.rejects(run({ types: ["unregistered"] }));
    assert.deepEqual(await version(), before);
    console.log("Search scopes, paths, persisted filters, discovery, paging and validation passed");
}
