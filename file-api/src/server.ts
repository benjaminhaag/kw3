import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import { createFile, getFile, updateFile } from "./filestore.ts";
import { requireAuth } from "./middleware/auth.ts";
import { loadTemplate } from "./templates.ts";
import { createDirectory, listDirectory } from "./dirstore.ts";
import type { EntryDescriptor, EntryMetadata } from "./types.ts";
import { deleteEntry, getEntry, updateEntry } from "./entrystore.ts";
import { getPublicFileTypes } from "./filetyperegistry.ts";
import { exportFile, FileExportError } from "./fileexport.ts";
import { db } from "./db/index.ts";
import { sql } from "drizzle-orm";
import { config } from "./config.ts";

const BLOCK_EDITOR_BACKEND_URL = config.BLOCK_EDITOR_BACKEND_URL.replace(/\/+$/, '');

const app = express();
const port = 3000;

function isValidUuid(id: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

const ROOT_ID = "00000000-0000-0000-0000-000000000000";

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

app.get('/health', async (_req, res) => {
    try {
        await db.execute(sql`SELECT 1`);

        res.status(200).json({
            status: 'ok',
        });
    } catch {
        res.status(503).json({
            status: 'unavailable',
        });
    }
});

app.use(requireAuth);

app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
});

app.use(express.json({ limit: "50mb" }));

app.get("/file-types", (_req, res) => {
    res.json(getPublicFileTypes());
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

    res.type(file.descriptor.name);

    res.set({
        "ETag": `"${file.descriptor.etag}"`,
        "Last-Modified": new Date(
            file.descriptor.modifiedDate
        ).toUTCString(),
        "X-File-Descriptor": encodeURIComponent(
            JSON.stringify(toApiEntry(file.descriptor))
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
            file.descriptor.name,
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

        async function verifyGeneration(): Promise<void> {
            const response = await fetch(
                `${BLOCK_EDITOR_BACKEND_URL}/rooms/${req.params.id}/write-permission`,
                {
                    headers: {
                        Authorization: req.get("Authorization")!,
                        "X-Document-Generation": generation!
                    },
                    redirect: "error",
                    signal: AbortSignal.timeout(5000)
                }
            );

            await response.body?.cancel();

            if (response.status === 409) {
                throw new Error("GENERATION_CHANGED");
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

            console.error(error);
            res.sendStatus(500);
        }
    }
);

app.post("/files", async (req, res) => {
    const { name, parentId, type, template } = req.body ?? {};

    if (
        typeof name !== "string" ||
        name.trim().length === 0 ||
        typeof parentId !== "string" ||
        !isValidUuid(parentId) ||
        (type !== "file" && type !== "directory") ||
        (type === "file" && typeof template !== "string")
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
            const content = await loadTemplate(template);

            const extension = `.${template}`;

            const filename = name.toLocaleLowerCase().endsWith(extension) ? name : `${name}${extension}`;

            const file = await createFile(
                filename,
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


app.delete("/files/:id", async (req, res) => {
    const { id } = req.params;

    if (!isValidUuid(id) || id === ROOT_ID) {
        res.sendStatus(400);
        return;
    }

    try {
        await deleteEntry(id);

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

    console.error(error);

    res.sendStatus(
        error.status === 400 ? 400 :
        error.status === 413 ? 413 :
        500
    );
};

app.use(errorHandler);

app.listen(port, "0.0.0.0", () => {
    console.log(`File API listening on port ${port}`);
});
