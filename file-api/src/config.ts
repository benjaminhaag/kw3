function requiredEnv(name: string): string {
    const value = process.env[name];

    if (!value || !value.trim()) {
        throw new Error(`Missing environment variable: ${name}`);
    }

    return value;
}

export const config = Object.freeze({
    DATABASE_URL: requiredEnv("DATABASE_URL"),
    FILE_STORAGE_PATH: requiredEnv("FILE_STORAGE_PATH"),

    OIDC_ISSUER: requiredEnv("OIDC_ISSUER"),
    OIDC_AUDIENCE: requiredEnv("OIDC_AUDIENCE"),
    OIDC_JWKS_URL: requiredEnv("OIDC_JWKS_URL"),

    DRAWIO_EDITOR_URL: requiredEnv("DRAWIO_EDITOR_URL"),
    BLOCK_EDITOR_URL: requiredEnv("BLOCK_EDITOR_URL"),

    DRAWIO_EXPORT_URL: requiredEnv("DRAWIO_EXPORT_URL"),
    BLOCK_EDITOR_BACKEND_URL: requiredEnv("BLOCK_EDITOR_BACKEND_URL"),
});