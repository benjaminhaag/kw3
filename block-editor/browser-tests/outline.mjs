import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

// The editor outline in block and publication mode (test/outline-fixture.jsx):
// a synchronized second editor for remote changes, a mocked File API and a
// minimal host page that records and sends the overlay coordination messages.
// Run: docker exec -i kw3-diagram-export-1 node --input-type=module < block-editor/browser-tests/outline.mjs

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
const sourceA = 'bbe8d3f0-8543-590e-9c5b-e550ddfbb371';
const missing = 'bbe8d3f0-8543-590e-9c5b-e550ddfbb372';

const text = value => [{ type: 'text', text: value, styles: {} }];
const heading = (id, level, title) => ({ id, type: 'heading', props: { level }, content: text(title), children: [] });
const paragraphs = (prefix, count) => Array.from({ length: count }, (_, index) =>
    ({ id: `${prefix}-${index}`, type: 'paragraph', props: {}, content: text(`${prefix} text ${index}`), children: [] }));
const files = {
    [sourceA]: { name: 'Overview', etag: 1, blocks: [
        heading('a-1', 1, 'Components'), ...paragraphs('a1', 25),
        heading('a-2', 1, 'Interfaces'), ...paragraphs('a2', 25),
    ] },
};
const contentRequests = {};

const proxy = createServer(client => {
    const upstream = connect(80, 'proxy');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
}).listen(8000);
await once(proxy, 'listening');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => { errors.push(error); console.error(error); });
    await page.route(origin + '/test-host?*', route => {
        const mode = new URL(route.request().url()).searchParams.get('mode');
        return route.fulfill({
            contentType: 'text/html',
            body: `<body style="margin:0"><button id="host-button">Host</button><script>
                window.received = [];
                addEventListener('message', event => {
                    if (event.source === document.querySelector('iframe').contentWindow) received.push(event.data);
                });
                window.sendToEditor = message => document.querySelector('iframe').contentWindow.postMessage(message, ${JSON.stringify(origin)});
            </script><iframe style="display:block;width:1100px;height:800px;border:0"
                src="/services/block-editor/test/outline-fixture.html?mode=${mode}&hostOrigin=${encodeURIComponent(origin)}"></iframe></body>`,
        });
    });
    await page.route('**/test/outline-fixture.html?*', route => route.fulfill({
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
    await page.route('**/api/files/**', async route => {
        const path = new URL(route.request().url()).pathname;
        const id = path.split('/')[4];
        if (route.request().method() !== 'GET') return route.fulfill({ status: 405 });
        if (path.endsWith('/file-types')) {
            return route.fulfill({ json: { block: { label: 'Block', icon: 'file-text', exportFormats: [] } } });
        }
        const file = files[id];
        if (!file) return route.fulfill({ status: 404, json: {} });
        const etag = `${id.slice(-4)}${file.etag}`;
        if (path.endsWith('/content')) {
            contentRequests[id] = (contentRequests[id] ?? 0) + 1;
            return route.fulfill({
                headers: { ETag: `"${etag}"`, 'Last-Modified': new Date(0).toUTCString() },
                body: JSON.stringify(file.blocks),
            });
        }
        return route.fulfill({ json: { id, name: file.name, title: null, type: 'block', parentId: root, etag } });
    });

    const host = page.frameLocator('iframe');
    const frame = () => page.frames()[1];
    const first = host.locator('#first');
    const sidebar = host.locator('aside#outline-sidebar');
    const nav = host.getByRole('navigation', { name: 'Document outline' });
    const row = name => nav.getByRole('button', { name, exact: true });
    const run = (name, script, arg) => frame().evaluate(([name, script, arg]) =>
        new Function('editor', 'arg', script)(window[name], arg), [name, script, arg]);
    const updates = () => frame().evaluate(() => window.updates);
    const serialized = () => frame().evaluate(() => window.firstSerialized());
    const scrollY = () => frame().evaluate(() => window.scrollY);
    // "<depth>|<number> <title>" per row, in order.
    const rows = () => nav.locator('[data-outline-key]').evaluateAll(buttons =>
        buttons.map(button => `${button.dataset.outlineDepth}|${button.textContent}`));
    async function expectRows(expected) {
        let actual;
        for (let attempt = 0; attempt < 50; attempt++) {
            actual = await rows();
            if (JSON.stringify(actual) === JSON.stringify(expected)) return;
            await page.waitForTimeout(100);
        }
        assert.deepEqual(actual, expected);
    }
    const current = () => nav.locator('[aria-current="location"]').textContent();
    async function expectCurrent(expected) {
        await nav.locator('[aria-current="location"]', { hasText: expected }).waitFor();
        assert.equal(await current(), expected);
    }
    // Top of a rendered block relative to the frame's viewport.
    const topOf = (selector) => frame().evaluate(selector =>
        document.querySelector(selector)?.querySelector('.bn-block-content')?.getBoundingClientRect().top ?? null, selector);
    const block = id => `#first .bn-block-outer[data-id="${id}"]`;
    // Navigation puts the target 8 px below the 36 px status bar.
    async function expectAtTop(selector) {
        const top = await topOf(selector);
        assert.ok(top !== null && Math.abs(top - 44) <= 2, `${selector} at ${top}`);
    }
    const showOutline = host.getByRole('button', { name: 'Show outline' });

    // ----- Block documents -----
    await page.goto(origin + '/test-host?mode=block');
    await first.locator('.bn-editor').waitFor();
    await run('first', `editor.replaceBlocks(editor.document, arg)`, [
        heading('h-a', 2, 'Starts at two'), ...paragraphs('pa', 30),
        heading('h-b', 1, 'Chapter'), ...paragraphs('pb', 30),
        heading('h-c', 3, 'Skipped level'), ...paragraphs('pc', 30),
        { id: 't', type: 'bulletListItem', props: {}, content: text('Parent item'),
            children: [heading('h-d', 2, 'Nested heading'), ...paragraphs('pd', 3)] },
        ...paragraphs('pe', 30),
        heading('h-e', 1, ''), ...paragraphs('pf', 40),
    ]);
    const blockRows = ['1|Starts at two', '1|Chapter', '2|Skipped level', '2|Nested heading', '1|Heading'];
    await expectRows(blockRows);
    assert.match(await row('Heading').locator('span').last().getAttribute('class'), /italic/);
    assert.equal(await host.locator('.kw-heading-number').count(), 0);
    assert.equal(await sidebar.evaluate(element => element.getBoundingClientRect().width), 280);
    console.log('ok: block outline hierarchy, skipped levels, nested headings, empty titles');

    // Remote title and structure changes, undo and redo; the document never scrolls for them.
    const yBefore = await scrollY();
    await run('second', `editor.updateBlock('h-b', { content: 'Chapter one' })`);
    await expectRows(['1|Starts at two', '1|Chapter one', ...blockRows.slice(2)]);
    // A separate undo step (Yjs merges changes within 500 ms).
    await page.waitForTimeout(700);
    await run('second', `editor.insertBlocks([arg], 'h-c', 'before')`, heading('h-new', 1, 'Inserted'));
    const inserted = ['1|Starts at two', '1|Chapter one', '1|Inserted', '2|Skipped level', '2|Nested heading', '1|Heading'];
    await expectRows(inserted);
    await run('second', `editor.undo()`);
    await expectRows(['1|Starts at two', '1|Chapter one', ...blockRows.slice(2)]);
    await run('second', `editor.redo()`);
    await expectRows(inserted);
    await run('first', `editor.removeBlocks(['h-new'])`);
    await expectRows(['1|Starts at two', '1|Chapter one', ...blockRows.slice(2)]);
    assert.equal(await scrollY(), yBefore);
    console.log('ok: remote title and structural changes, undo and redo');

    // Navigation scrolls and changes nothing else.
    await run('first', `editor.setTextCursorPosition('pa-3', 'end')`);
    const selection = await run('first', `return editor.prosemirrorState.selection.toJSON()`);
    const updatesBefore = await updates();
    const stored = await serialized();
    await row('Nested heading').click();
    await expectCurrent('Nested heading');
    await expectAtTop(block('h-d'));
    assert.deepEqual(await run('first', `return editor.prosemirrorState.selection.toJSON()`), selection);
    assert.equal(await frame().evaluate(() => !!document.activeElement?.closest('.bn-editor')), false);
    assert.equal(await updates(), updatesBefore);
    assert.equal(await serialized(), stored);
    assert.doesNotMatch(stored, /outline/i);
    console.log('ok: navigation without edits, caret moves or Yjs updates');

    // Active section follows the reader's scroll position.
    await frame().evaluate(selector => {
        const top = document.querySelector(selector).getBoundingClientRect().top + window.scrollY;
        window.scrollTo(0, top - 36 - 10);
    }, block('h-c'));
    await expectCurrent('Skipped level');
    await frame().evaluate(() => window.scrollTo(0, 0));
    await expectCurrent('Starts at two');

    // Keyboard: one tab stop, arrows move, Enter navigates.
    await row('Starts at two').focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await frame().evaluate(() => document.activeElement?.textContent), 'Chapter one');
    await page.keyboard.press('Enter');
    await expectCurrent('Chapter one');
    await expectAtTop(block('h-b'));
    assert.deepEqual(await nav.locator('[data-outline-key]').evaluateAll(buttons => buttons.map(button => button.tabIndex)),
        [-1, 0, -1, -1, -1]);
    console.log('ok: active section tracking and keyboard navigation');

    // Long outlines: the list scrolls, the active row stays in view, the document does not move for it.
    await run('second', `editor.insertBlocks(arg, 'h-e', 'after')`,
        Array.from({ length: 60 }, (_, index) => heading(`long-${index}`, 2, `Long heading ${index}`)));
    await row('Long heading 59').waitFor({ state: 'attached' });
    await frame().evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    // The active row follows on the next frame.
    await nav.locator('[aria-current="location"]', { hasText: /^Long heading/ }).waitFor();
    const listScroll = await nav.locator('ol').evaluate(list => list.scrollTop);
    assert.ok(listScroll > 0, `list scrollTop ${listScroll}`);
    assert.ok(await nav.locator('[aria-current="location"]').evaluate(element => {
        const list = element.closest('ol').getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return box.top >= list.top - 1 && box.bottom <= list.bottom + 1;
    }));
    await run('first', `editor.removeBlocks(arg)`, Array.from({ length: 60 }, (_, index) => `long-${index}`));
    await expectRows(['1|Starts at two', '1|Chapter one', ...blockRows.slice(2)]);
    console.log('ok: long outline keeps the active row visible');

    // Resize, hide and persisted preferences; never a document change.
    const layoutUpdates = await updates();
    const separator = host.getByRole('separator', { name: 'Resize outline sidebar' });
    await separator.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert.equal(await sidebar.evaluate(element => element.getBoundingClientRect().width), 312);
    await page.keyboard.press('Home');
    assert.equal(await sidebar.evaluate(element => element.getBoundingClientRect().width), 220);
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await sidebar.evaluate(element => element.getBoundingClientRect().width), 348);
    await host.getByRole('button', { name: 'Hide outline' }).click();
    await host.getByRole('button', { name: 'Show outline' }).waitFor();
    assert.equal(await nav.count(), 0);
    assert.deepEqual(await frame().evaluate(() => [localStorage.getItem('kw3.outline.open'), localStorage.getItem('kw3.outline.width')]),
        ['false', '348']);
    assert.equal(await updates(), layoutUpdates);
    await page.reload();
    await first.locator('.bn-editor').waitFor();
    await host.getByRole('button', { name: 'Show outline' }).click();
    // A new, empty document: the quiet empty state.
    await sidebar.getByText('No headings').waitFor();
    assert.equal(await sidebar.evaluate(element => element.getBoundingClientRect().width), 348);
    assert.equal(await frame().evaluate(() => localStorage.getItem('kw3.outline.open')), 'true');
    await run('first', `editor.replaceBlocks(editor.document, arg)`, [
        heading('h-a', 1, 'Alpha'), ...paragraphs('pa', 40), heading('h-b', 2, 'Beta'), ...paragraphs('pb', 40),
    ]);
    await expectRows(['1|Alpha', '2|Beta']);

    // Dark mode follows the editor theme.
    const light = await sidebar.evaluate(element => getComputedStyle(element).backgroundColor);
    await frame().evaluate(() => document.documentElement.classList.add('dark'));
    const dark = await sidebar.evaluate(element => getComputedStyle(element).backgroundColor);
    assert.notEqual(light, dark);
    await frame().evaluate(() => document.documentElement.classList.remove('dark'));
    console.log('ok: resize, hide, persisted preferences, dark mode');

    // The sidebar layout contract: this page plays the host's part. The editor
    // declares its preferences and renders what the host decides.
    const steadyUpdates = await updates();
    const fromEditor = event => page.evaluate(event => window.received.filter(message => message.event === event), event);
    const layoutFromHost = message => page.evaluate(message => window.sendToEditor({ action: 'sidebarLayout', ...message }), message);
    assert.deepEqual((await fromEditor('sidebar')).at(-1), { event: 'sidebar', sidebar: { side: 'left', open: true, width: 348 } });
    const position = () => sidebar.evaluate(element => getComputedStyle(element).position);
    // postMessage is asynchronous: wait for the editor's requests since `before`.
    async function expectRequests(before, expected) {
        let actual;
        for (let attempt = 0; attempt < 30; attempt++) {
            actual = (await fromEditor('sidebarOverlay')).slice(before);
            if (actual.length >= expected.length) break;
            await page.waitForTimeout(50);
        }
        assert.deepEqual(actual, expected);
    }

    // Docked at the host's width; resizing changes the declared preference only.
    await layoutFromHost({ presentation: 'docked', mode: 'docked', width: 300, maxWidth: 400 });
    await page.waitForFunction(() => document.querySelector('iframe').contentDocument
        .querySelector('aside#outline-sidebar')?.getBoundingClientRect().width === 300);
    await separator.focus();
    await page.keyboard.press('End');
    await page.waitForFunction(() => window.received.at(-1)?.sidebar?.width === 400);
    assert.equal(await frame().evaluate(() => localStorage.getItem('kw3.outline.width')), '400');

    // Overlay mode: a rail; its click asks the host and keeps the preferences.
    await layoutFromHost({ presentation: 'rail', mode: 'overlay', width: 280, maxWidth: 280 });
    await showOutline.waitFor();
    assert.equal(await nav.count(), 0);
    const beforeShow = (await fromEditor('sidebarOverlay')).length;
    await showOutline.click();
    await expectRequests(beforeShow, [{ event: 'sidebarOverlay', open: true }]);
    assert.equal(await nav.count(), 0);
    await layoutFromHost({ presentation: 'overlay', mode: 'overlay', width: 280, maxWidth: 280 });
    await nav.waitFor();
    assert.equal(await position(), 'fixed');
    assert.equal(await frame().evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Hide outline');
    assert.equal(await host.getByRole('separator').count(), 0);
    assert.equal(await frame().evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    // Closing here (Escape, backdrop, Hide) asks the host; focus returns to the rail.
    for (const close of [
        () => page.keyboard.press('Escape'),
        () => host.getByTestId('outline-sidebar-backdrop').click({ position: { x: 600, y: 300 } }),
        () => host.getByRole('button', { name: 'Hide outline' }).click(),
    ]) {
        const before = (await fromEditor('sidebarOverlay')).length;
        await close();
        await expectRequests(before, [{ event: 'sidebarOverlay', open: false }]);
        await layoutFromHost({ presentation: 'rail', mode: 'overlay', width: 280, maxWidth: 280 });
        await nav.waitFor({ state: 'detached' });
        assert.equal(await frame().evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Show outline');
        await layoutFromHost({ presentation: 'overlay', mode: 'overlay', width: 280, maxWidth: 280 });
        await nav.waitFor();
    }

    // Closed by the host (it opened its own overlay): focus stays where the host put it.
    await page.locator('#host-button').focus();
    const overlayRequests = (await fromEditor('sidebarOverlay')).length;
    await layoutFromHost({ presentation: 'rail', mode: 'overlay', width: 280, maxWidth: 280 });
    await nav.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'host-button');
    await page.waitForTimeout(200);
    assert.equal((await fromEditor('sidebarOverlay')).length, overlayRequests);

    // Invalid layouts are ignored.
    for (const invalid of [
        { presentation: 'floating', mode: 'overlay', width: 280, maxWidth: 280 },
        { presentation: 'overlay', mode: 'sideways', width: 280, maxWidth: 280 },
        { presentation: 'overlay', mode: 'overlay', width: Number.NaN, maxWidth: 280 },
        { presentation: 'overlay', mode: 'overlay', width: 9999, maxWidth: 280 },
        { presentation: 'overlay', mode: 'overlay', width: '280', maxWidth: 280 },
    ]) await layoutFromHost(invalid);
    await page.waitForTimeout(200);
    assert.equal(await nav.count(), 0);

    // Navigating from the overlay asks the host to close it after scrolling.
    await layoutFromHost({ presentation: 'overlay', mode: 'overlay', width: 280, maxWidth: 280 });
    const beforeNavigation = (await fromEditor('sidebarOverlay')).length;
    await row('Beta').click();
    await expectAtTop(block('h-b'));
    await expectRequests(beforeNavigation, [{ event: 'sidebarOverlay', open: false }]);

    // Opening a collapsed outline while docked: the preference, then the host decides.
    await layoutFromHost({ presentation: 'docked', mode: 'docked', width: 300, maxWidth: 400 });
    await host.getByRole('button', { name: 'Hide outline' }).click();
    await page.waitForFunction(() => window.received.at(-1)?.sidebar?.open === false);
    await layoutFromHost({ presentation: 'rail', mode: 'docked', width: 300, maxWidth: 400 });
    const beforeOpen = (await fromEditor('sidebarOverlay')).length;
    await showOutline.click();
    await page.waitForFunction(() => window.received.at(-1)?.sidebar?.open === true);
    await expectRequests(beforeOpen, [{ event: 'sidebarOverlay', open: true }]);
    // Temporary layouts never changed the stored preferences.
    assert.deepEqual(await frame().evaluate(() => [localStorage.getItem('kw3.outline.open'), localStorage.getItem('kw3.outline.width')]),
        ['true', '400']);
    assert.equal(await updates(), steadyUpdates);
    console.log('ok: sidebar layout contract: declarations, host layouts, overlay requests, focus, validation');

    // Standalone (no host): the outline lays itself out by its preferences.
    await page.goto(origin + '/services/block-editor/test/outline-fixture.html?mode=block');
    await page.locator('#first .bn-editor').waitFor();
    const standalone = page.frames()[0];
    await standalone.evaluate(() => window.first.replaceBlocks(window.first.document,
        [{ type: 'heading', props: { level: 1 }, content: 'Alone' }]));
    await page.getByRole('navigation', { name: 'Document outline' }).getByRole('button', { name: 'Alone' }).waitFor();
    assert.equal(await page.locator('aside#outline-sidebar').evaluate(element => getComputedStyle(element).position), 'sticky');
    await page.getByRole('button', { name: 'Hide outline' }).click();
    await page.getByRole('button', { name: 'Show outline' }).click();
    await page.getByRole('navigation', { name: 'Document outline' }).waitFor();
    console.log('ok: standalone editor without a host');

    // BE-05: a nested block from the second session must survive undo/redo of
    // the first session's block-type change and serialization in both sessions.
    await page.goto(origin + '/test-host?mode=block');
    await first.locator('.bn-editor').waitFor();
    await run('first', `editor.replaceBlocks(editor.document, arg)`, [
        { id: 'be05-parent', type: 'paragraph', content: 'Undo parent' },
        { id: 'be05-child', type: 'bulletListItem', content: 'Nested child' },
    ]);
    await page.waitForTimeout(600);
    await run('first', `editor.updateBlock('be05-parent', { type: 'bulletListItem' })`);
    await run('second', `editor.transact(() => {
        const child = editor.getBlock('be05-child');
        editor.removeBlocks([child]);
        editor.updateBlock('be05-parent', { children: [child] });
    })`);
    async function expectUndoParent(type, childText) {
        const [local, remote] = await frame().evaluate(() => [
            JSON.parse(window.firstSerialized()), JSON.parse(window.secondSerialized()),
        ]);
        assert.deepEqual(local, remote);
        assert.equal(local[0].id, 'be05-parent');
        assert.equal(local[0].type, type);
        assert.equal(local[0].content[0].text, 'Undo parent');
        assert.equal(local[0].children[0].id, 'be05-child');
        assert.equal(local[0].children[0].content[0].text, childText);
    }
    await run('first', `editor.undo()`);
    await expectUndoParent('paragraph', 'Nested child');
    await run('second', `editor.updateBlock('be05-child', { content: 'Peer edit in nested child' })`);
    await run('first', `editor.redo()`);
    await expectUndoParent('bulletListItem', 'Peer edit in nested child');
    console.log('ok: collaborative nested edits survive undo, redo and serialization');

    // ----- Publications -----
    await page.goto(origin + '/test-host?mode=publication');
    await first.locator('.bn-editor').waitFor();
    const section = (id, title, children = []) => ({ id, type: 'publicationHeading', content: title, children });
    const imported = (id, fileId) => ({ id, type: 'blockImport', props: { fileId }, content: '' });
    let deep = [section('d8', 'Level 8')];
    for (let level = 7; level >= 1; level--) deep = [section(`d${level}`, `Level ${level}`, deep)];
    await run('first', `editor.replaceBlocks(editor.document, arg)`, [
        section('intro', 'Introduction', [imported('imp1', sourceA)]),
        section('arch', 'Architecture', [section('deploy', 'Deployment'), imported('imp2', sourceA)]),
        ...deep,
        imported('imp3', missing),
    ]);
    const levels = Array.from({ length: 8 }, (_, index) =>
        `${index + 1}|${['3', ...Array(index).fill('1')].join('.')} Level ${index + 1}`);
    const publicationRows = [
        '1|1 Introduction', '2|1.1 Overview', '3|1.1.1 Components', '3|1.1.2 Interfaces',
        '1|2 Architecture', '2|2.1 Deployment', '2|2.2 Overview', '3|2.2.1 Components', '3|2.2.2 Interfaces',
        ...levels, '1|4 Unavailable block',
    ];
    await expectRows(publicationRows);
    const indent = name => row(name).evaluate(element => element.style.paddingLeft);
    assert.equal(await indent('3.1.1.1.1.1.1.1 Level 8'), await indent('3.1.1.1.1.1 Level 6'));
    assert.notEqual(await indent('3.1.1.1.1 Level 5'), await indent('3.1.1.1.1.1 Level 6'));
    assert.match(await row('4 Unavailable block').locator('span').last().getAttribute('class'), /italic/);
    console.log('ok: publication outline with numbers, repeated imports, deep levels, missing source');

    // Repeated imports navigate to their own instance; outline work never loads sources.
    const requests = { ...contentRequests };
    const pubUpdates = await updates();
    const pubStored = await serialized();
    await row('2.2.1 Components').click();
    await expectCurrent('2.2.1 Components');
    await expectAtTop(`${block('imp2')} .kw-import-body .bn-block-outer[data-id="a-1"]`);
    await row('1.1.2 Interfaces').click();
    await expectAtTop(`${block('imp1')} .kw-import-body .bn-block-outer[data-id="a-2"]`);

    // Collapsed imports and sections open for navigation (view state only).
    await host.locator(`${block('imp2')} .bn-toggle-button`).first().click();
    await host.locator(`${block('imp2')} .kw-import-body`).waitFor({ state: 'detached' });
    await expectRows(publicationRows);
    await host.locator(`${block('arch')} .bn-toggle-button`).first().click();
    await row('2.2.2 Interfaces').click();
    await expectCurrent('2.2.2 Interfaces');
    await expectAtTop(`${block('imp2')} .kw-import-body .bn-block-outer[data-id="a-2"]`);
    assert.equal(await host.locator(`${block('arch')} .bn-toggle-button`).first().getAttribute('aria-expanded'), 'true');
    assert.equal(await host.locator(`${block('imp2')} .bn-toggle-button`).first().getAttribute('aria-expanded'), 'true');
    // Near the end of the document: scrolled as far as possible, in view and active.
    await row('3.1.1.1.1.1.1.1 Level 8').click();
    await expectCurrent('3.1.1.1.1.1.1.1 Level 8');
    const end = await topOf(block('d8'));
    assert.ok(end >= 44 - 2 && end < 800, `Level 8 at ${end}`);
    assert.equal(await frame().evaluate(() => Math.ceil(window.scrollY + innerHeight) >= document.documentElement.scrollHeight - 1), true);
    await row('4 Unavailable block').click();
    await expectCurrent('4 Unavailable block');
    await host.getByRole('button', { name: 'Hide outline' }).click();
    await host.getByRole('button', { name: 'Show outline' }).click();
    await nav.waitFor();
    assert.deepEqual(contentRequests, requests);
    assert.equal(await updates(), pubUpdates);
    assert.equal(await serialized(), pubStored);
    assert.doesNotMatch(pubStored, /2\.2\.1|outline/i);
    console.log('ok: instance-specific navigation, collapsed ancestors, no requests, edits or Yjs updates');

    // Title edits, structural changes, undo and redo, source updates.
    await run('second', `editor.updateBlock('deploy', { content: 'Rollout' })`);
    await row('2.1 Rollout').waitFor();
    await page.waitForTimeout(700);
    await run('second', `editor.insertBlocks([arg], 'arch', 'before')`, section('new', 'Inserted'));
    await row('2 Inserted').waitFor();
    await row('3.2.1 Components').waitFor();
    await run('second', `editor.undo()`);
    await row('2.2.1 Components').waitFor();
    await run('second', `editor.redo()`);
    await row('3.2.1 Components').waitFor();
    await run('first', `editor.removeBlocks(['new'])`);
    await row('2.2.1 Components').waitFor();
    await run('second', `editor.updateBlock('imp1', { content: 'Own title' })`);
    await row('1.1 Own title').waitFor();
    files[sourceA].blocks = [heading('a-0', 1, 'Scope'), ...files[sourceA].blocks];
    files[sourceA].etag++;
    await frame().evaluate(() => window.dispatchEvent(new Event('focus')));
    await expectRows([
        '1|1 Introduction', '2|1.1 Own title', '3|1.1.1 Scope', '3|1.1.2 Components', '3|1.1.3 Interfaces',
        '1|2 Architecture', '2|2.1 Rollout', '2|2.2 Overview', '3|2.2.1 Scope', '3|2.2.2 Components', '3|2.2.3 Interfaces',
        ...levels, '1|4 Unavailable block',
    ]);
    console.log('ok: title edits, remote structure, undo/redo and source refresh');

    await page.waitForTimeout(700);
    await run('second', `editor.updateBlock('imp1', { props: { showHeading: false } })`);
    const headinglessRows = [
        '1|1 Introduction', '2|1.1 Scope', '2|1.2 Components', '2|1.3 Interfaces',
        '1|2 Architecture', '2|2.1 Rollout', '2|2.2 Overview', '3|2.2.1 Scope',
        '3|2.2.2 Components', '3|2.2.3 Interfaces', ...levels, '1|4 Unavailable block',
    ];
    await expectRows(headinglessRows);
    await host.locator(`${block('intro')} .bn-toggle-button`).first().click();
    await row('1.2 Components').click();
    await expectCurrent('1.2 Components');
    await expectAtTop(`${block('imp1')} .kw-import-body .bn-block-outer[data-id="a-1"]`);
    assert.equal(await host.locator(`${block('imp1')} .kw-import-body h2 .kw-heading-number`).first().textContent(), '1.1\u00a0');
    await run('second', `editor.undo()`);
    await row('1.1 Own title').waitFor();
    await row('1.1.2 Components').waitFor();
    await run('second', `editor.redo()`);
    await expectRows(headinglessRows);
    console.log('ok: headingless imports share the rendered hierarchy and remain navigable after remote edits and undo/redo');

    assert.deepEqual(errors, []);
    console.log('Editor outline passed (block and publication fixtures, mocked File API and host).');
} finally {
    await browser.close();
    proxy.close();
}
