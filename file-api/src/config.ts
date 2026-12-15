function requiredEnv(name: string): string {
    const value = process.env[name];

    if (!value || !value.trim()) {
        throw new Error(`Missing environment variable: ${name}`);
    }

    return value;
}

function positiveIntEnv(name: string, fallback: number): number {
    const value = Number(process.env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value <= 0 || value > 1_000_000) {
        throw new Error(`Invalid environment variable: ${name}`);
    }
    return value;
}

export const config = Object.freeze({
    DATABASE_URL: requiredEnv("DATABASE_URL"),
    FILE_STORAGE_PATH: requiredEnv("FILE_STORAGE_PATH"),
    BACKUP_JOURNAL_MAX_ENTRIES: positiveIntEnv("BACKUP_JOURNAL_MAX_ENTRIES", 100_000),

    HUMAN_CLIENTS: new Set((process.env.OIDC_HUMAN_CLIENTS ?? "").split(",").map(id => id.trim()).filter(Boolean)),
    OIDC_ISSUER: requiredEnv("OIDC_ISSUER"),
    OIDC_AUDIENCE: requiredEnv("OIDC_AUDIENCE"),
    OIDC_JWKS_URL: requiredEnv("OIDC_JWKS_URL"),

    // Editor and exporter URLs are referenced by the file type registry (${NAME}).
    BLOCK_EDITOR_BACKEND_URL: requiredEnv("BLOCK_EDITOR_BACKEND_URL"),
});
