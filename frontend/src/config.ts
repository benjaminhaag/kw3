interface RuntimeConfig {
    FILE_API_URL: string;
    EXPLORER_URL: string;
    OIDC_URL: string;
    OIDC_REALM: string;
    OIDC_CLIENT_ID: string;
}

declare global {
    interface Window {
        KW3_CONFIG: RuntimeConfig;
    }
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

export const config = window.KW3_CONFIG;

if (
    !config ||
    !isNonEmptyString(config.FILE_API_URL) ||
    !isNonEmptyString(config.EXPLORER_URL) ||
    !isNonEmptyString(config.OIDC_URL) ||
    !isNonEmptyString(config.OIDC_REALM) ||
    !isNonEmptyString(config.OIDC_CLIENT_ID)
) {
    throw new Error('Invalid runtime configuration');
}