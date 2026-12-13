import { hasExplicitMetadata, readMetadata, replaceMetadata } from "./metadataStore.ts";
import { getFile } from "./filestore.ts";
import { getDirectory } from "./dirstore.ts";
import type { EntryDescriptor, EntryMetadata } from "./types.ts";
import { isUniqueViolation } from "./db/errors.ts";
import { entries } from "./db/schema.ts";
import { type Transaction } from "./db/index.ts";
import { eq, sql } from "drizzle-orm";
import { assertWritable, coordinated } from "./writeLocks.ts";
import { captureMembership, recordChange } from "./changeJournal.ts";
import { ArchiveError, MAX_ARCHIVE_ENTRIES } from "./archiveSnapshot.ts";

export async function getEntry(
    id: string
): Promise<EntryDescriptor | undefined> {
    const directory = await getDirectory(id);

    if (directory) {
        return directory;
    }

    const file = await getFile(id);

    return file?.descriptor;
}

async function assertNoCycle(
    tx: Transaction,
    id: string,
    parentId: string | null
): Promise<void> {
    let currentId = parentId;
    while (currentId !== null) {
        if (currentId === id) {
            throw new Error("CYCLIC_DIRECTORY_STRUCTURE");
        }
        const [parent] = await tx.select().from(entries).where(eq(entries.id, currentId));
        if (!parent || parent.type !== "directory") {
            throw new Error("PARENT_NOT_FOUND");
        }
        currentId = parent.parentId;
    }
}

export interface EntryChanges {
    name?: string;
    parentId?: string | null;
}

export function updateEntry(id: string, changes: EntryChanges): Promise<EntryMetadata> {
    id = id.toLowerCase();
    return coordinated("structure", async tx => {
        const [entry] = await tx.select().from(entries).where(eq(entries.id, id));
        if (!entry) {
            throw new Error("ENTRY_NOT_FOUND");
        }
        const parentId = changes.parentId === undefined
            ? entry.parentId
            : changes.parentId?.toLowerCase() ?? null;
        await assertWritable(tx, [id, parentId], id);
        if (parentId !== entry.parentId) {
            await assertNoCycle(tx, id, parentId);
        }

        const moved = parentId !== entry.parentId;
        const before = await captureMembership(tx, id, moved);
        try {
            const [updated] = await tx.update(entries)
                .set({ name: changes.name ?? entry.name, parentId })
                .where(eq(entries.id, id))
                .returning();
            await recordChange(tx, before, moved ? await captureMembership(tx, id, true) : before, moved ? id : undefined);
            return {
                id: updated.id,
                name: updated.name,
                title: updated.title,
                parentId: updated.parentId,
                type: updated.type
            };
        } catch (error) {
            if (isUniqueViolation(error, "entries_parent_name_unique")) {
                throw new Error("ENTRY_ALREADY_EXISTS");
            }
            throw error;
        }
    });
}

export function deleteEntry(id: string, recursive = false): Promise<void> {
    return coordinated("structure", async tx => {
        const [entry] = await tx.select().from(entries).where(eq(entries.id, id));
        if (!entry) {
            throw new Error("ENTRY_NOT_FOUND");
        }
        await assertWritable(tx, [id], id);
        const [child] = await tx.select({ id: entries.id })
            .from(entries).where(eq(entries.parentId, id)).limit(1);
        if (child && !recursive) {
            throw new Error("DIRECTORY_NOT_EMPTY");
        }

        // Any lease still active after the scope check would have blocked the delete.
        const before = await captureMembership(tx, id, recursive);
        const tree = sql`
            WITH RECURSIVE tree AS (
                SELECT id FROM entries WHERE id = ${id}
                UNION ALL
                SELECT e.id FROM entries e JOIN tree t ON e.parent_id = t.id WHERE ${recursive}
            )
        `;
        await tx.execute(sql`${tree}
            DELETE FROM write_locks WHERE expires_at <= clock_timestamp() AND entry_id IN (SELECT id FROM tree)
        `);
        await tx.execute(sql`${tree} DELETE FROM entries WHERE id IN (SELECT id FROM tree)`);
        await recordChange(tx, before, []);
    });
}

export async function copyEntry(id: string, parentId: string | null, name?: string): Promise<EntryMetadata> {
    try {
        return await coordinated("structure", async tx => {
            const [source] = await tx.select().from(entries).where(eq(entries.id, id));
            if (!source) throw new Error("ENTRY_NOT_FOUND");
            if (parentId !== null) {
                const [parent] = await tx.select().from(entries).where(eq(entries.id, parentId));
                if (parent?.type !== "directory") throw new Error("PARENT_NOT_FOUND");
            }
            await assertWritable(tx, [parentId]);
            const count = await tx.execute(sql`
                WITH RECURSIVE tree AS (
                    SELECT id FROM entries WHERE id = ${id}
                    UNION ALL
                    SELECT e.id FROM entries e JOIN tree t ON e.parent_id = t.id
                )
                SELECT id FROM tree LIMIT ${MAX_ARCHIVE_ENTRIES + 1}
            `);
            if (count.rows.length > MAX_ARCHIVE_ENTRIES) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
            const result = await tx.execute<Omit<EntryMetadata, "title"> & { sourceId: string; populated: boolean }>(sql`
                WITH RECURSIVE tree AS (
                    SELECT id, parent_id, name, type, storage_key, gen_random_uuid() AS new_id
                    FROM entries WHERE id = ${id}
                    UNION ALL
                    SELECT e.id, e.parent_id, e.name, e.type, e.storage_key, gen_random_uuid()
                    FROM entries e JOIN tree t ON e.parent_id = t.id
                ), inserted AS (
                    INSERT INTO entries (id, name, parent_id, type, storage_key)
                    SELECT t.new_id, CASE WHEN t.id = ${id} THEN ${name ?? source.name} ELSE t.name END,
                        CASE WHEN t.id = ${id} THEN ${parentId}::uuid ELSE p.new_id END,
                        t.type, CASE WHEN t.type <> 'directory' THEN COALESCE(t.storage_key, t.id) ELSE NULL END
                    FROM tree t LEFT JOIN tree p ON p.id = t.parent_id
                    RETURNING id, name, parent_id AS "parentId", type
                )
                SELECT i.*, t.id AS "sourceId", ${hasExplicitMetadata(sql`original`)} AS populated
                FROM inserted i JOIN tree t ON t.new_id = i.id JOIN entries original ON original.id = t.id
            `);
            let copy: EntryMetadata | undefined;
            for (const { sourceId, populated, ...entry } of result.rows) {
                if (!populated) {
                    if (sourceId === source.id) copy = { ...entry, title: null };
                    continue;
                }
                const data = await readMetadata(tx, sourceId, entry.type);
                await replaceMetadata(tx, entry.id, entry.type, data);
                if (sourceId === source.id) copy = { ...entry, title: data.title };
            }
            if (!copy) throw new Error("ENTRY_NOT_FOUND");
            await recordChange(tx, [], await captureMembership(tx, copy.id, true), copy.id);
            return copy;
        }, true);
    } catch (error) {
        if (isUniqueViolation(error, "entries_parent_name_unique")) throw new Error("ENTRY_ALREADY_EXISTS");
        throw error;
    }
}
