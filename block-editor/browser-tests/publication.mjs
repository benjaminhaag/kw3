import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

// Publication mode in two editors with isolated, synchronized Yjs documents,
// the real Explorer picker and a mocked File API. Run it like the citation
// browser test (see source-editor/README.md).

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
const folder = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const intro = 'fae8d3f0-8543-590e-9c5b-e550ddfbb371';
const details = 'fae8d3f0-8543-590e-9c5b-e550ddfbb372';
const deep = 'fae8d3f0-8543-590e-9c5b-e550ddfbb373';
const diagram = 'fae8d3f0-8543-590e-9c5b-e550ddfbb374';
const cite = 'fae8d3f0-8543-590e-9c5b-e550ddfbb375';
const nestedPublication = 'fae8d3f0-8543-590e-9c5b-e550ddfbb376';
const screenshots = process.env.SCREENSHOTS;

const text = value => [{ type: 'text', text: value, styles: {} }];
const files = {
    [intro]: {
        entry: { id: intro, name: 'Intro', type: 'block', parentId: folder },
        etag: 1,
        blocks: [
            { id: 'i-h1', type: 'heading', props: { level: 1 }, content: text('Intro heading one'), children: [] },
            { id: 'i-p', type: 'paragraph', props: {}, content: [
                { type: 'text', text: 'See ', styles: {} },
                { type: 'link', href: `kw3-item:${details}`, content: text('the details') },
                { type: 'text', text: ' and ', styles: {} },
                { type: 'citation', props: { fileId: cite } },
            ], children: [] },
            { id: 'i-h2', type: 'heading', props: { level: 2 }, content: text('Intro heading two'), children: [] },
            { id: 'i-img', type: 'image', props: { url: `kw3-item:${diagram}`, name: 'Diagram' }, children: [] },
        ],
    },
    [details]: {
        entry: { id: details, name: 'Details', type: 'block', parentId: root },
        etag: 1,
        blocks: [{ id: 'd-p', type: 'paragraph', props: {}, content: text('Details body'), children: [] }],
    },
    [deep]: {
        entry: { id: deep, name: 'Deep', type: 'block', parentId: folder },
        etag: 1,
        blocks: [
            { id: 'x-h1', type: 'heading', props: { level: 1 }, content: text('Deep one'), children: [] },
            { id: 'x-h3', type: 'heading', props: { level: 3 }, content: text('Deep three'), children: [] },
        ],
    },
};
const status = {};

const proxy = createServer(client => {
    const upstream = connect(80, 'proxy');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
}).listen(8000);
await once(proxy, 'listening');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    // Tall enough that drag sources and targets are on screen together.
    const page = await browser.newPage({
        permissions: ['clipboard-read', 'clipboard-write'],
        viewport: { width: 1280, height: 2600 },
    });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => { errors.push(error); console.error(error); });
    const requests = {};
    await page.route(origin + '/test-host', route => route.fulfill({
        contentType: 'text/html',
        body: `<script>window.addEventListener('message', ({data}) => {
            if (data.event === 'openItem') document.body.dataset.link = data.id;
        });</script><iframe style="width: 100%;height: 95vh"
            src="/services/block-editor/test/publication-fixture.html?hostOrigin=${encodeURIComponent(origin)}"></iframe>`,
    }));
    await page.route('**/test/publication-fixture.html?*', route => route.fulfill({
        contentType: 'text/html',
        body: `<script type="module" src="/services/block-editor/@vite/client"></script>
            <script type="module">import RefreshRuntime from '/services/block-editor/@react-refresh';
            RefreshRuntime.injectIntoGlobalHook(window);
            window.$RefreshReg$ = () => {};
            window.$RefreshSig$ = () => type => type;
            window.__vite_plugin_react_preamble_installed__ = true;</script>
            <script src="/services/block-editor/config.js"></script>
            <div id="root"></div><script type="module" src="/services/block-editor/test/publication-fixture.jsx"></script>`,
    }));
    await page.route('**/api/files/**', async route => {
        assert.equal(route.request().headers().authorization, 'Bearer test-token');
        const path = new URL(route.request().url()).pathname;
        const id = path.split('/')[4];
        requests[path] = (requests[path] ?? 0) + 1;
        if (route.request().method() !== 'GET') {
            requests[route.request().method() + ' ' + path] = 1;
            return route.fulfill({ status: 405 });
        }
        if (path.endsWith('/file-types')) {
            return route.fulfill({ json: {
                block: { label: 'Block', icon: 'file-text', exportFormats: [] },
                publication: { label: 'Publication', icon: 'library', exportFormats: [] },
                diagram: { label: 'Diagram', icon: 'diagram-flow-horizontal', exportFormats: ['svg'] },
                cite: { label: 'Source', icon: 'book-open', exportFormats: [] },
            } });
        }
        if (status[id]) return route.fulfill({ status: status[id], json: {} });
        if (path.endsWith(root + '/children')) {
            return route.fulfill({ json: [
                { id: folder, name: 'Chapters', type: 'directory', parentId: root },
                files[details].entry,
                { id: nestedPublication, name: 'Nested', type: 'publication', parentId: root },
                { id: diagram, name: 'Figure', type: 'diagram', parentId: root },
            ] });
        }
        if (path.endsWith(folder + '/children')) {
            return route.fulfill({ json: [files[intro].entry, files[deep].entry] });
        }
        if (path.endsWith(folder)) {
            return route.fulfill({ json: { id: folder, name: 'Chapters', type: 'directory', parentId: root } });
        }
        if (path.endsWith(`${diagram}/export/svg`)) {
            return route.fulfill({ contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>' });
        }
        if (id === diagram) return route.fulfill({ json: { id: diagram, name: 'Figure', type: 'diagram', parentId: root } });
        if (id === cite) return route.fulfill({ json: { id: cite, name: 'Knuth1984', type: 'cite', parentId: root } });
        if (id === nestedPublication) {
            return route.fulfill({ json: { id, name: 'Nested', type: 'publication', parentId: root, etag: 'n' } });
        }
        const file = files[id];
        if (!file) return route.fulfill({ status: 404, json: {} });
        const etag = `${id.slice(-4)}${file.etag}`;
        if (path.endsWith('/content')) {
            if (file.content === undefined && file.blocks === undefined) return route.fulfill({ status: 404 });
            return route.fulfill({
                headers: { ETag: `"${etag}"`, 'Last-Modified': new Date(0).toUTCString() },
                body: file.content ?? JSON.stringify(file.blocks),
            });
        }
        return route.fulfill({ json: { ...file.entry, etag } });
    });

    await page.goto(origin + '/test-host');
    const host = page.frameLocator('iframe');
    const frame = () => page.frames()[1];
    const first = host.locator('#first');
    const second = host.locator('#second');
    const serialized = name => frame().evaluate(name => JSON.parse(window[name + 'Serialized']()), name);
    const updates = () => frame().evaluate(() => window.updates);
    await first.locator('.bn-editor').waitFor();
    // An empty publication is BlockNote's empty document: one input line.
    assert.equal(await first.locator('.bn-block-content').first().evaluate(element => getComputedStyle(element, '::after').content),
        `"Type '/' to add a section or import a block"`);
    assert.deepEqual(await serialized('first'), []);
    // No separate toolbar or outline controls.
    assert.equal(await host.getByRole('toolbar').count(), 0);

    async function shot(name) {
        if (screenshots) await page.screenshot({ path: `${screenshots}/${name}.png`, fullPage: true });
    }

    async function slash(query) {
        await page.keyboard.type('/' + query);
        await host.getByRole('option').first().waitFor();
        await page.keyboard.press('Enter');
    }

    async function pick(...path) {
        const dialog = host.getByRole('dialog', { name: 'Import a block document' });
        await dialog.waitFor();
        const explorer = host.frameLocator('iframe[title="File explorer"]');
        for (const item of path) {
            await explorer.getByText(item, { exact: true }).click({ modifiers: ['Shift'] });
        }
        return dialog;
    }

    const titles = editor => editor.locator('.kw-publication-title');
    const imported = (editor, title) => editor.locator(`.kw-import-body[aria-label="${title}"]`);

    // Sections and imports come from the slash menu. Enter in an open
    // section's title starts its children, like BlockNote's toggle headings.
    await first.locator('.bn-editor').click();
    await page.keyboard.type('/');
    const options = await host.getByRole('option').allTextContents();
    assert.equal(options.length, 2, `slash menu: ${options}`);
    assert.match(options[0], /Section/);
    assert.match(options[1], /Block import/);
    await page.keyboard.type('sec');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Heading 1');
    await second.getByRole('heading', { level: 1, name: 'Heading 1' }).waitFor();
    await page.keyboard.press('Enter');
    await slash('import');
    {
        const dialog = await pick('Chapters');
        const explorer = host.frameLocator('iframe[title="File explorer"]');
        await explorer.getByText('Intro', { exact: true }).waitFor();
        // Directories stay navigable; only block documents are listed.
        assert.equal(await explorer.getByText('Deep', { exact: true }).count(), 1);
        await explorer.getByText('Intro', { exact: true }).click({ modifiers: ['Control'] });
        await dialog.waitFor({ state: 'detached' });
    }
    await first.getByRole('heading', { level: 2, name: 'Intro' }).waitFor();
    await shot('01-import');
    console.log('ok: slash menu creates sections and imports');

    // Read-only shared rendering with offsets: the import is at level 2.
    const introImport = imported(first, 'Intro');
    await introImport.locator('h3', { hasText: 'Intro heading one' }).waitFor();
    await introImport.locator('h4', { hasText: 'Intro heading two' }).waitFor();
    await introImport.getByRole('link', { name: 'Knuth1984' }).waitFor();
    await introImport.locator('img[src^="blob:"]').waitFor();
    assert.equal(await introImport.locator('.bn-editor').getAttribute('contenteditable'), 'false');
    const before = JSON.stringify(await serialized('first'));
    const updatesBefore = await updates();
    await introImport.getByText('Intro heading one').click();
    await page.keyboard.type('typed');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Control+v');
    assert.equal(JSON.stringify(await serialized('first')), before);
    assert.equal(await updates(), updatesBefore);
    await introImport.getByRole('link', { name: 'the details' }).click();
    await page.locator(`body[data-link="${details}"]`).waitFor();
    await first.getByRole('button', { name: 'Open source block document of Intro' }).click();
    await page.locator(`body[data-link="${intro}"]`).waitFor();
    console.log('ok: read-only rendering, offsets, links, citations and images');

    // A root import and the example hierarchy, typed in the other editor.
    // The side menu's "+" adds an input line below and opens the slash menu.
    await page.mouse.move(20, 30);
    await titles(second).first().hover();
    await second.getByRole('button', { name: 'Add block' }).click();
    await page.keyboard.type('import');
    await page.keyboard.press('Enter');
    {
        const dialog = await pick();
        const explorer = host.frameLocator('iframe[title="File explorer"]');
        await explorer.getByText('Details', { exact: true }).waitFor();
        assert.equal(await explorer.getByText('Nested', { exact: true }).count(), 0);
        assert.equal(await explorer.getByText('Figure', { exact: true }).count(), 0);
        // The editor checks the type itself, not only the Explorer filter.
        files[details].entry.type = 'publication';
        await explorer.getByText('Details', { exact: true }).click();
        await dialog.getByText('Only block documents can be imported.').waitFor();
        files[details].entry.type = 'block';
        await explorer.getByText('Details', { exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
    }
    await first.getByRole('heading', { level: 1, name: 'Details' }).waitFor();
    // The cursor is in the import's title: Enter adds an input line after it.
    await page.keyboard.press('Enter');
    await slash('section');
    await page.keyboard.type('Heading 1');
    await page.keyboard.press('Enter');
    await slash('section');
    await page.keyboard.type('Heading 2');
    await page.keyboard.press('Enter');
    await slash('import');
    await (await pick('Chapters', 'Deep')).waitFor({ state: 'detached' });
    await page.keyboard.press('Enter');
    await slash('section');
    await page.keyboard.type('Heading 3');
    await page.keyboard.press('Enter');
    await slash('section');
    await page.keyboard.type('Heading 4');
    await page.keyboard.press('Enter');
    await slash('import');
    await (await pick('Chapters', 'Deep')).waitFor({ state: 'detached' });

    const deepImports = first.locator('.kw-import-body[aria-label="Deep"]');
    await deepImports.nth(1).locator('.bn-editor').waitFor();
    // Level 3: source H1 -> H4, H3 -> H6.
    await deepImports.nth(0).locator('h4', { hasText: 'Deep one' }).waitFor();
    await deepImports.nth(0).locator('h6', { hasText: 'Deep three' }).waitFor();
    // Level 5: H1 -> H6, H3 -> logical level 8 without a native element.
    await first.getByRole('heading', { level: 5, name: 'Deep' }).waitFor();
    await deepImports.nth(1).locator('h6', { hasText: 'Deep one' }).waitFor();
    await deepImports.nth(1).getByRole('heading', { level: 8, name: 'Deep three' }).waitFor();
    const structure = await serialized('second');
    const shape = blocks => blocks.map(block => [
        block.type, block.props.title, block.props.fileId, shape(block.children),
    ]);
    assert.deepEqual(shape(structure), [
        ['publicationHeading', 'Heading 1', undefined, [['blockImport', '', intro, []]]],
        ['blockImport', '', details, []],
        ['publicationHeading', 'Heading 1', undefined, [
            ['publicationHeading', 'Heading 2', undefined, [
                ['blockImport', '', deep, []],
                ['publicationHeading', 'Heading 3', undefined, [
                    ['publicationHeading', 'Heading 4', undefined, [['blockImport', '', deep, []]]],
                ]],
            ]],
        ]],
    ]);
    assert.deepEqual(await serialized('first'), structure);
    assert.doesNotMatch(JSON.stringify(structure), /Deep one|Intro heading|level|\.block|collapsed|"content"/);
    await shot('02-hierarchy');
    console.log('ok: example hierarchy with root import, nested sections and levels above six');

    // Title overrides are edited inline; empty or blank titles fall back.
    const deepTitles = async () => {
        const result = [];
        const visit = blocks => blocks.forEach(block => {
            if (block.props.fileId === deep) result.push(block.props.title);
            visit(block.children);
        });
        visit(await serialized('first'));
        return result;
    };
    const deepTitle = first.getByRole('heading', { level: 3, name: 'Deep' });
    const automatic = heading => heading.locator('.kw-publication-title-text');
    const isMuted = heading => automatic(heading).evaluate(element =>
        element.classList.contains('text-muted-foreground'));
    assert.equal(await isMuted(deepTitle), true);
    await deepTitle.click();
    await page.keyboard.type('Deep again');
    await second.getByRole('heading', { level: 3, name: 'Deep again' }).waitFor();
    assert.equal(await isMuted(first.getByRole('heading', { level: 3, name: 'Deep again' })), false);
    assert.deepEqual(await deepTitles(), ['Deep again', '']);
    await page.keyboard.press('Shift+Home');
    await page.keyboard.type('   ');
    await second.getByRole('heading', { level: 3, name: 'Deep' }).waitFor();
    assert.equal(await isMuted(deepTitle), true);
    await page.keyboard.press('Shift+Home');
    await page.keyboard.press('Backspace');
    assert.deepEqual(await deepTitles(), ['', '']);
    await page.keyboard.type('Deep again');
    await second.getByRole('heading', { level: 3, name: 'Deep again' }).waitFor();
    console.log('ok: inline title override, blank fallback and repeated imports');

    // Source renames, moves and content changes refresh the display only.
    const refresh = () => frame().evaluate(() => window.dispatchEvent(new Event('focus')));
    const stable = JSON.stringify(await serialized('first'));
    const stableUpdates = await updates();
    files[deep].entry.title = 'Source title';
    await refresh();
    await first.getByRole('heading', { level: 5, name: 'Source title' }).waitFor();
    const metadataTitle = first.getByRole('heading', { level: 5, name: 'Source title' });
    assert.equal(await isMuted(metadataTitle), true);
    await second.getByRole('heading', { level: 5, name: 'Source title' }).waitFor();
    await first.getByRole('heading', { level: 3, name: 'Deep again' }).waitFor();
    assert.equal(JSON.stringify(await serialized('first')), stable);
    assert.equal(await updates(), stableUpdates);
    files[deep].entry.title = null;
    files[deep].entry.name = 'Deeper';
    files[deep].entry.parentId = root;
    files[intro].etag = 2;
    files[intro].blocks[0].content = text('Intro heading updated');
    await refresh();
    await first.getByRole('heading', { level: 5, name: 'Deeper' }).waitFor();
    const fallbackHeading = first.getByRole('heading', { level: 5, name: 'Deeper' });
    const explicitHeading = first.getByRole('heading', { level: 3, name: 'Deep again' });
    const color = (locator, pseudo) => locator.evaluate((element, value) =>
        getComputedStyle(element, value).color, pseudo);
    for (const dark of [false, true]) {
        await frame().evaluate(value => document.documentElement.classList.toggle('dark', value), dark);
        assert.notEqual(await color(automatic(fallbackHeading), '::before'),
            await color(fallbackHeading.locator('.kw-heading-number')));
        assert.equal(await color(explicitHeading.locator('.kw-heading-number')),
            await color(fallbackHeading.locator('.kw-heading-number')));
        assert.notEqual(await color(automatic(explicitHeading)), await color(automatic(fallbackHeading), '::before'));
    }
    await frame().evaluate(() => document.documentElement.classList.remove('dark'));
    await second.getByRole('heading', { level: 5, name: 'Deeper' }).waitFor();
    await first.getByRole('heading', { level: 3, name: 'Deep again' }).waitFor();
    await introImport.locator('h3', { hasText: 'Intro heading updated' }).waitFor();
    assert.equal(JSON.stringify(await serialized('first')), stable);
    assert.equal(JSON.stringify(await serialized('second')), stable);
    assert.equal(await updates(), stableUpdates);
    const deepContent = `/api/files/files/${deep}/content`;
    const deepContentRequests = requests[deepContent];
    await refresh();
    await page.waitForTimeout(300);
    assert.equal(requests[deepContent], deepContentRequests, 'unchanged sources are not downloaded again');
    console.log('ok: rename, move and content refresh without publication changes');

    // Failures keep the reference and its title override.
    const detailsImport = imported(first, 'Details');
    // Each retry waits for its own request, so equal messages are not stale.
    async function retryDetails(message) {
        const key = `/api/files/files/${details}`;
        const count = requests[key] ?? 0;
        await detailsImport.getByRole('button', { name: 'Retry' }).click();
        while ((requests[key] ?? 0) === count) await page.waitForTimeout(50);
        await page.waitForTimeout(200);
        await detailsImport.getByText(message).waitFor();
    }
    status[details] = 503;
    await refresh();
    await detailsImport.getByText('Could not refresh this block. Showing the last loaded version.').waitFor();
    await detailsImport.getByText('Details body').waitFor();
    status[details] = 404;
    await retryDetails('The source block document no longer exists or was not restored.');
    status[details] = 403;
    await retryDetails('You do not have access to the source block document.');
    delete status[details];
    files[details].etag = 2;
    files[details].content = '{"not": "blocks"}';
    await retryDetails('The source block document cannot be displayed.');
    files[details].etag = 3;
    files[details].content = JSON.stringify([{ type: 'unknownBlock' }]);
    await retryDetails('The source block document cannot be displayed.');
    files[details].etag = 4;
    delete files[details].content;
    await retryDetails('Details body');
    assert.equal(JSON.stringify(await serialized('first')), stable);
    assert.equal(await updates(), stableUpdates);
    await shot('03-failures');
    console.log('ok: unavailable, missing, forbidden and malformed sources keep references');

    // Forbidden insertion paths: free text, paste, invalid nesting, API calls.
    const detailsTitle = first.getByRole('heading', { level: 1, name: 'Details' });
    await detailsTitle.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('free text');
    await frame().evaluate(() => navigator.clipboard.writeText('pasted text'));
    await page.keyboard.press('Control+v');
    assert.equal(JSON.stringify(await serialized('first')), stable);
    await page.keyboard.press('Backspace');
    // Tab would nest the root section under the import before it.
    await first.getByRole('heading', { level: 1, name: 'Heading 1' }).last().click();
    await page.keyboard.press('Tab');
    assert.equal(JSON.stringify(await serialized('first')), stable);
    const forbidden = await frame().evaluate(({ intro }) => {
        const editor = window.first;
        const [heading] = editor.document;
        const results = [];
        const attempt = change => {
            const before = JSON.stringify(editor.document);
            try { change(); } catch { /* rejected by BlockNote */ }
            results.push(JSON.stringify(editor.document) === before);
        };
        attempt(() => editor.insertBlocks([{ type: 'paragraph', content: 'text' }], heading.id, 'after'));
        attempt(() => editor.updateBlock(heading.children[0].id, {
            children: [{ type: 'blockImport', props: { fileId: intro } }],
        }));
        attempt(() => editor.updateBlock(heading.id, { children: [{ type: 'paragraph', content: 'x' }] }));
        attempt(() => editor.updateBlock(heading.id, { type: 'paragraph' }));
        return results;
    }, { intro });
    assert.deepEqual(forbidden, [true, true, true, true]);
    assert.equal(JSON.stringify(await serialized('first')), stable);
    console.log('ok: free text, paste and invalid nesting are rejected');

    // Native drag and drop with BlockNote's drag handle.
    const rootOrder = async () => (await serialized('first')).map(block => block.props.fileId ?? block.props.title);
    async function hover(locator) {
        await page.mouse.move(20, 30);
        
        await locator.hover();
        await first.locator('.bn-side-menu').waitFor();
        // The menu of the previously hovered block fades out first.
        await page.waitForTimeout(500);
    }
    // Like a user: press the handle, move a few pixels until the browser
    // starts the drag, then move to the target.
    async function drag(from, to, offset) {
        if (typeof from === 'function') await from();
        else await hover(from);
        const handle = await first.locator('.bn-side-menu [draggable="true"]').boundingBox();
        const target = await to.boundingBox();
        const x = handle.x + handle.width / 2;
        const y = handle.y + handle.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let step = 1; step <= 5; step++) {
            await page.mouse.move(x + step * 2, y);
        }
        const targetY = target.y + offset(target.height);
        for (let step = 1; step <= 10; step++) {
            await page.mouse.move(x + 10 + (target.x + 40 - x - 10) * step / 10, y + (targetY - y) * step / 10);
        }
        await page.mouse.up();
        await page.waitForTimeout(300);
    }
    // Onto a section: the import becomes its first child (BlockNote toggles).
    await drag(detailsTitle, first.getByRole('heading', { level: 1, name: 'Heading 1' }).first(), h => h / 2);
    assert.deepEqual(await rootOrder(), ['Heading 1', 'Heading 1']);
    assert.deepEqual((await serialized('second'))[0].children.map(block => block.props.fileId), [details, intro]);
    // The lower half of the Intro import (with its content) puts Details
    // after it.
    const introTitle = first.getByRole('heading', { level: 2, name: 'Intro' });
    await drag(first.getByRole('heading', { level: 2, name: 'Details' }), introImport, h => h - 4);
    assert.deepEqual((await serialized('first'))[0].children.map(block => block.props.fileId), [intro, details]);
    // An import cannot become a parent.
    await drag(first.getByRole('heading', { level: 1, name: 'Heading 1' }).last(), introTitle, h => h / 2);
    const importHasChildren = blocks => blocks.some(block =>
        (block.type === 'blockImport' && block.children.length > 0) || importHasChildren(block.children));
    assert.equal(importHasChildren(await serialized('first')), false);
    assert.equal(await first.locator('.kw-publication-problem').count(), 0);
    assert.deepEqual(await serialized('second'), await serialized('first'));
    // Undo restores the original order in both editors.
    await frame().evaluate(() => window.first.focus());
    for (let attempt = 0; attempt < 5 && JSON.stringify(await serialized('first')) !== stable; attempt++) {
        await page.keyboard.press('Control+z');
        await page.waitForTimeout(100);
    }
    assert.equal(JSON.stringify(await serialized('first')), stable);
    assert.equal(JSON.stringify(await serialized('second')), stable);
    console.log('ok: native drag and drop with structural restrictions, undo');

    // Delete with BlockNote's block menu; undo and redo.
    await hover(detailsTitle);
    await first.locator('.bn-side-menu [draggable="true"]').click();
    await host.getByRole('menuitem', { name: 'Delete' }).click();
    await imported(first, 'Details').waitFor({ state: 'detached' });
    assert.equal(JSON.stringify(await serialized('first')).includes(details), false);
    await frame().evaluate(() => window.first.focus());
    await page.keyboard.press('Control+z');
    await imported(second, 'Details').waitFor();
    await page.keyboard.press('Control+Shift+z');
    await imported(second, 'Details').waitFor({ state: 'detached' });
    await page.keyboard.press('Control+z');
    await imported(second, 'Details').waitFor();
    assert.equal(JSON.stringify(await serialized('first')), stable);
    assert.deepEqual(Object.keys(requests).filter(key => !key.startsWith('/')), []);
    console.log('ok: delete, undo and redo; sources untouched');

    // Collapse state is local view state, as for BlockNote's toggles.
    const collapsedBefore = JSON.stringify(await serialized('first'));
    const collapseUpdates = await updates();
    const toggles = first.getByRole('button', { name: 'Expand or collapse' });
    await toggles.first().click();
    await introImport.waitFor({ state: 'hidden' });
    assert.equal(await imported(second, 'Intro').isVisible(), true);
    const deepAgain = imported(first, 'Deep again');
    const deepAgainToggle = first.locator('.kw-import-frame:has(> .kw-import-body[aria-label="Deep again"]) > .bn-toggle-button');
    await deepAgainToggle.click();
    await deepAgain.waitFor({ state: 'detached' });
    assert.equal(JSON.stringify(await serialized('first')), collapsedBefore);
    assert.equal(await updates(), collapseUpdates);
    await toggles.first().click();
    await introImport.waitFor();
    console.log('ok: collapse state stays local');

    // Hide the heading of a collapsed import using its native block menu.
    async function menuAction(name) {
        const handle = first.locator('.bn-side-menu [draggable="true"]');
        assert.equal(await handle.count(), 1);
        await handle.click();
        await host.getByRole('menuitem', { name, exact: true }).click();
    }
    async function hoverGutter(body) {
        await body.scrollIntoViewIfNeeded();
        await page.mouse.move(20, 30);
        const handle = first.locator('.bn-side-menu [draggable="true"]');
        await handle.waitFor({ state: 'hidden' });
        const bounds = await body.boundingBox();
        await page.mouse.move(bounds.x - 6, bounds.y + 10);
        await handle.waitFor();
    }
    await hover(explicitHeading);
    await menuAction('Hide heading');
    await deepAgain.locator('h3', { hasText: 'Deep one' }).waitFor();
    await imported(second, 'Deep again').locator('h3', { hasText: 'Deep one' }).waitFor();
    const hiddenFrame = first.locator('.kw-import-headingless:has(> .kw-import-body[aria-label="Deep again"])');
    await hiddenFrame.waitFor();
    assert.equal(await explicitHeading.count(), 0);
    assert.equal(await hiddenFrame.locator('.bn-toggle-button, .bn-side-menu').count(), 0);
    assert.equal(await hiddenFrame.locator('.bn-block-outer[data-id="x-h1"]').evaluate(element =>
        getComputedStyle(element, '::before').borderLeftWidth), '0px');
    await fallbackHeading.waitFor();
    const hidden = await serialized('first');
    assert.deepEqual(await serialized('second'), hidden);
    const hiddenBlock = hidden[2].children[0].children[0];
    assert.deepEqual(hiddenBlock.props, { fileId: deep, title: 'Deep again', showHeading: false });
    const hiddenUpdates = await updates();
    await refresh();
    await deepAgain.locator('h3', { hasText: 'Deep one' }).waitFor();
    assert.equal(await updates(), hiddenUpdates);
    await hoverGutter(deepAgain);
    await menuAction('Open source');
    await page.waitForFunction(id => document.body.dataset.link === id, deep);

    // An enclosing section still controls visibility and leaves numbering alone.
    const parent = hidden[2].children[0].id;
    const parentToggle = first.locator(`.bn-block-outer[data-id="${parent}"] .bn-toggle-button`).first();
    await parentToggle.click();
    await deepAgain.waitFor({ state: 'hidden' });
    await parentToggle.click();
    await deepAgain.waitFor();
    assert.equal(await updates(), hiddenUpdates);

    // The native handle moves the entire import, including its hidden title.
    await page.waitForTimeout(600);
    await drag(() => hoverGutter(deepAgain),
        first.getByRole('heading', { level: 1, name: 'Heading 1' }).first(), h => h / 2);
    assert.deepEqual((await serialized('second'))[0].children[0], hiddenBlock);
    await frame().evaluate(() => window.first.undo());
    await deepAgain.locator('h3', { hasText: 'Deep one' }).waitFor();
    assert.deepEqual(await serialized('first'), hidden);

    await frame().evaluate(() => window.first.undo());
    await explicitHeading.waitFor();
    await deepAgain.waitFor({ state: 'detached' });
    await frame().evaluate(() => window.first.redo());
    await deepAgain.waitFor();
    await hoverGutter(deepAgain);
    await menuAction('Show heading');
    await explicitHeading.waitFor();
    await first.locator(`.bn-block-outer[data-id="${hiddenBlock.id}"] .bn-toggle-button`).first().click();
    await deepAgain.locator('h4', { hasText: 'Deep one' }).waitFor();
    assert.equal(JSON.stringify(await serialized('first')), stable);
    console.log('ok: native menu, headingless collapse behavior, collaboration and undo/redo');

    await hover(detailsTitle);
    await menuAction('Hide heading');
    await detailsImport.getByText('Details body').waitFor();
    assert.equal(await detailsTitle.count(), 0);
    assert.equal(await first.getByRole('heading', { level: 1, name: 'Heading 1' }).last()
        .locator('.kw-heading-number').textContent(), '2\u00a0');
    status[details] = 404;
    await refresh();
    await detailsImport.getByText('The source block document no longer exists or was not restored.').waitFor();
    status[details] = 403;
    await retryDetails('You do not have access to the source block document.');
    delete status[details];
    await retryDetails('Details body');
    await hoverGutter(detailsImport);
    await first.locator('.bn-side-menu button:has([data-test="dragHandleAdd"])').click();
    await host.getByRole('option').first().waitFor();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await hoverGutter(detailsImport);
    await menuAction('Delete');
    await detailsImport.waitFor({ state: 'detached' });
    assert.equal(JSON.stringify(await serialized('second')).includes(details), false);
    await frame().evaluate(() => window.first.undo());
    await detailsImport.waitFor();
    await hoverGutter(detailsImport);
    await menuAction('Show heading');
    await detailsTitle.waitFor();
    assert.equal(JSON.stringify(await serialized('first')), stable);
    console.log('ok: headingless imports without source headings, error notices and native removal');

    // Invalid structures received through collaboration are kept, marked
    // and repairable; remote synchronization is never rejected.
    await frame().evaluate(() => {
        const editor = window.second;
        const view = editor.prosemirrorView;
        const { state } = view;
        const paragraph = state.schema.nodes.paragraph.create(null, state.schema.text('Remote text'));
        const container = state.schema.nodes.blockContainer.create({ id: 'remote-invalid' }, paragraph);
        // Like an update from an older or faulty client: applied as synced.
        view.dispatch(state.tr.insert(state.doc.content.size - 2, container)
            .setMeta('y-sync$', { isChangeOrigin: true }));
    });
    await first.locator('.kw-publication-problem').waitFor();
    await first.locator('.bn-block-outer[data-kw-invalid="true"]', { hasText: 'Remote text' }).waitFor();
    assert.equal((await serialized('first')).at(-1).content[0].text, 'Remote text');
    await hover(first.getByText('Remote text'));
    await first.locator('.bn-side-menu [draggable="true"]').click();
    await host.getByRole('menuitem', { name: 'Delete' }).click();
    await first.locator('.kw-publication-problem').waitFor({ state: 'detached' });
    assert.equal(JSON.stringify(await serialized('second')), stable);
    console.log('ok: invalid remote structure kept, marked and removable');

    // Concurrent edits while disconnected converge after reconnecting.
    await frame().evaluate(() => { window.connected = false; });
    await first.getByRole('heading', { level: 1, name: 'Heading 1' }).first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' offline');
    await second.getByRole('heading', { level: 5, name: 'Deeper' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await slash('section');
    await page.keyboard.type('Offline second');
    await frame().evaluate(() => window.reconnect());
    await first.getByRole('heading', { name: 'Offline second' }).waitFor();
    await second.getByRole('heading', { name: 'Heading 1 offline' }).waitFor();
    const converged = await serialized('first');
    assert.deepEqual(await serialized('second'), converged);
    await shot('04-final');
    console.log('ok: concurrent edits converge');

    // Keep a fresh source request pending so both loading presentations can be checked.
    const loadingSource = 'fae8d3f0-8543-590e-9c5b-e550ddfbb377';
    const loadingPath = '**/api/files/files/' + loadingSource;
    let finishLoading;
    const response = new Promise(resolve => { finishLoading = resolve; });
    await page.route(loadingPath, async route => {
        await response;
        await route.fulfill({ status: 404, json: {} });
    });
    try {
        await frame().evaluate(fileId => {
            const editor = window.first;
            editor.insertBlocks([
                { id: 'pending-visible', type: 'blockImport', props: { fileId } },
                { id: 'pending-hidden', type: 'blockImport', props: { fileId, showHeading: false }, content: 'Keep on copy' },
            ], editor.document.at(-1), 'after');
        }, loadingSource);
        const visible = first.locator('.bn-block-outer[data-id="pending-visible"]');
        const hidden = first.locator('.bn-block-outer[data-id="pending-hidden"]');
        await visible.getByRole('heading', { name: /Loading/ }).waitFor();
        await visible.getByRole('status', { name: '' }).filter({ hasText: 'Loading block document' }).waitFor();
        await hidden.getByRole('status', { name: '' }).filter({ hasText: 'Loading block document' }).waitFor();
        assert.equal(await hidden.getByRole('heading').count(), 0);
    } finally {
        finishLoading();
    }
    console.log('ok: loading sources with and without an import heading');

    await frame().evaluate(() => {
        const editor = window.first;
        const view = editor.prosemirrorView;
        view.state.doc.descendants((node, position) => {
            if (node.type.name !== 'blockContainer' || node.attrs.id !== 'pending-hidden') return true;
            editor._tiptapEditor.commands.setNodeSelection(position);
            return false;
        });
        editor.focus();
    });
    await page.keyboard.press('Control+c');
    await frame().evaluate(() => {
        const editor = window.first;
        const [line] = editor.insertBlocks([{ type: 'paragraph' }], 'pending-hidden', 'after');
        editor.setTextCursorPosition(line);
    });
    await page.keyboard.press('Control+v');
    await first.locator('.kw-import-headingless .kw-import-body[aria-label="Keep on copy"]').nth(1).waitFor();
    const copies = (await serialized('second')).filter(block => block.props.title === 'Keep on copy');
    assert.equal(copies.length, 2);
    assert.notEqual(copies[0].id, copies[1].id);
    assert.deepEqual(copies[0].props, copies[1].props);
    console.log('ok: native clipboard preserves hidden headings and explicit titles on a new import identity');
    assert.deepEqual(errors, []);
    console.log('Publication browser tests passed (isolated Yjs documents, real Explorer picker, mocked File API).');
} finally {
    await browser.close();
    proxy.close();
}
