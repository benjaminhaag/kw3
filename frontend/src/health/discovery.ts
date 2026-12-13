// Service health discovery (README "Service health"). Pure apart from the injected
// fetch, token and editor list, so it can be tested without a browser. No UI.
import { isTrusted, normalizeUrl, type TrustedPrefix } from './trust.ts';

export type ServiceStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
export type DependencyStatus = 'healthy' | 'unhealthy' | 'unknown' | 'not-configured';

export interface HealthDetails {
    service: string;
    version: string;
    revision: string | null;
    builtAt: string | null;
    upstream?: Record<string, string>;
    checkedAt: string | null;
    status: ServiceStatus;
    dependencies: Record<string, { required: boolean; status: DependencyStatus }>;
    relatedServices: { service: string; healthUrl: string }[];
}

/** Outcome of a request. Failures say why; a valid unhealthy report is not a failure. */
export type ProbeFailure =
    | { kind: 'network-error' }
    | { kind: 'timeout' }
    | { kind: 'http-error'; httpStatus: number }
    | { kind: 'invalid-response'; reason: string };

export type MinimalResult = { kind: 'minimal'; status: 'healthy' | 'unhealthy' } | ProbeFailure;

export type EndpointResult =
    | { kind: 'details'; details: HealthDetails; authenticated: boolean }
    /** Details need a token this endpoint is not trusted with (or none was available). */
    | { kind: 'authentication-required'; minimal: MinimalResult }
    /** A token was sent and rejected. Not an outage: see the minimal result. */
    | { kind: 'authentication-failed'; minimal: MinimalResult }
    | ProbeFailure;

export type EndpointSource =
    | { kind: 'core'; name: string }
    | { kind: 'editor'; fileType: string }
    | { kind: 'related'; from: string; service: string };

export interface DiscoveredEndpoint {
    /** Normalized `/health/details` URL. */
    url: string;
    /** Service name reported by the endpoint, else the declared one. */
    service: string | null;
    sources: EndpointSource[];
    depth: number;
    trusted: boolean;
    result: EndpointResult;
    /** The reported service name differs from a declared one. */
    serviceMismatch: boolean;
}

export interface HealthSnapshot {
    generation: number;
    startedAt: string;
    finishedAt: string;
    endpoints: DiscoveredEndpoint[];
    /** The OpenID provider's discovery document (it has no kw3 health endpoint). */
    identityProvider: MinimalResult;
    /** Endpoint or depth limits stopped discovery early. */
    truncated: boolean;
    /** The file type registry could not be read, so editors may be missing. */
    editorsUnavailable: boolean;
}

export interface DiscoveryOptions {
    fetch: typeof fetch;
    /** A current access token, or null. Only used for trusted URLs. */
    getToken: () => Promise<string | null>;
    /** Editor URLs by file type id (from the file type registry). */
    listEditors: () => Promise<Record<string, string | null>>;
    /** Base for relative URLs: the host page origin. */
    origin: string;
    core: readonly { name: string; detailsUrl: string }[];
    identityProviderUrl: string;
    trustedPrefixes: readonly TrustedPrefix[];
    limits?: Partial<typeof DEFAULT_LIMITS>;
    now?: () => number;
}

export const DEFAULT_LIMITS = {
    timeoutMs: 2_000,
    maxBytes: 64 * 1024,
    maxEndpoints: 32,
    maxDepth: 3,
    concurrency: 4,
    maxRelated: 16,
    maxDependencies: 64,
};

const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const STATUSES = ['healthy', 'degraded', 'unhealthy', 'unknown'];
const DEPENDENCY_STATUSES = ['healthy', 'unhealthy', 'unknown', 'not-configured'];
const DETAILS_PATH = /\/health\/details$/;

function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stringOrNull(value: unknown, max = 128): value is string | null {
    return value === null || (typeof value === 'string' && value.length <= max);
}

/** Derives a `/health/details` URL next to a service URL (ws(s) becomes http(s)). */
export function detailsUrlFor(serviceUrl: string, origin: string): string | null {
    const url = normalizeUrl(serviceUrl.replace(/^ws/i, 'http'), origin);
    if (!url) return null;
    url.search = '';
    return new URL('health/details', url).href;
}

/** A `/health/details` target: http(s), no query, no credentials. */
export function validDetailsUrl(value: unknown, base: string): URL | null {
    const url = normalizeUrl(value, base);
    return url && !url.search && DETAILS_PATH.test(url.pathname) ? url : null;
}

export function parseDetails(value: unknown, limits = DEFAULT_LIMITS): HealthDetails | string {
    if (!object(value)) return 'not an object';
    const { service, version, revision, builtAt, checkedAt, status, dependencies, relatedServices, upstream } = value;
    if (typeof service !== 'string' || !SERVICE_NAME.test(service)) return 'invalid service';
    if (typeof version !== 'string' || !version || version.length > 64) return 'invalid version';
    if (!stringOrNull(revision) || !stringOrNull(builtAt) || !stringOrNull(checkedAt)) return 'invalid build fields';
    if (typeof status !== 'string' || !STATUSES.includes(status)) return 'invalid status';
    if (!object(dependencies) || Object.keys(dependencies).length > limits.maxDependencies) return 'invalid dependencies';
    for (const [name, dependency] of Object.entries(dependencies)) {
        if (name.length > 128 || !object(dependency) || typeof dependency.required !== 'boolean' ||
            typeof dependency.status !== 'string' || !DEPENDENCY_STATUSES.includes(dependency.status)) {
            return 'invalid dependency';
        }
    }
    if (!Array.isArray(relatedServices) || relatedServices.length > limits.maxRelated) return 'invalid relatedServices';
    for (const related of relatedServices) {
        if (!object(related) || typeof related.service !== 'string' || !SERVICE_NAME.test(related.service) ||
            typeof related.healthUrl !== 'string' || related.healthUrl.length > 2048) {
            return 'invalid related service';
        }
    }
    if (upstream !== undefined && (!object(upstream) ||
        Object.values(upstream).some(item => typeof item !== 'string' || item.length > 128))) {
        return 'invalid upstream';
    }
    return value as unknown as HealthDetails;
}

/** Reads at most `limit` bytes; null when the body is larger. */
async function readLimited(response: Response, limit: number): Promise<string | null> {
    const reader = response.body?.getReader();
    if (!reader) return '';
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
            await reader.cancel().catch(() => undefined);
            return null;
        }
        chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
}

type Fetched = { response: Response; json: unknown } | ProbeFailure;

export function createHealthDiscovery(options: DiscoveryOptions) {
    const limits = { ...DEFAULT_LIMITS, ...options.limits };
    const now = options.now ?? Date.now;
    let generation = 0;
    let running: Promise<HealthSnapshot> | null = null;
    let queued: Promise<HealthSnapshot> | null = null;

    /**
     * GET with a deadline, no redirects (an opaque redirect is a failure, so a token
     * can never travel on), no cookies and a bounded JSON body.
     */
    async function get(url: URL, token: string | null, parent: AbortSignal): Promise<Fetched> {
        const controller = new AbortController();
        const abort = () => controller.abort();
        parent.addEventListener('abort', abort, { once: true });
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, limits.timeoutMs);
        try {
            const headers: Record<string, string> = { Accept: 'application/json' };
            if (token) headers.Authorization = `Bearer ${token}`;
            let response: Response;
            try {
                response = await options.fetch(url.href, {
                    headers, redirect: 'manual', credentials: 'omit', cache: 'no-store', signal: controller.signal,
                });
            } catch {
                return timedOut ? { kind: 'timeout' } : { kind: 'network-error' };
            }
            if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
                return { kind: 'invalid-response', reason: 'redirect' };
            }
            if (![200, 401, 403, 503].includes(response.status)) {
                await response.body?.cancel().catch(() => undefined);
                return { kind: 'http-error', httpStatus: response.status };
            }
            if (response.status === 401 || response.status === 403) {
                await response.body?.cancel().catch(() => undefined);
                return { response, json: null };
            }
            if (!/^application\/json\b/i.test(response.headers.get('Content-Type') ?? '')) {
                await response.body?.cancel().catch(() => undefined);
                return { kind: 'invalid-response', reason: 'not JSON' };
            }
            let text: string | null;
            try {
                text = await readLimited(response, limits.maxBytes);
            } catch {
                return timedOut ? { kind: 'timeout' } : { kind: 'network-error' };
            }
            if (text === null) return { kind: 'invalid-response', reason: 'too large' };
            try {
                return { response, json: JSON.parse(text) };
            } catch {
                return { kind: 'invalid-response', reason: 'malformed JSON' };
            }
        } finally {
            clearTimeout(timer);
            parent.removeEventListener('abort', abort);
        }
    }

    async function minimal(url: URL, signal: AbortSignal): Promise<MinimalResult> {
        const result = await get(url, null, signal);
        if ('kind' in result) return result;
        const status = object(result.json) ? result.json.status : undefined;
        if (result.response.status === 200 && status === 'healthy') return { kind: 'minimal', status: 'healthy' };
        if (result.response.status === 503 && status === 'unhealthy') return { kind: 'minimal', status: 'unhealthy' };
        if (result.response.status === 401 || result.response.status === 403) {
            return { kind: 'http-error', httpStatus: result.response.status };
        }
        return { kind: 'invalid-response', reason: 'not a health response' };
    }

    async function probe(url: URL, trusted: boolean, signal: AbortSignal): Promise<EndpointResult> {
        // Only trusted URLs ever see a token; untrusted ones are asked anonymously.
        const token = trusted ? await options.getToken().catch(() => null) : null;
        const result = await get(url, token, signal);
        if ('kind' in result) return result;
        const { response, json } = result;
        if (response.status === 401 || response.status === 403) {
            const fallback = await minimal(new URL(url.href.replace(DETAILS_PATH, '/health')), signal);
            return token
                ? { kind: 'authentication-failed', minimal: fallback }
                : { kind: 'authentication-required', minimal: fallback };
        }
        const details = parseDetails(json, limits);
        if (typeof details === 'string') return { kind: 'invalid-response', reason: details };
        const expectedHttp = details.status === 'healthy' || details.status === 'degraded' ? 200 : 503;
        if (response.status !== expectedHttp) return { kind: 'invalid-response', reason: 'status does not match HTTP status' };
        return { kind: 'details', details, authenticated: !!token };
    }

    async function identityProvider(signal: AbortSignal): Promise<MinimalResult> {
        const url = normalizeUrl(options.identityProviderUrl, options.origin);
        if (!url) return { kind: 'invalid-response', reason: 'invalid identity provider URL' };
        const result = await get(url, null, signal);
        if ('kind' in result) return result;
        if (result.response.status !== 200) return { kind: 'http-error', httpStatus: result.response.status };
        return object(result.json) && typeof result.json.issuer === 'string'
            ? { kind: 'minimal', status: 'healthy' }
            : { kind: 'invalid-response', reason: 'not an OpenID configuration' };
    }

    async function discover(current: number): Promise<HealthSnapshot> {
        const startedAt = new Date(now()).toISOString();
        const controller = new AbortController();
        const signal = controller.signal;
        const endpoints = new Map<string, DiscoveredEndpoint & { declared: string | null }>();
        let truncated = false;
        let editorsUnavailable = false;

        const add = (raw: string | null, source: EndpointSource, depth: number, declared: string | null, base: string) => {
            const url = raw === null ? null : validDetailsUrl(raw, base);
            if (!url) return null;
            const existing = endpoints.get(url.href);
            if (existing) {
                // Cycles and shared services are probed once.
                existing.sources.push(source);
                return null;
            }
            if (endpoints.size >= limits.maxEndpoints) {
                truncated = true;
                return null;
            }
            const endpoint = {
                url: url.href, service: declared, sources: [source], depth, declared,
                trusted: isTrusted(url, options.trustedPrefixes),
                result: { kind: 'network-error' } as EndpointResult, serviceMismatch: false,
            };
            endpoints.set(url.href, endpoint);
            return endpoint;
        };

        let level: (DiscoveredEndpoint & { declared: string | null })[] = [];
        for (const core of options.core) {
            const endpoint = add(core.detailsUrl, { kind: 'core', name: core.name }, 0, null, options.origin);
            if (endpoint) level.push(endpoint);
        }
        const [editors, idp] = await Promise.all([
            options.listEditors().catch(() => {
                editorsUnavailable = true;
                return {} as Record<string, string | null>;
            }),
            identityProvider(signal),
        ]);
        for (const [fileType, editor] of Object.entries(editors)) {
            if (!editor) continue;
            const endpoint = add(detailsUrlFor(editor, options.origin), { kind: 'editor', fileType }, 0, null, options.origin);
            if (endpoint) level.push(endpoint);
        }

        for (let depth = 0; level.length; depth++) {
            const queue = [...level];
            const next: typeof level = [];
            await Promise.all(Array.from({ length: Math.min(limits.concurrency, queue.length) }, async () => {
                for (let endpoint = queue.shift(); endpoint; endpoint = queue.shift()) {
                    endpoint.result = await probe(new URL(endpoint.url), endpoint.trusted, signal);
                    if (endpoint.result.kind !== 'details') continue;
                    const details = endpoint.result.details;
                    endpoint.serviceMismatch = endpoint.declared !== null && endpoint.declared !== details.service;
                    endpoint.service = details.service;
                    for (const related of details.relatedServices) {
                        if (depth + 1 > limits.maxDepth) {
                            truncated = true;
                            break;
                        }
                        // Relative URLs are resolved against the declaring endpoint.
                        const child = add(related.healthUrl, { kind: 'related', from: endpoint.url, service: related.service },
                            depth + 1, related.service, endpoint.url);
                        if (child) next.push(child);
                    }
                }
            }));
            level = next;
        }

        return {
            generation: current,
            startedAt,
            finishedAt: new Date(now()).toISOString(),
            endpoints: [...endpoints.values()].map(({ declared: _declared, ...endpoint }) => endpoint),
            identityProvider: idp,
            truncated,
            editorsUnavailable,
        };
    }

    /**
     * Runs discovery. A call during a run queues exactly one follow-up run, so the
     * caller always gets a result that started after its call (no stale results).
     */
    function refresh(): Promise<HealthSnapshot> {
        if (!running) {
            running = discover(++generation).finally(() => {
                running = null;
            });
            return running;
        }
        queued ??= running.catch(() => undefined).then(() => {
            queued = null;
            return refresh();
        });
        return queued;
    }

    return { refresh };
}
