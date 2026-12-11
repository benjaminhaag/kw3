import { eq } from "drizzle-orm";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { db } from "../src/db/index.ts";
import { entries } from "../src/db/schema.ts";
import { getFile, updateFile } from "../src/filestore.ts";
import { publishStagedContent, withStagedContent } from "../src/storage.ts";
import { coordinated } from "../src/writeLocks.ts";
import { withArchiveDirectory } from "../src/storageCoordination.ts";

const [point, id] = process.argv.slice(2);
const content = Buffer.from("after-crash");
const waitForKill = () => new Promise(resolve => process.once("disconnect", resolve));
if (point === "before-fsync") {
    await withArchiveDirectory(AbortSignal.timeout(45_000), async directory => {
        await writeFile(join(directory, "content"), content);
        process.send({ key: basename(directory) });
        await waitForKill();
    });
} else if (point === "before-commit") {
    await withStagedContent(content, path => coordinated("content", async tx => {
        const key = await publishStagedContent(path);
        await tx.update(entries).set({ storageKey: key }).where(eq(entries.id, id));
        process.send({ key });
        await waitForKill();
    }, true));
} else if (point === "after-commit") {
    const file = await getFile(id);
    await updateFile(id, content, file.descriptor.etag);
    const [row] = await db.select({ key: entries.storageKey }).from(entries).where(eq(entries.id, id));
    process.send({ key: row.key });
    await waitForKill();
}
