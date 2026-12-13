import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError } from "./archiveSnapshot.ts";
import { empty, MetadataError, resolve, type ExplicitMetadata } from "./metadataModel.ts";
import { fieldsFor } from "./metadataStore.ts";

const invalid = () => new ArchiveError(400, "INVALID_BACKUP_ARCHIVE");

// Frame one object at a time. JSON.parse still validates the entire object,
// including nested arrays, escaping and number syntax.
export async function* entryObjects(path: string, signal: AbortSignal) {
    let state: "start" | "first" | "next" | "separator" | "end" = "start";
    let depth = 0, quoted = false, escaped = false;
    let parts: Buffer[] = [];
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for await (const chunk of createReadStream(path, { signal })) {
        const bytes = chunk as Buffer;
        let start = 0;
        for (let i = 0; i < bytes.length; i++) {
            const c = bytes[i];
            if (depth === 0) {
                if (c === 32 || c === 9 || c === 10 || c === 13) continue;
                if (state === "start" && c === 91) state = "first";
                else if ((state === "first" || state === "separator") && c === 93) state = "end";
                else if (state === "separator" && c === 44) state = "next";
                else if ((state === "first" || state === "next") && c === 123) {
                    start = i;
                    depth = 1;
                } else throw invalid();
            } else if (quoted) {
                if (escaped) escaped = false;
                else if (c === 92) escaped = true;
                else if (c === 34) quoted = false;
            } else if (c === 34) quoted = true;
            else if (c === 123) depth++;
            else if (c === 125 && --depth === 0) {
                parts.push(bytes.subarray(start, i + 1));
                let record;
                try {
                    record = JSON.parse(decoder.decode(Buffer.concat(parts)));
                } catch {
                    throw invalid();
                }
                parts = [];
                state = "separator";
                yield record;
            }
        }
        if (depth) parts.push(bytes.subarray(start));
    }
    if (depth || state !== "end") throw invalid();
}

export async function stageMetadata(path: string, data: ExplicitMetadata) {
    const { title, description, tags, metadata } = data;
    if (title === null && description === null && !tags.length && !Object.keys(metadata).length) return;
    await writeFile(path, JSON.stringify({ title, description, tags, metadata }), { flag: "wx", mode: 0o600 });
    return path;
}

export async function loadMetadata(path: string | undefined, signal: AbortSignal): Promise<ExplicitMetadata> {
    return path ? JSON.parse(await readFile(path, { signal, encoding: "utf8" })) : empty;
}

export function validateArchiveMetadata(type: string, input: ExplicitMetadata) {
    try {
        const { title, description, tags, metadata } = resolve(fieldsFor(type), empty, input);
        if (!isDeepStrictEqual(input, { title, description, tags, metadata })) throw invalid();
        return { title, description, tags, metadata };
    } catch (error) {
        if (error instanceof MetadataError) throw invalid();
        throw error;
    }
}
