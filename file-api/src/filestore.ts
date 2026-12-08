import { createHash, randomUUID } from "node:crypto";

import type { StoredFile } from "./types.ts";
import { withEntryLock } from "./locks.ts";
import { db } from "./db/index.ts";
import { entries } from "./db/schema.ts";
import { eq } from "drizzle-orm";
import { createContent, deleteContent, readContent, updateContent } from "./storage.ts";
import { isUniqueViolation } from "./db/errors.ts";

const contents = new Map<string, {
    content: Buffer;
    etag: string;
    modifiedDate: string;
}>();

function createEtag(content: Buffer): string {
    return createHash("sha256")
        .update(content)
        .digest("hex");
}

export function getFile(id: string): Promise<StoredFile | undefined> {
    return withEntryLock(id, async () => {
        const [entry] = await db
            .select()
            .from(entries)
            .where(eq(entries.id, id))
            .limit(1);
        
            if (!entry || entry.type !== "file") {
                return undefined;
            }

            const stored = await readContent(id);
            
            return {
                descriptor: {
                    id: entry.id,
                    name: entry.name,
                    parentId: entry.parentId,
                    type: "file",
                    size: stored.length,
                    etag: createEtag(stored),
                    modifiedDate: entry.modifiedDate.toISOString()
                },
                content: stored
            };
    })


}

export async function createFile(
    name: string,
    parentId: string | null,
    content: Buffer
): Promise<StoredFile> {
    const id = randomUUID();

    return withEntryLock(parentId, async () => {
        if (parentId !== null) {
            const [parent] = await db
                .select()
                .from(entries)
                .where(eq(entries.id, parentId))
                .limit(1);

            if (!parent || parent.type !== "directory") {
                throw new Error("PARENT_NOT_FOUND");
            }
        }

        const etag = createEtag(content);

        await createContent(id, content);

        try {
            const [entry] = await db
                .insert(entries)
                .values({
                    id,
                    name,
                    parentId,
                    type: "file"
                })
                .returning();

            return {
                descriptor: {
                    id: entry.id,
                    name: entry.name,
                    parentId: entry.parentId,
                    type: "file",
                    size: content.length,
                    etag,
                    modifiedDate: entry.modifiedDate.toISOString()
                },
                content
            };
        } catch (error) {
            await deleteContent(id);

            if (
                isUniqueViolation(error, "entries_parent_name_unique")
            ) {
                throw new Error("ENTRY_ALREADY_EXISTS");
            }
            throw error;
        }
    });
}

export async function updateFile(
    id: string,
    content: Buffer,
    expectedEtag: string,
    verifyWritePermission?: () => Promise<void>
): Promise<StoredFile> {
    return withEntryLock(id, async () => {
        const [entry] = await db
            .select()
            .from(entries)
            .where(eq(entries.id, id))
            .limit(1);

        if (!entry || entry.type !== "file") {
            throw new Error("FILE_NOT_FOUND");
        }

        if (entry.name.toLowerCase().endsWith(".block") && !verifyWritePermission) {
            throw new Error("GENERATION_REQUIRED");
        }

        const currentContent = await readContent(entry.id);
        const currentEtag = createEtag(currentContent);

        // New rooms load their file under this same lock. A previously
        // authorized PUT must finish before the next room can read its base.
        await verifyWritePermission?.();

        if (currentEtag !== expectedEtag) {
            throw new Error("REVISION_CONFLICT");
        }

        const etag = createEtag(content);

        await updateContent(entry.id, content);

        const [updated] = await db
            .update(entries)
            .set({
                modifiedDate: new Date()
            })
            .where(eq(entries.id, entry.id))
            .returning();

        return {
            descriptor: {
                id: updated.id,
                name: updated.name,
                parentId: updated.parentId,
                type: "file",
                size: content.length,
                etag,
                modifiedDate: updated.modifiedDate.toISOString()
            },
            content
        };
    });
}
