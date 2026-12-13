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
    const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] });
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => console.error(error));
    let name = 'Knuth1984';
    let type = 'cite';
    let parentId = folder;
    let metadataRequests = 0;
    let metadataStatus = 200;
    const source = () => ({ id: fileId, type, name, title: "Not the citation key", parentId });
    await page.route(origin + '/test-host', route => route.fulfill({
        contentType: 'text/html',
        body: `<script>window.addEventListener('message', ({data}) => {
            if (data.event === 'openItem') document.body.dataset.link = data.id;
        });</script><iframe style="width: 100%;height: 85vh"
            src="/services/block-editor/test/citation-fixture.html?hostOrigin=${encodeURIComponent(origin)}"></iframe>`,
    }));
    await page.route('**/test/citation-fixture.html?*', route => route.fulfill({
        contentType: 'text/html',
        body: `<script type="module" src="/services/block-editor/@vite/client"></script>
            <script type="module">import RefreshRuntime from '/services/block-editor/@react-refresh';
            RefreshRuntime.injectIntoGlobalHook(window);
            window.$RefreshReg$ = () => {};
            window.$RefreshSig$ = () => type => type;
            window.__vite_plugin_react_preamble_installed__ = true;</script>
            <script src="/services/block-editor/config.js"></script>
            <div id="root"></div><script type="module" src="/services/block-editor/test/citation-fixture.jsx"></script>`,
    }));
    await page.route('**/api/files/**', async route => {
        assert.equal(route.request().headers().authorization, 'Bearer test-token');
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/file-types')) {
            return route.fulfill({ json: {
                cite: { label: 'Source', icon: 'book-open', exportFormats: [] },
            } });
        }
        if (path.endsWith(root + '/children')) {
            return route.fulfill({ json: [
                { id: folder, name: 'Books', type: 'directory', parentId: root },
                { id: 'plain', name: 'Other.txt', type: 'unknown', parentId: root },
            ] });
        }
        if (path.endsWith(folder + '/children')) return route.fulfill({ json: [source()] });
        if (path.endsWith(folder)) {
            return route.fulfill({ json: { id: folder, name: 'Books', type: 'directory', parentId: root } });
        }
        if (path.endsWith(fileId)) {
            metadataRequests++;
            return route.fulfill({ status: metadataStatus, json: source() });
        }
        return route.fulfill({ status: 404, json: {} });
    });
    await page.goto(origin + '/test-host');
    const host = page.frameLocator('iframe');
    const first = host.locator('#first .bn-editor');
    const second = host.locator('#second .bn-editor');
    await first.getByText('Before after', { exact: true }).waitFor();
    const frame = page.frames()[1];

    async function openPicker() {
        await frame.evaluate(() => window.placeCursor(7));
        await page.keyboard.type('/cite');
        await host.getByText('Citation', { exact: true }).click();
        await host.getByRole('dialog', { name: 'Select a source' }).waitFor();
    }
    await openPicker();
    await host.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await first.locator('[data-inline-content-type="citation"]').count(), 0);

    await openPicker();
    const explorer = host.frameLocator('iframe[title="File explorer"]');
    await explorer.getByText('Books', { exact: true }).waitFor();
    assert.equal(await explorer.getByText('Other.txt').count(), 0);
    await explorer.getByText('Books', { exact: true }).dblclick();
    await explorer.getByText('Knuth1984', { exact: true }).click({ modifiers: ['Control'] });
    await second.getByRole('link', { name: 'Knuth1984' }).waitFor();
    assert.equal(metadataRequests, 2);

    const serialized = async () => JSON.parse(await frame.evaluate(() => JSON.stringify(
        window.first.document.flatMap(block => block.content ?? []),
    )));
    const citation = { type: 'citation', props: { fileId } };
    assert.deepEqual((await serialized())[1], citation, JSON.stringify(await serialized()));
    assert.equal((await serialized())[0].text, 'Before ');
    assert.equal((await serialized())[2].text, ' after');
    await first.getByRole('link', { name: 'Knuth1984' }).click();
    await page.locator('body[data-link="' + fileId + '"]').waitFor();

    await first.focus();
    await page.keyboard.press('Control+z');
    await second.getByRole('link', { name: 'Knuth1984' }).waitFor({ state: 'detached' });
    await page.keyboard.press('Control+Shift+z');
    await second.getByRole('link', { name: 'Knuth1984' }).waitFor();

    await frame.evaluate(() => window.placeCursor(7, 8));
    await page.keyboard.press('Control+c');
    await page.keyboard.press('End');
    await page.keyboard.press('Control+v');
    await second.getByRole('link', { name: 'Knuth1984' }).nth(1).waitFor();
    assert.deepEqual((await serialized()).filter(item => item.type === 'citation'), [citation, citation]);

    const beforeRename = await serialized();
    name = 'Renamed.block';
    parentId = root;
    const refresh = () => page.frames()[1].evaluate(() => window.dispatchEvent(new Event('focus')));
    const requestsBeforeRefresh = metadataRequests;
    await refresh();
    await first.getByRole('link', { name: 'Renamed.block' }).nth(1).waitFor();
    assert.equal(metadataRequests, requestsBeforeRefresh + 1);
    assert.deepEqual(await serialized(), beforeRename);
    metadataStatus = 503;
    await refresh();
    await first.getByRole('button', { name: 'Source unavailable. Retry' }).first().waitFor();
    metadataStatus = 404;
    await first.getByRole('button', { name: 'Source unavailable. Retry' }).first().click();
    await second.getByText('[Unresolved citation]', { exact: true }).first().waitFor();
    metadataStatus = 200;
    await refresh();
    await first.getByRole('link', { name: 'Renamed.block' }).nth(1).waitFor();
    type = 'block';
    await refresh();
    await first.getByText('[Unresolved citation]', { exact: true }).nth(1).waitFor();
    assert.deepEqual(await serialized(), beforeRename);
    // The normal block editor renders headings without publication numbers.
    await frame.evaluate(() => window.first.insertBlocks(
        [{ type: 'heading', props: { level: 2 }, content: 'Normal heading' }], window.first.document[0], 'after'));
    await second.getByRole('heading', { level: 2, name: 'Normal heading', exact: true }).waitFor();
    assert.equal(await first.locator('h2', { hasText: 'Normal heading' }).textContent(), 'Normal heading');
    assert.equal(await page.frames()[1].locator('.kw-heading-number').count(), 0);
    console.log('Citation browser tests passed (Explorer and editors with isolated Yjs documents and mocked metadata).');
} finally {
    await browser.close();
    proxy.close();
}
