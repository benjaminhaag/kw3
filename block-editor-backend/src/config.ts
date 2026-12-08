function requiredEnv(name: string): string {
    const value = process.env[name];

    if (!value || !value.trim()) {
        throw new Error(`Missing environment variable: ${name}`);
    }

    return value;
}

export const config = Object.freeze({
    OIDC_ISSUER: requiredEnv('OIDC_ISSUER'),
    OIDC_AUDIENCE: requiredEnv('OIDC_AUDIENCE'),
    OIDC_JWKS_URL: requiredEnv('OIDC_JWKS_URL'),
    FILE_API_URL: requiredEnv('FILE_API_URL'),
});