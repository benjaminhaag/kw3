// Run through diagram-export with the development proxy, as in source-editor/README.md.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { connect, createServer } from 'node:net';
import { once } from 'node:events';

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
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
    page.setDefaultTimeout(10000);
    const entries = ['block', 'cite', 'directory'].map(type => ({
        id: randomUUID(), type, name: 'Report.cite', parentId: root,
    }));
    await page.route(origin + '/test-host', route => route.fulfill({
        contentType: 'text/html',
        body: `<script>window.onmessage = ({ data, source }) => {
            if (data.event === 'ready') source.postMessage({
                action: 'init', accessToken: 'test', theme: 'light', directoryId: '${root}', readOnly: false
            }, location.origin);
            if (data.event === 'open') document.body.dataset.opened = data.entry.id;
            (window.events ??= []).push(data);
        };</script><iframe width="900" height="600"
            src="/services/explorer/?hostOrigin=${encodeURIComponent(origin)}"></iframe>`,
    }));
    let status = 200;
    let listing = entries;
    let delay = false;
    let release;
    await page.route('**/api/files/**', async route => {
        const request = route.request();
        if (request.url().endsWith('/file-types')) return route.fulfill({ json: {
            block: { label: 'Block', icon: 'file-text', exportFormats: [] },
            cite: { label: 'Source', icon: 'book-open', exportFormats: [] },
        } });
        if (request.method() === 'DELETE') {
            assert.ok(request.url().endsWith(entries[1].id));
            listing = listing.filter(item => item.id !== entries[1].id);
            return route.fulfill({ status: 204 });
        }
        if (request.method() === 'PATCH' && request.postDataJSON().parentId) {
            assert.ok(request.url().endsWith(entries[0].id));
            assert.equal(request.postDataJSON().parentId, entries[2].id);
            listing = listing.filter(item => item.id !== entries[0].id);
            return route.fulfill({ json: { ...entries[0], parentId: entries[2].id } });
        }
        if (request.method() === 'PATCH') {
            assert.ok(request.url().endsWith(entries[0].id));
            assert.deepEqual(request.postDataJSON(), { name: 'Report.v2.block' });
            entries[0].name = request.postDataJSON().name;
            return route.fulfill({ json: entries[0] });
        }
        if (delay) {
            delay = false;
            await new Promise(resolve => { release = resolve; });
            return route.fulfill({ json: [] });
        }
        return route.fulfill({ status, json: listing });
    });
    await page.goto(origin + '/test-host');
    const explorer = page.frameLocator('iframe');
    await explorer.getByText('Report.cite', { exact: true }).nth(2).waitFor();
    await explorer.locator('svg[aria-label="Source"]').waitFor();
    const button = label => explorer.locator('button').filter({ has: explorer.locator('svg[aria-label="' + label + '"]') });
    const row = button('Block');
    const events = () => page.evaluate(() => window.events.filter(m => ['select', 'open'].includes(m.event)));
    const action = data => page.evaluate(data => document.querySelector('iframe').contentWindow.postMessage(data, location.origin), data);
    const reset = () => page.evaluate(() => { window.events = []; });
    const expectEvents = async expected => {
        await page.waitForFunction(count =>
            window.events.filter(m => ['select', 'open'].includes(m.event)).length >= count, expected.length);
        assert.deepEqual(await events(), expected);
        await reset();
    };
    const intent = (event, item, extra = {}) => ({
        event, directoryId: root, entry: item && { id: item.id, type: item.type }, ...extra,
    });
    const select = intent('select', entries[0]), open = intent('open', entries[0]);
    const clear = intent('select', null);
    await row.click();
    await expectEvents([select]);
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    await row.click();
    await expectEvents([open]);
    await row.press('Shift+Enter');
    await expectEvents([select, open]);
    await row.click({ modifiers: ['Shift'] });
    await expectEvents([select, open]);
    for (const modifier of ['Control', 'Meta']) {
        await row.click({ modifiers: [modifier] });
        await expectEvents([select, { ...open, newTab: true }]);
    }
    await button('Folder').click();
    await expectEvents([intent('select', entries[2])]);
    await button('Folder').click();
    await expectEvents([intent('open', entries[2])]);
    await row.click({ modifiers: ['Shift'] });
    await expectEvents([select, open]);
    const background = explorer.locator('.overflow-auto').first();
    await background.click({ position: { x: 5, y: 5 } });
    await expectEvents([clear]);
    await background.click({ position: { x: 5, y: 5 } });
    await row.press('Enter');
    await row.press('Space');
    await expectEvents([select, open]);
    await action({ action: 'clearSelection', directoryId: root, id: entries[0].id });
    await expectEvents([clear]);
    // setSelection is silent when valid, and clears with a select event when not.
    const pressedRow = explorer.locator('button[aria-pressed="true"]');
    await action({ action: 'setSelection', directoryId: root, entry: { id: entries[0].id, type: entries[0].type } });
    await row.and(pressedRow).waitFor();
    await action({ action: 'setSelection', directoryId: entries[2].id, entry: null });
    await action({ action: 'setSelection', directoryId: root, entry: { id: 'bad', type: 'block' } });
    await page.waitForTimeout(200);
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await events(), []);
    await row.click();
    await expectEvents([open]);
    await action({ action: 'setSelection', directoryId: root, entry: null });
    await pressedRow.waitFor({ state: 'detached' });
    await action({ action: 'setSelection', directoryId: root, entry: { id: entries[0].id, type: 'cite' } });
    await expectEvents([clear]);
    await action({ action: 'setSelection', directoryId: root, entry: { id: entries[1].id, type: entries[1].type } });
    await button('Source').and(pressedRow).waitFor();
    await action({ action: 'setSelection', directoryId: root, entry: { id: randomUUID(), type: 'block' } });
    await expectEvents([clear]);
    assert.equal(await pressedRow.count(), 0);
    await row.evaluate(node => { node.click(); node.click(); });
    await expectEvents([select, open]);
    await action({ action: 'updateTheme', theme: 'dark' });
    await action({ action: 'updateAccessToken', accessToken: 'replacement' });
    await explorer.locator('html.dark').waitFor({ state: 'attached' });
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    await row.click({ button: 'right' });
    await explorer.getByRole('menuitem', { name: 'Rename' }).click();
    const input = explorer.getByLabel('Name', { exact: true });
    assert.equal(await input.inputValue(), 'Report.cite');
    await input.fill('Report.v2.block');
    await explorer.getByRole('button', { name: 'Rename', exact: true }).click();
    await explorer.getByText('Report.v2.block', { exact: true }).waitFor();
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await events(), []);
    await explorer.getByText('Report.v2.block', { exact: true }).click();
    await expectEvents([open]);
    await page.locator('body[data-opened="' + entries[0].id + '"]').waitFor();
    const refresh = async expected => {
        await reset();
        await action({ action: 'refresh' });
        await page.waitForFunction(expected => window.events.some(m => m.event === 'listingStatus' && m.status === expected), expected);
    };
    status = 503;
    await refresh('error');
    assert.deepEqual(await events(), []);
    assert.equal(await row.count(), 0);
    status = 200;
    listing = [...entries].reverse();
    await refresh('ready');
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    delay = true;
    const pending = page.waitForRequest('**/children');
    await action({ action: 'refresh' });
    await pending;
    await refresh('ready');
    release();
    await row.click();
    await expectEvents([open]);
    await action({ action: 'updateFilter', filter: { types: ['cite'] } });
    await expectEvents([clear]);
    await button('Source').click();
    await expectEvents([intent('select', entries[1])]);
    await button('Source').click({ button: 'right' });
    await explorer.getByRole('menuitem', { name: 'Delete' }).click();
    await explorer.getByRole('button', { name: 'Delete', exact: true }).click();
    await expectEvents([clear]);
    await action({ action: 'updateFilter', filter: {} });
    await row.click();
    await expectEvents([select]);
    await row.dragTo(button('Folder'));
    await expectEvents([clear]);
    await button('Folder').click();
    await expectEvents([intent('select', entries[2])]);
    status = 403;
    await refresh('error');
    await expectEvents([clear]);
    status = 200;
    listing = entries;
    await refresh('ready');
    await button('Folder').click({ modifiers: ['Control'] });
    await expectEvents([intent('select', entries[2]), intent('open', entries[2])]);
    await action({ action: 'navigate', directoryId: entries[2].id });
    await page.waitForFunction(id => window.events.some(m => m.directoryId === id && m.status === 'ready'), entries[2].id);
    assert.equal(await button('Folder').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await events(), []);
    console.log('Explorer gestures, highlight, rename, recovery, races, filters and resets passed.');
} finally {
    await browser.close();
    proxy.close();
}
