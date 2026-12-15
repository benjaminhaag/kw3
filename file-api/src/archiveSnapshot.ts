import { snapshotUsers } from "./archiveUsers.ts";
import { loadMetadata, stageMetadata } from "./archiveEntries.ts";
import { hasExplicitMetadata, readMetadata, userReferences } from "./metadataStore.ts";
import { open } from "node:fs/promises";
import type { EntryType } from "./types.ts";
import { isStoredFileType } from "./filetyperegistry.ts";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { link, stat } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { ZipFile } from "yazl";
import { db } from "./db/index.ts";
import { getFilePath } from "./storage.ts";
import { withBlobLease } from "./storageCoordination.ts";
import { acquireLock, lockStatus, releaseLock } from "./writeLocks.ts";

export const ROOT_ID = "00000000-0000-0000-0000-000000000000";
export const MAX_ARCHIVE_ENTRIES = 20_000;
export const MAX_ARCHIVE_BYTES = 2 ** 30;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const ARCHIVE_TIMEOUT = 300_000;

export class ArchiveError extends Error {
    readonly status: number;
    constructor(status: number, code: string) {
        super(code);
        this.status = status;
    }
}

export function zipName(name: string): string {
    if (!name || name !== name.normalize("NFC") || Buffer.byteLength(name) > 255 ||
        /[<>:"/\\|?*\p{Cc}]/u.test(name) || /[ .]$/.test(name) ||
        /^(con|prn|aux|nul|com[0-9Ã‚Â¹Ã‚Â²Ã‚Â³]|lpt[0-9Ã‚Â¹Ã‚Â²Ã‚Â³])(?:\.|$)/i.test(name)) {
        throw new ArchiveError(422, "INVALID_ARCHIVE_NAME");
    }
    return name;
}

export const BACKUP_VERSION = 4;
export type Cursor = { v: typeof BACKUP_VERSION; sourceId: string; scope: string; revision: string };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function encodeCursor(cursor: Cursor): string {
    return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

export function decodeCursor(value: string, scope: string): Cursor {
    try {
        if (value.length > 512 || !/^[\w-]+$/.test(value)) throw new Error();
        const cursor = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor;
        if (cursor.v !== BACKUP_VERSION || cursor.scope !== scope || typeof cursor.sourceId !== "string" ||
            !uuid.test(cursor.sourceId) || typeof cursor.revision !== "string" ||
            !/^(?:0|[1-9]\d{0,18})$/.test(cursor.revision) ||
            BigInt(cursor.revision) > 9223372036854775807n) throw new Error();
        return cursor;
    } catch {
        throw new ArchiveError(400, "INVALID_BACKUP_CURSOR");
    }
}

type SnapshotEntry = {
    id: string;
    name: string;
    parentId: string | null;
    type: EntryType;
    modifiedDate: string;
    storageKey: string | null;
    populated: boolean;
    stagedMetadata?: string;
};

type Tombstone = { id: string; type: "delete" | "remove_from_scope" };

async function capture(
    directory: string, signal: AbortSignal, scope: string, since: string | undefined, pin: (entries: SnapshotEntry[]) => Promise<void>
) {
    const cursor = since === undefined ? undefined : decodeCursor(since, scope);
    const owner = `snapshot:${randomUUID()}`;
    const lease = await acquireLock(scope === ROOT_ID ? null : scope, owner, "backup", 60)
        .catch((error: unknown) => {
            if (error instanceof Error && error.message === "ENTRY_NOT_FOUND") {
                throw new ArchiveError(404, "BACKUP_SCOPE_NOT_FOUND");
            }
            throw error;
        });
    let snapshot;
    let released;
    try {
        snapshot = await db.transaction(async tx => {
            await tx.execute(sql`SET LOCAL statement_timeout = '45s'`);
            const state = await tx.execute<{ sourceId: string; revision: string; floor: string }>(sql`
                SELECT history_id AS "sourceId", current_revision AS revision, journal_floor AS floor
                FROM change_state WHERE singleton
            `);
            const { sourceId, revision, floor } = state.rows[0];
            if (cursor && (cursor.sourceId !== sourceId || BigInt(cursor.revision) < BigInt(floor))) {
                throw new ArchiveError(410, "BACKUP_CURSOR_EXPIRED");
            }
            if (cursor && BigInt(cursor.revision) > BigInt(revision)) {
                throw new ArchiveError(400, "INVALID_BACKUP_CURSOR");
            }

            const result = await tx.execute<SnapshotEntry>(sql`
                WITH RECURSIVE tree AS (
                    SELECT * FROM entries
                    WHERE (${scope} = ${ROOT_ID} AND parent_id IS NULL) OR id = ${scope}::uuid
                    UNION ALL
                    SELECT e.* FROM entries e JOIN tree t ON e.parent_id = t.id
                )
                SELECT id, name, parent_id AS "parentId", type,
                    to_char(modified_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "modifiedDate",
                    storage_key AS "storageKey",
                    ${hasExplicitMetadata(sql`tree`)} AS populated
                FROM tree
                WHERE ${!cursor} OR changed_revision > ${cursor?.revision ?? "0"}::bigint
                LIMIT ${MAX_ARCHIVE_ENTRIES + 1}
            `);
            const tombstones = cursor ? (await tx.execute<Tombstone>(sql`
                WITH latest AS (
                    SELECT DISTINCT ON (entry_id) entry_id, after_scopes
                    FROM change_journal
                    WHERE revision > ${cursor.revision}::bigint
                        AND (${scope} = ${ROOT_ID} OR before_scopes ? ${scope} OR after_scopes ? ${scope})
                    ORDER BY entry_id, revision DESC
                )
                SELECT l.entry_id AS id, CASE WHEN l.after_scopes = '[]'::jsonb THEN 'delete' ELSE 'remove_from_scope' END AS type
                FROM latest l LEFT JOIN entries e ON e.id = l.entry_id
                WHERE e.id IS NULL OR (${scope} <> ${ROOT_ID} AND NOT (l.after_scopes ? ${scope}))
                LIMIT ${MAX_ARCHIVE_ENTRIES + 1}
            `)).rows : [];
            if (result.rows.length + tombstones.length > MAX_ARCHIVE_ENTRIES) {
                throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
            }
            const needed = new Set<string>();
            let stagedBytes = 0;
            for (const entry of result.rows) {
                signal.throwIfAborted();
                if (!entry.populated) continue;
                const data = await readMetadata(tx, entry.id, entry.type);
                for (const { ids } of userReferences(entry.type, data)) for (const id of ids) needed.add(id);
                entry.stagedMetadata = await stageMetadata(join(directory, entry.id + ".metadata"), data);
                if (entry.stagedMetadata) stagedBytes += (await stat(entry.stagedMetadata)).size;
                if (stagedBytes > MAX_ARCHIVE_BYTES) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
            }
            const identities = await snapshotUsers(tx, scope, cursor?.revision, needed);
            const active = await tx.execute(sql`
                SELECT id FROM write_locks WHERE id = ${lease.id} AND expires_at > clock_timestamp()
            `);
            if (!active.rows.length) throw new ArchiveError(503, "SNAPSHOT_LEASE_LOST");
            return { entries: result.rows, tombstones, sourceId, revision, identities };
        }, { isolationLevel: "repeatable read", accessMode: "read only" });
        await pin(snapshot.entries);
        if (!await lockStatus(lease.id, owner)) throw new ArchiveError(503, "SNAPSHOT_LEASE_LOST");
    } finally {
        released = await releaseLock(lease.id, owner).catch(error => {
            console.error("Could not release snapshot lock", error);
            return false;
        });
    }
    if (!released) throw new ArchiveError(503, "SNAPSHOT_LEASE_LOST");
    return snapshot;
}

export async function buildSnapshot(
    scope: string, directory: string, signal: AbortSignal, since?: string
): Promise<ZipFile> {
    const snapshot = await withBlobLease(signal, active => capture(directory, active, scope, since, async entries => {
        for (const entry of entries) {
            active.throwIfAborted();
            if (entry.type !== "directory") {
                // Types removed from the registry are still backed up unchanged.
                if (!isStoredFileType(entry.type)) throw new ArchiveError(500, "INVALID_ENTRY_TYPE");
                await link(getFilePath(entry.storageKey ?? entry.id), join(directory, entry.id));
            }
        }
        active.throwIfAborted();
    }));
    const zip = new ZipFile();
    let bytes = 0;
    const manifestEntries: Record<string, unknown>[] = [];
    for (const entry of snapshot.entries) {
        signal.throwIfAborted();
        const path = `content/${entry.id}`;
        const metadata = { id: entry.id, name: entry.name, parentId: entry.parentId,
            type: entry.type, modifiedDate: entry.modifiedDate };
        if (entry.type === "directory") {
            manifestEntries.push(metadata);
            continue;
        }
        const source = join(directory, entry.id);
        const size = (await stat(source)).size;
        bytes += size;
        if (size > MAX_FILE_BYTES || bytes > MAX_ARCHIVE_BYTES - 64 * 1024 * 1024) {
            throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
        }
        const digest = createHash("sha256");
        for await (const chunk of createReadStream(source, { signal })) digest.update(chunk);
        manifestEntries.push({ ...metadata, contentPath: path, size, sha256: digest.digest("hex") });
        zip.addReadStreamLazy(path, { size }, callback => callback(null, createReadStream(source, { signal })));
    }
    const { sourceId, revision } = snapshot;
    const manifest = Buffer.from(JSON.stringify({
        formatVersion: BACKUP_VERSION, backupId: randomUUID(), sourceId, scope,
        type: since === undefined ? "full" : "delta",
        fromCursor: since ?? null, toCursor: encodeCursor({ v: BACKUP_VERSION, sourceId, scope, revision }),
        createdAt: new Date().toISOString(),
    }));
    zip.addBuffer(manifest, "manifest.json");
    const identities = Buffer.from(JSON.stringify(snapshot.identities));
    bytes += manifest.length + identities.length;
    if (bytes + 2 > MAX_ARCHIVE_BYTES) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
    zip.addBuffer(identities, "users.json");
    if (since !== undefined) {
        const journal = Buffer.from(JSON.stringify(snapshot.tombstones));
        if (journal.length > 16 * 1024 * 1024) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
        zip.addBuffer(journal, "journal.json");
        bytes += journal.length;
    }
    const path = join(directory, "entries.json");
    const file = await open(path, "wx", 0o600);
    let size = 2;
    try {
        await file.writeFile("[");
        for (const [i, descriptor] of manifestEntries.entries()) {
            signal.throwIfAborted();
            const data = await loadMetadata(snapshot.entries[i].stagedMetadata, signal);
            const record = (i ? "," : "") + JSON.stringify({ ...descriptor, ...data });
            size += Buffer.byteLength(record);
            if (size + bytes > MAX_ARCHIVE_BYTES) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
            await file.writeFile(record);
        }
        await file.writeFile("]");
    } finally {
        await file.close();
    }
    zip.addReadStreamLazy("entries.json", { size }, callback => callback(null, createReadStream(path)));
    return zip;
}
