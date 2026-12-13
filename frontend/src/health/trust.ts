// Token trust for health requests (README "Service health"). Pure: no runtime imports.
//
// A bearer token is only ever attached to a health request whose URL lies under a
// prefix the administrator configured (plus the File API). Discovery never adds
// prefixes, and a service cannot declare itself trusted.

export interface TrustedPrefix {
    origin: string;
    /** Normalized path, always ending with "/". */
    path: string;
}

/** Encoded dots, slashes and backslashes could be decoded into other paths by a server. */
const AMBIGUOUS_PATH = /%2e|%2f|%5c/i;

/**
 * Parses an absolute http(s) URL or an absolute path (resolved against `base`).
 * Rejects credentials, fragments and ambiguous encodings. Never throws.
 */
export function normalizeUrl(value: unknown, base: string): URL | null {
    if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
    let url: URL;
    try {
        url = new URL(value, base);
    } catch {
        return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password || url.hash) return null;
    if (AMBIGUOUS_PATH.test(url.pathname)) return null;
    return url;
}

export function parseTrustedPrefix(value: unknown, base: string): TrustedPrefix | null {
    const url = normalizeUrl(value, base);
    if (!url || url.search) return null;
    return { origin: url.origin, path: url.pathname.endsWith('/') ? url.pathname : url.pathname + '/' };
}

/** Exact origin, and the path at or below the prefix on a segment boundary. */
export function isTrusted(target: URL, prefixes: readonly TrustedPrefix[]): boolean {
    const path = target.pathname.endsWith('/') ? target.pathname : target.pathname + '/';
    return !AMBIGUOUS_PATH.test(target.pathname) &&
        prefixes.some(prefix => target.origin === prefix.origin && path.startsWith(prefix.path));
}
