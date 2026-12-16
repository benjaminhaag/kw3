import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

// Publication heading numbering in two editors with isolated, synchronized Yjs
// documents (test/publication-fixture.jsx) and a mocked File API.
// Run: docker exec -i kw3-diagram-export-1 node --input-type=module < block-editor/browser-tests/numbering.mjs

const origin = 'http://localhost:8000';
const root = '00000000-0000-0000-0000-000000000000';
const sourceA = 'aae8d3f0-8543-590e-9c5b-e550ddfbb371';
const sourceB = 'aae8d3f0-8543-590e-9c5b-e550ddfbb372';
const slow = 'aae8d3f0-8543-590e-9c5b-e550ddfbb373';
const missing = 'aae8d3f0-8543-590e-9c5b-e550ddfbb374';

const text = value => [{ type: 'text', text: value, styles: {} }];
const heading = (id, level, title) => ({ id, type: 'heading', props: { level }, content: text(title), children: [] });
const files = {
    [sourceA]: { name: 'Overview', etag: 1, blocks: [
        heading('a-1', 1, 'Components'),
        { id: 'a-p', type: 'paragraph', props: {}, content: text('Body text'), children: [] },
        heading('a-2', 1, 'Interfaces'),
    ] },
    // Starts below H1, then skips a level.
    [sourceB]: { name: 'Gaps', etag: 1, blocks: [
        heading('b-1', 2, 'Alpha'), heading('b-2', 1, 'Gamma'), heading('b-3', 3, 'Delta'),
    ] },
    [slow]: { name: 'Slow', etag: 1, blocks: [heading('s-1', 1, 'Slow heading')] },
};
const status = {};
let slowGate = null;

const proxy = createServer(client => {
    const upstream = connect(80, 'proxy');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
}).listen(8000);
await once(proxy, 'listening');

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 2400 } });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => { errors.push(error); console.error(error); });
    await page.route(origin + '/test-host', route => route.fulfill({
        contentType: 'text/html',
        body: `<iframe style="width: 100%;height: 95vh"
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
        const path = new URL(route.request().url()).pathname;
        const id = path.split('/')[4];
        if (route.request().method() !== 'GET') return route.fulfill({ status: 405 });
        if (path.endsWith('/file-types')) {
            return route.fulfill({ json: { block: { label: 'Block', icon: 'file-text', exportFormats: [] } } });
        }
        if (status[id]) return route.fulfill({ status: status[id], json: {} });
        if (id === slow && slowGate) await slowGate;
        const file = files[id];
        if (!file) return route.fulfill({ status: 404, json: {} });
        const etag = `${id.slice(-4)}${file.etag}`;
        if (path.endsWith('/content')) {
            return route.fulfill({
                headers: { ETag: `"${etag}"`, 'Last-Modified': new Date(0).toUTCString() },
                body: JSON.stringify(file.blocks),
            });
        }
        return route.fulfill({ json: { id, name: file.name, title: null, type: 'block', parentId: root, etag } });
    });

    await page.goto(origin + '/test-host');
    const host = page.frameLocator('iframe');
    const frame = () => page.frames()[1];
    const first = host.locator('#first');
    const second = host.locator('#second');
    await first.locator('.bn-editor').waitFor();
    const serialized = name => frame().evaluate(name => window[name + 'Serialized'](), name);
    const updates = () => frame().evaluate(() => window.updates);
    // "number title" of every numbered heading, in document order.
    const numbered = (editor, visibleOnly = false) => editor.locator('.kw-heading-number').evaluateAll((numbers, visibleOnly) => numbers
        .filter(number => !visibleOnly || number.checkVisibility()).map(number => {
        const heading = number.closest('[role="heading"], h1, h2, h3, h4, h5, h6');
        const title = heading?.querySelector('.kw-publication-title-text')?.textContent ?? heading?.textContent.slice(number.textContent.length);
        return `${number.textContent.trim()} ${title}`;
    }), visibleOnly);
    async function expectNumbers(editor, expected, visibleOnly = false) {
        let actual;
        for (let attempt = 0; attempt < 50; attempt++) {
            actual = await numbered(editor, visibleOnly);
            if (JSON.stringify(actual) === JSON.stringify(expected)) return;
            await page.waitForTimeout(100);
        }
        assert.deepEqual(actual, expected);
    }
    const section = (id, title, children = []) => ({ id, type: 'publicationHeading', content: title, children });
    const imported = (id, fileId) => ({ id, type: 'blockImport', props: { fileId }, content: '' });
    const run = (name, script, arg) => frame().evaluate(([name, script, arg]) =>
        new Function('editor', 'arg', script)(window[name], arg), [name, script, arg]);

    // The example of the specification, created in one editor, seen in both.
    await run('first', `editor.replaceBlocks(editor.document, arg)`, [
        section('intro', 'Introduction'),
        section('arch', 'Architecture', [imported('overview', sourceA), section('deploy', 'Deployment')]),
        section('end', 'Conclusion'),
    ]);
    const example = [
        '1 Introduction', '2 Architecture', '2.1 ', '2.1.1 Components', '2.1.2 Interfaces',
        '2.2 Deployment', '3 Conclusion',
    ];
    await expectNumbers(first, example);
    await expectNumbers(second, example);
    // Native heading levels and the number before the title.
    await first.getByRole('heading', { level: 3, name: '2.1.1 Components' }).waitFor();
    await first.getByRole('heading', { level: 2, name: '2.2 Deployment' }).waitFor();
    // Numbers are not content.
    const stored = await serialized('first');
    assert.doesNotMatch(stored, /2\.1|kw-heading-number/);
    assert.match(stored, /"title":"Deployment"/);
    console.log('ok: example hierarchy, levels, numbers outside the content');

    // Editing a title keeps its number separate; selection and typing work.
    await first.getByText('Conclusion', { exact: true }).click();
    await page.keyboard.press('End');
    await page.keyboard.type('s');
    await expectNumbers(second, [...example.slice(0, 6), '3 Conclusions']);
    assert.match(await serialized('second'), /"title":"Conclusions"/);

    // Remote structural edit, then undo and redo in the editor that made it.
    await run('second', `editor.insertBlocks([arg], 'arch', 'before')`, section('new', 'Inserted'));
    const inserted = ['1 Introduction', '2 Inserted', '3 Architecture', '3.1 ', '3.1.1 Components',
        '3.1.2 Interfaces', '3.2 Deployment', '4 Conclusions'];
    await expectNumbers(first, inserted);
    await run('second', `editor.undo()`);
    await expectNumbers(first, [...example.slice(0, 6), '3 Conclusions']);
    await run('second', `editor.redo()`);
    await expectNumbers(first, inserted);
    await run('first', `editor.removeBlocks(['new'])`);
    // Unnest Deployment (move it after Architecture), then nest it again.
    await run('first', `const block = editor.getBlock('deploy'); editor.removeBlocks(['deploy']);
        editor.insertBlocks([block], 'arch', 'after')`);
    await expectNumbers(second, ['1 Introduction', '2 Architecture', '2.1 ', '2.1.1 Components',
        '2.1.2 Interfaces', '3 Deployment', '4 Conclusions']);
    await run('first', `const block = editor.getBlock('deploy'); editor.removeBlocks(['deploy']);
        editor.insertBlocks([block], 'overview', 'after')`);
    await expectNumbers(second, [...example.slice(0, 6), '3 Conclusions']);
    console.log('ok: remote structural edits, undo/redo, nesting and unnesting');

    // Collapse does not change numbering.
    await first.getByText('Architecture', { exact: true }).waitFor();
    const architectureToggle = first.locator('.bn-toggle-wrapper', { has: host.getByText('Architecture', { exact: true }) })
        .locator('.bn-toggle-button').first();
    await architectureToggle.click();
    // Hidden, not removed: the visible numbers skip the subtree, all numbers stay.
    await expectNumbers(first, ['1 Introduction', '2 Architecture', '3 Conclusions'], true);
    await expectNumbers(first, [...example.slice(0, 6), '3 Conclusions']);
    await architectureToggle.click();
    await expectNumbers(first, [...example.slice(0, 6), '3 Conclusions'], true);

    // Repeated imports and a source with missing and skipped levels.
    await run('first', `editor.insertBlocks(arg, 'end', 'after')`, [
        imported('again', sourceA),
        section('gaps', 'Gaps', [imported('gapImport', sourceB)]),
    ]);
    const full = [...example.slice(0, 6), '3 Conclusions', '4 ', '4.1 Components', '4.2 Interfaces',
        '5 Gaps', '5.1 ', '5.1.1 Alpha', '5.1.2 Gamma', '5.1.2.1 Delta'];
    await expectNumbers(first, full);
    await expectNumbers(second, full);
    await first.getByRole('heading', { level: 4, name: '5.1.1 Alpha' }).waitFor();
    await first.getByRole('heading', { level: 5, name: '5.1.2.1 Delta' }).waitFor();
    if (process.env.SCREENSHOTS) {
        await first.screenshot({ path: `${process.env.SCREENSHOTS}/numbering.png` });
    }
    console.log('ok: collapse invariance, repeated imports, skipped levels');

    // Source updates change only the numbers inside each import of that source,
    // and never the publication document.
    const storedBefore = await serialized('first');
    const updatesBefore = await updates();
    files[sourceA].blocks = [heading('a-0', 1, 'Scope'), ...files[sourceA].blocks];
    files[sourceA].etag++;
    await frame().evaluate(() => window.dispatchEvent(new Event('focus')));
    const updated = ['1 Introduction', '2 Architecture', '2.1 ', '2.1.1 Scope', '2.1.2 Components',
        '2.1.3 Interfaces', '2.2 Deployment', '3 Conclusions', '4 ', '4.1 Scope', '4.2 Components',
        '4.3 Interfaces', '5 Gaps', '5.1 ', '5.1.1 Alpha', '5.1.2 Gamma', '5.1.2.1 Delta'];
    await expectNumbers(first, updated);
    assert.equal(await serialized('first'), storedBefore);
    assert.equal(await updates(), updatesBefore);

    // A failed refresh keeps the shown content and its numbers.
    status[sourceA] = 500;
    files[sourceA].etag++;
    await frame().evaluate(() => window.dispatchEvent(new Event('focus')));
    await first.getByText('Could not refresh this block. Showing the last loaded version.').first().waitFor();
    await expectNumbers(first, updated);
    delete status[sourceA];
    console.log('ok: source updates and failed refreshes');

    // Loading and missing sources: the import is numbered, later headings are stable.
    let release;
    slowGate = new Promise(resolve => { release = resolve; });
    await run('first', `editor.insertBlocks(arg, 'intro', 'after')`, [
        imported('slowImport', slow), imported('missingImport', missing),
    ]);
    const shifted = numbers => numbers.map(label => label.replace(/^(\d+)/, (_m, n) => String(Number(n) >= 2 ? Number(n) + 2 : n)));
    await first.getByText('Loading block document…').waitFor();
    await first.getByText('The source block document no longer exists or was not restored.').waitFor();
    await expectNumbers(first, ['1 Introduction', '2 ', '3 ', ...shifted(updated.slice(1))]);
    release();
    slowGate = null;
    await expectNumbers(first, ['1 Introduction', '2 ', '2.1 Slow heading', '3 ', ...shifted(updated.slice(1))]);

    assert.deepEqual(errors, []);
    console.log('Publication heading numbering passed (synchronized editors, mocked File API).');
} finally {
    await browser.close();
    proxy.close();
}
