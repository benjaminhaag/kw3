import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";

const storagePath = process.env.FILE_STORAGE_PATH;

if (!storagePath) {
    throw new Error("FILE_STORAGE_PATH is required");
}

function getFilePath(id: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        throw new Error("INVALID_FILE_ID");
    }

    return join(storagePath!, id);
}

export async function readContent(id: string): Promise<Buffer> {
    return readFile(getFilePath(id));
}

export async function createContent(
    id: string,
    content: Buffer
): Promise<void> {
    await writeFile(getFilePath(id), content, {
        flag: "wx"
    });
}

export async function deleteContent(
    id: string
): Promise<void> {
    await unlink(getFilePath(id));
}

export async function updateContent(
    id: string,
    content: Buffer
): Promise<void> {
    const path = getFilePath(id);
    const tempPath = `${path}.${randomUUID()}.tmp`;

    try {
        await writeFile(tempPath, content, { flag: "wx" });
        await rename(tempPath, path);
    } finally {
        await unlink(tempPath).catch(() => {});
    }
}