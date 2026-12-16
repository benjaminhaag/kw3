// Workspace sidebar: real frontend and Explorer behind the development proxy.
// Simulated: authentication, the File API and every health endpoint (synthetic
// services, including a custom editor that no code knows about).
// Run: docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/workspace.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
const file = { id: randomUUID(), parentId: root, name: 'Draft', type: 'notes', title: null };
const proxy = createServer(client => {
    const upstream = connect(80, 'proxy');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
}).listen(8000);
await once(proxy, 'listening');

const details = (service, extra = {}) => ({
    service, version: '1.2.0', revision: '4712e16a24e66689c4b0fa9f298d289fba80450b',
    builtAt: '2026-12-13T12:00:00Z', checkedAt: null, status: 'healthy', dependencies: {}, relatedServices: [], ...extra,
});
let fileApiVersion = '1.3.0';
let hostGate = null;

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    // First visit only: the workspace sidebar was collapsed before.
    await context.addInitScript(() => {
        if (!sessionStorage.getItem('seeded')) {
            sessionStorage.setItem('seeded', '1');
            localStorage.setItem('kw3.workspaceSidebar.open', 'false');
        }
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    const healthRequests = [];
    page.on('request', request => {
        if (/\/health(\/details)?$|openid-configuration$/.test(new URL(request.url()).pathname)) {
            healthRequests.push(new URL(request.url()).pathname);
        }
    });
    await page.route(/\/src\/auth\.ts(\?|$)/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `export const keycloak={token:"test",authenticated:true,updateToken:async()=>true,tokenParsed:{preferred_username:"alice"}},
            authEvents=new EventTarget(), logout=()=>{}, initAuth=async()=>true;`,
    }));
    await page.route('**/api/files/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/health/details')) return route.fulfill({ json: details('file-api', {
            version: fileApiVersion, status: 'degraded', checkedAt: new Date().toISOString(),
            dependencies: {
                database: { required: true, status: 'healthy' },
                'export:diagram': { required: false, status: 'unhealthy' },
            },
        }) });
        if (path.endsWith('/file-types')) return route.fulfill({ json: {
            notes: { label: 'Notes', icon: 'file-text', editor: origin + '/custom/notes/', exportFormats: [] },
            block: { label: 'Block', icon: 'file-text', editor: origin + '/missing/block/', exportFormats: [] },
            unknown: { label: 'Unknown', icon: 'file', editor: null, exportFormats: [] },
        } });
        if (path.endsWith('/metadata')) return route.fulfill({
            headers: { ETag: '"m1"' },
            json: { type: 'notes', title: null, description: null, tags: [], metadata: {}, explicit: [] },
        });
        if (path.endsWith('/children')) return route.fulfill({ json: path.includes(root) ? [file] : [] });
        return route.fulfill({ json: path.endsWith(file.id) ? file : { id: root, parentId: null, name: '', type: 'directory' } });
    });
    await page.route(origin + '/health/details', async route => {
        if (hostGate) await hostGate;
        await route.fulfill({ json: details('frontend') });
    });
    await page.route(origin + '/services/explorer/health/details', route => route.fulfill({ json: details('explorer', { version: 'dev', revision: null, builtAt: null }) }));
    await page.route(origin + '/custom/notes/health/details', route => route.fulfill({ json: details('notes-editor', {
        relatedServices: [
            { service: 'notes-backend', healthUrl: '/custom/backend/health/details' },
            { service: 'notes-editor', healthUrl: '/custom/notes/health/details' },
        ],
    }) }));
    await page.route(origin + '/custom/backend/health/details', route => route.fulfill({ status: 401 }));
    await page.route(origin + '/custom/backend/health', route => route.fulfill({ json: { status: 'healthy' } }));
    await page.route(origin + '/missing/block/health/details', route => route.abort('connectionrefused'));
    await page.route('**/.well-known/openid-configuration', route => route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' }, json: { issuer: 'http://localhost:8081/realms/kw3' },
    }));
    await page.route('**/custom/notes/', route => route.fulfill({ contentType: 'text/html', body: '<p>Notes editor</p>' }));

    await page.goto(origin + '/files');
    const workspaceLogo = page.locator('header a img');
    const favicon = page.locator('link[data-kw3-icon][type="image/svg+xml"]');
    const verifyBranding = async suffix => {
        await page.waitForFunction(expected => {
            const logo = document.querySelector('header a img');
            return logo?.complete && logo.naturalWidth > 0 && logo.src.endsWith(expected) &&
                document.querySelector('link[data-kw3-icon][type="image/svg+xml"]').href.endsWith(expected);
        }, `kw3-workspace${suffix}.svg`);
        assert.deepEqual(await workspaceLogo.evaluate(logo => [logo.width, logo.height]), [32, 32]);
        assert.equal(await page.title(), 'kw3 Workspace');
        assert.ok((await page.request.get(new URL(await favicon.getAttribute('href'), page.url()).href)).ok());
    };
    await verifyBranding('-light');
    const explorer = page.frameLocator('iframe[title="File explorer"]');
    const draft = explorer.getByText('Draft', { exact: true });
    await draft.waitFor();
    const settle = () => page.waitForTimeout(400);

    // Collapsed on entry: a rail, and no health requests until it is opened.
    const showWorkspace = page.getByRole('button', { name: 'Show workspace' });
    await showWorkspace.waitFor();
    await settle();
    assert.deepEqual(healthRequests, []);
    await showWorkspace.click();
    const sidebar = page.locator('#workspace-sidebar');
    const status = sidebar.getByRole('status');
    await status.getByText(/^Checked /).waitFor();
    const initial = healthRequests.length;
    assert.ok(initial >= 7, String(initial));
    assert.equal(healthRequests.filter(path => path === '/health/details').length, 1);

    // Workspace: host release, build, address, unobtrusive version difference.
    const workspace = sidebar.getByRole('region', { name: 'Workspace' });
    await workspace.getByText('1.2.0', { exact: true }).waitFor();
    await workspace.getByText('4712e16a24e6').waitFor();
    await workspace.getByText('localhost:8000').waitFor();
    await workspace.getByText('Services report different releases (1.2.0, 1.3.0, dev).').waitFor();

    // Services: generic, hierarchical, deduplicated, faithful states.
    const services = sidebar.getByRole('list', { name: 'Services' });
    const row = name => services.locator('summary').filter({ hasText: new RegExp(`^${name}`) });
    for (const [name, state] of [
        ['frontend', 'Healthy'], ['file-api', 'Degraded'], ['explorer', 'Healthy'], ['notes-editor', 'Healthy'],
        ['notes-backend', 'Available, details restricted'], ['Editor for block', 'Unreachable'],
    ]) {
        await row(name).getByText(state, { exact: true }).waitFor();
    }
    assert.equal(await row('notes-editor').count(), 1, 'the self-reference is listed once');
    await sidebar.getByRole('list', { name: 'Related to notes-editor' }).getByText('notes-backend').waitFor();
    await row('explorer').getByText('Development build').waitFor();
    await row('file-api').getByText('1.3.0 · differs').waitFor();
    await row('notes-backend').getByText('Version unavailable').waitFor();
    await row('file-api').click();
    const dependencies = sidebar.getByRole('list', { name: 'file-api dependencies' });
    await dependencies.getByText('export:diagram').waitFor();
    await dependencies.locator('li').filter({ hasText: 'export:diagram' }).getByText('Unhealthy').waitFor();
    await dependencies.locator('li').filter({ hasText: 'database' }).getByText('Healthy').waitFor();
    const external = sidebar.getByRole('list', { name: 'External dependencies' });
    await external.getByText('Identity provider').waitFor();
    await external.getByText('Reachable').waitFor();

    // Selection, metadata context and resizing cause no health requests.
    await draft.click();
    await page.locator('#properties-sidebar').getByText(file.id).waitFor();
    const separator = page.getByRole('separator', { name: 'Resize workspace sidebar' });
    const width = Number(await separator.getAttribute('aria-valuenow'));
    await separator.press('ArrowRight');
    assert.equal(Number(await separator.getAttribute('aria-valuenow')), width + 16);
    await separator.press('ArrowLeft');
    await separator.press('ArrowRight');
    // The properties sidebar keeps its own width.
    const properties = page.getByRole('separator', { name: 'Resize properties sidebar' });
    assert.equal(Number(await properties.getAttribute('aria-valuenow')), 280);
    await sidebar.getByRole('button', { name: 'Hide workspace' }).click();
    await showWorkspace.click();
    await settle();
    assert.equal(healthRequests.length, initial, 'reopening reuses the snapshot');
    assert.equal(await explorer.locator('button[aria-pressed="true"]').filter({ hasText: 'Draft' }).count(), 1);

    // Manual refresh: progress, the old results stay, one run, newer results replace them.
    let release;
    hostGate = new Promise(resolve => { release = resolve; });
    fileApiVersion = '1.2.0';
    const refresh = sidebar.getByRole('button', { name: 'Refresh service status' });
    await refresh.click();
    await status.getByText(/^Refreshing… showing results from /).waitFor();
    assert.equal(await refresh.isDisabled(), true);
    await row('file-api').getByText('1.3.0 · differs').waitFor();
    release();
    hostGate = null;
    await status.getByText(/^Checked /).waitFor();
    await row('file-api').getByText('1.2.0', { exact: true }).waitFor();
    await workspace.getByText('Services report different releases (1.2.0, dev).').waitFor();
    assert.equal(healthRequests.filter(path => path === '/health/details').length, 2);

    // Preferences persist independently; dark theme renders.
    await page.reload();
    await draft.waitFor();
    await status.getByText(/^Checked /).waitFor();
    assert.equal(Number(await separator.getAttribute('aria-valuenow')), width + 16);
    assert.equal(await sidebar.getByRole('link', { name: 'Deployed revision' }).getAttribute('href'),
        'https://github.com/benjaminhaag/kw3/tree/4712e16a24e66689c4b0fa9f298d289fba80450b');
    if (process.env.KW3_BRANDING_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/kw3-workspace-light.png', animations: 'disabled' });
    }
    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), true);
    await verifyBranding('');
    if (process.env.KW3_BRANDING_SCREENSHOTS) {
        await page.screenshot({ path: '/tmp/kw3-workspace-dark.png', animations: 'disabled' });
    }
    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitem', { name: 'System' }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await verifyBranding('');
    await page.emulateMedia({ colorScheme: 'light' });
    await verifyBranding('-light');
    await row('frontend').getByText('Healthy').waitFor();

    // Only the main Explorer view: not in editors, not in the embedded Explorer.
    assert.equal(await explorer.getByRole('complementary', { name: 'Workspace' }).count(), 0);
    await draft.click();
    await page.locator('#properties-sidebar').getByText(file.id).waitFor();
    await draft.click();
    await page.waitForURL(origin + '/editor/' + file.id);
    await page.locator('#properties-sidebar').waitFor();
    // The URL changes before the editor page renders: wait for the editor frame.
    await page.locator('iframe[title="Document editor"]').waitFor();
    assert.equal(await page.getByRole('complementary', { name: 'Workspace' }).count(), 0);
    await page.goBack();
    await page.waitForURL(origin + '/files');
    await sidebar.waitFor();

    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log('Workspace sidebar visibility, discovery states, hierarchy, refresh, preferences and scope passed.');
} finally {
    await browser.close();
    proxy.close();
}
