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

    OIDC_ISSUER: requiredEnv("OIDC_ISSUER"),
    OIDC_AUDIENCE: requiredEnv("OIDC_AUDIENCE"),
    OIDC_JWKS_URL: requiredEnv("OIDC_JWKS_URL"),

    DRAWIO_EDITOR_URL: requiredEnv("DRAWIO_EDITOR_URL"),
    SOURCE_EDITOR_URL: requiredEnv("SOURCE_EDITOR_URL"),
    BLOCK_EDITOR_URL: requiredEnv("BLOCK_EDITOR_URL"),

    DRAWIO_EXPORT_URL: requiredEnv("DRAWIO_EXPORT_URL"),
    BLOCK_EDITOR_BACKEND_URL: requiredEnv("BLOCK_EDITOR_BACKEND_URL"),
});
