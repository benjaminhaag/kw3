// Editor sidebars in the host's layout (README "Editor sidebars"): the real
// frontend and Explorer, the block editor's outline fixture as an editor with a
// left sidebar, and a plain editor without one. Authentication and the File
// API are simulated; the fixture's collaboration is local Yjs.
// docker exec -i kw3-drawio-export-1 node --input-type=module < frontend/browser-tests/outline-overlay.mjs
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
const proxy = createServer(client => {
    const upstream = connect(80, 'proxy');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
}).listen(8000);
await once(proxy, 'listening');

// Editor types without the host's leave guard, so navigation needs no dialog.
const registry = {
    outlined: { label: 'Outlined', icon: 'file-text', editor: origin + '/outline-editor?mode=block', exportFormats: [] },
    plain: { label: 'Plain', icon: 'file', editor: origin + '/plain-editor/', exportFormats: [] },
    unknown: { label: 'Unknown', icon: 'file', editor: null, exportFormats: [] },
};
const entry = (name, type) => ({
    id: randomUUID(), parentId: root, name, type, title: null,
    modifiedDate: new Date('2026-12-01T10:00:00Z').toISOString(), size: 10,
});
const doc = entry('Doc', 'outlined');
const plain = entry('Plain', 'plain');
const entries = new Map([doc, plain].map(item => [item.id, item]));
const meta = { title: null, description: null, tags: [], metadata: {}, effectiveMetadata: {} };
const patches = [];

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => { errors.push(error); console.error(error); });
    page.setDefaultTimeout(10_000);
    await context.route(/\/src\/auth\.ts(\?|$)/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `export const keycloak={token:"test"}, authEvents=new EventTarget(),
            logout=()=>{}, initAuth=async()=>true;`,
    }));
    // An editor with a left sidebar: the outline fixture, served from the editor's URL.
    await context.route('**/outline-editor?*', route => route.fulfill({
        contentType: 'text/html',
        body: `<script type="module" src="/services/block-editor/@vite/client"></script>
            <script type="module">import RefreshRuntime from '/services/block-editor/@react-refresh';
            RefreshRuntime.injectIntoGlobalHook(window);
            window.$RefreshReg$ = () => {};
            window.$RefreshSig$ = () => type => type;
            window.__vite_plugin_react_preamble_installed__ = true;</script>
            <script src="/services/block-editor/config.js"></script>
            <div id="root"></div><script type="module" src="/services/block-editor/test/outline-fixture.jsx"></script>`,
    }));
    // An editor without a sidebar: it never declares one.
    await context.route('**/plain-editor/*', route => route.fulfill({ contentType: 'text/html', body: `<p>Plain editor</p><script>
        const host = new URLSearchParams(location.search).get('hostOrigin');
        parent.postMessage({ event: 'ready' }, host);
        addEventListener('message', ({ data }) => (top.plainActions ??= []).push(data.action));
    </script>` }));
    await context.route('**/api/files/**', route => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace(/^\/api\/files/, '');
        const json = (status, body, headers = {}) => route.fulfill({ status, json: body, headers });
        if (path === '/file-types') return json(200, registry);
        const metadata = /^\/files\/([^/]+)\/metadata$/.exec(path);
        if (metadata) {
            if (request.method() !== 'GET') {
                patches.push(request.postDataJSON());
                return json(500, {});
            }
            const etag = '"' + createHash('sha256').update(metadata[1]).digest('hex') + '"';
            return json(200, meta, { ETag: etag, 'Cache-Control': 'no-store' });
        }
        if (path === `/files/${root}/children`) return json(200, [...entries.values()]);
        if (path === `/files/${root}`) {
            return json(200, { id: root, name: '', title: null, parentId: null, type: 'directory', modifiedDate: null });
        }
        const file = /^\/files\/([^/]+)$/.exec(path);
        if (file && entries.has(file[1])) return json(200, entries.get(file[1]));
        return json(404, {});
    });

    const settle = () => page.waitForTimeout(250);
    const editor = page.frameLocator('iframe[title="Document editor"]');
    const editorFrame = () => page.frames().find(frame => frame.url().includes('/outline-editor'));
    const outline = editor.getByRole('navigation', { name: 'Document outline' });
    const showOutline = editor.getByRole('button', { name: 'Show outline' });
    const properties = page.getByRole('complementary', { name: 'Properties' });
    const title = properties.getByLabel('Title', { exact: true });
    const showProperties = page.getByRole('button', { name: /^Show properties/ });
    const propertiesBackdrop = page.getByTestId('properties-sidebar-backdrop');
    const hostFocus = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ??
        document.activeElement?.tagName);
    const editorFocus = () => editorFrame().evaluate(() => document.activeElement?.getAttribute('aria-label') ??
        document.activeElement?.tagName);
    const updates = () => editorFrame().evaluate(() => window.updates);

    // "rail", "docked:<width>" or "overlay:<width>" of a host sidebar and of the editor's.
    const hostSidebar = id => page.evaluate(id => {
        const element = document.getElementById(id);
        if (!element) return 'none';
        if (element.querySelector('button[aria-label^="Show "]')) return 'rail';
        const kind = getComputedStyle(element).position === 'absolute' ? 'overlay' : 'docked';
        return `${kind}:${Math.round(element.getBoundingClientRect().width)}`;
    }, id);
    const editorSidebar = () => editorFrame().evaluate(() => {
        const element = document.getElementById('outline-sidebar');
        if (!element) return 'none';
        if (element.querySelector('button[aria-label="Show outline"]')) return 'rail';
        const kind = getComputedStyle(element).position === 'fixed' ? 'overlay' : 'docked';
        return `${kind}:${Math.round(element.getBoundingClientRect().width)}`;
    });
    const explorerState = async () => [await hostSidebar('workspace-sidebar'), await hostSidebar('properties-sidebar')];
    const editorState = async () => [await editorSidebar(), await hostSidebar('properties-sidebar')];
    async function expectState(read, expected) {
        let actual;
        for (let attempt = 0; attempt < 40; attempt++) {
            actual = await read();
            if (JSON.stringify(actual) === JSON.stringify(expected)) return;
            await page.waitForTimeout(50);
        }
        assert.deepEqual(actual, expected);
    }
    // Opens the outline overlay from the keyboard, with focus in the editor
    // (the host's backdrop covers the frame for pointers).
    async function openOutlineByKeyboard() {
        await showOutline.focus();
        await page.keyboard.press('Enter');
        await outline.waitFor();
    }
    async function openEditor(item) {
        await page.evaluate(id => {
            history.pushState({}, '', '/editor/' + id);
            dispatchEvent(new PopStateEvent('popstate'));
        }, item.id);
        await page.waitForURL(origin + '/editor/' + item.id);
        await page.locator('iframe[title="Document editor"]').waitFor();
    }
    async function seed() {
        await editor.locator('#first .bn-editor').waitFor();
        await editorFrame().evaluate(() => window.first.replaceBlocks(window.first.document, [
            { type: 'heading', props: { level: 1 }, content: 'Alpha' },
            ...Array.from({ length: 30 }, (_, index) => ({ type: 'paragraph', content: `Text ${index}` })),
            { type: 'heading', props: { level: 2 }, content: 'Beta' },
        ]));
    }

    // ----- Equivalent configurations: Explorer (Workspace + Properties) and
    // editor (its sidebar + Properties) lay out identically at every width.
    const widths = [1280, 1000, 820, 800, 761, 760, 759, 700, 600, 581, 580, 579, 540, 500, 420];
    async function sweep(read) {
        const states = [];
        for (const width of widths) {
            await page.setViewportSize({ width, height: 800 });
            await settle();
            states.push(`${width}: ${(await read()).join(' | ')}`);
        }
        await page.setViewportSize({ width: 1280, height: 800 });
        await settle();
        return states;
    }
    await page.goto(origin + '/files');
    await page.locator('#workspace-sidebar').waitFor();
    const explorerOpen = await sweep(explorerState);
    await openEditor(doc);
    await seed();
    const editorOpen = await sweep(editorState);
    assert.deepEqual(editorOpen, explorerOpen);
    // Both are really exercised: shrinking, overlays and the preferred widths.
    assert.match(explorerOpen.join('\n'), /800: docked:240 \| docked:240/);
    assert.match(explorerOpen.join('\n'), /700: rail \| rail/);
    assert.match(explorerOpen.join('\n'), /1280: docked:280 \| docked:280/);

    // The same with the left sidebar collapsed (each in its own preferences).
    await editor.getByRole('button', { name: 'Hide outline' }).click();
    const editorCollapsed = await sweep(editorState);
    await page.goto(origin + '/files');
    await page.getByRole('button', { name: 'Hide workspace' }).click();
    const explorerCollapsed = await sweep(explorerState);
    assert.deepEqual(editorCollapsed, explorerCollapsed);
    assert.match(explorerCollapsed.join('\n'), /700: rail \| docked:280/);
    console.log('ok: Explorer and editor lay out identically at every width, open and collapsed');

    // ----- Opening a collapsed sidebar when that needs overlays (700 px: one
    // rail and Properties docked fit; both open do not): it opens as the overlay.
    await page.setViewportSize({ width: 700, height: 800 });
    await expectState(explorerState, ['rail', 'docked:280']);
    await page.getByRole('button', { name: 'Show workspace' }).click();
    await expectState(explorerState, ['overlay:280', 'rail']);
    assert.equal(await page.evaluate(() => localStorage.getItem('kw3.workspaceSidebar.open')), 'true');
    await page.keyboard.press('Escape');
    await expectState(explorerState, ['rail', 'rail']);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectState(explorerState, ['docked:280', 'docked:280']);

    await openEditor(doc);
    await seed();
    await page.setViewportSize({ width: 700, height: 800 });
    await expectState(editorState, ['rail', 'docked:280']);
    await showOutline.click();
    await expectState(editorState, ['overlay:280', 'rail']);
    assert.equal(await editorFocus(), 'Hide outline');
    assert.equal(await page.evaluate(() => localStorage.getItem('kw3.outline.open')), 'true');
    await page.keyboard.press('Escape');
    await expectState(editorState, ['rail', 'rail']);
    assert.equal(await editorFocus(), 'Show outline');
    // Widening restores the preferred, docked layout.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectState(editorState, ['docked:280', 'docked:280']);
    console.log('ok: opening a collapsed sidebar that needs overlays opens it, in Explorer and editor');

    // ----- Overlays in both directions, focus, drafts and document changes.
    await editorFrame().evaluate(() => window.first.insertBlocks(
        [{ type: 'paragraph', content: 'Unsaved document change' }], window.first.document[0], 'after'));
    const steady = await updates();
    await title.fill('Draft kept');
    await page.setViewportSize({ width: 500, height: 800 });
    await expectState(editorState, ['rail', 'rail']);

    // Editor overlay first, then the host's: the host's replaces it.
    await showOutline.click();
    await outline.waitFor();
    await showProperties.click();
    await title.waitFor();
    await outline.waitFor({ state: 'detached' });
    assert.equal(await hostFocus(), 'Hide properties');
    assert.equal(await title.inputValue(), 'Draft kept');

    // Host overlay first, then the editor's: the editor's replaces it, focus stays in the editor.
    await openOutlineByKeyboard();
    await title.waitFor({ state: 'detached' });
    await propertiesBackdrop.waitFor({ state: 'detached' });
    assert.equal(await hostFocus(), 'IFRAME');
    assert.equal(await editorFocus(), 'Hide outline');
    await showProperties.click();
    await outline.waitFor({ state: 'detached' });
    assert.equal(await title.inputValue(), 'Draft kept');

    // Rapid alternation: never two overlays.
    for (let round = 0; round < 5; round++) {
        await openOutlineByKeyboard();
        await title.waitFor({ state: 'detached' });
        await showProperties.click();
        await title.waitFor();
        await outline.waitFor({ state: 'detached' });
    }
    await page.keyboard.press('Escape');
    await title.waitFor({ state: 'detached' });
    await page.evaluate(() => {
        document.querySelector('button[aria-label^="Show properties"]').click();
        document.querySelector('iframe[title="Document editor"]').contentDocument
            .querySelector('button[aria-label="Show outline"]').click();
    });
    await settle();
    assert.ok((await title.count()) + (await outline.count()) <= 1);
    const after = await editorState();
    assert.ok(!(after[0].startsWith('overlay') && after[1].startsWith('overlay')), after.join(' | '));
    console.log('ok: overlays in both directions, rapid switching, focus');

    // Wider again: preferred widths and visibility return; nothing was lost.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectState(editorState, ['docked:280', 'docked:280']);
    assert.equal(await title.inputValue(), 'Draft kept');
    assert.match(await editorFrame().evaluate(() => window.firstSerialized()), /Unsaved document change/);
    assert.equal(await updates(), steady);
    // Responsive layouts never wrote preferences: open by choice, width never stored (default).
    assert.deepEqual(await page.evaluate(() => [localStorage.getItem('kw3.outline.open'),
        localStorage.getItem('kw3.outline.width')]), ['true', null]);
    console.log('ok: preferences restored, metadata draft and document change kept');

    // ----- Lifecycle: an editor reload declares anew; editors without a
    // sidebar leave the layout to the host's sidebars alone.
    await page.setViewportSize({ width: 700, height: 800 });
    await expectState(editorState, ['rail', 'rail']);
    await editorFrame().evaluate(() => location.reload());
    await editor.locator('#first .bn-editor').waitFor();
    await expectState(editorState, ['rail', 'rail']);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectState(editorState, ['docked:280', 'docked:280']);

    await openEditor(plain);
    await page.frameLocator('iframe[title="Document editor"]').getByText('Plain editor').waitFor();
    await page.setViewportSize({ width: 700, height: 800 });
    // Without an editor sidebar, Properties docks at 700 px (no other sidebar).
    await expectState(() => hostSidebar('properties-sidebar'), 'docked:280');
    assert.deepEqual((await page.evaluate(() => window.plainActions ?? [])).filter(action => action === 'sidebarLayout'), []);
    await page.setViewportSize({ width: 1280, height: 800 });

    await openEditor(doc);
    await editor.locator('#first .bn-editor').waitFor();
    await page.setViewportSize({ width: 700, height: 800 });
    await expectState(editorState, ['rail', 'rail']);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectState(editorState, ['docked:280', 'docked:280']);
    console.log('ok: editor reload, navigation between editors with and without a sidebar');

    assert.deepEqual(patches, []);
    assert.deepEqual(errors, []);
    console.log('Editor sidebar layout passed (real frontend and Explorer, outline fixture and plain editor, simulated auth and File API).');
} finally {
    await browser.close();
    proxy.close();
}
