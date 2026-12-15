import { searchRoutes } from "./search.ts";
import { directoryRoutes } from "./users.ts";
import { getMetadata, patchMetadata, rootMetadata } from "./metadataStore.ts";
import { healthReporter, probeDatabase, probeStorage } from "./serviceHealth.ts";
import { httpStatusFor, runProbe } from "./health.ts";
import { MetadataError } from "./metadataModel.ts";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import { createFile, getFile, getFileRestoreEpoch, updateFile } from "./filestore.ts";
import { requireAuth } from "./middleware/auth.ts";
import { loadTemplate } from "./templates.ts";
import { createDirectory, listDirectory } from "./dirstore.ts";
import type { EntryDescriptor, EntryMetadata } from "./types.ts";
import { copyEntry, deleteEntry, getEntry, updateEntry } from "./entrystore.ts";
import { getFileType, getPublicFileTypes } from "./filetyperegistry.ts";
import { exportFile, FileExportError } from "./fileexport.ts";
import { db } from "./db/index.ts";
import { sql } from "drizzle-orm";
import { config } from "./config.ts";
import { acquireLock, lockStatus, releaseLock, renewLock, WriteLocked } from "./writeLocks.ts";
import { hasDatabaseCode } from "./db/errors.ts";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { ARCHIVE_TIMEOUT, ArchiveError, buildSnapshot, ROOT_ID } from "./archiveSnapshot.ts";
import { restoreZip } from "./archiveRestore.ts";
import { collectUnusedStorage, withArchiveDirectory } from "./storageCoordination.ts";

const BLOCK_EDITOR_BACKEND_URL = config.BLOCK_EDITOR_BACKEND_URL.replace(/\/+$/, '');

const app = express();
const port = Number(process.env.FILE_API_PORT ?? 3000);

function isValidUuid(id: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function toInternalParentId(id: string): string | null {
    return id === ROOT_ID ? null : id.toLowerCase();
}

function toApiEntry<T extends EntryMetadata>(entry: T) {
    return {
        ...entry,
        parentId: entry.parentId ?? ROOT_ID
    };
}

app.use(cors({
    exposedHeaders: [
        "ETag",
        "Last-Modified",
        "X-File-Descriptor",
        "X-Document-Restore-Epoch",
        "Retry-After"
    ]
}));

app.use((req, res, next) => {
    const start = performance.now();

    res.on("finish", () => {
        const duration = (performance.now() - start).toFixed(2);

        console.log(
            `${req.method} ${req.originalUrl} ${res.statusCode} ${duration}ms`
        );
    });

    next();
});

// Minimal readiness: database and storage, bounded. Public, no details.
app.get('/health', async (_req, res) => {
    const [database, storage] = await Promise.all([runProbe(probeDatabase), runProbe(probeStorage)]);
    const healthy = database === 'healthy' && storage === 'healthy';
    res.status(healthy ? 200 : 503).set('Cache-Control', 'no-store')
        .json({ status: healthy ? 'healthy' : 'unhealthy' });
});

app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
});

app.use(requireAuth);

// Detailed health: authenticated with the existing OIDC validation.
app.get('/health/details', async (_req, res) => {
    const details = await healthReporter.details();
    res.status(httpStatusFor(details.status)).json(details);
});
app.use(express.json({ limit: "50mb" }));
directoryRoutes(app);
searchRoutes(app);

app.post("/write-locks", async (req, res) => {
    const { entryId, reason, seconds } = req.body ?? {};
    if (typeof entryId !== "string" || !isValidUuid(entryId) ||
        reason !== "backup" || !Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
        res.sendStatus(400);
        return;
    }
    try {
        const lease = await acquireLock(toInternalParentId(entryId), res.locals.user.id, reason, seconds);
        res.status(201).json(lease);
    } catch (error) {
        if (error instanceof Error && error.message === "ENTRY_NOT_FOUND") {
            res.sendStatus(404);
            return;
        }
        throw error;
    }
});

app.get("/write-locks/:id", async (req, res) => {
    if (!isValidUuid(req.params.id)) {
        res.sendStatus(400);
        return;
    }
    const lease = await lockStatus(req.params.id, res.locals.user.id);
    if (lease) res.json(lease);
    else res.sendStatus(404);
});

app.patch("/write-locks/:id", async (req, res) => {
    const { seconds } = req.body ?? {};
    if (!isValidUuid(req.params.id) || !Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
        res.sendStatus(400);
        return;
    }
    const lease = await renewLock(req.params.id, res.locals.user.id, seconds);
    if (lease) res.json(lease);
    else res.sendStatus(404);
});

app.delete("/write-locks/:id", async (req, res) => {
    if (!isValidUuid(req.params.id)) {
        res.sendStatus(400);
        return;
    }
    const released = await releaseLock(req.params.id, res.locals.user.id);
    res.sendStatus(released ? 204 : 404);
});

app.get("/file-types", (_req, res) => {
    res.json(getPublicFileTypes());
});

let activeArchives = 0;
app.get("/files/:id/backup", async (req, res) => {
    const id = typeof req.params.id === "string" ? req.params.id.toLowerCase() : "";
    const since = req.query.since;
    if (!isValidUuid(id) || (since !== undefined && typeof since !== "string")) {
        res.sendStatus(400);
        return;
    }
    if (activeArchives >= 2) {
        res.status(503).json({ code: "ARCHIVE_CAPACITY" });
        return;
    }
    activeArchives++;
    const disconnect = new AbortController();
    const close = () => disconnect.abort();
    res.once("close", close);
    try {
        const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(ARCHIVE_TIMEOUT)]);
        await withArchiveDirectory(signal, async (directory, activeSignal) => {
            const zip = await buildSnapshot(id, directory, activeSignal, since);
            const stream = zip.outputStream as Readable;
            zip.on("error", error => stream.destroy(error));
            res.setHeader("Content-Type", "application/zip");
            res.attachment(`backup-${id}.zip`);
            const output = pipeline(stream, res, { signal: activeSignal });
            zip.end();
            await output;
        });
    } finally {
        activeArchives--;
        res.off("close", close);
    }
});

app.post("/files/:id/restore", async (req, res) => {
    const id = typeof req.params.id === "string" ? req.params.id.toLowerCase() : "";
    if (!isValidUuid(id)) {
        res.sendStatus(400);
        return;
    }
    if (!req.is("application/zip")) {
        res.sendStatus(415);
        return;
    }
    if (activeArchives >= 2) {
        res.status(503).json({ code: "ARCHIVE_CAPACITY" });
        return;
    }
    activeArchives++;
    const disconnect = new AbortController();
    const close = () => disconnect.abort();
    res.once("close", close);
    try {
        const signal = AbortSignal.any([disconnect.signal, AbortSignal.timeout(ARCHIVE_TIMEOUT)]);
        const result = await restoreZip(req, id, req.get("X-Confirm-Full-Restore") === "true", signal);
        if (result.applied) {
            try {
                const notified = await fetch(`${BLOCK_EDITOR_BACKEND_URL}/rooms/check-restored`, {
                    method: "POST",
                    headers: { Authorization: req.get("Authorization")! },
                    redirect: "error",
                    signal: AbortSignal.timeout(3000)
                });
                if (!notified.ok) console.warn("Room restore check HTTP status", notified.status);
                await notified.body?.cancel();
            } catch {
                console.warn("Room restore check unavailable");
            }
        }
        res.json(result);
    } finally {
        activeArchives--;
        res.off("close", close);
    }
});

app.get("/files/:id/metadata", async (req, res) => {
    const id = req.params.id.toLowerCase();
    if (!isValidUuid(id)) throw new MetadataError(400, "INVALID_ENTRY_ID");
    const result = id === ROOT_ID ? rootMetadata(id) : await getMetadata(id);
    res.set("ETag", result.etag).json(result.data);
});

app.patch("/files/:id/metadata", async (req, res) => {
    const id = req.params.id.toLowerCase();
    if (!isValidUuid(id)) throw new MetadataError(400, "INVALID_ENTRY_ID");
    if (id === ROOT_ID) throw new MetadataError(403, "ROOT_READ_ONLY");
    if (!req.is("application/json")) throw new MetadataError(415, "UNSUPPORTED_MEDIA_TYPE");
    const match = req.get("If-Match");
    if (match === undefined) throw new MetadataError(428, "IF_MATCH_REQUIRED");
    if (!/^"[a-f0-9]{64}"$/.test(match)) throw new MetadataError(400, "INVALID_IF_MATCH");
    const result = await patchMetadata(id, match, req.body);
    res.set("ETag", result.etag).json(result.data);
});

app.get("/files/:id", async (req, res) => {
    const { id } = req.params;

    if (!isValidUuid(id)) {
        res.sendStatus(400);
        return;
    }

    if (id === ROOT_ID) {
        res.json({
            id: ROOT_ID,
            name: "",
            title: null,
            parentId: null,
            type: "directory",
            modifiedDate: null
        });

        return;
    }

    const entry = await getEntry(id);

    if (!entry) {
        res.sendStatus(404);
        return;
    }

    res.json(toApiEntry(entry));
});

app.get("/files/:id/restore-epoch", async (req, res) => {
    if (!isValidUuid(req.params.id)) {
        res.sendStatus(400);
        return;
    }
    const epoch = await getFileRestoreEpoch(req.params.id);
    if (epoch === undefined) {
        res.sendStatus(404);
        return;
    }
    res.json({ epoch: epoch ?? "none" });
});

app.get("/files/:id/content", async (req, res) => {

    if (!isValidUuid(req.params.id)) {
        res.sendStatus(400);
        return;
    }

    const file = await getFile(req.params.id);

    if (!file) {
        res.sendStatus(404);
        return;
    }

    // Keep unbounded metadata out of HTTP headers.
    const { title: _title, ...header } = toApiEntry(file.descriptor);
    res.type("application/octet-stream");

    res.set({
        "ETag": `"${file.descriptor.etag}"`,
        "X-Document-Restore-Epoch": file.restoreEpoch ?? "none",
        "Last-Modified": new Date(
            file.descriptor.modifiedDate
        ).toUTCString(),
        "X-File-Descriptor": encodeURIComponent(
            JSON.stringify({ ...header, restoreEpoch: file.restoreEpoch ?? "none" })
        )
    });

    res.send(file.content);
});

app.get("/files/:id/export/:format", async (req, res) => {
    const { id, format } = req.params;
    const theme = req.query.theme ?? "light";

    if (!isValidUuid(id)) {
        res.sendStatus(400);
        return;
    }

    if (theme !== "light" && theme !== "dark") {
        res.sendStatus(400);
        return;
    }

    const file = await getFile(id);

    if (!file) {
        res.sendStatus(404);
        return;
    }

    try {
        const result = await exportFile(
            file.descriptor.type,
            file.content,
            format,
            theme
        );

        res.set({
            "Content-Type": result.contentType,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"
        });

        res.send(result.content);
    } catch (error) {
        if (error instanceof FileExportError) {
            res.status(error.status).json({
                error: error.message
            });
            return;
        }

        throw error;
    }
});

app.put(
    "/files/:id/content",
    express.raw({
        type: "application/octet-stream",
        limit: "50mb"
    }),
    async (req, res) => {
        
        if (!isValidUuid(req.params.id)) {
            res.sendStatus(400);
            return;
        }

        const ifMatch = req.get("If-Match");

        if (!ifMatch) {
            res.sendStatus(428);
            return;
        }

        if (
            !Buffer.isBuffer(req.body) ||
            !/^"[a-f0-9]{64}"$/.test(ifMatch)
        ) {
            res.sendStatus(400);
            return;
        }

        const expectedEtag = ifMatch.slice(1, -1);
        const generation = req.get("X-Document-Generation");
        if (generation !== undefined && !isValidUuid(generation)) {
            res.sendStatus(400);
            return;
        }

        async function verifyGeneration(restoreEpoch: string | null): Promise<void> {
            const response = await fetch(
                `${BLOCK_EDITOR_BACKEND_URL}/rooms/${req.params.id}/write-permission`,
                {
                    headers: {
                        Authorization: req.get("Authorization")!,
                        "X-Document-Generation": generation!,
                        "X-Document-Restore-Epoch": restoreEpoch ?? "none"
                    },
                    redirect: "error",
                    signal: AbortSignal.timeout(5000)
                }
            );

            await response.body?.cancel();

            if (response.status === 409) {
                throw new Error("GENERATION_CHANGED");
            }
            if (response.status === 412) {
                throw new Error("DOCUMENT_RESTORED");
            }

            if (response.status !== 204) {
                throw new Error("ROOM_UNAVAILABLE");
            }
        }
        
        try {
            const updated = await updateFile(
                req.params.id,
                req.body,
                expectedEtag,
                generation === undefined ? undefined : verifyGeneration
            );

            res.set({
                "ETag": `"${updated.descriptor.etag}"`,
                "X-Document-Restore-Epoch": updated.descriptor.restoreEpoch ?? "none",
                "Last-Modified": new Date(
                    updated.descriptor.modifiedDate
                ).toUTCString()
            });
            res.json(toApiEntry(updated.descriptor));
        } catch (error) {
            if (error instanceof Error) {
                switch (error.message) {
                    case "GENERATION_CHANGED":
                        res.sendStatus(409);
                        return;
                    case "GENERATION_REQUIRED":
                        res.sendStatus(428);
                        return;
                    case "ROOM_UNAVAILABLE":
                        res.sendStatus(503);
                        return;
                    case "FILE_NOT_FOUND":
                        res.sendStatus(404);
                        return;

                    case "DOCUMENT_RESTORED":
                        res.status(412).json({ code: "DOCUMENT_RESTORED" });
                        return;

                    case "REVISION_CONFLICT":
                        const current = await getFile(req.params.id);

                        res.status(412).json({
                            descriptor: current
                                ? toApiEntry(current.descriptor)
                                : undefined
                        });
                        return;
                }
            }

            throw error;
        }
    }
);

app.post("/files", async (req, res) => {
    const { name, parentId, type } = req.body ?? {};

    if (
        typeof name !== "string" ||
        name.trim().length === 0 ||
        typeof parentId !== "string" ||
        !isValidUuid(parentId) ||
        (type !== "directory" && !getFileType(type)?.template) ||
        Object.hasOwn(req.body, "template") || Object.hasOwn(req.body, "fileType")
    ) {
        res.sendStatus(400);
        return;
    }

    const internalParentId = toInternalParentId(parentId);

    try {
        let descriptor: EntryDescriptor;

        if (type === "directory") {
            descriptor = await createDirectory(
                name,
                internalParentId
            );
        } else {
            const content = await loadTemplate(type);

            const file = await createFile(
                type,
                name,
                internalParentId,
                content
            );

            descriptor = file.descriptor;
        }

        res
            .location(`/files/${descriptor.id}`)
            .status(201)
            .json(toApiEntry(descriptor));
    } catch (error) {
        if (error instanceof Error) {
            switch (error.message) {
                case "TEMPLATE_NOT_FOUND":
                    res.sendStatus(400);
                    return;

                case "PARENT_NOT_FOUND":
                    res.sendStatus(404);
                    return;

                case "ENTRY_ALREADY_EXISTS":
                    res.sendStatus(409);
                    return;
            }
        }

        throw error;
    }
});

app.get("/files/:id/children", async (req, res) => {
    if (!isValidUuid(req.params.id)) {
        res.sendStatus(400);
        return;
    }

    try {
        const children = await listDirectory(
            toInternalParentId(req.params.id)
        );

        res.json(children.map(toApiEntry));
    } catch (error) {
        if (
            error instanceof Error &&
            error.message === "DIRECTORY_NOT_FOUND"
        ) {
            res.sendStatus(404);
            return;
        }

        throw error;
    }
});


app.patch("/files/:id", async (req, res) => {
    const { id } = req.params;
    const { name, parentId } = req.body ?? {};
    if (["type", "fileType", "template"].some(key => Object.hasOwn(req.body ?? {}, key))) {
        res.sendStatus(400);
        return;
    }

    if (!isValidUuid(id) || id === ROOT_ID) {
        res.sendStatus(400);
        return;
    }

    const hasName = name !== undefined;
    const hasParentId = parentId !== undefined;

    if (
        (!hasName && !hasParentId) ||
        (
            hasName &&
            (
                typeof name !== "string" ||
                name.trim().length === 0
            )
        ) ||
        (
            hasParentId &&
            (
                typeof parentId !== "string" ||
                !isValidUuid(parentId)
            )
        )
    ) {
        res.sendStatus(400);
        return;
    }

    try {
        const entry = await updateEntry(id, {
            name: hasName ? name : undefined,
            parentId: hasParentId
                ? toInternalParentId(parentId)
                : undefined
        });

        res.json(toApiEntry(entry));
    } catch (error) {
        if (error instanceof Error) {
            switch (error.message) {
                case "ENTRY_NOT_FOUND":
                case "PARENT_NOT_FOUND":
                    res.sendStatus(404);
                    return;

                case "ENTRY_ALREADY_EXISTS":
                case "CYCLIC_DIRECTORY_STRUCTURE":
                    res.sendStatus(409);
                    return;
            }
        }

        throw error;
    }
});


app.post("/files/:id/copy", async (req, res) => {
    const { id } = req.params;
    const { parentId, name } = req.body ?? {};
    if (["type", "fileType", "template"].some(key => Object.hasOwn(req.body ?? {}, key))) {
        res.sendStatus(400);
        return;
    }
    if (!isValidUuid(id) || id === ROOT_ID || typeof parentId !== "string" || !isValidUuid(parentId) ||
        (name !== undefined && (typeof name !== "string" || !name.trim()))) {
        res.sendStatus(400);
        return;
    }
    try {
        res.status(201).json(toApiEntry(await copyEntry(id, toInternalParentId(parentId), name)));
    } catch (error) {
        if (error instanceof Error) {
            if (error.message === "ENTRY_NOT_FOUND" || error.message === "PARENT_NOT_FOUND") {
                res.sendStatus(404);
                return;
            }
            if (error.message === "ENTRY_ALREADY_EXISTS") {
                res.sendStatus(409);
                return;
            }
        }
        throw error;
    }
});

app.delete("/files/:id", async (req, res) => {
    const { id } = req.params;

    if (!isValidUuid(id) || id === ROOT_ID) {
        res.sendStatus(400);
        return;
    }

    try {
        await deleteEntry(id, req.query.recursive === "true");

        res.sendStatus(204);
    } catch (error) {
        if (error instanceof Error) {
            switch (error.message) {
                case "ENTRY_NOT_FOUND":
                    res.sendStatus(404);
                    return;

                case "DIRECTORY_NOT_EMPTY":
                    res.sendStatus(409);
                    return;
            }
        }

        throw error;
    }
});

const errorHandler: ErrorRequestHandler = (
    error,
    _req,
    res,
    next
) => {
    if (res.headersSent) {
        next(error);
        return;
    }

    if (error instanceof MetadataError) {
        res.status(error.status).json({ code: error.message, field: error.field });
        return;
    }
    if (error instanceof WriteLocked) {
        res.setHeader("Cache-Control", "no-store");
        res.status(423).json({ code: "WRITE_LOCKED", reason: error.reason });
        return;
    }
    if (error instanceof ArchiveError) {
        res.status(error.status).json({ code: error.message });
        return;
    }
    if (hasDatabaseCode(error, "55P03")) {
        res.status(503).json({ code: "WRITE_COORDINATION_TIMEOUT" });
        return;
    }

    if (_req.path.startsWith("/users/") || _req.path.startsWith("/search")) console.error("Invalid API request");
    else console.error(error);

    res.sendStatus(
        error.status === 400 ? 400 :
        error.status === 413 ? 413 :
        500
    );
};

app.use(errorHandler);

const durability = await db.execute<{ fsync: string }>(sql`SELECT current_setting('fsync') AS fsync`);
if (durability.rows[0].fsync !== "on") throw new Error("File API requires PostgreSQL fsync");
const listener = app.listen(port, "0.0.0.0", () => {
    const address = listener.address();
    console.log(`File API listening on port ${address && typeof address === "object" ? address.port : port}`);
});

setInterval(() => {
    void collectUnusedStorage().catch(error => console.error("Storage cleanup failed", error));
}, 10 * 60_000).unref();
