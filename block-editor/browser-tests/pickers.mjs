import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
const folder = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const fileId = 'fae8d3f0-8543-590e-9c5b-e550ddfbb377';
const proxy = createServer(client => {
    const upstream = connect(80, 'proxy');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
}).listen(8000);
await once(proxy, 'listening');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    for (const image of [false, true]) {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        page.on('pageerror', console.error);
        const type = image ? 'diagram' : 'block';
        const entry = { id: fileId, parentId: folder, name: 'Chosen.cite', type };
        const directory = { id: folder, name: 'Folder', type: 'directory', parentId: root };
        let requests = 0;
        await page.route(origin + '/test-host', route => route.fulfill({
            contentType: 'text/html',
            body: `<iframe width="960" height="700"
                src="/services/block-editor/test/pickers-fixture.html?${image ? 'image' : 'reference'}"></iframe>`,
        }));
        await page.route('**/test/pickers-fixture.html?*', route => route.fulfill({
            contentType: 'text/html',
            body: `<script type="module" src="/services/block-editor/@vite/client"></script>
                <script type="module">import RefreshRuntime from '/services/block-editor/@react-refresh';
                RefreshRuntime.injectIntoGlobalHook(window);
                window.$RefreshReg$ = () => {};
                window.$RefreshSig$ = () => type => type;
                window.__vite_plugin_react_preamble_installed__ = true;</script>
                <script src="/services/block-editor/config.js"></script>
                <div id="root"></div><script type="module" src="/services/block-editor/test/pickers-fixture.jsx"></script>`,
        }));
        await page.route('**/api/files/**', async route => {
            const path = new URL(route.request().url()).pathname;
            if (path.endsWith('/file-types')) return route.fulfill({ json: {
                block: { label: 'Block', icon: 'file-text', exportFormats: [] },
                diagram: { label: 'Diagram', icon: 'file', exportFormats: ['svg'] },
            } });
            if (path.endsWith(root + '/children')) return route.fulfill({ json: [directory] });
            if (path.endsWith(folder + '/children')) return route.fulfill({ json: [
                entry, { ...entry, id: crypto.randomUUID(), name: 'Hidden', type: image ? 'block' : 'diagram' },
            ] });
            if (path.endsWith(folder)) return route.fulfill({ json: directory });
            if (path.endsWith(fileId)) {
                requests++;
                await new Promise(resolve => setTimeout(resolve, 120));
                return route.fulfill({ json: requests === 1 ? { ...entry, type: 'cite' } : entry });
            }
            return route.fulfill({ status: 404 });
        });
        await page.goto(origin + '/test-host');
        const host = page.frameLocator('iframe');
        const explorer = host.frameLocator('iframe[title="File explorer"]');
        const row = explorer.getByText('Chosen.cite', { exact: true });
        await explorer.getByText('Folder', { exact: true }).click({ modifiers: ['Control'] });
        await row.waitFor();
        assert.equal(await explorer.getByText('Hidden').count(), 0);
        assert.equal(requests, 0);
        await row.click();
        await host.getByRole('alert').waitFor();
        await explorer.locator('button[aria-pressed=false]').filter({ hasText: 'Chosen.cite' }).waitFor();
        await row.click({ modifiers: ['Shift'] });
        await row.click({ modifiers: ['Control'] });
        const frame = page.frames().find(frame => frame.url().includes('pickers-fixture.html'));
        await frame.waitForFunction(() => window.results.length > 0);
        assert.equal(requests, 2);
        assert.deepEqual(await frame.evaluate(() => window.results), [
            { url: 'kw3-item:' + fileId, ...(image ? {} : { text: 'Manual text' }) },
        ]);
        console.log(type, 'picker passed rejection, retry, filters and single completion');
        await page.close();
    }
} finally {
    await browser.close();
    proxy.close();
}
