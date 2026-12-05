import { getFile } from "./filestore.ts";
import { getDirectory } from "./dirstore.ts";
import type { EntryDescriptor, EntryMetadata } from "./types.ts";
import { isUniqueViolation } from "./db/errors.ts";
import { entries } from "./db/schema.ts";
import { db } from "./db/index.ts";
import { eq } from "drizzle-orm";
import { withEntryLocks } from "./locks.ts";
import { Mutex } from "async-mutex";
import { deleteContent } from "./storage.ts";

const moveMutex = new Mutex();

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
    id: string,
    parentId: string | null
): Promise<void> {
    let currentId = parentId;

    while (currentId !== null) {
        if (currentId === id) {
            throw new Error("CYCLIC_DIRECTORY_STRUCTURE");
        }

        const [parent] = await db
            .select({
                parentId: entries.parentId,
                type: entries.type
            })
            .from(entries)
            .where(eq(entries.id, currentId))
            .limit(1);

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

export async function updateEntry(
    id: string,
    changes: EntryChanges
): Promise<EntryMetadata> {
    id = id.toLowerCase();

    return moveMutex.runExclusive(async () => {
        const [entry] = await db
            .select()
            .from(entries)
            .where(eq(entries.id, id))
            .limit(1);

        if (!entry) {
            throw new Error("ENTRY_NOT_FOUND");
        }

        const parentId = changes.parentId === undefined
            ? entry.parentId
            : changes.parentId?.toLowerCase() ?? null;

        return withEntryLocks(
            [id, entry.parentId, parentId],
            async () => {
                const [current] = await db
                    .select()
                    .from(entries)
                    .where(eq(entries.id, id))
                    .limit(1);

                if (!current) {
                    throw new Error("ENTRY_NOT_FOUND");
                }

                if (parentId !== current.parentId) {
                    await assertNoCycle(id, parentId);
                }

                try {
                    const [updated] = await db
                        .update(entries)
                        .set({
                            name: changes.name ?? current.name,
                            parentId
                        })
                        .where(eq(entries.id, id))
                        .returning();

                    return {
                        id: updated.id,
                        name: updated.name,
                        parentId: updated.parentId,
                        type: updated.type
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
            }
        );
    });
}

export async function deleteEntry(id: string): Promise<void> {
    while (true) {
        const [entry] = await db
            .select()
            .from(entries)
            .where(eq(entries.id, id))
            .limit(1);

        if (!entry) {
            throw new Error("ENTRY_NOT_FOUND");
        }

        const deleted = await withEntryLocks(
            [entry.id, entry.parentId],
            async () => {
                const [current] = await db
                    .select()
                    .from(entries)
                    .where(eq(entries.id, id))
                    .limit(1);

                if (!current) {
                    throw new Error("ENTRY_NOT_FOUND");
                }

                if (current.parentId !== entry.parentId) {
                    return false;
                }

                if (current.type === "directory") {
                    const [child] = await db
                        .select({ id: entries.id })
                        .from(entries)
                        .where(eq(entries.parentId, current.id))
                        .limit(1);

                    if (child) {
                        throw new Error("DIRECTORY_NOT_EMPTY");
                    }
                }

                await db
                    .delete(entries)
                    .where(eq(entries.id, current.id));

                if (current.type === "file") {
                    await deleteContent(current.id);
                }

                return true;
            }
        );

        if (deleted) {
            return;
        }
    }
}