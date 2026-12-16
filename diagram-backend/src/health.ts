// kw3 health contract (README "Service health"). The same module is copied into
// every Node.js backend; keep the copies identical.
import { readFileSync } from "node:fs";

export type DependencyStatus = "healthy" | "unhealthy" | "unknown" | "not-configured";
export type ServiceStatus = "healthy" | "degraded" | "unhealthy" | "unknown";

export interface BuildInfo {
    service: string;
    version: string;
    revision: string | null;
    builtAt: string | null;
    upstream?: Record<string, string>;
}

export interface DependencyCheck {
    name: string;
    required: boolean;
    probe: (signal: AbortSignal) => Promise<DependencyStatus>;
}

export interface RelatedService {
    service: string;
    healthUrl: string;
}

export interface HealthDetails extends BuildInfo {
    checkedAt: string | null;
    status: ServiceStatus;
    dependencies: Record<string, { required: boolean; status: DependencyStatus }>;
    relatedServices: RelatedService[];
}

export const CHECK_TIMEOUT_MS = 2_000;
export const CACHE_TTL_MS = 10_000;
/** Written at image build time (build arguments). Absent in development. */
const BUILD_INFO_PATH = "/kw3/build-info.json";

function stringOrNull(value: unknown, pattern: RegExp): string | null {
    return typeof value === "string" && pattern.test(value) ? value : null;
}

/** Embedded build provenance, or `dev`/null when the file is missing (development). */
export function readBuildInfo(service: string, path = BUILD_INFO_PATH): BuildInfo {
    try {
        const data = JSON.parse(readFileSync(path, "utf8"));
        const upstream = data.upstream && typeof data.upstream === "object" && !Array.isArray(data.upstream)
            ? Object.fromEntries(Object.entries(data.upstream).filter(([, value]) => typeof value === "string")) as Record<string, string>
            : undefined;
        return {
            service,
            version: stringOrNull(data.version, /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/) ?? "dev",
            revision: stringOrNull(data.revision, /^[0-9a-f]{7,40}$/),
            builtAt: stringOrNull(data.builtAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
            ...(upstream && Object.keys(upstream).length ? { upstream } : {}),
        };
    } catch {
        return { service, version: "dev", revision: null, builtAt: null };
    }
}

/**
 * Runs one probe with a deadline. A probe that does not finish in time cannot be
 * verified (`unknown`); a probe that throws observed a failure (`unhealthy`).
 */
export async function runProbe(
    probe: DependencyCheck["probe"], timeoutMs = CHECK_TIMEOUT_MS,
): Promise<DependencyStatus> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<DependencyStatus>(resolve => {
        timer = setTimeout(() => {
            controller.abort();
            resolve("unknown");
        }, timeoutMs);
    });
    try {
        return await Promise.race([probe(controller.signal).catch(() => "unhealthy" as const), timeout]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Probes the minimal `/health` of a direct dependency. No credentials are sent,
 * redirects are not followed and the body is not read. `null` = not configured.
 */
export function httpHealthProbe(url: string | null): DependencyCheck["probe"] {
    return async signal => {
        if (!url) return "not-configured";
        const response = await fetch(url, { signal, redirect: "manual", headers: { Accept: "application/json" } });
        await response.body?.cancel().catch(() => undefined);
        return response.status === 200 ? "healthy" : "unhealthy";
    };
}

/**
 * - unhealthy: a required dependency is unhealthy
 * - unknown:   otherwise, a required dependency could not be verified
 * - degraded:  otherwise, an optional dependency is unhealthy or unknown
 * - healthy:   all configured dependencies are healthy (not-configured is ignored)
 */
export function aggregate(dependencies: HealthDetails["dependencies"]): ServiceStatus {
    const values = Object.values(dependencies);
    if (values.some(item => item.required && item.status === "unhealthy")) return "unhealthy";
    if (values.some(item => item.required && item.status !== "healthy")) return "unknown";
    if (values.some(item => !item.required && (item.status === "unhealthy" || item.status === "unknown"))) {
        return "degraded";
    }
    return "healthy";
}

export function httpStatusFor(status: ServiceStatus): number {
    return status === "healthy" || status === "degraded" ? 200 : 503;
}

/**
 * Detailed health with parallel checks, a result cache (failures included) and
 * coalescing of concurrent refreshes. No background polling, no retries.
 */
export function createHealthReporter(options: {
    buildInfo: BuildInfo;
    checks: readonly DependencyCheck[];
    relatedServices?: readonly RelatedService[];
    now?: () => number;
    timeoutMs?: number;
    ttlMs?: number;
}) {
    const now = options.now ?? Date.now;
    const ttl = options.ttlMs ?? CACHE_TTL_MS;
    let cached: { at: number; value: HealthDetails } | null = null;
    let pending: Promise<HealthDetails> | null = null;

    async function run(): Promise<HealthDetails> {
        const results = await Promise.all(options.checks.map(async check =>
            [check.name, { required: check.required, status: await runProbe(check.probe, options.timeoutMs) }] as const));
        const dependencies = Object.fromEntries(results);
        return {
            ...options.buildInfo,
            checkedAt: new Date(now()).toISOString(),
            status: aggregate(dependencies),
            dependencies,
            relatedServices: [...(options.relatedServices ?? [])],
        };
    }

    return {
        async details(): Promise<HealthDetails> {
            if (cached && now() - cached.at < ttl) return cached.value;
            if (!pending) {
                pending = run().then(value => {
                    cached = { at: now(), value };
                    return value;
                }).finally(() => {
                    pending = null;
                });
            }
            return pending;
        },
    };
}

/** Probes the configured OIDC JWKS document (the existing token validation interface). */
export function jwksProbe(url: string): DependencyCheck["probe"] {
    return async signal => {
        const response = await fetch(url, { signal, redirect: "manual", headers: { Accept: "application/json" } });
        if (response.status !== 200) {
            await response.body?.cancel().catch(() => undefined);
            return "unhealthy";
        }
        // Bounded read: a JWKS document is small.
        const text = await readLimited(response, 256 * 1024);
        const data = text === null ? null : JSON.parse(text);
        return Array.isArray(data?.keys) ? "healthy" : "unhealthy";
    };
}

async function readLimited(response: Response, limit: number): Promise<string | null> {
    const reader = response.body?.getReader();
    if (!reader) return "";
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
    return Buffer.concat(chunks).toString("utf8");
}
