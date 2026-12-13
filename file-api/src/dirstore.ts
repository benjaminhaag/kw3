import { asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "./db/index.ts";
import { entries } from "./db/schema.ts";
import { isUniqueViolation } from "./db/errors.ts";
import type { DirectoryDescriptor, EntryMetadata } from "./types.ts";
import { withEntryLock } from "./locks.ts";
import { assertWritable, coordinated } from "./writeLocks.ts";
import { captureMembership, recordChange } from "./changeJournal.ts";

export async function getDirectory(
    id: string
): Promise<DirectoryDescriptor | undefined> {
    return withEntryLock(id, async () => {
        const [entry] = await db
            .select()
            .from(entries)
            .where(eq(entries.id, id))
            .limit(1);

        if (!entry || entry.type !== "directory") {
            return undefined;
        }

        return {
            id: entry.id,
            name: entry.name,
            title: entry.title,
            parentId: entry.parentId,
            type: "directory",
            modifiedDate: entry.modifiedDate.toISOString()
        };
    });
}

export async function createDirectory(
    name: string,
    parentId: string | null
): Promise<DirectoryDescriptor> {
    return coordinated("structure", async tx => {

        if (parentId !== null) {
            const [parent] = await tx
            .select()
            .from(entries)
            .where(eq(entries.id, parentId))
            .limit(1);
            
        if (!parent || parent.type !== "directory") {
            throw new Error("PARENT_NOT_FOUND");
        }
    }
    
    try {
        await assertWritable(tx, [parentId]);
        const [entry] = await tx
        .insert(entries)
        .values({
            name,
            parentId,
            type: "directory"
        })
            .returning();
            
            await recordChange(tx, [], await captureMembership(tx, entry.id));
            return {
                id: entry.id,
                name: entry.name,
                title: entry.title,
                parentId: entry.parentId,
                type: "directory",
                modifiedDate: entry.modifiedDate.toISOString()
            };
        } catch (error) {
            if (
                isUniqueViolation(
                    error,
                    "entries_parent_name_unique"
                )
            ) {
                throw new Error("ENTRY_ALREADY_EXISTS");
            }
            
            throw error;
        }
    });
}


export async function listDirectory(
    parentId: string | null
): Promise<EntryMetadata[]> {
    return withEntryLock(parentId, async () => {
        if (parentId !== null) {
            const [parent] = await db
                .select()
                .from(entries)
                .where(eq(entries.id, parentId))
                .limit(1);

            if (!parent || parent.type !== "directory") {
                throw new Error("DIRECTORY_NOT_FOUND");
            }
        }

        return db
            .select({
                id: entries.id,
                name: entries.name,
                title: entries.title,
                parentId: entries.parentId,
                type: entries.type
            })
            .from(entries)
            .where(
                parentId === null
                    ? isNull(entries.parentId)
                    : eq(entries.parentId, parentId)
            )
            .orderBy(
                sql`CASE WHEN ${entries.type} = 'directory' THEN 0 ELSE 1 END`,
                asc(entries.name),
                asc(entries.type)
            );
    });
}
