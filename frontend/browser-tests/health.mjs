// Health discovery against the real development stack behind the proxy.
// Replaced: authentication (a fake token, which every backend rejects) and the
// authenticated /file-types response (the real editor URLs). Everything else is real.
// Run: docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/health.mjs
import assert from 'node:assert/strict';
import { connect, createServer } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

const origin = 'http://localhost:8000';
const proxy = createServer(client => {
    const upstream = connect(80, 'proxy');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
}).listen(8000);
await once(proxy, 'listening');
const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    const page = await browser.newPage();
    page.on('pageerror', error => console.error(error));
    page.setDefaultTimeout(15000);
    await page.route(/\/src\/auth\.ts(\?|$)/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `export const keycloak={token:"fake-token",authenticated:true,updateToken:async()=>true},
            authEvents=new EventTarget(), logout=()=>{}, initAuth=async()=>true;`,
    }));
    await page.route('**/api/files/file-types', route => route.fulfill({ json: {
        unknown: { label: 'Unknown', icon: 'file', editor: null, exportFormats: [], defaultExportFormat: '' },
        diagram: { label: 'Diagram', icon: 'file', editor: `${origin}/services/diagram-adapter/`, exportFormats: ['svg'], defaultExportFormat: 'svg' },
        cite: { label: 'Source', icon: 'file', editor: `${origin}/services/source-editor/`, exportFormats: [], defaultExportFormat: '' },
        block: { label: 'Block', icon: 'file', editor: `${origin}/services/block-editor/`, exportFormats: [], defaultExportFormat: '' },
        publication: { label: 'Publication', icon: 'file', editor: `${origin}/services/block-editor/`, exportFormats: [], defaultExportFormat: '' },
    } }));
    const tokenRequests = [];
    page.on('request', request => {
        const auth = request.headers().authorization;
        if (auth && request.url().includes('/health')) tokenRequests.push(request.url());
    });
    await page.goto(origin + '/files');
    await page.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0);

    const snapshot = await page.evaluate(async () => {
        const health = await import('/src/health/serviceHealth.ts');
        // Wait for startup discovery so it cannot enqueue both test calls together.
        await health.refreshServiceHealth();
        const [first, second] = await Promise.all([health.refreshServiceHealth(), health.refreshServiceHealth()]);
        return { first: first.generation, ...second };
    });
    const summary = Object.fromEntries(snapshot.endpoints.map(endpoint => [
        endpoint.url.replace(origin, ''),
        `${endpoint.service} ${endpoint.trusted ? 'trusted' : 'anonymous'} ${endpoint.result.kind}` +
            (endpoint.result.kind === 'details' ? ` ${endpoint.result.details.status}` : '') +
            (endpoint.result.minimal ? ` minimal=${endpoint.result.minimal.status ?? endpoint.result.minimal.kind}` : '') +
            (endpoint.result.reason ? ` (${endpoint.result.reason})` : '') +
            (endpoint.result.httpStatus ? ` ${endpoint.result.httpStatus}` : ''),
    ]));
    console.log(JSON.stringify({ summary, identityProvider: snapshot.identityProvider, truncated: snapshot.truncated }, null, 2));

    assert.equal(snapshot.first + 1, snapshot.generation, 'concurrent refreshes coalesce');
    assert.match(summary['/health/details'], /^frontend anonymous details healthy/);
    assert.match(summary['/services/explorer/health/details'], /^explorer anonymous details healthy/);
    assert.match(summary['/services/source-editor/health/details'], /^source-editor anonymous details healthy/);
    assert.match(summary['/services/block-editor/health/details'], /^block-editor anonymous details healthy/);
    assert.match(summary['/services/diagram-adapter/health/details'], /^diagram-adapter anonymous details healthy/);
    // Trusted endpoints got the (fake) token, rejected it, and fell back to the public /health.
    for (const path of ['/api/files/health/details', '/ws/blocks/health/details']) {
        assert.match(summary[path], /trusted authentication-failed minimal=healthy/, path);
    }
    assert.ok(summary['/services/diagram-editor/health/details'], 'related service of diagram-adapter discovered');
    for (const url of tokenRequests) {
        const path = new URL(url).pathname;
        assert.ok(new URL(url).origin === origin && /^\/(api\/files|ws\/blocks|api\/diagram-backend)\//.test(path), `token sent to ${url}`);
    }
    assert.ok(tokenRequests.length >= 2);
    console.log('health discovery against the development stack passed');
} finally {
    await browser.close();
    proxy.close();
}
