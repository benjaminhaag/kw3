import { readUsers, restoreUsers, checkScopedUsers } from "./archiveUsers.ts";
import { entryObjects, loadMetadata, stageMetadata, validateArchiveMetadata } from "./archiveEntries.ts";
import { replaceMetadata, userReferences } from "./metadataStore.ts";
import type { EntryType } from "./types.ts";
import { getFileType } from "./filetyperegistry.ts";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import type { Readable } from "node:stream";
import { eq, sql } from "drizzle-orm";
import { withZipMembers } from "./archiveInput.ts";
import { ArchiveError, BACKUP_VERSION, decodeCursor, MAX_ARCHIVE_ENTRIES, ROOT_ID } from "./archiveSnapshot.ts";
import { captureMembership, recordChange } from "./changeJournal.ts";
import { entries, restoreState } from "./db/schema.ts";
import { db } from "./db/index.ts";
import { isUniqueViolation } from "./db/errors.ts";
import { publishStagedContent } from "./storage.ts";
import { acquireLock, assertWritable, coordinated, releaseLock } from "./writeLocks.ts";

const LEGACY_DIAGRAM_TYPE = "drawio";

type Metadata = {
    id: string;
    parentId: string | null;
    name: string;
    type: EntryType;
    modifiedDate: string;
};
type StagedEntry = Metadata & { content: string | null; stagedMetadata?: string };
type Tombstone = { id: string; type: "delete" | "remove_from_scope" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const validId = (value: unknown): value is string => typeof value === "string" && uuid.test(value) && value !== ROOT_ID;
const invalid = () => new ArchiveError(400, "INVALID_BACKUP_ARCHIVE");
const conflict = (code: string) => new ArchiveError(409, code);

function sortedTree(tree: Map<string, Metadata>, scope: string): Metadata[] {
    const ordered: Metadata[] = [];
    const depths = new Map<string, number>();
    const visiting = new Set<string>();
    const siblings = new Set<string>();
    function visit(entry: Metadata, depth = 1): number {
        if (visiting.has(entry.id) || depth > 128) throw invalid();
        const known = depths.get(entry.id);
        if (known !== undefined) return known;
        let totalDepth = 1;
        visiting.add(entry.id);
        if (scope !== entry.id && entry.parentId !== null) {
            const parent = tree.get(entry.parentId);
            if (parent?.type !== "directory") throw invalid();
            totalDepth += visit(parent, depth + 1);
        } else if (scope !== ROOT_ID && entry.id !== scope) {
            throw invalid();
        }
        visiting.delete(entry.id);
        if (totalDepth > 128) throw invalid();
        depths.set(entry.id, totalDepth);
        const key = JSON.stringify([entry.parentId, entry.name, entry.type]);
        if (siblings.has(key)) throw conflict("RESTORE_NAME_CONFLICT");
        siblings.add(key);
        ordered.push(entry);
        return totalDepth;
    }
    for (const entry of tree.values()) visit(entry);
    return ordered;
}

export async function restoreZip(
    request: Readable, scope: string, confirmFull: boolean, signal: AbortSignal
) {
    return withZipMembers(request, signal, async (members, signal) => {
        const consumed = new Set<string>();
        async function json(path: string) {
            const member = members.get(path);
            if (!member || member.directory || member.size > 16 * 1024 * 1024) throw invalid();
            consumed.add(path);
            try {
                return JSON.parse(await readFile(member.stagedPath, { encoding: "utf8", signal }));
            } catch (error) {
                if (error instanceof SyntaxError) throw invalid();
                throw error;
            }
        }

        const manifest = await json("manifest.json");
        if (!manifest || manifest.formatVersion !== BACKUP_VERSION || manifest.scope !== scope ||
            !validId(manifest.sourceId) || !validId(manifest.backupId) ||
            typeof manifest.createdAt !== "string" || !Number.isFinite(Date.parse(manifest.createdAt)) ||
            !["full", "delta"].includes(manifest.type) || typeof manifest.toCursor !== "string") {
            throw invalid();
        }
        const full = manifest.type === "full";
        const to = decodeCursor(manifest.toCursor, scope);
        if (to.sourceId !== manifest.sourceId || (full && manifest.fromCursor !== null) ||
            (!full && typeof manifest.fromCursor !== "string")) throw invalid();
        const from = full ? null : decodeCursor(manifest.fromCursor, scope);
        if (from && (from.sourceId !== to.sourceId || BigInt(from.revision) > BigInt(to.revision))) throw invalid();
        const userMember = members.get("users.json");
        if (!userMember || userMember.directory) throw invalid();
        consumed.add("users.json");
        const identities = await readUsers(userMember.stagedPath, signal);
        if (from?.revision === to.revision && identities.size) throw invalid();
        const memberList = members.get("entries.json");
        if (!memberList || memberList.directory) throw invalid();
        consumed.add("entries.json");
        const journal = full ? [] : await json("journal.json");
        if (!Array.isArray(journal) || journal.length > MAX_ARCHIVE_ENTRIES ||
            (from?.revision === to.revision && journal.length)) throw invalid();
        const incoming = new Map<string, StagedEntry>();
        const tombstones = new Map<string, Tombstone>();
        for await (const value of entryObjects(memberList.stagedPath, signal)) {
            // Archives written before migration 0009 use the former diagram type id.
            if (value && value.type === LEGACY_DIAGRAM_TYPE) value.type = "diagram";
            if (from?.revision === to.revision || incoming.size + journal.length >= MAX_ARCHIVE_ENTRIES ||
                Object.keys(value).some(key => !["id", "parentId", "name", "modifiedDate", "type",
                    "contentPath", "size", "sha256", "title", "description", "tags", "metadata"].includes(key))) throw invalid();
            if (!value || !validId(value.id) || incoming.has(value.id) ||
                (value.parentId !== null && !validId(value.parentId)) ||
                (value.type !== "directory" && !getFileType(value.type)) ||
                typeof value.name !== "string" || !value.name.trim() || value.name.includes("\0") ||
                typeof value.modifiedDate !== "string" ||
                !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}Z$/.test(value.modifiedDate) ||
                !Number.isFinite(Date.parse(value.modifiedDate))) throw invalid();
            if (new Date(value.modifiedDate).toISOString().slice(0, 19) !== value.modifiedDate.slice(0, 19)) {
                throw invalid();
            }
            const { title, description, tags, metadata } = value;
            const data = validateArchiveMetadata(value.type, { title, description, tags, metadata });
            for (const { ids } of userReferences(value.type, data)) {
                if (ids.some(id => !identities.has(id))) throw new ArchiveError(400, "MISSING_ARCHIVE_USER");
            }
            const stagedMetadata = await stageMetadata(memberList.stagedPath + "." + value.id, data);
            let content = null;
            if (value.type !== "directory") {
                const path = `content/${value.id}`;
                const member = members.get(path);
                if (value.contentPath !== path || !member || member.directory || member.size !== value.size ||
                    typeof value.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(value.sha256)) throw invalid();
                const digest = createHash("sha256");
                for await (const chunk of createReadStream(member.stagedPath, { signal })) digest.update(chunk);
                if (digest.digest("hex") !== value.sha256) throw invalid();
                content = member.stagedPath;
                consumed.add(path);
            } else if (value.contentPath !== undefined || value.sha256 !== undefined || value.size !== undefined) {
                throw invalid();
            }
            incoming.set(value.id, {
                id: value.id, parentId: value.parentId, name: value.name,
                type: value.type, modifiedDate: value.modifiedDate, content, stagedMetadata
            });
        }
        for (const value of journal) {
            if (!value || !validId(value.id) || value.id === scope || incoming.has(value.id) ||
                tombstones.has(value.id) || !["delete", "remove_from_scope"].includes(value.type) ||
                (scope === ROOT_ID && value.type !== "delete")) throw invalid();
            tombstones.set(value.id, value);
        }
        if (consumed.size !== members.size || (full && scope !== ROOT_ID && !incoming.has(scope))) throw invalid();
        if (full) sortedTree(incoming, scope);

        const owner = `restore:${randomUUID()}`;
        const [attachedScope] = scope === ROOT_ID ? [] : await db.select({ id: entries.id })
            .from(entries).where(eq(entries.id, scope));
        if (scope !== ROOT_ID && !attachedScope && !full) throw conflict("RESTORE_SCOPE_ATTACHMENT");
        const anchor = scope === ROOT_ID ? null : attachedScope ? scope : incoming.get(scope)!.parentId;
        const lease = await acquireLock(anchor, owner, "backup", 300).catch(error => {
            if (error instanceof Error && error.message === "ENTRY_NOT_FOUND") {
                throw conflict("RESTORE_SCOPE_ATTACHMENT");
            }
            throw error;
        });
        try {
            return await coordinated("structure", async tx => {
                await assertWritable(tx, [scope], scope, scope === ROOT_ID, lease.id);
                await tx.execute(sql`SELECT 1 FROM change_state WHERE singleton FOR UPDATE`);
                const [previous] = await tx.select().from(restoreState).where(eq(restoreState.scope, scope));
                const toRevision = BigInt(to.revision);
                if (full) {
                    if (previous?.sourceId === to.sourceId && previous.fullBackupId === manifest.backupId) {
                        return { applied: false };
                    }
                    if (previous && !confirmFull) throw conflict("RESTORE_CONFIRM_FULL");
                } else {
                    if (!previous || previous.sourceId !== to.sourceId) throw conflict("RESTORE_BASE_REQUIRED");
                    if (toRevision <= previous.appliedRevision) return { applied: false };
                    if (BigInt(from!.revision) > previous.appliedRevision) throw conflict("RESTORE_CURSOR_GAP");
                    const changed = await tx.execute(sql`
                        SELECT 1 FROM change_state
                        WHERE journal_floor > ${previous.localRevision}
                        OR EXISTS (
                            SELECT 1 FROM change_journal
                            WHERE revision > ${previous.localRevision}
                            AND (${scope} = ${ROOT_ID} OR before_scopes ? ${scope} OR after_scopes ? ${scope})
                        )
                    `);
                    if (changed.rows.length) throw conflict("RESTORE_LOCAL_CHANGES");
                }

                await restoreUsers(tx, scope, identities);
                const scopeMembership = scope === ROOT_ID ? [] : await captureMembership(tx, scope);
                if (!scopeMembership.length && anchor !== null) {
                    scopeMembership.push(...await captureMembership(tx, anchor));
                }
                const current = await tx.execute<Metadata>(sql`
                    WITH RECURSIVE tree AS (
                        SELECT * FROM entries
                        WHERE (${scope} = ${ROOT_ID} AND parent_id IS NULL) OR id = ${scope}::uuid
                        UNION ALL
                        SELECT e.* FROM entries e JOIN tree t ON e.parent_id = t.id
                    )
                    SELECT id, parent_id AS "parentId", name, type, modified_date AS "modifiedDate"
                    FROM tree LIMIT ${MAX_ARCHIVE_ENTRIES + 1}
                `);
                if (current.rows.length > MAX_ARCHIVE_ENTRIES) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
                const existing = new Map(current.rows.map(entry => [entry.id, entry]));
                const chains = await tx.select({ scope: restoreState.scope }).from(restoreState);
                for (const chain of chains) {
                    if (chain.scope !== scope && (scope === ROOT_ID || chain.scope === ROOT_ID ||
                        existing.has(chain.scope) || incoming.has(chain.scope) ||
                        scopeMembership[0]?.scopes.includes(chain.scope))) {
                        throw conflict("RESTORE_SCOPE_OVERLAP");
                    }
                }
                if (scope !== ROOT_ID) {
                    const root = existing.get(scope);
                    const offeredRoot = incoming.get(scope);
                    if (root && offeredRoot && offeredRoot.parentId !== root.parentId) {
                        throw conflict("RESTORE_SCOPE_ATTACHMENT");
                    }
                    if (!root && (!full || attachedScope || !offeredRoot || offeredRoot.parentId !== anchor)) {
                        throw conflict("RESTORE_SCOPE_ATTACHMENT");
                    }
                    if (!root && anchor !== null) {
                        const [parent] = await tx.select({ type: entries.type }).from(entries).where(eq(entries.id, anchor));
                        if (parent?.type !== "directory") throw conflict("RESTORE_SCOPE_ATTACHMENT");
                    }
                }
                const final = new Map(full ? [] : existing);
                for (const id of tombstones.keys()) final.delete(id);
                for (const [id, entry] of incoming) {
                    if (existing.has(id) && existing.get(id)!.type !== entry.type) {
                        throw conflict("RESTORE_TYPE_CONFLICT");
                    }
                    final.set(id, entry);
                }
                if (final.size > MAX_ARCHIVE_ENTRIES) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
                const ordered = sortedTree(final, scope);
                const added = [...incoming.keys()].filter(id => !existing.has(id));
                const outside = await tx.execute(sql`
                    SELECT id FROM entries WHERE id IN (
                        SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(added)}::jsonb)
                    )
                `);
                if (outside.rows.length) throw conflict("RESTORE_UUID_CONFLICT");

                const removed = [...existing.keys()].filter(id => !final.has(id));
                const movedDirectories = new Set([...incoming.values()].filter(entry =>
                    entry.type === "directory" && existing.has(entry.id) &&
                    existing.get(entry.id)!.parentId !== entry.parentId).map(entry => entry.id));
                const touched = new Set([...removed, ...incoming.keys()]);
                for (const tree of [existing, final]) {
                    for (const entry of tree.values()) {
                        let parent = entry.parentId;
                        while (parent !== null && tree.has(parent)) {
                            if (movedDirectories.has(parent)) {
                                touched.add(entry.id);
                                break;
                            }
                            parent = tree.get(parent)!.parentId;
                        }
                    }
                }
                const before = touched.size === 0 ? [] : await captureMemberships(tx, [...touched]);
                await tx.execute(sql`
                    DELETE FROM write_locks WHERE expires_at <= clock_timestamp() AND entry_id IN (
                        SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(removed)}::jsonb)
                    )
                `);
                // Temporarily free names for swaps. No other transaction sees these names.
                await tx.execute(sql`
                    UPDATE entries SET name = 'restore-' || gen_random_uuid()::text WHERE id IN (
                        SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify([...removed, ...incoming.keys()])}::jsonb)
                    )
                `);
                for (const entry of ordered) {
                    const staged = incoming.get(entry.id);
                    if (!staged) continue;
                    signal.throwIfAborted();
                    const values = {
                        id: entry.id, type: entry.type, parentId: entry.parentId, name: entry.name,
                        modifiedDate: sql`${staged.modifiedDate}::timestamptz`,
                        storageKey: staged.content ? await publishStagedContent(staged.content) : null,
                        restoreEpoch: staged.content ? randomUUID() : null
                    };
                    await tx.insert(entries).values(values).onConflictDoUpdate({ target: entries.id, set: values });
                    await replaceMetadata(tx, entry.id, entry.type, await loadMetadata(staged.stagedMetadata, signal));
                }
                await tx.execute(sql`
                    DELETE FROM entries WHERE id IN (
                        SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(removed)}::jsonb)
                    )
                `);
                await checkScopedUsers(tx, scope, identities);
                if (touched.size) await recordChange(tx, before, await captureMemberships(tx, [...touched]));
                if (full && previous && previous.sourceId !== to.sourceId) {
                    await tx.execute(sql`UPDATE change_state SET history_id = gen_random_uuid() WHERE singleton`);
                }
                const local = await tx.execute<{ revision: string }>(sql`SELECT current_revision AS revision FROM change_state WHERE singleton`);
                const progress = { scope, sourceId: to.sourceId, fullBackupId: full ? manifest.backupId : previous!.fullBackupId,
                    localRevision: BigInt(local.rows[0].revision), appliedRevision: toRevision };
                await tx.insert(restoreState).values(progress).onConflictDoUpdate({ target: restoreState.scope, set: progress });
                const active = await tx.execute(sql`
                    SELECT id FROM write_locks WHERE id = ${lease.id} AND owner = ${owner} AND expires_at > clock_timestamp()
                `);
                if (!active.rows.length) throw new ArchiveError(503, "RESTORE_LEASE_LOST");
                signal.throwIfAborted();
                return { applied: true };
            }, true);
        } catch (error) {
            if (isUniqueViolation(error, "entries_parent_name_unique")) throw conflict("RESTORE_NAME_CONFLICT");
            throw error;
        } finally {
            // A committed restore remains successful even if the release needs to expire.
            await releaseLock(lease.id, owner).catch(error => console.error("Could not release restore lock", error));
        }
    });
}

async function captureMemberships(tx: Parameters<typeof captureMembership>[0], ids: string[]) {
    const result = await tx.execute<{ id: string; scopes: string[] }>(sql`
        WITH RECURSIVE ancestors AS (
            SELECT id, parent_id, ARRAY[id] AS scopes FROM entries WHERE id IN (
                SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
            )
            UNION ALL
            SELECT a.id, e.parent_id, a.scopes || e.id
            FROM ancestors a JOIN entries e ON a.parent_id = e.id
        )
        SELECT id, scopes FROM ancestors WHERE parent_id IS NULL
    `);
    return result.rows;
}
