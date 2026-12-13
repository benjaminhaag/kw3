// Run: docker exec kw3-frontend-1 node --test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeLayout, opensAsOverlay, RAIL_WIDTH } from '../src/layout/sidebarLayout.ts';
import { endpointStatus, workspaceView } from '../src/workspace/workspaceModel.ts';
import type { DiscoveredEndpoint, HealthSnapshot } from '../src/health/discovery.ts';

const left = (open = true, width = 280) => ({ id: 'workspace', side: 'left' as const, open, width });
const right = (open = true, width = 280) => ({ id: 'properties', side: 'right' as const, open, width });

test('layout: opening a collapsed sidebar that needs overlays opens it as the overlay', () => {
    // 700 px: docked with one rail; both open would need 760 px.
    assert.equal(computeLayout(700, [left(false), right()]).mode, 'docked');
    assert.equal(opensAsOverlay(700, [left(false), right()], 'workspace'), true);
    assert.equal(opensAsOverlay(800, [left(false), right()], 'workspace'), false);
    // Already in overlay mode, or unknown sidebars: decided elsewhere.
    assert.equal(opensAsOverlay(700, [left(false), right()], 'missing'), false);
    // The same rule for any sidebar ID, e.g. an editor's.
    const editor = { id: 'editor-sidebar-left', side: 'left' as const, open: false, width: 280 };
    assert.equal(opensAsOverlay(700, [editor, right()], 'editor-sidebar-left'), true);
});

test('layout: preferred widths when space allows', () => {
    const layout = computeLayout(1280, [left(), right(true, 300)]);
    assert.equal(layout.mode, 'docked');
    assert.deepEqual(layout.widths, { workspace: 280, properties: 300 });
    assert.equal(layout.maxWidths.properties, 560);
    assert.equal(computeLayout(1000, [left(), right()]).maxWidths.properties, 1000 - 320 - 280);
});

test('layout: a single sidebar keeps the previous behaviour', () => {
    const layout = computeLayout(600, [right(true, 400)]);
    assert.equal(layout.mode, 'docked');
    assert.equal(layout.widths.properties, 280);
    assert.equal(layout.maxWidths.properties, 280);
});

test('layout: both shrink evenly, never below the minimum, then overlay', () => {
    let layout = computeLayout(900, [left(true, 400), right(true, 400)]);
    assert.equal(layout.mode, 'docked');
    assert.deepEqual(layout.widths, { workspace: 290, properties: 290 });
    layout = computeLayout(900, [left(true, 240), right(true, 500)]);
    assert.deepEqual(layout.widths, { workspace: 240, properties: 340 });
    layout = computeLayout(760, [left(), right()]);
    assert.equal(layout.mode, 'docked');
    assert.deepEqual(layout.widths, { workspace: 220, properties: 220 });
    layout = computeLayout(759, [left(), right()]);
    assert.equal(layout.mode, 'overlay');
    assert.ok(layout.widths.workspace <= 759 - 48);
});

test('layout: collapsed sidebars only need their rail', () => {
    assert.equal(computeLayout(600, [left(false), right()]).mode, 'docked');
    assert.equal(computeLayout(320 + RAIL_WIDTH + 219, [left(false), right()]).mode, 'overlay');
    assert.equal(computeLayout(400, [left(false), right(false)]).mode, 'docked');
    const overlay = computeLayout(300, [left(), right(true, 500)]);
    assert.equal(overlay.mode, 'overlay');
    assert.deepEqual(overlay.widths, { workspace: 252, properties: 252 });
});

const details = (service: string, extra: Record<string, unknown> = {}) => ({
    kind: 'details' as const, authenticated: false, details: {
        service, version: '1.0.0', revision: null, builtAt: null, checkedAt: null, status: 'healthy' as const,
        dependencies: {}, relatedServices: [], ...extra,
    },
});

function endpoint(url: string, result: DiscoveredEndpoint['result'], sources: DiscoveredEndpoint['sources'],
    service: string | null = null): DiscoveredEndpoint {
    return { url, service: result.kind === 'details' ? result.details.service : service, sources, depth: 0,
        trusted: false, result, serviceMismatch: false };
}

function snapshot(endpoints: DiscoveredEndpoint[], extra: Partial<HealthSnapshot> = {}): HealthSnapshot {
    return { generation: 1, startedAt: '2026-12-13T10:00:00.000Z', finishedAt: '2026-12-13T10:00:01.000Z', endpoints,
        identityProvider: { kind: 'minimal', status: 'healthy' }, truncated: false, editorsUnavailable: false, ...extra };
}

test('view: generic hierarchy, deduplicated, children keep their own status', () => {
    const view = workspaceView(snapshot([
        endpoint('/h', details('frontend', { version: 'dev', upstream: { thing: '2.0' } }), [{ kind: 'core', name: 'host' }]),
        endpoint('/a', details('custom-editor', { status: 'unhealthy' }), [{ kind: 'editor', fileType: 'notes' }, { kind: 'editor', fileType: 'memo' }]),
        endpoint('/b', details('custom-backend', { dependencies: {
            'export:notes': { required: false, status: 'unhealthy' }, database: { required: true, status: 'healthy' },
        }, status: 'degraded' }), [{ kind: 'related', from: '/a', service: 'custom-backend' }, { kind: 'related', from: '/c', service: 'custom-backend' }]),
        endpoint('/c', { kind: 'network-error' }, [{ kind: 'related', from: '/a', service: 'other' }], 'other'),
        // Cycle back to the root.
        endpoint('/a2', details('custom-editor'), [{ kind: 'related', from: '/b', service: 'custom-editor' }]),
    ]));
    assert.equal(view.host?.development, true);
    assert.deepEqual(view.host?.upstream, [['thing', '2.0']]);
    assert.deepEqual(view.services.map(service => service.name), ['frontend', 'custom-editor']);
    const editor = view.services[1];
    assert.deepEqual(editor.roles, ['Editor for notes, memo']);
    assert.equal(editor.status.text, 'Unhealthy');
    assert.deepEqual(editor.children.map(child => [child.name, child.status.text]),
        [['custom-backend', 'Degraded'], ['other', 'Unreachable']]);
    assert.deepEqual(editor.children[0].dependencies.map(d => [d.name, d.required, d.status.text]),
        [['export:notes', false, 'Unhealthy'], ['database', true, 'Healthy']]);
    assert.equal(editor.children[0].children.length, 1, 'the related editor instance is listed once');
    assert.equal(editor.children[1].children.length, 0, 'a shared service is not repeated');
    assert.equal(view.versionMismatch, true);
    assert.equal(editor.versionDiffers, true);
});

test('view: missing versions are not a mismatch; statuses are faithful', () => {
    const view = workspaceView(snapshot([
        endpoint('/h', details('frontend'), [{ kind: 'core', name: 'host' }]),
        endpoint('/x', { kind: 'authentication-required', minimal: { kind: 'minimal', status: 'healthy' } },
            [{ kind: 'related', from: '/h', service: 'backend' }], 'backend'),
    ], { identityProvider: { kind: 'timeout' } }));
    assert.equal(view.versionMismatch, false);
    const backend = view.services[0].children[0];
    assert.equal(backend.build, null);
    assert.equal(backend.versionDiffers, false);
    assert.equal(backend.status.tone, 'ok');
    assert.equal(backend.status.text, 'Available, details restricted');
    assert.equal(view.identityProvider.text, 'No response');

    assert.equal(endpointStatus({ kind: 'authentication-failed', minimal: { kind: 'network-error' } }).tone, 'error');
    assert.equal(endpointStatus({ kind: 'http-error', httpStatus: 404 }).text, 'HTTP 404');
    assert.equal(endpointStatus({ kind: 'invalid-response', reason: 'x' }).text, 'Invalid response');
    assert.equal(endpointStatus(details('x', { status: 'unknown' })).text, 'Unknown');
});

test('view: host failure and empty results', () => {
    const view = workspaceView(snapshot([
        endpoint('/h', { kind: 'timeout' }, [{ kind: 'core', name: 'host' }], null),
    ]));
    assert.equal(view.host, null);
    assert.equal(view.services[0].name, 'host');
    assert.equal(workspaceView(snapshot([])).services.length, 0);
});
