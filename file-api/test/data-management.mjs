import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { fork, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import pg from "pg";

const phase = process.argv[2];
if (!phase) {
    const base = new URL(process.env.DATABASE_URL);
    const admin = new pg.Client({ connectionString: base.href });
    const directory = await mkdtemp(join(tmpdir(), "kw3-data-test-"));
    await admin.connect();
    try {
        for (const step of ["source", "target", "partial", "metadata", "search"]) {
            const name = `kw3_test_${randomUUID().replaceAll("-", "")}`;
            await admin.query(`CREATE DATABASE "${name}"`);
            try {
                const url = new URL(base);
                url.pathname = "/" + name;
                const storage = await mkdtemp(join(directory, step));
                const result = spawnSync(process.execPath, [import.meta.filename, step, directory], {
                    env: { ...process.env, DATABASE_URL: url.href, FILE_STORAGE_PATH: storage,
                        BACKUP_JOURNAL_MAX_ENTRIES: "14" },
                    stdio: "inherit"
                });
                assert.ifError(result.error);
                assert.equal(result.status, 0, `${step} tests failed`);
            } finally {
                await admin.query(`DROP DATABASE "${name}"`);
            }
        }
    } finally {
        await admin.end();
        await rm(directory, { recursive: true, force: true });
    }
    process.exit(0);
}

const directory = process.argv[3];
const { db, pool } = await import("../src/db/index.ts");
const { createDirectory, listDirectory } = await import("../src/dirstore.ts");
const { createFile, getFile, updateFile } = await import("../src/filestore.ts");
const { copyEntry, deleteEntry, updateEntry } = await import("../src/entrystore.ts");
const { acquireLock, coordinated, lockStatus, releaseLock, renewLock, WriteLocked } = await import("../src/writeLocks.ts");
const { buildSnapshot, ROOT_ID } = await import("../src/archiveSnapshot.ts");
const { restoreZip } = await import("../src/archiveRestore.ts");
const { collectUnusedStorage, withArchiveDirectory, withBlobLease } = await import("../src/storageCoordination.ts");
const { publishStagedContent, withStagedContent } = await import("../src/storage.ts");
const signal = AbortSignal.timeout(45_000);
const sourceDraft = Buffer.from('{"formatVersion":1,"source":{"type":"book","title":""}}');
const sourceEdited = Buffer.from('{"formatVersion":1,"source":{"type":"book","title":"The TeXbook"}}');

function publicationContent(fileId) {
    return Buffer.from(JSON.stringify([
        { id: "with-heading", type: "blockImport", props: { fileId, title: "" }, children: [] },
        { id: "without-heading", type: "blockImport", props: { fileId, title: "Kept", showHeading: false }, children: [] },
    ]));
}

async function snapshot(scope, since) {
    return withArchiveDirectory(signal, async (temporary, active) => {
        const zip = await buildSnapshot(scope, temporary, active, since);
        const archive = buffer(zip.outputStream);
        zip.end();
        return archive;
    });
}

async function restore(name, scope = ROOT_ID) {
    return restoreZip(Readable.from(await readFile(join(directory, name + ".zip"))), scope, false, signal);
}

async function zipMember(archive, name) {
    const { fromBuffer } = await import("yauzl");
    const zip = await new Promise((resolve, reject) => {
        fromBuffer(archive, { lazyEntries: true }, (error, file) => error ? reject(error) : resolve(file));
    });
    try {
        for (;;) {
            const member = await new Promise((resolve, reject) => {
                zip.once("entry", resolve);
                zip.once("error", reject);
                zip.readEntry();
            });
            if (member.fileName !== name) continue;
            const stream = await new Promise((resolve, reject) => {
                zip.openReadStream(member, (error, input) => error ? reject(error) : resolve(input));
            });
            return await buffer(stream);
        }
    } finally {
        zip.close();
    }
}

async function cursor(archive) {
    return JSON.parse((await zipMember(archive, "manifest.json")).toString()).toCursor;
}

async function testInvalidZip() {
    const { ZipFile } = await import("yazl");
    const duplicate = new ZipFile();
    duplicate.addBuffer(Buffer.from("a"), "Folder/A.txt");
    duplicate.addBuffer(Buffer.from("b"), "folder/a.txt");
    const output = buffer(duplicate.outputStream);
    duplicate.end();
    await assert.rejects(restoreZip(Readable.from(await output), ROOT_ID, false, signal), { status: 400 });
    const traversal = new ZipFile();
    traversal.addBuffer(Buffer.from("a"), "safe/test.txt");
    const traversalOutput = buffer(traversal.outputStream);
    traversal.end();
    const rewrittenNames = await traversalOutput;
    for (let offset = 0; ; offset++) {
        offset = rewrittenNames.indexOf("safe/test.txt", offset);
        if (offset < 0) break;
        rewrittenNames.write("../x/test.txt", offset);
    }
    await assert.rejects(restoreZip(Readable.from(rewrittenNames), ROOT_ID, false, signal), { status: 400 });
}

async function checkHttp(fileId) {
    const { exportJWK, generateKeyPair, SignJWT } = await import("jose");
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk = { ...await exportJWK(publicKey), kid: "test-key", alg: "RS256" };
    const jwks = createServer((_req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ keys: [jwk] }));
    }).listen(0, "127.0.0.1");
    await once(jwks, "listening");
    const issuer = `http://127.0.0.1:${jwks.address().port}`;
    const child = spawn(process.execPath, ["src/server.ts"], {
        env: {
            ...process.env, OIDC_ISSUER: issuer, OIDC_JWKS_URL: issuer + "/jwks",
            OIDC_AUDIENCE: "test-api", FILE_API_PORT: "0",
            BLOCK_EDITOR_BACKEND_URL: "http://127.0.0.1:1"
        },
        stdio: ["ignore", "pipe", "inherit"]
    });
    const closed = once(child, "exit");
    try {
        const [startup] = await once(child.stdout, "data", { signal });
        const port = /File API listening on port (\d+)/.exec(startup.toString())[1];
        const baseUrl = `http://127.0.0.1:${port}`;
        const createToken = subject => new SignJWT({}).setProtectedHeader({ alg: "RS256", kid: "test-key" })
            .setIssuer(issuer).setAudience("test-api").setSubject(subject).setExpirationTime("2m").sign(privateKey);
        const user = await createToken("editor");
        const service = await createToken("backup-service");
        function call(path, token, options = {}) {
            return fetch(baseUrl + path, { ...options, signal,
                headers: { ...options.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) }
            });
        }
        assert.equal((await call(`/files/${ROOT_ID}/backup`)).status, 401);
        assert.equal((await call(`/files/${ROOT_ID}/backup`, "invalid-token")).status, 401);
        const scope = { mode: "workspace", directoryId: ROOT_ID };
        const post = (path, body, token) => call(path, token, { method: "POST",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        for (const [path, body] of [["/search", { scope, text: "Docs" }],
            ["/search/values", { scope, source: { kind: "tags" } }]]) {
            assert.equal((await post(path, body)).status, 401);
            assert.equal((await post(path, body, user)).status, 200);
            assert.equal((await post(path, { ...body, offset: -1 }, user)).status, 400);
            assert.equal((await post(path, { ...body, scope: { mode: "children", directoryId: randomUUID() } }, user)).status, 404);
        }
        const registry = await call("/file-types", user);
        const types = await registry.json();
        assert.equal(types.cite.editor, process.env.SOURCE_EDITOR_URL);
        assert.equal(types.unknown.editor, null);
        const [publicationType] = types.publication.metadataFields;
        assert.equal(publicationType.default, "article");
        assert.deepEqual(publicationType.options.map(o => o.value), ["article", "handout", "blog", "wiki", "report", "book"]);
        assert.deepEqual(types.diagram.exportFormats, ["svg"]);
        assert.doesNotMatch(JSON.stringify(types), /hideExtension|template|providerUrl/);
        const minimalHealth = await call("/health");
        assert.equal(minimalHealth.headers.get("cache-control"), "no-store");
        assert.deepEqual(await minimalHealth.json(), { status: "healthy" });
        assert.equal((await call("/health/details")).status, 401);
        const healthResponse = await call("/health/details", user);
        const health = await healthResponse.json();
        // The block editor backend is unreachable here and optional: degraded, still 200.
        assert.equal(healthResponse.status, 200);
        assert.equal(healthResponse.headers.get("cache-control"), "no-store");
        assert.equal(health.status, "degraded");
        assert.equal(health.service, "file-api");
        assert.deepEqual(health.dependencies["block-editor-backend"], { required: false, status: "unhealthy" });
        for (const name of ["database", "storage", "oidc"]) {
            assert.deepEqual(health.dependencies[name], { required: true, status: "healthy" });
        }
        assert.doesNotMatch(JSON.stringify(health), /postgres|127\.0\.0\.1|diagram-export|storage\/|\/tmp|secret/i);
        const full = await call(`/files/${ROOT_ID}/backup`, user);
        assert.equal(full.status, 200);
        const since = await cursor(Buffer.from(await full.arrayBuffer()));
        const delta = await call(`/files/${ROOT_ID}/backup?since=${encodeURIComponent(since)}`, user);
        assert.equal(delta.status, 200);
        await delta.arrayBuffer();
        assert.equal((await call(`/files/${ROOT_ID}/download`, user)).status, 404);
        const zipRequest = { method: "POST", headers: { "Content-Type": "application/zip" } };
        assert.equal((await call(`/files/${ROOT_ID}/upload`, user, zipRequest)).status, 404);
        assert.equal((await call(`/files/${ROOT_ID}/restore`, undefined, zipRequest)).status, 401);
        const restored = await call(`/files/${ROOT_ID}/restore`, user, {
            ...zipRequest, body: await readFile(join(directory, "full.zip"))
        });
        assert.equal(restored.status, 200);
        assert.deepEqual(await restored.json(), { applied: false });
        const lease = await call("/write-locks", service, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ entryId: ROOT_ID, reason: "backup", seconds: 30 })
        });
        assert.equal(lease.status, 201);
        const { id } = await lease.json();
        assert.equal((await call(`/write-locks/${id}`, user, { method: "DELETE" })).status, 404);
        const read = await call(`/files/${fileId}/content`, user);
        assert.equal(read.status, 200);
        const locked = "/files/" + fileId + "/metadata";
        const lockedMatch = (await call(locked, user)).headers.get("etag");
        const lockedResult = await call(locked, user, { method: "PATCH", body: '{"title":"locked"}',
            headers: { "Content-Type": "application/json", "If-Match": lockedMatch } });
        assert.equal(lockedResult.status, 423);
        assert.deepEqual(await lockedResult.json(), { code: "WRITE_LOCKED", reason: "backup" });
        const blocked = await call(`/files/${fileId}/content`, user, {
            method: "PUT", headers: { "Content-Type": "application/octet-stream", "If-Match": read.headers.get("ETag") },
            body: Buffer.from("blocked")
        });
        assert.equal(blocked.status, 423);
        assert.equal(blocked.headers.get("Cache-Control"), "no-store");
        assert.deepEqual(await blocked.json(), { code: "WRITE_LOCKED", reason: "backup" });
        assert.equal((await call(`/write-locks/${id}`, service, { method: "DELETE" })).status, 204);
        const backup = await call(`/files/${ROOT_ID}/backup`, service, { headers: { "If-None-Match": "*" } });
        assert.equal(backup.status, 200);
        assert.ok(await cursor(Buffer.from(await backup.arrayBuffer())));
        const created = await call("/files", user, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Template.cite", type: "cite", parentId: ROOT_ID })
        });
        assert.equal(created.status, 201);
        const { id: sourceId, name, type } = await created.json();
        assert.equal(name, "Template.cite");
        assert.equal(type, "cite");
        assert.equal(created.headers.get("location"), "/files/" + sourceId);
        const send = (path, body, method = "POST") => call(path, user, {
            method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
        });
        for (const fields of [{}, { type: "file" }, { type: "unknown" }, { type: "constructor" },
            { type: "cite", template: "cite" }, { type: "directory", fileType: "block" }]) {
            assert.equal((await send("/files", { parentId: ROOT_ID, name: "bad", ...fields })).status, 400);
        }
        const path = "/files/" + sourceId;
        assert.equal((await send(path, { name: "bad", type: "diagram" }, "PATCH")).status, 400);
        assert.equal((await send(path + "/copy", { parentId: ROOT_ID, type: "block" })).status, 400);
        const metadata = path + "/metadata";
        const root = "/files/" + ROOT_ID + "/metadata";
        const blank = { title: null, description: null, tags: [], metadata: {} };
        assert.deepEqual(await (await call(root, user)).json(), blank);
        assert.equal((await send(root, {}, "PATCH")).status, 403);
        assert.equal((await call(metadata)).status, 401);
        assert.equal((await call("/files/" + randomUUID() + "/metadata", user)).status, 404);
        const base = await call(metadata, user);
        assert.equal(base.headers.get("cache-control"), "no-store");
        const match = base.headers.get("etag");
        assert.match(match, /^"[0-9a-f]{64}"$/);
        assert.deepEqual(await base.json(), blank);
        const patch = (body, etag = match, media = "application/json") => call(metadata, user, {
            method: "PATCH", headers: { "Content-Type": media, "If-Match": etag }, body: JSON.stringify(body)
        });
        assert.equal((await send(metadata, {}, "PATCH")).status, 428);
        assert.equal((await patch({}, "*")).status, 400);
        assert.equal((await patch({}, "W/" + match)).status, 400);
        assert.equal((await patch({}, match, "text/plain")).status, 415);
        assert.equal((await patch([])).status, 400);
        const invalid = await patch({ title: "never", metadata: { publicationType: "book" } });
        assert.equal(invalid.status, 422);
        assert.equal((await invalid.json()).field, "metadata.publicationType");
        const title = "z".repeat(90000);
        const result = await patch({ title, tags: ["A", "A"] });
        assert.equal(result.status, 200);
        assert.notEqual(result.headers.get("etag"), match);
        assert.deepEqual(await result.json(), { ...blank, title, tags: ["A"] });
        assert.equal((await patch({})).status, 412);
        const initial = await call(`/files/${sourceId}/content`, user);
        const descriptor = JSON.parse(decodeURIComponent(initial.headers.get("X-File-Descriptor")));
        assert.equal(descriptor.type, "cite");
        assert.equal(descriptor.name, name);
        assert.equal("title" in descriptor, false);
        assert.equal((await initial.json()).formatVersion, 1);
        assert.equal((await send(path, { name: "Template.drawio" }, "PATCH")).status, 200);
        const renamed = await (await call(path, user)).json();
        assert.equal(renamed.type, "cite");
        assert.equal(renamed.title, title);
        assert.equal(renamed.name, "Template.drawio");
        assert.equal(renamed.etag, descriptor.etag);
        const update = {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream", "If-Match": initial.headers.get("ETag") },
            body: sourceEdited
        };
        const saved = await call(`/files/${sourceId}/content`, user, update);
        assert.equal(saved.status, 200);
        assert.equal((await saved.json()).type, "cite");
        assert.equal((await call(metadata, user)).headers.get("etag"), result.headers.get("etag"));
        assert.equal((await call(`/files/${sourceId}/content`, user, { ...update, body: sourceDraft })).status, 412);
        assert.deepEqual(Buffer.from(await (await call(`/files/${sourceId}/content`, user)).arrayBuffer()), sourceEdited);
        console.log("HTTP: authenticated backup and restore, lease ownership and exact 423 contract passed");
    } finally {
        child.kill();
        await closed;
        jwks.closeAllConnections();
        await new Promise(resolve => jwks.close(resolve));
    }
}

async function crash(point, id) {
    const worker = fork(new URL("./crash-worker.mjs", import.meta.url), [point, id]);
    const exited = once(worker, "exit");
    try {
        const [{ key }] = await once(worker, "message", { signal });
        assert.ok(key);
        return key;
    } finally {
        worker.kill("SIGKILL");
        await exited;
    }
}

async function checkLegacyMigration() {
    const migrationsFolder = await mkdtemp(join(directory, "legacy-migrations-"));
    try {
        await mkdir(join(migrationsFolder, "meta"));
        const journal = JSON.parse(await readFile("./drizzle/meta/_journal.json", "utf8"));
        journal.entries = journal.entries.slice(0, 2);
        await writeFile(join(migrationsFolder, "meta", "_journal.json"), JSON.stringify(journal));
        for (const migration of journal.entries) {
            await copyFile(`./drizzle/${migration.tag}.sql`, join(migrationsFolder, `${migration.tag}.sql`));
        }
        await migrate(db, { migrationsFolder });
        const id = randomUUID();
        await writeFile(join(process.env.FILE_STORAGE_PATH, id), "legacy");
        await db.execute(sql`INSERT INTO entries (id, name, type) VALUES (${id}, 'legacy.bin', 'file')`);
        const folder = randomUUID(), known = randomUUID();
        await db.execute(sql`INSERT INTO entries (id, name, type, parent_id) VALUES
            (${folder}, 'Docs.block', 'directory', NULL),
            (${known}, 'A.v2.BLoCK', 'file', ${folder}),
            (gen_random_uuid(), 'A.v2.block', 'file', ${folder}),
            (gen_random_uuid(), '.cite', 'file', ${folder}),
            (gen_random_uuid(), 'Plan.drawio', 'file', ${folder})`);
        await assert.rejects(migrate(db, { migrationsFolder: "./drizzle" }),
            error => error.cause.message.includes("Duplicate migrated name"));
        assert.equal((await db.execute(sql`SELECT type FROM entries WHERE id = ${known}`)).rows[0].type, "file");
        await db.execute(sql`UPDATE entries SET name = '  .cite' WHERE name = 'A.v2.block'`);
        await assert.rejects(migrate(db, { migrationsFolder: "./drizzle" }),
            error => error.cause.message.includes("Empty migrated name"));
        await db.execute(sql`UPDATE entries SET name = 'A.v2.CITE' WHERE name = '  .cite'`);
        await migrate(db, { migrationsFolder: "./drizzle" });
        const children = await listDirectory(folder);
        assert.equal((await listDirectory(null)).find(e => e.id === folder).name, "Docs.block");
        assert.ok(children.some(e => e.id === known && e.type === "block" && e.name === "A.v2"));
        assert.ok(children.some(e => e.type === "cite" && e.name === "A.v2"));
        assert.ok(children.some(e => e.type === "unknown" && e.name === ".cite"));
        // 0005 derives the former drawio type from the suffix; 0009 renames it.
        assert.ok(children.some(e => e.type === "diagram" && e.name === "Plan"));
        assert.equal((await getFile(id)).descriptor.type, "unknown");
        const { getMetadata, patchMetadata } = await import("../src/metadataStore.ts");
        assert.equal((await patchMetadata(id, (await getMetadata(id)).etag, { title: "Unknown" })).data.title, "Unknown");
        await deleteEntry(folder, true);
        await migrate(db, { migrationsFolder: "./drizzle" });
        assert.equal((await getFile(id)).content.toString(), "legacy");
        await deleteEntry(id);
    } finally {
        await rm(migrationsFolder, { recursive: true, force: true });
    }
}

async function checkBackupTypes() {
    const { ZipFile } = await import("yazl");
    const file = await createFile("cite", "Source.block", null, sourceDraft);
    const archive = await snapshot(ROOT_ID);
    const manifest = JSON.parse(await zipMember(archive, "manifest.json"));
    const [entry] = JSON.parse(await zipMember(archive, "entries.json"));
    assert.equal(manifest.formatVersion, 4);
    assert.equal(entry.name, "Source.block");
    assert.equal(entry.type, "cite");
    const old = JSON.parse(Buffer.from(manifest.toCursor, "base64url"));
    assert.equal(old.v, 4);
    old.v = 3;
    await assert.rejects(snapshot(ROOT_ID, Buffer.from(JSON.stringify(old)).toString("base64url")),
        { message: "INVALID_BACKUP_CURSOR" });
    const state = async () => (await db.execute(sql`
        SELECT current_revision, (SELECT count(*) FROM restore_state) AS restores,
            (SELECT count(*) FROM write_locks) AS locks FROM change_state
    `)).rows;
    const before = await state();
    for (const [formatVersion, type, status] of [[1, "file", 400], [2, "cite", 400], [3, "cite", 400], [4, "file", 400],
        [4, "bogus", 400], [4, "directory", 400], [4, "diagram", 409], [4, "drawio", 409]]) {
        const zip = new ZipFile();
        zip.addBuffer(Buffer.from(JSON.stringify({ ...manifest, formatVersion })), "manifest.json");
        zip.addBuffer(Buffer.from(JSON.stringify([{ ...entry, type }])), "entries.json");
        zip.addBuffer(await zipMember(archive, "users.json"), "users.json");
        zip.addBuffer(sourceDraft, entry.contentPath);
        const output = buffer(zip.outputStream);
        zip.end();
        await assert.rejects(restoreZip(Readable.from(await output), ROOT_ID, true, signal), { status });
        assert.deepEqual(await state(), before);
        assert.deepEqual((await getFile(entry.id)).descriptor, { ...file.descriptor, restoreEpoch: "none" });
    }
    await deleteEntry(entry.id);
}

async function checkTypeConflicts() {
    const make = async (name, parent = null, type = "cite") =>
        (await createFile(type, name, parent, Buffer.from("data"))).descriptor;
    async function race(a, b) {
        const results = await Promise.allSettled([a, b]);
        assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
        assert.equal(results.find(r => r.status === "rejected").reason.message, "ENTRY_ALREADY_EXISTS");
    }
    const folder = await createDirectory("Same", null);
    await race(make("Same"), make("Same"));
    const diagram = await make("Same", null, "diagram");
    await assert.rejects(db.execute(sql`UPDATE entries SET type = 'block' WHERE id = ${diagram.id}`));
    const a = await make("one"), b = await make("two");
    await race(updateEntry(a.id, { name: "renamed" }), updateEntry(b.id, { name: "renamed" }));
    const sub = await createDirectory("sub", folder.id);
    const x = await make("moving", folder.id), y = await make("moving", sub.id);
    await race(updateEntry(x.id, { parentId: null }), updateEntry(y.id, { parentId: null }));
    await race(copyEntry(a.id, null, "copied"), copyEntry(b.id, null, "copied"));
    for (const item of await listDirectory(null)) await deleteEntry(item.id, true);
}

// Collaborative types keep their type and require a room generation to write.
async function checkCollaborativeTypes(parentId) {
    const block = await createFile("block", "Chapter.block", parentId, Buffer.from("[]"));
    const publication = await createFile("publication", "Book.publication", parentId, Buffer.from("[]"));
    for (const file of [block, publication]) {
        await assert.rejects(updateFile(file.descriptor.id, Buffer.from("[]"), file.descriptor.etag),
            { message: "GENERATION_REQUIRED" });
        const verified = await updateFile(file.descriptor.id, Buffer.from("[ ]"), file.descriptor.etag, async () => {});
        assert.equal(verified.content.toString(), "[ ]");
    }
    for (const [file, name] of [[block, "Chapter.publication"], [publication, "Book.block"],
        [block, "Chapter.txt"], [publication, "Book"]]) {
        assert.equal((await updateEntry(file.descriptor.id, { name })).type, file.descriptor.type);
        const copy = await copyEntry(file.descriptor.id, parentId, "Copy " + name);
        assert.equal(copy.type, file.descriptor.type);
        await deleteEntry(copy.id);
    }
    const note = await createFile("cite", "note.txt", parentId, Buffer.from("text"));
    assert.equal((await updateEntry(note.descriptor.id, { name: "note.publication" })).type, "cite");
    assert.equal((await updateEntry(note.descriptor.id, { name: "note.md" })).name, "note.md");
    assert.equal((await updateEntry(publication.descriptor.id, { name: "Renamed.PUBLICATION" })).name, "Renamed.PUBLICATION");
    for (const id of [block.descriptor.id, publication.descriptor.id, note.descriptor.id]) await deleteEntry(id);
}

try {
    if (phase === "source") await checkLegacyMigration();
    else await migrate(db, { migrationsFolder: "./drizzle" });
    if (phase === "search") {
        await (await import("./search.mjs")).testSearch();
    } else if (phase === "metadata") {
        const { testMetadata } = await import("./metadata.mjs");
        await testMetadata({ snapshot, zipMember, cursor, signal });
    } else if (phase === "source") {
        await checkBackupTypes();
        await checkTypeConflicts();
        const left = await createDirectory("left", null);
        const deep = await createDirectory("deep", left.id);
        const empty = await createDirectory("empty", deep.id);
        const right = await createDirectory("right", null);
        const first = await createFile("cite", "custom.bin", deep.id, Buffer.from([0, 255, 4]));
        const source = await createFile("cite", "Knuth1984.cite", right.id, sourceDraft);
        await checkCollaborativeTypes(right.id);
        const lock = await acquireLock(deep.id, "owner", "backup", 15);
        assert.ok(await acquireLock(right.id, "other", "backup", 15));
        assert.equal(await lockStatus(lock.id, "other"), undefined);
        assert.equal(await renewLock(lock.id, "other", 15), undefined);
        assert.equal(await releaseLock(lock.id, "other"), false);
        assert.ok(await renewLock(lock.id, "owner", 15));
        await assert.rejects(acquireLock(left.id, "other", "backup", 15), WriteLocked);
        await assert.rejects(acquireLock(null, "other", "backup", 15), WriteLocked);
        await assert.rejects(updateFile(first.descriptor.id, Buffer.from("no"), first.descriptor.etag), WriteLocked);
        await assert.rejects(createDirectory("no", empty.id), WriteLocked);
        await assert.rejects(updateEntry(left.id, { name: "no" }), WriteLocked);
        await assert.rejects(deleteEntry(left.id), WriteLocked);
        await assert.rejects(updateEntry(deep.id, { parentId: null }), WriteLocked);
        await assert.rejects(copyEntry(first.descriptor.id, deep.id, "copy.bin"), WriteLocked);
        const copy = await copyEntry(deep.id, left.id, "copy");
        assert.equal((await listDirectory(copy.id)).length, 2);
        assert.ok((await listDirectory(copy.id)).some(e => e.name === "custom.bin" && e.type === "cite"));
        await deleteEntry(copy.id, true);
        assert.equal((await getFile(first.descriptor.id)).descriptor.etag, first.descriptor.etag);
        const sibling = await createDirectory("sibling", left.id);
        await db.execute(sql`UPDATE write_locks SET expires_at = clock_timestamp() - interval '1 second'`);
        assert.equal(await renewLock(lock.id, "owner", 15), undefined);
        const successor = await acquireLock(deep.id, "owner", "backup", 15);
        assert.equal(await releaseLock(lock.id, "owner"), false);
        assert.ok(await releaseLock(successor.id, "owner"));

        let held;
        let finish;
        const entered = new Promise(resolve => { held = resolve; });
        const released = new Promise(resolve => { finish = resolve; });
        const writer = withStagedContent(Buffer.from("barrier fixture"), path => coordinated("content", async () => {
            await publishStagedContent(path);
            held();
            await released;
        }, true));
        await entered;
        const pending = acquireLock(null, "race", "backup", 15);
        try {
            for (;;) {
                signal.throwIfAborted();
                const waiting = await db.execute(sql`
                    SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
                      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
                      AND NOT granted
                `);
                if (waiting.rows.length) break;
                await setImmediate();
            }
        } finally {
            finish();
            await writer;
        }
        const global = await pending;
        await assert.rejects(deleteEntry(sibling.id), WriteLocked);
        assert.equal((await listDirectory(null)).length, 2);
        await releaseLock(global.id, "race");

        const block = await createFile("block", "Imported.block", right.id, Buffer.from("[]"));
        const publication = await createFile("publication", "Imports.publication", right.id,
            publicationContent(block.descriptor.id));
        const publicationCopy = await copyEntry(publication.descriptor.id, right.id, "Copy Imports.publication");
        assert.deepEqual((await getFile(publicationCopy.id)).content, publicationContent(block.descriptor.id));

        const full = await snapshot(ROOT_ID);
        const base = await cursor(full);
        const partial = await snapshot(left.id);
        const partialBase = await cursor(partial);
        await writeFile(join(directory, "full.zip"), full);
        await writeFile(join(directory, "partial.zip"), partial);
        const { getMetadata, patchMetadata } = await import("../src/metadataStore.ts");
        await patchMetadata(first.descriptor.id, (await getMetadata(first.descriptor.id)).etag,
            { title: "Partial metadata", tags: ["keep"] });
        await writeFile(join(directory, "partial-meta.zip"), await snapshot(left.id, partialBase));
        const changed = await updateFile(first.descriptor.id, Buffer.from("new"), first.descriptor.etag);
        const changedSource = await updateFile(source.descriptor.id, sourceEdited, source.descriptor.etag);
        const intermediate = await snapshot(ROOT_ID, base);
        await writeFile(join(directory, "intermediate.zip"), intermediate);
        await assert.rejects(updateFile(first.descriptor.id, Buffer.from("stale"), first.descriptor.etag),
            { message: "REVISION_CONFLICT" });
        await updateEntry(deep.id, { parentId: right.id });
        const delta = await snapshot(ROOT_ID, base);
        await writeFile(join(directory, "delta.zip"), delta);
        await writeFile(join(directory, "late.zip"), await snapshot(ROOT_ID, await cursor(intermediate)));
        await writeFile(join(directory, "fresh.zip"), await snapshot(ROOT_ID));
        const out = await snapshot(left.id, partialBase);
        await writeFile(join(directory, "partial-out.zip"), out);
        await testInvalidZip();
        await collectUnusedStorage();
        assert.equal((await getFile(changed.descriptor.id)).content.toString(), "new");
        await updateEntry(deep.id, { parentId: left.id });
        const back = await snapshot(left.id, await cursor(out));
        await writeFile(join(directory, "partial-in.zip"), back);
        await writeFile(join(directory, "global-new.zip"), await snapshot(ROOT_ID, await cursor(delta)));
        for (let count = 0; count < 15; count++) {
            await updateEntry(sibling.id, { name: `prune-${count}` });
        }
        await assert.rejects(snapshot(ROOT_ID, base), { status: 410 });
        const large = await createDirectory("large", null);
        for (let index = 0; index < 15; index++) await createDirectory(String(index), large.id);
        const overBudgetCursor = await cursor(await snapshot(ROOT_ID));
        await copyEntry(large.id, null, "large-copy");
        await assert.rejects(snapshot(ROOT_ID, overBudgetCursor), { status: 410 });
        const crashTest = await createFile("cite", "crash.bin", null, Buffer.from("before-crash"));
        const privateDirectory = await crash("before-fsync", crashTest.descriptor.id);
        await collectUnusedStorage();
        await assert.rejects(readFile(join(process.env.FILE_STORAGE_PATH, privateDirectory, "content")), { code: "ENOENT" });
        const uncommitted = await crash("before-commit", crashTest.descriptor.id);
        const orphan = join(process.env.FILE_STORAGE_PATH, uncommitted);
        assert.equal((await getFile(crashTest.descriptor.id)).content.toString(), "before-crash");
        await withBlobLease(signal, async () => {
            await collectUnusedStorage();
            assert.equal(await readFile(orphan, "utf8"), "after-crash");
        });
        await collectUnusedStorage();
        await assert.rejects(readFile(orphan), { code: "ENOENT" });
        const committed = await crash("after-commit", crashTest.descriptor.id);
        await collectUnusedStorage();
        assert.equal(await readFile(join(process.env.FILE_STORAGE_PATH, committed), "utf8"), "after-crash");
        await withArchiveDirectory(signal, async (temporary, active) => {
            const snapshot = await buildSnapshot(crashTest.descriptor.id, temporary, active);
            await deleteEntry(crashTest.descriptor.id);
            await collectUnusedStorage();
            await assert.rejects(readFile(join(process.env.FILE_STORAGE_PATH, committed)), { code: "ENOENT" });
            const bytes = buffer(snapshot.outputStream);
            snapshot.end();
            assert.equal((await zipMember(await bytes, `content/${crashTest.descriptor.id}`)).toString(), "after-crash");
        });
        await writeFile(join(directory, "expected.json"), JSON.stringify({
            id: first.descriptor.id, left: left.id, right: right.id, deep: deep.id, sibling: sibling.id,
            originalEtag: changed.descriptor.etag,
            sourceId: source.descriptor.id, sourceEtag: changedSource.descriptor.etag
        }));
        console.log("source: barriers, leases, CoW, journal and restore archive validation passed");
    } else if (phase === "target") {
        const expected = JSON.parse(await readFile(join(directory, "expected.json"), "utf8"));
        assert.deepEqual(await restore("full"), { applied: true });
        assert.deepEqual((await getFile(expected.sourceId)).content, sourceDraft);
        const imports = await listDirectory(expected.right);
        const restoredBlock = imports.find(entry => entry.name === "Imported.block");
        for (const name of ["Imports.publication", "Copy Imports.publication"]) {
            const restored = imports.find(entry => entry.name === name);
            assert.deepEqual((await getFile(restored.id)).content, publicationContent(restoredBlock.id));
        }
        await assert.rejects(restore("late"), { message: "RESTORE_CURSOR_GAP" });
        assert.deepEqual(await restore("intermediate"), { applied: true });
        assert.deepEqual(await restore("delta"), { applied: true });
        assert.deepEqual(await restore("intermediate"), { applied: false });
        assert.deepEqual(await restore("delta"), { applied: false });
        assert.deepEqual(await restore("full"), { applied: false });
        assert.ok((await listDirectory(expected.right)).some(entry => entry.id === expected.deep));
        assert.deepEqual((await getFile(expected.sourceId)).content, sourceEdited);
        await assert.rejects(updateFile(expected.sourceId, sourceDraft, expected.sourceEtag),
            { message: "DOCUMENT_RESTORED" });
        const file = await getFile(expected.id);
        assert.equal(file.content.toString(), "new");
        const entriesIn = async archive => JSON.parse((await zipMember(archive, "entries.json")).toString())
            .sort((left, right) => left.id.localeCompare(right.id));
        assert.deepEqual(await entriesIn(await snapshot(ROOT_ID)),
            await entriesIn(await readFile(join(directory, "fresh.zip"))));
        assert.notEqual(file.descriptor.etag, expected.originalEtag);
        await assert.rejects(updateFile(expected.id, file.content, expected.originalEtag),
            { message: "DOCUMENT_RESTORED" });
        console.log("target: fresh database and storage, full + delta, idempotency and stale ETag passed");
        await checkHttp(expected.id);
        await updateFile(expected.id, Buffer.from("local edit"), file.descriptor.etag);
        await assert.rejects(restore("global-new"), { message: "RESTORE_LOCAL_CHANGES" });
    } else {
        const expected = JSON.parse(await readFile(join(directory, "expected.json"), "utf8"));
        const unrelated = await createDirectory("unrelated", null);
        await assert.rejects(restore("full", expected.left), { status: 400 });
        assert.deepEqual(await restore("partial", expected.left), { applied: true });
        assert.equal(await getFile(expected.sourceId), undefined);
        assert.equal((await getFile(expected.id)).content.compare(Buffer.from([0, 255, 4])), 0);
        const { getMetadata } = await import("../src/metadataStore.ts");
        const oldValidator = (await getMetadata(expected.id)).etag;
        assert.deepEqual(await restore("partial-meta", expected.left), { applied: true });
        const updated = await getMetadata(expected.id);
        assert.equal(updated.data.title, "Partial metadata");
        assert.notEqual(updated.etag, oldValidator);
        assert.deepEqual(await restore("partial-out", expected.left), { applied: true });
        assert.equal(await getFile(expected.id), undefined);
        assert.equal((await listDirectory(expected.left))[0].id, expected.sibling);
        assert.deepEqual(await restore("partial-in", expected.left), { applied: true });
        assert.equal((await getFile(expected.id)).content.toString(), "new");
        const returned = await getMetadata(expected.id);
        assert.notEqual(returned.etag, updated.etag);
        assert.deepEqual(returned.data, updated.data);
        assert.ok((await listDirectory(null)).some(entry => entry.id === unrelated.id));
        console.log("partial: fresh scope, move-out tombstones and unrelated entries passed");
    }
} finally {
    await pool.end();
}
