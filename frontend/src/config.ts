interface RuntimeConfig {
    FILE_API_URL: string;
    EXPLORER_URL: string;
    OIDC_URL: string;
    OIDC_REALM: string;
    OIDC_CLIENT_ID: string;
    /** Optional: Keycloak account console. Empty or missing hides the menu entry. */
    ACCOUNT_URL?: string;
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

function httpUrl(value: unknown): string | null {
    if (!isNonEmptyString(value)) return null;
    try {
        const url = new URL(value, window.location.origin);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
    } catch {
        return null;
    }
}

/** The account console URL, or null when not configured (or not http/https). */
export const accountUrl = httpUrl(config?.ACCOUNT_URL);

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