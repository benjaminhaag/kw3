import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import { config } from "./config.ts";
import { db, type Transaction } from "./db/index.ts";

// Separate from the hierarchy barrier. GC never requests the hierarchy lock.
const BLOB_KEY = 6473202602;
const ARCHIVE_TEMP_NAMESPACE = 64732026;
const ARCHIVE_TEMP_PREFIX = "kw3-archive-";
const archiveTempRoot = config.FILE_STORAGE_PATH;
const leasePool = new Pool({
    connectionString: config.DATABASE_URL,
    connectionTimeoutMillis: 10_000,
    max: 8,
    allowExitOnIdle: true
});
const storageName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?(?:\.tmp)?$/;
let scanOffset = 0;

export async function protectPublishedBlobs(tx: Transaction): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${BLOB_KEY}::bigint)`);
}

type AdvisoryKey = [number] | [number, number];

async function withSharedLease<T>(
    key: AdvisoryKey, signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>
): Promise<T> {
    const argumentsSql = key.length === 1 ? "$1::bigint" : "$1::int, $2::int";
    const parameters = [...key];
    const client = await leasePool.connect();
    const lost = new AbortController();
    let discard = false;
    function connectionLost(error: Error) {
        discard = true;
        lost.abort(error);
    }
    client.on("error", connectionLost);
    try {
        await client.query("SET lock_timeout = '10s'");
        await client.query(`SELECT pg_advisory_lock_shared(${argumentsSql})`, parameters);
        const combined = AbortSignal.any([signal, lost.signal]);
        combined.throwIfAborted();
        return await operation(combined);
    } finally {
        try {
            if (!discard) {
                await client.query(`SELECT pg_advisory_unlock_shared(${argumentsSql})`, parameters);
                await client.query("RESET lock_timeout");
            }
        } catch {
            discard = true;
        } finally {
            client.removeListener("error", connectionLost);
            client.release(discard);
        }
    }
}

export function withBlobLease<T>(signal: AbortSignal, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return withSharedLease([BLOB_KEY], signal, operation);
}

function directoryKey(id: string): number {
    return Number.parseInt(id.slice(0, 8), 16) | 0;
}

export function withArchiveDirectory<T>(
    signal: AbortSignal, operation: (directory: string, signal: AbortSignal) => Promise<T>
): Promise<T> {
    const id = randomUUID();
    const path = join(archiveTempRoot, ARCHIVE_TEMP_PREFIX + id);
    return withSharedLease([ARCHIVE_TEMP_NAMESPACE, directoryKey(id)], signal, async active => {
        await mkdir(path, { mode: 0o700 });
        try {
            return await operation(path, active);
        } finally {
            await rm(path, { recursive: true, force: true })
                .catch(() => console.warn("Temporary storage cleanup deferred"));
        }
    });
}

export async function collectUnusedStorage(): Promise<void> {
    const names = (await readdir(config.FILE_STORAGE_PATH, { withFileTypes: true }))
        .filter(entry => entry.isFile() && storageName.test(entry.name)).map(entry => entry.name).sort();
    const deadline = Date.now() + 5_000;
    let inspected = 0;
    let removed = 0;
    while (inspected < names.length && removed < 200 && Date.now() < deadline) {
        const start = scanOffset % names.length;
        const batch = names.slice(start, start + Math.min(500, names.length - inspected));
        const deleted = await db.transaction(async tx => {
            const lock = await tx.execute<{ locked: boolean }>(sql`
                SELECT pg_try_advisory_xact_lock(${BLOB_KEY}::bigint) AS locked
            `);
            if (!lock.rows[0].locked) return undefined;
            const linked = await tx.execute<{ key: string }>(sql`
                SELECT COALESCE(storage_key, id)::text AS key
                FROM entries WHERE type <> 'directory' AND COALESCE(storage_key, id)::text IN (
                    SELECT value FROM jsonb_array_elements_text(${JSON.stringify(batch)}::jsonb)
                )
            `);
            const retained = new Set(linked.rows.map(row => row.key));
            let count = 0;
            let scanned = 0;
            for (const name of batch) {
                scanned++;
                if (!retained.has(name)) {
                    await unlink(join(config.FILE_STORAGE_PATH, name)).catch((error: NodeJS.ErrnoException) => {
                        if (error.code !== "ENOENT") throw error;
                    });
                    if (++count + removed >= 200) break;
                }
            }
            return { count, scanned };
        }, { isolationLevel: "read committed" });
        if (!deleted) break;
        inspected += deleted.scanned;
        scanOffset = (start + deleted.scanned) % names.length;
        removed += deleted.count;
    }
    const temporary = (await readdir(archiveTempRoot, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && entry.name.startsWith(ARCHIVE_TEMP_PREFIX));
    removed = 0;
    for (const entry of temporary) {
        const id = entry.name.slice(ARCHIVE_TEMP_PREFIX.length);
        if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)) continue;
        const deleted = await db.transaction(async tx => {
            const lock = await tx.execute<{ locked: boolean }>(sql`
                SELECT pg_try_advisory_xact_lock(${ARCHIVE_TEMP_NAMESPACE}::int, ${directoryKey(id)}::int) AS locked
            `);
            if (!lock.rows[0].locked) return false;
            await rm(join(archiveTempRoot, entry.name), { recursive: true, force: true });
            return true;
        });
        if (deleted && ++removed >= 20) break;
    }
}
