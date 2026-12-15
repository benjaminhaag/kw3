// Run from file-api with a local DATABASE_URL, registry URLs and Python 3 on PATH.
// Every API instance gets a disposable database, storage directory and signed test issuer.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const run = promisify(execFile);
const temp = await mkdtemp(join(tmpdir(), "kw3-users-"));
const base = new URL(process.env.DATABASE_URL);
const admin = new pg.Client({ connectionString: base.href });
await admin.connect();
const root = "00000000-0000-0000-0000-000000000000";
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...await exportJWK(publicKey), kid: "local", alg: "RS256" };
const secret = randomUUID();
const oidc = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/jwks") return res.end(JSON.stringify({ keys: [jwk] }));
    let body = "";
    for await (const chunk of req) body += chunk;
    const params = new URLSearchParams(body);
    if (req.url !== "/protocol/openid-connect/token" || params.get("client_secret") !== secret ||
        params.get("grant_type") !== "client_credentials" || params.get("client_id") !== "backup") {
        res.writeHead(401).end();
        return;
    }
    res.end(JSON.stringify({ access_token: service }));
}).listen(0, "127.0.0.1");
await once(oidc, "listening");
const issuer = "http://127.0.0.1:" + oidc.address().port;
const token = (sub, claims = {}) => new SignJWT({ azp: "human", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "local" }).setSubject(sub).setIssuer(issuer)
    .setAudience("test-api").setExpirationTime("10m").sign(privateKey);
const service = await token("machine", { azp: "backup" });
const databases = [];
async function start() {
    const name = "kw3_test_" + randomUUID().replaceAll("-", "");
    await admin.query('CREATE DATABASE "' + name + '"');
    const url = new URL(base);
    url.pathname = "/" + name;
    const storage = join(temp, name);
    const client = new pg.Client({ connectionString: url.href });
    const instance = { name, client };
    databases.push(instance);
    await mkdir(storage);
    await client.connect();
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
    const child = spawn(process.execPath, ["src/server.ts"], { env: {
        ...process.env, DATABASE_URL: url.href, FILE_STORAGE_PATH: storage, FILE_API_PORT: "0",
        OIDC_ISSUER: issuer, OIDC_JWKS_URL: issuer + "/jwks", OIDC_AUDIENCE: "test-api",
        OIDC_HUMAN_CLIENTS: "human", BLOCK_EDITOR_BACKEND_URL: "http://127.0.0.1:1",
        BACKUP_JOURNAL_MAX_ENTRIES: "5",
    }, stdio: ["ignore", "pipe", "inherit"] });
    instance.child = child;
    const [line] = await Promise.race([once(child.stdout, "data"), once(child, "exit").then(() => { throw Error("startup"); })]);
    const address = "http://127.0.0.1:" + /port (\d+)/.exec(line.toString())[1];
    const request = (path, auth, body, headers = {}, method = body === undefined ? "GET" : "POST") =>
        fetch(address + path, { method, headers: { "Content-Type": "application/json",
            ...(auth && { Authorization: "Bearer " + auth }), ...headers },
            body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });
    const script = async (file, args = [], scope = root) => {
        const { stdout } = await run("python3", ["../backup/" + file + ".py", ...args], { env: {
            ...process.env, FILE_API_URL: address, KEYCLOAK_ISSUER: issuer, BACKUP_SCOPE: scope,
            BACKUP_LOCATION: temp, CLIENT_ID: "backup", CLIENT_SECRET: secret, PYTHONDONTWRITEBYTECODE: "1",
        } });
        return stdout.trim();
    };
    return { request, script, db: async sql => (await client.query(sql)).rows };
}

async function archive(path) {
    return JSON.parse((await run("python3", ["-c", `
import zipfile,json,base64,sys
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 m=json.loads(z.read('manifest.json'))
 assert m['formatVersion']==4
 assert json.loads(base64.urlsafe_b64decode(m['toCursor']+'==='))['v']==4
 print(json.dumps([m,json.loads(z.read('entries.json')),json.loads(z.read('users.json'))]))
`, path])).stdout);
}

try {
    const { request, script, db } = await start();
    const search = (auth, body = {}) => request("/users/search", auth, body);
    const alice = await token("external:alice", { preferred_username: "alice", name: "Alex Doe" });
    const bob = await token("external:bob", { preferred_username: "bob", name: "Alex Doe" });
    const rev = async () => (await db("select current_revision from change_state"))[0].current_revision;
    assert.equal((await search(null)).status, 401);
    assert.equal((await search(alice.slice(0, -8) + "invalid")).status, 401);
    assert.equal((await search(service)).status, 403);
    assert.deepEqual(await db("select id from users"), []);
    const results = await Promise.all(Array.from({ length: 10 }, () => search(alice)));
    assert.ok(results.every(response => response.status === 200));
    assert.equal(await rev(), "1");
    const a = (await results[0].json()).users[0];
    assert.deepEqual(a, { id: a.id, displayName: "Alex Doe", username: "alice" });
    assert.deepEqual((await (await search(await token("external:alice"))).json()).users, [a]);
    assert.equal(await rev(), "1");
    assert.equal((await request("/users/resolve", alice, { ids: ["invalid"] })).status, 400);
    assert.equal((await request("/users/resolve", alice, { ids: Array(101).fill(a.id) })).status, 400);
    assert.equal((await search(alice, { query: "%" })).status, 200);
    assert.equal((await search(alice, { subject: "impersonated" })).status, 400);
    const list = await (await search(bob, { query: "EX d" })).json();
    assert.deepEqual(list.users.map(u => u.username), ["alice", "bob"]);
    const b = list.users[1];
    assert.deepEqual(await (await search(alice, { query: "LiC" })).json(), { users: [a], hasMore: false });
    assert.equal((await (await search(alice, { limit: 1 })).json()).hasMore, true);
    assert.equal((await search(alice, { limit: 101 })).status, 400);
    const absent = randomUUID();
    const found = await (await request("/users/resolve", alice, { ids: [a.id, b.id, absent] })).json();
    assert.deepEqual(found.missingIds, [absent]);
    assert.equal(found.users.length, 2);
    const anon = await token("private-subject");
    assert.match((await (await search(anon)).json()).users.find(u => !u.username).displayName, /^User [a-f0-9]{8}$/);
    const create = async (type, name, parentId = root) =>
        (await request("/files", service, { parentId, type, name })).json();
    const folder = await create("directory", "folder");
    const entry = await create("block", "doc", folder.id);
    const path = "/files/" + entry.id + "/metadata";
    const tag = async () => (await request(path, service)).headers.get("etag");
    const patch = async (authors, match = null) => request(path, service, { metadata: { authors } },
        { "If-Match": match ?? await tag() }, "PATCH");
    const old = await tag();
    for (const invalid of ["Alice", absent]) assert.equal((await patch([invalid])).status, 422);
    assert.equal(await tag(), old);
    assert.equal((await patch([a.id])).status, 200);
    assert.equal((await patch([b.id], old)).status, 412);
    assert.equal((await patch([b.id,a.id])).status, 200);
    const membership = await tag();
    assert.equal((await patch([a.id,b.id,a.id])).status, 200);
    assert.equal(await tag(), membership);
    assert.equal((await patch([a.id])).status, 200);
    const stable = await tag();
    const doc = () => db("select id,metadata_revision,modified_date,changed_revision from entries order by id");
    const before = await doc();
    assert.equal((await patch([a.id, a.id])).status, 200);
    const full = await script("backup");
    const [manifest, , directory] = await archive(full);
    assert.equal(directory.length, 3);
    const partial = await script("backup", [], folder.id);
    assert.deepEqual((await archive(partial))[2].map(u => u.id), [a.id]);
    const renamed = await token("external:alice", { name: "New name" });
    assert.equal((await search(renamed)).status, 200);
    assert.equal(await tag(), stable);
    assert.deepEqual(await doc(), before);
    const delta = await script("backup", ["--incremental"]);
    const [dm, docs, changed] = await archive(delta);
    assert.equal(dm.fromCursor, manifest.toCursor);
    assert.deepEqual(docs, []);
    assert.deepEqual(changed.map(u => [u.id, u.displayName, u.username]), [[a.id, "New name", "alice"]]);
    const partDelta = await script("backup", ["--incremental"], folder.id);
    assert.deepEqual((await archive(partDelta))[2], changed);
    const fresh = await token("new-human", { name: "Another user" });
    assert.equal((await search(fresh)).status, 200);
    const registered = await archive(await script("backup", ["--incremental"]));
    assert.deepEqual(registered[1], []);
    assert.deepEqual(registered[2].map(u => u.subject), ["new-human"]);
    const excluded = await archive(await script("backup", ["--incremental"], folder.id));
    assert.deepEqual(excluded[2], []);
    const target = await start();
    await target.request("/users/search", await token("extra"), {});
    await target.script("restore");
    assert.equal((await target.db("select id from users where subject='extra'")).length, 1);
    assert.deepEqual((await target.request(path, service).then(r => r.json())).metadata, { authors: [a.id] });
    assert.equal((await target.db("select display_name from users where username='alice'"))[0].display_name, "New name");
    // A conflicting user must also roll back changes to earlier users in the same archive.
    const state = () => target.db("select (select json_agg(u order by id) from users u) as users, " +
        "(select json_agg(e order by id) from entries e) as docs, current_revision from change_state");
    const previous = await state();
    for (const [mode, status] of [["differentSubject", 409], ["differentId", 409], ["missing", 400]]) {
        const rewritten = join(temp, "invalid.bin");
        await run("python3", ["-c", `
import sys,json,uuid,zipfile
with zipfile.ZipFile(sys.argv[1]) as z, zipfile.ZipFile(sys.argv[2],"w") as out:
 for key in z.namelist():
  data=z.read(key)
  if key=='manifest.json':
   m=json.loads(data);m['backupId']=str(uuid.uuid4());data=json.dumps(m)
  if key=='users.json':
   rows=json.loads(data)
   if sys.argv[3]=='missing': rows=[r for r in rows if r['username']!='alice']
   else:
    rows.sort(key=lambda r:r['username']=='bob')
    rows[0]['displayName']='Rollback'
    rows[-1]['subject' if sys.argv[3]=='differentSubject' else 'id']=str(uuid.uuid4())
   data=json.dumps(rows)
  out.writestr(key,data)
`, full, rewritten, mode]);
        const response = await target.request("/files/" + root + "/restore", service, await readFile(rewritten),
            { "Content-Type": "application/zip", "X-Confirm-Full-Restore": "true" });
        assert.equal(response.status, status);
        assert.deepEqual(await state(), previous);
    }
    const scoped = await start();
    await scoped.script("restore", [], folder.id);
    assert.deepEqual(await scoped.db("select display_name from users"), [{ display_name: "Alex Doe" }]);
    await db("delete from users where username='alice'");
    assert.equal((await request("/files/" + root + "/backup", service)).status, 409);
    assert.equal((await request("/files/" + entry.id + "/copy", service, { parentId: root, name: "broken" })).status, 422);
    assert.equal((await request(path, service, { title: "Keep broken reference" },
        { "If-Match": await tag() }, "PATCH")).status, 200);
    assert.deepEqual((await (await request(path, service)).json()).metadata.authors, [a.id]);
    assert.equal((await patch(null)).status, 200);
    for (let i = 0; i < 7; i++) await create("block", "retention" + i);
    assert.equal((await archive(await script("backup", ["--incremental"])))[0].type, "full");
    await db("alter table users rename to unavailable_users");
    assert.equal((await search(alice)).status, 503);
    await db("alter table unavailable_users rename to users");
    console.log("Signed OIDC, directory, metadata, Python full/delta, scoped restore and expiry fallback passed");
    if (process.argv[2]) {
        const local = await start();
        await local.script("restore", [process.argv[2]]);
        const [, entries, identities] = await archive(process.argv[2]);
        assert.equal((await local.db("select id from entries")).length, entries.length);
        assert.equal((await local.db("select id from users")).length, identities.length);
        for (const row of entries) {
            const response = await local.request("/files/" + row.id + "/metadata", service);
            assert.deepEqual((await response.json()).metadata, row.metadata);
        }
        console.log("Local full archive restored in isolated database");
    }
} finally {
    for (const { child, name, client } of databases) {
        if (child && child.exitCode === null) {
            child.kill();
            await once(child, "exit");
        }
        await client.end();
        await admin.query('DROP DATABASE "' + name + '"');
    }
    await admin.end();
    oidc.close();
    await rm(temp, { recursive: true, force: true });
}
