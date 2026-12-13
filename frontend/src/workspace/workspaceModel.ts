// Presentation of a health discovery snapshot for the workspace sidebar.
// Pure (type imports only). Generic: no service names are known here.
import type {
    DiscoveredEndpoint, EndpointResult, HealthDetails, HealthSnapshot, MinimalResult,
} from '../health/discovery';

/** Colour family of an indicator; the text always says the same. */
export type Tone = 'ok' | 'warning' | 'error' | 'neutral';

export interface StatusView {
    tone: Tone;
    text: string;
    /** Longer explanation for the tooltip / accessible description. */
    detail?: string;
}

export interface BuildView {
    version: string | null;
    development: boolean;
    revision: string | null;
    builtAt: string | null;
    upstream: [string, string][];
}

export interface DependencyView {
    name: string;
    required: boolean;
    status: StatusView;
}

export interface ServiceNode {
    key: string;
    name: string;
    status: StatusView;
    build: BuildView | null;
    /** Known version differs from the host's (only when both are known). */
    versionDiffers: boolean;
    checkedAt: string | null;
    /** Why it was discovered: core service, editor for types, related service. */
    roles: string[];
    dependencies: DependencyView[];
    children: ServiceNode[];
}

export interface WorkspaceView {
    host: BuildView | null;
    hostStatus: StatusView | null;
    services: ServiceNode[];
    /** More than one known kw3 release version is reported. */
    versionMismatch: boolean;
    versions: string[];
    identityProvider: StatusView;
    truncated: boolean;
    editorsUnavailable: boolean;
    finishedAt: string;
}

const SERVICE_STATUS: Record<HealthDetails['status'], StatusView> = {
    healthy: { tone: 'ok', text: 'Healthy' },
    degraded: { tone: 'warning', text: 'Degraded', detail: 'An optional dependency is unavailable or unverified.' },
    unhealthy: { tone: 'error', text: 'Unhealthy', detail: 'A required dependency is unavailable.' },
    unknown: { tone: 'neutral', text: 'Unknown', detail: 'A required dependency could not be verified.' },
};

const DEPENDENCY_STATUS: Record<string, StatusView> = {
    healthy: { tone: 'ok', text: 'Healthy' },
    unhealthy: { tone: 'error', text: 'Unhealthy' },
    unknown: { tone: 'neutral', text: 'Unknown' },
    'not-configured': { tone: 'neutral', text: 'Not configured' },
};

function failure(result: MinimalResult | EndpointResult): StatusView | null {
    switch (result.kind) {
        case 'network-error':
            return { tone: 'error', text: 'Unreachable', detail: 'No response (network error).' };
        case 'timeout':
            return { tone: 'error', text: 'No response', detail: 'The request timed out.' };
        case 'http-error':
            return { tone: 'error', text: `HTTP ${result.httpStatus}`, detail: 'The service returned an unexpected HTTP status.' };
        case 'invalid-response':
            return { tone: 'warning', text: 'Invalid response', detail: 'The response does not follow the health contract.' };
        default:
            return null;
    }
}

function minimalStatus(result: MinimalResult): StatusView {
    if (result.kind === 'minimal') {
        return result.status === 'healthy'
            ? { tone: 'ok', text: 'Available' }
            : { tone: 'error', text: 'Unavailable' };
    }
    return failure(result)!;
}

export function endpointStatus(result: EndpointResult): StatusView {
    switch (result.kind) {
        case 'details':
            return SERVICE_STATUS[result.details.status];
        case 'authentication-required':
        case 'authentication-failed': {
            // Authentication problems are not outages: availability comes from /health.
            const base = minimalStatus(result.minimal);
            const why = result.kind === 'authentication-required'
                ? 'Details require authentication this page does not send to the service.'
                : 'The service rejected the access token for its details.';
            return {
                tone: base.tone === 'ok' ? 'ok' : base.tone,
                text: `${base.text}, details restricted`,
                detail: `${why} Availability comes from its public health check.`,
            };
        }
        default:
            return failure(result)!;
    }
}

export function buildView(details: HealthDetails): BuildView {
    return {
        version: details.version,
        development: details.version === 'dev',
        revision: details.revision,
        builtAt: details.builtAt,
        upstream: Object.entries(details.upstream ?? {}),
    };
}

function roleOf(endpoint: DiscoveredEndpoint): string[] {
    const roles: string[] = [];
    const editors = endpoint.sources.flatMap(source => source.kind === 'editor' ? [source.fileType] : []);
    if (editors.length) roles.push(`Editor for ${editors.join(', ')}`);
    return roles;
}

function declaredName(endpoint: DiscoveredEndpoint): string | null {
    for (const source of endpoint.sources) {
        if (source.kind === 'related') return source.service;
        if (source.kind === 'core') return source.name;
    }
    // An editor that did not identify itself.
    const editors = endpoint.sources.flatMap(source => source.kind === 'editor' ? [source.fileType] : []);
    return editors.length ? `Editor for ${editors.join(', ')}` : null;
}

/**
 * Turns a snapshot into a tree: discovered roots in discovery order, related
 * services below the first service that declared them. Each endpoint appears
 * once (shared services and cycles are not repeated). A parent's failure says
 * nothing about its children, so children keep their own status.
 */
export function workspaceView(snapshot: HealthSnapshot, hostKey = 'host'): WorkspaceView {
    const endpoints = snapshot.endpoints;
    const hostEndpoint = endpoints.find(endpoint =>
        endpoint.sources.some(source => source.kind === 'core' && source.name === hostKey));
    const host = hostEndpoint?.result.kind === 'details' ? buildView(hostEndpoint.result.details) : null;

    const placed = new Set<string>();
    const children = new Map<string, DiscoveredEndpoint[]>();
    for (const endpoint of endpoints) {
        for (const source of endpoint.sources) {
            if (source.kind !== 'related') continue;
            children.set(source.from, [...children.get(source.from) ?? [], endpoint]);
        }
    }
    const roots = endpoints.filter(endpoint => endpoint.sources.some(source => source.kind !== 'related'));

    function node(endpoint: DiscoveredEndpoint): ServiceNode {
        placed.add(endpoint.url);
        const details = endpoint.result.kind === 'details' ? endpoint.result.details : null;
        const build = details ? buildView(details) : null;
        const below = (children.get(endpoint.url) ?? []).filter(child => !placed.has(child.url) &&
            !roots.includes(child));
        for (const child of below) placed.add(child.url);
        return {
            key: endpoint.url,
            name: endpoint.service ?? declaredName(endpoint) ?? 'Unnamed service',
            status: endpointStatus(endpoint.result),
            build,
            versionDiffers: !!(build?.version && host?.version && build.version !== host.version),
            checkedAt: details?.checkedAt ?? null,
            roles: roleOf(endpoint),
            dependencies: Object.entries(details?.dependencies ?? {}).map(([name, dependency]) => ({
                name, required: dependency.required, status: DEPENDENCY_STATUS[dependency.status],
            })),
            children: below.map(node),
        };
    }
    const services = roots.map(node);
    // Endpoints reachable only through a parent that was placed elsewhere.
    for (const endpoint of endpoints) if (!placed.has(endpoint.url)) services.push(node(endpoint));

    const versions = [...new Set(endpoints.flatMap(endpoint =>
        endpoint.result.kind === 'details' ? [endpoint.result.details.version] : []))].sort();
    const idp = snapshot.identityProvider;
    return {
        host,
        hostStatus: hostEndpoint ? endpointStatus(hostEndpoint.result) : null,
        services,
        versionMismatch: versions.length > 1,
        versions,
        identityProvider: idp.kind === 'minimal' && idp.status === 'healthy'
            ? { tone: 'ok', text: 'Reachable', detail: 'Its OpenID discovery document responds. This does not prove that sign-in works.' }
            : minimalStatus(idp),
        truncated: snapshot.truncated,
        editorsUnavailable: snapshot.editorsUnavailable,
        finishedAt: snapshot.finishedAt,
    };
}
