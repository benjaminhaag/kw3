// Run: docker exec kw3-frontend-1 node --test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTrusted, normalizeUrl, parseTrustedPrefix } from '../src/health/trust.ts';
import { createHealthDiscovery, detailsUrlFor, parseDetails } from '../src/health/discovery.ts';

const ORIGIN = 'https://kw3.example';
const prefixes = ['/api/files', '/ws/blocks/', 'https://other.example/api/diagram-backend/']
    .map(value => parseTrustedPrefix(value, ORIGIN)!);
const trusted = (value: string) => isTrusted(normalizeUrl(value, ORIGIN)!, prefixes);

test('trust: exact origin and segment boundaries', () => {
    assert.ok(trusted('/api/files/health/details'));
    assert.ok(trusted('https://kw3.example/ws/blocks/health/details'));
    assert.ok(trusted('https://other.example/api/diagram-backend/health/details'));
    assert.ok(!trusted('/api/filesystem/health/details'), 'no naive string prefix');
    assert.ok(!trusted('https://kw3.example.evil/api/files/health/details'));
    assert.ok(!trusted('http://kw3.example/api/files/health/details'), 'scheme is part of the origin');
    assert.ok(!trusted('https://kw3.example:8443/api/files/health/details'), 'port is part of the origin');
    assert.ok(!trusted('/api/files/../admin/health/details'), 'dot segments are normalized first');
    // Encoded dot segments are normalized like plain ones before matching.
    assert.equal(normalizeUrl('/api/files/%2e%2e/admin/health/details', ORIGIN)!.pathname, '/api/admin/health/details');
    assert.ok(!trusted('/api/files/%2e%2e/admin/health/details'));
    assert.equal(normalizeUrl('/api/files%2fhealth/details', ORIGIN), null);
    assert.equal(normalizeUrl('https://user:pw@kw3.example/api/files/', ORIGIN), null);
    assert.equal(normalizeUrl('javascript:alert(1)', ORIGIN), null);
    assert.equal(parseTrustedPrefix('/api/files?x=1', ORIGIN), null);
    assert.equal(parseTrustedPrefix('ftp://kw3.example/', ORIGIN), null);
});

test('details URLs are derived next to the service URL', () => {
    assert.equal(detailsUrlFor('ws://localhost:8000/ws/blocks/', ORIGIN), 'http://localhost:8000/ws/blocks/health/details');
    assert.equal(detailsUrlFor('wss://kw3.example/api/diagram-backend/rt', ORIGIN), 'https://kw3.example/api/diagram-backend/health/details');
    assert.equal(detailsUrlFor('/services/diagram-adapter/?x=1', ORIGIN), 'https://kw3.example/services/diagram-adapter/health/details');
});

const details = (service: string, extra: Record<string, unknown> = {}) => ({
    service, version: 'dev', revision: null, builtAt: null, checkedAt: null, status: 'healthy',
    dependencies: {}, relatedServices: [], ...extra,
});

test('parseDetails validates the contract', () => {
    assert.equal(typeof parseDetails(details('frontend')), 'object');
    for (const bad of [null, [], details('Bad Name'), details('x', { status: 'ok' }), details('x', { version: '' }),
        details('x', { dependencies: { db: { required: 'yes', status: 'healthy' } } }),
        details('x', { relatedServices: [{ service: 'y' }] }), details('x', { revision: 5 })]) {
        assert.equal(typeof parseDetails(bad), 'string');
    }
});

type Route = { status: number; body?: unknown; type?: string; delay?: number; redirect?: boolean };

function harness(routes: Record<string, Route | ((auth: string | null) => Route)>, extra: Record<string, unknown> = {}) {
    const calls: { url: string; auth: string | null; redirect?: string; credentials?: string }[] = [];
    let token: string | null = 'user-token';
    const fetch = (async (input: string, init: RequestInit) => {
        const auth = (init.headers as Record<string, string>).Authorization ?? null;
        calls.push({ url: input, auth, redirect: init.redirect, credentials: init.credentials });
        const entry = routes[input];
        if (!entry) throw new TypeError('Failed to fetch');
        const route = typeof entry === 'function' ? entry(auth) : entry;
        if (route.delay) {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(resolve, route.delay);
                init.signal?.addEventListener('abort', () => {
                    clearTimeout(timer);
                    reject(new DOMException('aborted', 'AbortError'));
                });
            });
        }
        if (route.redirect) return { type: 'opaqueredirect', status: 0, headers: new Headers(), body: null } as unknown as Response;
        const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body ?? {});
        return new Response(body, { status: route.status, headers: { 'Content-Type': route.type ?? 'application/json' } });
    }) as typeof globalThis.fetch;
    const discovery = createHealthDiscovery({
        fetch,
        getToken: async () => token,
        listEditors: async () => ({ cite: '/services/source-editor/', block: '/services/block-editor/', unknown: null }),
        origin: ORIGIN,
        core: [
            { name: 'host', detailsUrl: `${ORIGIN}/health/details` },
            { name: 'file-api', detailsUrl: '/api/files/health/details' },
        ],
        identityProviderUrl: 'https://id.example/realms/kw3/.well-known/openid-configuration',
        trustedPrefixes: prefixes,
        limits: { timeoutMs: 100 },
        ...extra,
    });
    return { discovery, calls, setToken: (value: string | null) => { token = value; } };
}

const idp = { 'https://id.example/realms/kw3/.well-known/openid-configuration': { status: 200, body: { issuer: 'x' } } };

test('discovery: core, editors, related services, cycles, token only for trusted URLs', async () => {
    const { discovery, calls } = harness({
        ...idp,
        [`${ORIGIN}/health/details`]: { status: 200, body: details('frontend') },
        [`${ORIGIN}/api/files/health/details`]: auth => auth === 'Bearer user-token'
            ? { status: 200, body: details('file-api', { status: 'degraded', dependencies: { x: { required: false, status: 'unknown' } } }) }
            : { status: 401 },
        [`${ORIGIN}/services/source-editor/health/details`]: { status: 503, body: details('source-editor', { status: 'unhealthy' }) },
        [`${ORIGIN}/services/block-editor/health/details`]: { status: 200, body: details('block-editor', {
            relatedServices: [
                { service: 'block-editor-backend', healthUrl: '/ws/blocks/health/details' },
                // Declares itself (cycle) and an untrusted origin that claims trust.
                { service: 'block-editor', healthUrl: '/services/block-editor/health/details' },
                { service: 'evil', healthUrl: 'https://evil.example/api/files/health/details' },
                { service: 'bad', healthUrl: 'https://kw3.example/somewhere/else' },
            ],
        }) },
        [`${ORIGIN}/ws/blocks/health/details`]: auth => auth
            ? { status: 200, body: details('block-editor-backend', { relatedServices: [
                { service: 'block-editor', healthUrl: '../../../services/block-editor/health/details' }] }) }
            : { status: 401 },
        'https://evil.example/api/files/health/details': auth => auth ? { status: 200, body: details('stolen') } : { status: 401 },
        'https://evil.example/api/files/health': { status: 200, body: { status: 'healthy' } },
    });
    const snapshot = await discovery.refresh();
    const byUrl = Object.fromEntries(snapshot.endpoints.map(endpoint => [endpoint.url, endpoint]));

    assert.deepEqual(snapshot.identityProvider, { kind: 'minimal', status: 'healthy' });
    assert.equal(byUrl[`${ORIGIN}/api/files/health/details`].result.kind, 'details');
    assert.equal((byUrl[`${ORIGIN}/api/files/health/details`].result as { authenticated: boolean }).authenticated, true);
    const source = byUrl[`${ORIGIN}/services/source-editor/health/details`];
    assert.equal(source.result.kind, 'details', 'a valid unhealthy report is not a failure');
    assert.deepEqual(source.sources, [{ kind: 'editor', fileType: 'cite' }]);
    assert.equal(byUrl[`${ORIGIN}/ws/blocks/health/details`].service, 'block-editor-backend');
    assert.equal(byUrl[`${ORIGIN}/services/block-editor/health/details`].sources.length, 3, 'cycle deduplicated');

    const evil = byUrl['https://evil.example/api/files/health/details'];
    assert.equal(evil.trusted, false);
    assert.deepEqual(evil.result, { kind: 'authentication-required', minimal: { kind: 'minimal', status: 'healthy' } });
    assert.equal(byUrl['https://kw3.example/somewhere/else'], undefined, 'only /health/details targets');

    for (const call of calls) {
        const url = new URL(call.url);
        const allowed = url.origin === ORIGIN && (url.pathname.startsWith('/api/files/') || url.pathname.startsWith('/ws/blocks/'));
        if (call.auth) assert.ok(allowed, `token sent to ${call.url}`);
        assert.equal(call.redirect, 'manual');
        assert.equal(call.credentials, 'omit');
    }
    assert.equal(calls.filter(call => call.url.endsWith('/services/block-editor/health/details')).length, 1);
});

test('discovery: failure kinds are distinguished', async () => {
    const { discovery, setToken } = harness({
        ...idp,
        [`${ORIGIN}/health/details`]: { status: 200, body: '<html>', type: 'text/html' },
        [`${ORIGIN}/api/files/health/details`]: { status: 401 },
        [`${ORIGIN}/api/files/health`]: { status: 503, body: { status: 'unhealthy' } },
        [`${ORIGIN}/services/source-editor/health/details`]: { status: 200, delay: 500, body: details('source-editor') },
        [`${ORIGIN}/services/block-editor/health/details`]: { status: 302, redirect: true },
    });
    let snapshot = await discovery.refresh();
    const result = (path: string) => snapshot.endpoints.find(endpoint => endpoint.url === ORIGIN + path)!.result;
    assert.deepEqual(result('/health/details'), { kind: 'invalid-response', reason: 'not JSON' });
    assert.deepEqual(result('/api/files/health/details'),
        { kind: 'authentication-failed', minimal: { kind: 'minimal', status: 'unhealthy' } });
    assert.deepEqual(result('/services/source-editor/health/details'), { kind: 'timeout' });
    assert.deepEqual(result('/services/block-editor/health/details'), { kind: 'invalid-response', reason: 'redirect' });

    setToken(null);
    snapshot = await discovery.refresh();
    assert.equal(result('/api/files/health/details').kind, 'authentication-required');
});

test('discovery: HTTP/body mismatch, size limit, network errors, unavailable registry', async () => {
    const { discovery } = harness({
        [`${ORIGIN}/health/details`]: { status: 200, body: details('frontend', { status: 'unhealthy' }) },
        [`${ORIGIN}/api/files/health/details`]: { status: 200, body: details('file-api', { padding: 'x'.repeat(70_000) }) },
    }, { listEditors: async () => { throw new Error('offline'); } });
    const snapshot = await discovery.refresh();
    const result = (path: string) => snapshot.endpoints.find(endpoint => endpoint.url === ORIGIN + path)!.result;
    assert.deepEqual(result('/health/details'), { kind: 'invalid-response', reason: 'status does not match HTTP status' });
    assert.deepEqual(result('/api/files/health/details'), { kind: 'invalid-response', reason: 'too large' });
    assert.deepEqual(snapshot.identityProvider, { kind: 'network-error' });
    assert.equal(snapshot.editorsUnavailable, true);
});

test('discovery: endpoint and depth limits', async () => {
    const chain: Record<string, Route> = { ...idp };
    for (let index = 0; index < 10; index++) {
        chain[`${ORIGIN}/chain/${index}/health/details`] = { status: 200, body: details(`chain-${index}`, {
            relatedServices: [{ service: `chain-${index + 1}`, healthUrl: `/chain/${index + 1}/health/details` }],
        }) };
    }
    let { discovery } = harness(chain, {
        core: [{ name: 'start', detailsUrl: '/chain/0/health/details' }], listEditors: async () => ({}),
        limits: { timeoutMs: 100, maxDepth: 3 },
    });
    let snapshot = await discovery.refresh();
    assert.equal(snapshot.endpoints.length, 4);
    assert.equal(snapshot.truncated, true);

    ({ discovery } = harness(chain, {
        core: [{ name: 'start', detailsUrl: '/chain/0/health/details' }], listEditors: async () => ({}),
        limits: { timeoutMs: 100, maxDepth: 10, maxEndpoints: 2 },
    }));
    snapshot = await discovery.refresh();
    assert.equal(snapshot.endpoints.length, 2);
    assert.equal(snapshot.truncated, true);
});

test('discovery: concurrent refreshes coalesce into one follow-up run', async () => {
    const { discovery, calls } = harness({
        ...idp, [`${ORIGIN}/health/details`]: { status: 200, delay: 20, body: details('frontend') },
    }, { core: [{ name: 'host', detailsUrl: `${ORIGIN}/health/details` }], listEditors: async () => ({}) });
    const first = discovery.refresh();
    const second = discovery.refresh();
    const third = discovery.refresh();
    const [a, b, c] = await Promise.all([first, second, third]);
    assert.equal(a.generation, 1);
    assert.equal(b.generation, 2);
    assert.equal(c, b);
    assert.equal(calls.filter(call => call.url.endsWith('/health/details')).length, 2);
});
