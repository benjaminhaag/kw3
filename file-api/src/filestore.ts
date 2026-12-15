import { initializeMetadata } from "./metadataStore.ts";
import { createHash, randomUUID } from "node:crypto";

import type { StoredFile } from "./types.ts";
import { withEntryLock } from "./locks.ts";
import { db } from "./db/index.ts";
import { entries } from "./db/schema.ts";
import { eq } from "drizzle-orm";
import { publishStagedContent, readContent, withStagedContent } from "./storage.ts";
import { assertWritable, coordinated } from "./writeLocks.ts";
import { captureMembership, recordChange } from "./changeJournal.ts";
import { protectPublishedBlobs } from "./storageCoordination.ts";
import { isUniqueViolation } from "./db/errors.ts";
import { getEffectiveFileType, getFileType, type FileTypeId } from "./filetyperegistry.ts";

function createEtag(content: Buffer, epoch: string | null = null): string {
    const hash = createHash("sha256")
        .update(content)
        .digest("hex");
    return epoch === null ? hash : epoch.replaceAll("-", "") + hash.slice(0, 32);
}

export function getFile(id: string): Promise<StoredFile | undefined> {
    return withEntryLock(id, () => db.transaction(async tx => {
        await protectPublishedBlobs(tx);
        const [entry] = await tx
            .select()
            .from(entries)
            .where(eq(entries.id, id))
            .limit(1);
        
            if (!entry || entry.type === "directory") {
                return undefined;
            }

            const stored = await readContent(entry.storageKey ?? entry.id);
            
            return {
                descriptor: {
                    id: entry.id,
                    name: entry.name,
                    title: entry.title,
                    parentId: entry.parentId,
                    type: entry.type,
                    size: stored.length,
                    restoreEpoch: entry.restoreEpoch ?? "none",
                    etag: createEtag(stored, entry.restoreEpoch),
                    modifiedDate: entry.modifiedDate.toISOString()
                },
                content: stored,
                restoreEpoch: entry.restoreEpoch
            };
    }, { isolationLevel: "read committed" }));
}

export async function getFileRestoreEpoch(id: string) {
    const [file] = await db.select({ type: entries.type, epoch: entries.restoreEpoch })
        .from(entries).where(eq(entries.id, id));
    return file && file.type !== "directory" ? file.epoch : undefined;
}

export async function createFile(
    type: FileTypeId,
    name: string,
    parentId: string | null,
    content: Buffer
): Promise<StoredFile> {
    if (!getFileType(type)?.template) throw new Error("INVALID_FILE_TYPE");
    const id = randomUUID();

    return withStagedContent(content, path => coordinated("structure", async tx => {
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

        const etag = createEtag(content);

        await assertWritable(tx, [parentId]);
        const storageKey = await publishStagedContent(path);

        try {
            const [entry] = await tx
                .insert(entries)
                .values({
                    id,
                    name,
                    parentId,
                    storageKey,
                    type
                })
                .returning();

            await initializeMetadata(tx, entry.id, type);
            await recordChange(tx, [], await captureMembership(tx, entry.id));
            return {
                descriptor: {
                    id: entry.id,
                    name: entry.name,
                    title: entry.title,
                    parentId: entry.parentId,
                    type,
                    size: content.length,
                    etag,
                    modifiedDate: entry.modifiedDate.toISOString()
                },
                content
            };
        } catch (error) {

            if (
                isUniqueViolation(error, "entries_parent_name_unique")
            ) {
                throw new Error("ENTRY_ALREADY_EXISTS");
            }
            throw error;
        }
    }, true));
}

export async function updateFile(
    id: string,
    content: Buffer,
    expectedEtag: string,
    verifyWritePermission?: (restoreEpoch: string | null) => Promise<void>
): Promise<StoredFile> {
    return withStagedContent(content, path => withEntryLock(id, () => coordinated("content", async tx => {
        const [entry] = await tx
            .select()
            .from(entries)
            .where(eq(entries.id, id))
            .limit(1).for("update");

        if (!entry || entry.type === "directory") {
            throw new Error("FILE_NOT_FOUND");
        }

        if (getEffectiveFileType(entry.type).collaborative && !verifyWritePermission) {
            throw new Error("GENERATION_REQUIRED");
        }

        const currentContent = await readContent(entry.storageKey ?? entry.id);
        const currentEtag = createEtag(currentContent, entry.restoreEpoch);
        if (entry.restoreEpoch && currentEtag.slice(0, 32) !== expectedEtag.slice(0, 32)) {
            throw new Error("DOCUMENT_RESTORED");
        }

        // New rooms load their file under this same lock. A previously
        // authorized PUT must finish before the next room can read its base.
        await verifyWritePermission?.(entry.restoreEpoch);
        await assertWritable(tx, [id]);

        if (currentEtag !== expectedEtag) {
            throw new Error("REVISION_CONFLICT");
        }

        const etag = createEtag(content, entry.restoreEpoch);
        const membership = await captureMembership(tx, id);

        const storageKey = await publishStagedContent(path);

        const [updated] = await tx
            .update(entries)
            .set({
                modifiedDate: new Date(),
                storageKey
            })
            .where(eq(entries.id, entry.id))
            .returning();

        await recordChange(tx, membership, membership);
        return {
            descriptor: {
                id: updated.id,
                name: updated.name,
                title: updated.title,
                parentId: updated.parentId,
                type: entry.type,
                size: content.length,
                restoreEpoch: entry.restoreEpoch ?? "none",
                etag,
                modifiedDate: updated.modifiedDate.toISOString()
            },
            content
        };
    }, true)));
}
