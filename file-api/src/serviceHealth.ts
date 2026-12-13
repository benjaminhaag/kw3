import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { config } from "./config.ts";
import { db } from "./db/index.ts";
import { getRegistry } from "./filetyperegistry.ts";
import {
    createHealthReporter, httpHealthProbe, jwksProbe, readBuildInfo, type DependencyCheck,
} from "./health.ts";

export async function probeDatabase(): Promise<"healthy"> {
    await db.execute(sql`SELECT 1`);
    return "healthy";
}

/** Non-destructive: the storage directory exists and is readable and writable. */
export async function probeStorage(): Promise<"healthy" | "unhealthy"> {
    await access(config.FILE_STORAGE_PATH, constants.R_OK | constants.W_OK);
    return (await stat(config.FILE_STORAGE_PATH)).isDirectory() ? "healthy" : "unhealthy";
}

/** One check per distinct exporter (its minimal /health), named after the types using it. */
function exporterChecks(): DependencyCheck[] {
    const byHealthUrl = new Map<string, string[]>();
    for (const [id, type] of Object.entries(getRegistry())) {
        if (!type.export) continue;
        // Exports are posted to /export/<format> on the provider; its health is /health.
        const url = new URL("/health", type.export.providerUrl).href;
        byHealthUrl.set(url, [...byHealthUrl.get(url) ?? [], id]);
    }
    return [...byHealthUrl].map(([url, types]) => ({
        name: "export:" + types.join(","), required: false, probe: httpHealthProbe(url),
    }));
}

export const healthReporter = createHealthReporter({
    buildInfo: readBuildInfo("file-api"),
    checks: [
        { name: "database", required: true, probe: probeDatabase },
        { name: "storage", required: true, probe: probeStorage },
        { name: "oidc", required: true, probe: jwksProbe(config.OIDC_JWKS_URL) },
        // Needed for collaborative content writes and restore notifications only.
        {
            name: "block-editor-backend", required: false,
            probe: httpHealthProbe(new URL("/health", config.BLOCK_EDITOR_BACKEND_URL).href),
        },
        ...exporterChecks(),
    ],
});
