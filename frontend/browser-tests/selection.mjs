// Development proxy and real frontend + Explorer. Replace only authentication and File API.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
const folder = { id: randomUUID(), parentId: root, name: 'Books', type: 'directory' };
const file = { id: randomUUID(), parentId: root, name: 'Draft.cite', type: 'block' };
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
    page.setDefaultTimeout(12000);
    await page.route(/\/src\/auth\.ts(\?|$)/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `export const keycloak={token:"test"}, authEvents=new EventTarget(),
            logout=()=>{}, initAuth=async()=>true;`,
    }));
    // Observe the exact module instance loaded by Vite, including its HMR query.
    await page.route(/\/src\/entryContext\.ts(\?|$)/, async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() + '\nwindow.testEntryContext = EntryContext;' });
    });
    // Probe the actual provider from a child while retaining the real host.
    await page.route(/\/src\/components\/ExplorerHost\/ExplorerHost.tsx/, async route => {
        const response = await route.fetch();
        const body = await response.text();
        const react = body.match(/from "([^"]+\/react\.js[^"]*)"/)?.[1];
        assert.ok(react);
        await route.fulfill({ response, body:
            `import TestReact from "${react}";\n` +
            body.replace(/function ExplorerHost\(props\)\s*\{/, '$& window.context=TestReact.useContext(window.testEntryContext);') });
    });
    let status = 200;
    const entries = [folder, file];
    await page.route('**/api/files/**', route => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
        if (path.endsWith('/file-types')) return route.fulfill({ json: {
            block: { label: 'Block', icon: 'file-text', editor: origin + '/fake-editor', exportFormats: [] },
            unknown: { label: 'Unknown', icon: 'file', editor: null, exportFormats: [] },
        } });
        if (req.method() === 'POST') {
            const entry = { id: randomUUID(), ...req.postDataJSON() };
            entries.push(entry);
            return route.fulfill({ status: 201, json: entry });
        }
        if (path.endsWith('/children')) return route.fulfill({
            status, json: entries.filter(e => path.endsWith(e.parentId + '/children')),
        });
        return route.fulfill({ json: entries.find(e => path.endsWith(e.id)) });
    });
    await page.route('**/fake-editor*', route => route.fulfill({ body: 'Editor' }));
    await page.goto(origin + '/files');
    const explorer = page.frameLocator('iframe[title="File explorer"]');
    const books = explorer.getByText('Books', { exact: true });
    const draft = explorer.getByText('Draft.cite', { exact: true });
    const context = (id, verified = true) => page.waitForFunction(([id, verified]) =>
        window.context?.entry.id === id && window.context.verified === verified, [id, verified]);
    await books.waitFor();
    await context(root);
    assert.equal(await page.evaluate(() => window.context.readOnly), true);
    await page.getByRole('button', { name: 'New' }).click();
    assert.equal(await page.getByRole('menuitem', { name: 'Unknown' }).count(), 0);
    await page.getByRole('menuitem', { name: 'Block' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Created.v2');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await explorer.getByText('Created.v2', { exact: true }).waitFor();
    assert.deepEqual(entries.at(-1), { id: entries.at(-1).id, type: 'block', name: 'Created.v2', parentId: root });
    await context(root);
    await draft.click();
    await context(file.id);
    assert.equal(page.url(), origin + '/files');
    const refresh = () => page.evaluate(() => document.querySelector('iframe').contentWindow
        .postMessage({ action: 'refresh' }, location.origin));
    status = 503;
    await refresh();
    await explorer.getByText(/HTTP 503/).waitFor();
    await context(file.id, false);
    status = 200;
    await refresh();
    await context(file.id);
    await page.evaluate(() => document.querySelector('iframe').contentWindow.location.reload());
    await context(root);
    await page.evaluate(({ folder, root }) => {
        const source = document.querySelector('iframe').contentWindow;
        const data = { event: 'open', directoryId: root, entry: { id: folder.id, type: folder.type } };
        for (const message of [
            { data, source: window }, { data, origin: 'https://invalid.example' },
            { data: { ...data, directoryId: folder.id } }, { data: { ...data, entry: null } },
            { data: { ...data, entry: { id: 'bad', type: 'directory' } } },
            { data: { ...data, entry: { id: folder.id, type: 'bogus' } } },
            { data: { ...data, newTab: 'yes' } },
        ]) dispatchEvent(new MessageEvent('message', { source, origin: location.origin, ...message }));
    }, { folder, root });
    await books.click();
    await context(folder.id);
    assert.equal(page.url(), origin + '/files');
    await books.click();
    await page.waitForURL(origin + '/files/' + folder.id);
    await explorer.getByText('..', { exact: true }).waitFor();
    await context(folder.id);
    assert.equal(await page.evaluate(() => window.context.selected), null);
    await page.goBack();
    await context(root);
    await page.goForward();
    await context(folder.id);
    await explorer.getByText('..', { exact: true }).click();
    await context(root);
    const popup = page.waitForEvent('popup');
    await draft.click({ modifiers: ['Control'] });
    const tab = await popup;
    assert.equal(tab.url(), origin + '/editor/' + file.id);
    await tab.close();
    await draft.click();
    await page.waitForURL(origin + '/editor/' + file.id);
    await page.locator('iframe[title="Document editor"]').waitFor();
    console.log('Frontend context, refresh, validation, creation, history and opening passed.');
} finally {
    await browser.close();
    proxy.close();
}
