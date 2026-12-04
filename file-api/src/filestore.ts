import { createHash, randomUUID } from "node:crypto";

import type { EntryMetadata, StoredFile } from "./types.ts";

const entries = new Map<string, EntryMetadata>();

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

export function getFile(id: string): StoredFile | undefined {
    const entry = entries.get(id);

    if (!entry || entry.type !== "file") {
        return undefined;
    }

    const stored = contents.get(id);

    if (!stored) {
        throw new Error("FILE_CONTENT_MISSING");
    }

    return {
        descriptor: {
            ...entry,
            type: "file",
            size: stored.content.length,
            etag: stored.etag,
            modifiedDate: stored.modifiedDate
        },
        content: stored.content
    };
}

export function createFile(
    name: string,
    parentId: string | null,
    content: Buffer,
    id: string = randomUUID()
): StoredFile {
    if (parentId !== null) {
        const parent = entries.get(parentId);

        if (!parent || parent.type !== "directory") {
            throw new Error("PARENT_NOT_FOUND");
        }
    }

    for (const entry of entries.values()) {
        if (entry.parentId === parentId && entry.name === name) {
            throw new Error("ENTRY_ALREADY_EXISTS");
        }
    }

    entries.set(id, {
        id,
        name,
        parentId,
        type: "file"
    });

    contents.set(id, {
        content,
        etag: createEtag(content),
        modifiedDate: new Date().toISOString()
    });

    return getFile(id)!;
}

export function updateFile(
    id: string,
    content: Buffer,
    expectedEtag: string
): StoredFile {
    const entry = entries.get(id);

    if (!entry || entry.type !== "file") {
        throw new Error("FILE_NOT_FOUND");
    }

    const current = contents.get(id);

    if (!current) {
        throw new Error("FILE_CONTENT_MISSING");
    }

    if (current.etag !== expectedEtag) {
        throw new Error("REVISION_CONFLICT");
    }

    contents.set(id, {
        content,
        etag: createEtag(content),
        modifiedDate: new Date().toISOString()
    });

    return getFile(id)!;
}