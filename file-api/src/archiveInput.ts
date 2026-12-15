import { createWriteStream } from "node:fs";
import { open as openFile } from "node:fs/promises";
import { join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { open, type Entry, type ZipFile } from "yauzl";
import { ArchiveError, MAX_ARCHIVE_BYTES, MAX_ARCHIVE_ENTRIES, MAX_FILE_BYTES, zipName } from "./archiveSnapshot.ts";
import { withArchiveDirectory } from "./storageCoordination.ts";

type Member = { directory: boolean; stagedPath: string; size: number };

function openZip(path: string): Promise<ZipFile> {
    return new Promise((resolve, reject) => {
        open(path, { lazyEntries: true, autoClose: false, strictFileNames: true }, (error, zip) => {
            if (error || !zip) reject(new ArchiveError(400, "INVALID_ZIP"));
            else resolve(zip);
        });
    });
}

function nextEntry(zip: ZipFile): Promise<Entry | undefined> {
    return new Promise((resolve, reject) => {
        function settle(error?: Error, entry?: Entry) {
            zip.removeListener("entry", onEntry);
            zip.removeListener("end", onEnd);
            zip.removeListener("error", settle);
            if (error) reject(new ArchiveError(400, "INVALID_ZIP"));
            else resolve(entry);
        }
        const onEntry = (entry: Entry) => settle(undefined, entry);
        const onEnd = () => settle();
        zip.once("entry", onEntry);
        zip.once("end", onEnd);
        zip.once("error", settle);
        zip.readEntry();
    });
}

function memberStream(zip: ZipFile, entry: Entry): Promise<Readable> {
    return new Promise((resolve, reject) => {
        zip.openReadStream(entry, (error, stream) => {
            if (error || !stream) reject(new ArchiveError(400, "INVALID_ZIP"));
            else resolve(stream);
        });
    });
}

export async function withZipMembers<T>(
    request: Readable, abortSignal: AbortSignal,
    operation: (members: Map<string, Member>, signal: AbortSignal) => Promise<T>,
    maxMembers = 2 * MAX_ARCHIVE_ENTRIES + 4
): Promise<T> {
    return withArchiveDirectory(abortSignal, async (directory, signal) => {
        let compressed = 0;
        const input = join(directory, "input.zip");
        const limiter = new Transform({
            transform(chunk: Buffer, _encoding, callback) {
                compressed += chunk.length;
                callback(compressed > MAX_ARCHIVE_BYTES
                    ? new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED") : null, chunk);
            }
        });
        // Avoid pipeline destroying the HTTP request before an HTTP error can be sent.
        request.pipe(limiter);
        try {
            await pipeline(limiter, createWriteStream(input, { flags: "wx", mode: 0o600 }), { signal });
        } finally {
            request.unpipe(limiter);
        }
        const zip = await openZip(input);
        try {
            if (zip.entryCount > maxMembers) throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
            let total = 0;
            const members = new Map<string, Member>();
            const normalized = new Set<string>();
            for (let entry = await nextEntry(zip); entry; entry = await nextEntry(zip)) {
                signal.throwIfAborted();
                const directoryEntry = entry.fileName.endsWith("/");
                const path = directoryEntry ? entry.fileName.slice(0, -1) : entry.fileName;
                const parts = path.split("/");
                const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
                if (parts.length > 128 || (mode !== 0 && mode !== (directoryEntry ? 0o040000 : 0o100000)) ||
                    (entry.generalPurposeBitFlag & 1) !== 0 || ![0, 8].includes(entry.compressionMethod)) {
                    throw new ArchiveError(400, "INVALID_ZIP_ENTRY");
                }
                parts.forEach(zipName);
                const key = path.toUpperCase().normalize("NFC");
                if (normalized.has(key)) throw new ArchiveError(400, "DUPLICATE_ZIP_ENTRY");
                normalized.add(key);
                total += entry.uncompressedSize;
                if (total > MAX_ARCHIVE_BYTES || (path !== "entries.json" && path !== "users.json" && entry.uncompressedSize > MAX_FILE_BYTES) ||
                    (directoryEntry && entry.uncompressedSize !== 0)) {
                    throw new ArchiveError(413, "ARCHIVE_LIMIT_EXCEEDED");
                }
                const stagedPath = join(directory, String(members.size));
                let size = 0;
                let crc = 0;
                const verify = new Transform({
                    transform(chunk: Buffer, _encoding, callback) {
                        size += chunk.length;
                        if (size > entry!.uncompressedSize) {
                            callback(new ArchiveError(400, "INVALID_ZIP_SIZE"));
                            return;
                        }
                        crc = crc32(chunk, crc);
                        callback(null, chunk);
                    }
                });
                try {
                    await pipeline(await memberStream(zip, entry), verify,
                        createWriteStream(stagedPath, { flags: "wx", mode: 0o600 }), { signal });
                } catch (error) {
                    if (signal.aborted || error instanceof ArchiveError ||
                        (error instanceof Error && "code" in error && ["ENOSPC", "EIO", "EROFS"].includes(String(error.code)))) {
                        throw error;
                    }
                    throw new ArchiveError(400, "INVALID_ZIP");
                }
                if (size !== entry.uncompressedSize || crc !== entry.crc32) {
                    throw new ArchiveError(400, "INVALID_ZIP_CHECKSUM");
                }
                if (!directoryEntry) {
                    const file = await openFile(stagedPath, "r");
                    try {
                        await file.sync();
                    } finally {
                        await file.close();
                    }
                }
                members.set(path, { directory: directoryEntry, stagedPath, size });
            }
            return await operation(members, signal);
        } finally {
            zip.close();
        }
    });
}
