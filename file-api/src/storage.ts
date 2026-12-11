import { randomUUID } from "node:crypto";
import { open, readFile, rename } from "node:fs/promises";
import { join } from "node:path";

import { config } from "./config.ts";
import { withArchiveDirectory } from "./storageCoordination.ts";

const storagePath = config.FILE_STORAGE_PATH;

export function getFilePath(id: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        throw new Error("INVALID_FILE_ID");
    }

    return join(storagePath, id);
}

export async function readContent(id: string): Promise<Buffer> {
    return readFile(getFilePath(id));
}

export async function publishStagedContent(tempPath: string): Promise<string> {
    const key = randomUUID();
    await rename(tempPath, getFilePath(key));
    const directory = await open(storagePath, "r");
    try {
        await directory.sync();
    } finally {
        await directory.close();
    }
    return key;
}

export function withStagedContent<T>(content: Buffer, operation: (path: string) => Promise<T>): Promise<T> {
    return withArchiveDirectory(AbortSignal.timeout(60_000), async (directory, signal) => {
        const path = join(directory, "content");
        const file = await open(path, "wx", 0o600);
        try {
            await file.writeFile(content, { signal });
            await file.sync();
        } finally {
            await file.close();
        }
        signal.throwIfAborted();
        return await operation(path);
    });
}
