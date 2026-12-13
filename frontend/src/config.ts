import { parseTrustedPrefix, type TrustedPrefix } from './health/trust';

interface RuntimeConfig {
    FILE_API_URL: string;
    EXPLORER_URL: string;
    OIDC_URL: string;
    OIDC_REALM: string;
    OIDC_CLIENT_ID: string;
    /** Optional: Keycloak account console. Empty or missing hides the menu entry. */
    ACCOUNT_URL?: string;
    /**
     * Optional: URL prefixes (absolute, or paths on this origin) whose health
     * endpoints may receive the user's access token, in addition to the File API.
     */
    HEALTH_TOKEN_URL_PREFIXES?: string[];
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

/**
 * Token trust for health requests only: the File API plus the configured prefixes.
 * Invalid entries are ignored (fail closed) and reported on the console.
 */
export const healthTokenUrlPrefixes: TrustedPrefix[] = [config?.FILE_API_URL, ...(
    Array.isArray(config?.HEALTH_TOKEN_URL_PREFIXES) ? config.HEALTH_TOKEN_URL_PREFIXES : []
)].flatMap(value => {
    const prefix = parseTrustedPrefix(value, window.location.origin);
    if (!prefix) console.error('Ignoring invalid HEALTH_TOKEN_URL_PREFIXES entry');
    return prefix ? [prefix] : [];
});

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