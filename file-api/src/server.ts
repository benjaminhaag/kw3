import express from "express";
import cors from "cors";
import { createFile, getFile, updateFile } from "./filestore.ts";
import { readFileSync } from "node:fs";
import { requireAuth } from "./middleware/auth.ts";

const app = express();
const port = 3000;

const initialFile = createFile(
    "Testdiagram.drawio",
    null,
    readFileSync(
        new URL("../data/initial.drawio", import.meta.url)
    ),
    "poc-document-1"
);

console.log("Initial file:", initialFile.descriptor);

app.use(cors({
    exposedHeaders: ["ETag", "Last-Modified", "X-File-Descriptor"]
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

app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
});

app.use(requireAuth);

app.use(express.json({ limit: "50mb" }));

app.get("/files/:id", (req, res) => {
    const file = getFile(req.params.id);

    if (!file) {
        res.sendStatus(404);
        return;
    }

    res.json(file.descriptor);
});

app.get("/files/:id/content", (req, res) => {
    const file = getFile(req.params.id);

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
            JSON.stringify(file.descriptor)
        )
    });

    res.send(file.content);
});

app.put(
    "/files/:id/content",
    express.raw({
        type: "application/octet-stream",
        limit: "50mb"
    }),
    (req, res) => {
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

        try {
            const updated = updateFile(
                req.params.id,
                req.body,
                expectedEtag
            );

            res.set("ETag", `"${updated.descriptor.etag}"`);
            res.json(updated.descriptor);
        } catch (error) {
            if (error instanceof Error) {
                switch (error.message) {
                    case "FILE_NOT_FOUND":
                        res.sendStatus(404);
                        return;

                    case "REVISION_CONFLICT":
                        res.status(412).json({
                            descriptor: getFile(req.params.id)?.descriptor
                        });
                        return;
                }
            }

            console.error(error);
            res.sendStatus(500);
        }
    }
);

app.listen(port, "0.0.0.0", () => {
    console.log(`File API listening on port ${port}`);
});