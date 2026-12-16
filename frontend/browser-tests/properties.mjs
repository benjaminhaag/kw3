// Properties Sidebar with the development proxy, the real frontend and the real
// Explorer iframe. Authentication, the File API and the editor are simulated.
// docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/properties.mjs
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

const registry = {
    block: {
        label: 'Block', icon: 'file-text', editor: origin + '/fake-editor', exportFormats: [],
        metadataFields: [
            { key: 'authors', type: 'stringSet', label: 'Authors', valueProvider: 'users', required: false },
            { key: 'keywords', type: 'stringSet', label: 'Keywords', required: false },
            { key: 'pages', type: 'number', label: 'Pages', min: 0 },
            { key: 'draft', type: 'boolean', label: 'Draft', default: true, description: 'Not yet final.' },
            { key: 'due', type: 'date', label: 'Due' },
            { key: 'subtitle', type: 'string', label: 'Subtitle' },
            { key: 'color', type: 'color', label: 'Color' },
        ],
    },
    publication: {
        label: 'Publication', icon: 'library', editor: origin + '/fake-editor', exportFormats: [],
        metadataFields: [{
            key: 'publicationType', type: 'select', label: 'Publication Type', required: true, default: 'article',
            options: [['article', 'Article'], ['handout', 'Handout'], ['blog', 'Blog'], ['wiki', 'Wiki'], ['report', 'Report'], ['book', 'Book']]
                .map(([value, label]) => ({ value, label })),
        }],
    },
    unknown: { label: 'Unknown', icon: 'file', editor: null, exportFormats: [] },
};

const now = new Date('2026-12-01T10:00:00Z').toISOString();
const entry = (name, type, extra = {}) => ({
    id: randomUUID(), parentId: root, name, type, title: null, modifiedDate: now,
    ...(type === 'directory' ? {} : { size: 2048 }),
    meta: { title: null, description: null, tags: [], metadata: Object.fromEntries(
        (registry[type]?.metadataFields ?? []).filter(f => f.default !== undefined).map(f => [f.key, f.default]),
    ) }, revision: randomUUID(), ...extra,
});
const pub = entry('Pub', 'publication');
const notes = entry('Notes', 'block');
const other = entry('Other', 'block');
const slow = entry('Slow', 'block');
const folder = entry('Folder', 'directory');
const store = new Map([pub, notes, other, slow, folder].map(item => [item.id, item]));

const etag = item => '"' + createHash('sha256').update(item.id + item.revision).digest('hex') + '"';
const utf8 = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
function applyServerPatch(item, body) {
    const plain = value => value === null || !value.trim() ? null : value;
    const next = structuredClone(item.meta);
    if ('title' in body) next.title = plain(body.title);
    if ('description' in body) next.description = plain(body.description);
    if ('tags' in body) next.tags = [...new Set(body.tags.map(tag => tag.trim()))].sort(utf8);
    for (const [key, value] of Object.entries(body.metadata ?? {})) {
        if (value === null) delete next.metadata[key];
        else next.metadata[key] = value;
    }
    if (JSON.stringify(next) !== JSON.stringify(item.meta)) {
        item.meta = next;
        item.title = next.title;
        item.revision = randomUUID();
        item.modifiedDate = new Date().toISOString();
    }
}
const descriptor = ({ meta: _meta, revision: _revision, ...rest }) => ({ ...rest, title: rest.title ?? null });

const people = ['alice', 'bob'].map(username => ({ id: randomUUID(), displayName: 'Alex Doe', username }));
let failLookup = false;
let lookups = 0;
const searches = [];
const operations = [];
const elsewhere = { id: randomUUID(), name: "Elsewhere" };
let excluded = false;
let lastPage = true;
const patches = [];
let patchMode = 'ok';
let patchDelay = 0;
let slowGate = null;

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    page.setDefaultTimeout(8000);
    await context.route(/\/src\/auth\.ts(\?|$)/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `export const keycloak={token:"test"}, authEvents=new EventTarget(),
            logout=()=>{}, initAuth=async()=>true;`,
    }));
    await context.route('**/fake-editor*', route => route.fulfill({ contentType: 'text/html', body: `<p>Editor</p><script>
        const host = new URLSearchParams(location.search).get('hostOrigin');
        addEventListener('message', ({ data }) => {
            (top.editorActions ??= []).push(data.action);
            if (data.action === 'init') document.documentElement.dataset.editorInitialized = data.id;
            if (data.action === 'prepareLeave') {
                parent.postMessage({ event: 'leaveStatus', requestId: data.requestId,
                    status: top.editorLeaveStatus ?? 'dirty' }, host);
            }
        });
        parent.postMessage({ event: 'ready' }, host);
    </script>` }));
    await context.route('**/api/files/**', async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace(/^\/api\/files/, '');
        const json = (status, body, headers = {}) => route.fulfill({ status, json: body, headers });
        if (path === '/users/search') {
            const { query } = request.postDataJSON();
            if (query === 'offline') return json(503, {});
            if (query === 'slow') await new Promise(resolve => setTimeout(resolve, 600));
            return json(200, { users: people.filter(p => p.username.includes(query)), hasMore: false });
        }
        if (path === '/users/resolve') {
            lookups++;
            if (failLookup) return json(503, {});
            const { ids } = request.postDataJSON();
            return json(200, { users: people.filter(p => ids.includes(p.id)),
                missingIds: ids.filter(id => !people.some(p => p.id === id)) });
        }
        if (path === '/search/values') return json(200, { values: ['Demo'], hasMore: false });
        if (path === '/search') {
            assert.notEqual(request.frame(), page.mainFrame());
            const q = request.postDataJSON();
            searches.push(q);
            if (q.text === 'error') return json(500, {});
            if (q.text === 'old') await new Promise(resolve => setTimeout(resolve, 900));
            const matches = q.text === 'old' ? [other] : q.text === 'empty' ? [] :
                q.offset ? (lastPage ? [other] : []) : excluded ? [folder] : [folder, notes];
            const parent = q.text === "operations" ? elsewhere : folder;
            return json(200, { entries: matches.map(item => ({ ...descriptor(item),
                parentId: item === notes ? parent.id : root,
                location: item === notes ? [{ id: parent.id, name: parent.name }] : [] })),
                hasMore: !q.offset && lastPage });
        }
        if (path === '/file-types') return json(200, registry);
        const children = /^\/files\/([^/]+)\/children$/.exec(path);
        if (children) {
            return json(200, [...store.values()].filter(item => item.parentId === children[1]).map(descriptor));
        }
        const meta = /^\/files\/([^/]+)\/metadata$/.exec(path);
        if (meta) {
            const id = meta[1];
            if (request.method() === 'GET') {
                if (id === slow.id && slowGate) await slowGate;
                if (id === root) {
                    return json(200, { title: null, description: null, tags: [], metadata: {} },
                        { ETag: '"' + 'f'.repeat(64) + '"' });
                }
                const item = store.get(id);
                if (!item) return json(404, { code: 'ENTRY_NOT_FOUND' });
                try {
                    return await json(200, item.meta, { ETag: etag(item), 'Cache-Control': 'no-store' });
                } catch {
                    return undefined; // The page aborted a superseded request.
                }
            }
            const headers = request.headers();
            const body = request.postDataJSON();
            patches.push({ id, ifMatch: headers['if-match'], type: headers['content-type'], body });
            if (patchDelay) await new Promise(resolve => setTimeout(resolve, patchDelay));
            const item = store.get(id);
            if (!item) return json(404, { code: 'ENTRY_NOT_FOUND' });
            if (patchMode === 'locked') {
                return json(423, { code: 'WRITE_LOCKED', reason: 'restore' }, { 'Retry-After': '60' });
            }
            if (patchMode === 'notApplied') return json(500, { code: 'INTERNAL' });
            if (headers['if-match'] !== etag(item)) return json(412, { code: 'METADATA_CONFLICT' });
            if (patchMode === 'invalid') return json(422, { code: 'INVALID_METADATA_VALUE', field: 'title' });
            applyServerPatch(item, body);
            if (patchMode === 'lost') return route.abort('failed');
            return json(200, item.meta, { ETag: etag(item) });
        }
        if (path === '/files' || (path === '/files/' + notes.id && request.method() !== 'GET')) {
            operations.push([request.method(), path, request.postDataJSON()]);
            return request.method() === 'DELETE' ? route.fulfill({ status: 204 }) : json(200, descriptor(notes));
        }
        const file = /^\/files\/([^/]+)$/.exec(path);
        if (file) {
            if (file[1] === root) {
                return json(200, { id: root, name: '', title: null, parentId: null, type: 'directory', modifiedDate: null });
            }
            const item = store.get(file[1]);
            return item ? json(200, descriptor(item)) : json(404, {});
        }
        return json(404, {});
    });

    const sidebar = page.getByRole('complementary', { name: 'Properties' });
    const explorer = page.frameLocator('iframe[title="File explorer"]');
    const editorReady = id => page.frameLocator('iframe[title="Document editor"]')
        .locator(`html[data-editor-initialized="${id}"]`).waitFor();
    // Rows are named by their icon label and the entry name.
    const row = name => explorer.locator('button[aria-pressed]').filter({
        has: explorer.getByText(name, { exact: true }),
    });
    const title = sidebar.getByLabel('Title', { exact: true });
    const save = sidebar.getByRole('button', { name: 'Save', exact: true });
    const discard = sidebar.getByRole('button', { name: 'Discard', exact: true });
    const status = sidebar.getByRole('status');
    const dialog = page.getByRole('alertdialog');
    const uuid = id => sidebar.getByText(id, { exact: true });
    const settle = () => page.waitForTimeout(150);
    const refreshExplorer = () => page.evaluate(() => document.querySelector('iframe[title="File explorer"]')
        .contentWindow.postMessage({ action: 'refresh' }, location.origin));
    const pressed = async name => (await row(name).getAttribute('aria-pressed')) === 'true';

    // Root: read-only, no Save, no PATCH.
    await page.goto(origin + '/files');
    await row('Pub').waitFor();
    await uuid(root).waitFor();
    await sidebar.getByText('Workspace root', { exact: true }).waitFor();
    // The root shows technical information only: no fields, no Save/Discard.
    assert.equal(await save.count(), 0);
    assert.equal(await title.count(), 0);
    assert.equal(await status.count(), 0);

    const search = page.getByRole('searchbox', { name: 'Search workspace' });
    const scope = page.getByLabel('Search scope');
    const next = page.getByRole('button', { name: 'Next results' });
    const refresh = page.getByRole('button', { name: 'Refresh entries' });
    const clear = page.getByRole('button', { name: 'Clear all', exact: true });
    await scope.selectOption('children');
    await settle();
    assert.equal(searches.length, 0);
    await search.fill('old');
    await page.waitForTimeout(500);
    await search.fill('match');
    await explorer.getByText(/Block · \/Folder/).waitFor();
    await page.waitForTimeout(750);
    assert.equal(searches.at(-1).scope.mode, 'children');
    assert.equal(await row('Other').count(), 0);
    assert.equal(page.url(), origin + '/files');
    await row('Notes').click();
    await uuid(notes.id).waitFor();
    await title.fill('Draft in results');
    await search.fill('cancel');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await settle();
    assert.equal(await search.inputValue(), 'match');
    assert.equal(await title.inputValue(), 'Draft in results');
    assert.equal(await pressed('Notes'), true);
    await next.click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await pressed('Notes'), true);
    excluded = true;
    await refresh.click();
    await sidebar.getByText(/no longer in these results/).waitFor();
    assert.equal(await title.inputValue(), 'Draft in results');
    await save.click();
    await uuid(root).waitFor();
    assert.equal(notes.meta.title, 'Draft in results');
    excluded = false;
    await refresh.click();
    await row('Notes').waitFor();
    await next.click();
    await row('Other').waitFor();
    assert.equal(searches.at(-1).offset, 50);
    lastPage = false;
    await refresh.click();
    await row('Notes').waitFor();
    assert.equal(searches.at(-1).offset, 0);
    await row('Notes').click();
    await row('Notes').press('Enter');
    await page.waitForURL(origin + '/editor/' + notes.id);
    await uuid(notes.id).waitFor();
    await editorReady(notes.id);
    await page.evaluate(() => { window.editorLeaveStatus = 'saved'; });
    await page.goBack();
    await row('Notes').waitFor();
    await uuid(notes.id).waitFor();
    assert.equal(await pressed('Notes'), true);
    assert.equal(await search.inputValue(), 'match');
    await row('Folder').click();
    await row('Folder').click();
    await page.waitForURL(origin + '/files/' + folder.id);
    await explorer.getByText('..', { exact: true }).waitFor();
    assert.equal(await search.inputValue(), '');
    await page.goBack();
    await row('Notes').waitFor();
    assert.equal(await search.inputValue(), 'match');
    await page.goForward();
    await page.waitForURL(origin + '/files/' + folder.id);
    await explorer.getByText('..', { exact: true }).waitFor();
    await page.goBack();
    await row('Notes').waitFor();
    await search.fill('empty');
    await explorer.getByText('No matching entries.').waitFor();
    await search.fill('error');
    await explorer.getByText(/HTTP 500/).waitFor();
    await clear.click();
    await row('Pub').waitFor();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    const choose = page.getByLabel('Choose filter');
    await page.setViewportSize({ width: 420, height: 720 });
    await choose.selectOption({ label: 'Authors' });
    const userFilter = page.locator('#filter-users');
    await userFilter.click();
    await page.getByRole('option', { name: /alice/ }).waitFor();
    await userFilter.press('Enter');
    await explorer.getByText(/Block · \/Folder/).waitFor();
    assert.deepEqual(searches.at(-1).fields, [{ type: 'block', key: 'authors', values: [people[0].id] }]);
    await userFilter.press('Escape');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    await clear.click();
    await row('Pub').waitFor();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await choose.selectOption('tags');
    // The previous root listing, which also contains Notes, stays visible until
    // the Explorer receives the new query, so wait for the search the filter sends.
    const searched = action => Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/api/files/search'), action()]);
    await searched(() => page.getByLabel('Demo', { exact: true }).check());
    await explorer.getByText(/Block · \/Folder/).waitFor();
    assert.deepEqual(searches.at(-1).tags, ['Demo']);
    await choose.selectOption({ label: 'Publication Type' });
    await searched(() => page.getByLabel('Book', { exact: true }).check());
    assert.equal(searches.at(-1).fields[0].key, 'publicationType');
    assert.equal(await choose.locator('option').filter({ hasText: 'Authors' }).isDisabled(), true);
    await choose.selectOption('types');
    await page.getByLabel('Block', { exact: true }).first().check();
    await page.getByRole('alert').filter({ hasText: 'exclude' }).waitFor();
    await page.getByRole('button', { name: 'Remove Block', exact: true }).click();
    await clear.click();
    await row('Pub').waitFor();
    await search.fill('match');
    await explorer.getByText(/Block · \/Folder/).waitFor();
    await search.fill('operations');
    await explorer.getByText(/Block · \/Elsewhere/).waitFor();
    await row('Notes').click();
    await uuid(notes.id).waitFor();
    await page.evaluate(({root, folder}) => {
        for (const event of ['listingStatus', 'select', 'open']) {
            dispatchEvent(new MessageEvent('message', {
                origin: location.origin, source: document.querySelector('iframe[title="File explorer"]').contentWindow,
                data: { event, directoryId: root, queryRevision: 1, status: 'error', entry: folder },
            }));
        }
    }, { root, folder: { id: folder.id, type: 'directory' } });
    await settle();
    assert.equal(await uuid(notes.id).isVisible(), true);
    const refreshed = async action => {
        await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/files/search')), action()]);
        await explorer.getByText(/Block · \/Elsewhere/).waitFor();
        assert.equal(searches.at(-1).text, 'operations');
    };
    await refreshed(() => page.evaluate(() =>
        document.querySelector('iframe[title="File explorer"]').contentWindow.location.reload()));
    await explorer.locator('button[aria-pressed=true]').filter({hasText:'Notes'}).waitFor();
    await row('Notes').click({ button: 'right' });
    await explorer.getByRole('menuitem', { name: 'Rename' }).click();
    await explorer.getByLabel('Name', { exact: true }).fill('Renamed');
    await refreshed(() => explorer.getByRole('button', { name: 'Rename', exact: true }).click());
    await refreshed(() => row('Notes').dragTo(row('Folder')));
    await row('Notes').click({ button: 'right' });
    await explorer.getByRole('menuitem', { name: 'Delete' }).click();
    await refreshed(() => explorer.getByRole('button', { name: 'Delete', exact: true }).click());
    await page.getByRole('button', { name: 'New in Workspace root' }).click();
    await page.getByRole('menuitem', { name: 'Folder' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Created');
    await refreshed(() => page.getByRole('button', { name: 'Create', exact: true }).click());
    assert.deepEqual(operations, [
        ['PATCH', '/files/' + notes.id, { name: 'Renamed' }],
        ['PATCH', '/files/' + notes.id, { parentId: folder.id }],
        ['DELETE', '/files/' + notes.id, null],
        ['POST', '/files', { name: 'Created', type: 'directory', parentId: root }],
    ]);
    await page.reload();
    await row('Pub').waitFor();
    assert.equal(await search.inputValue(), '');
    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitem', { name: 'Light' }).click();
    notes.meta.title = null;
    notes.title = null;
    patches.length = 0;
    console.log('Search transitions, guards, stale results, paging, filters and history passed.');

    // Explorer selection: technical information and registry fields.
    await row('Pub').click();
    await uuid(pub.id).waitFor();
    await sidebar.getByText('Publication (publication)').waitFor();
    const publicationType = sidebar.getByRole('combobox', { name: /^Publication Type/ });
    assert.equal(await publicationType.inputValue(), 'article');
    assert.deepEqual(await publicationType.locator('option').allTextContents(),
        ['Article (Default)', 'Handout', 'Blog', 'Wiki', 'Report', 'Book']);
    assert.equal(await save.isDisabled(), true);
    assert.equal(await discard.isDisabled(), true);

    // No PATCH on typing, blur, collapse, resize, theme change or timers.
    await title.fill('Draft title');
    await sidebar.getByLabel('Description', { exact: true }).click();
    await status.getByText('Unsaved changes.').waitFor();
    await sidebar.getByRole('button', { name: 'Hide properties' }).click();
    // Collapsed: a rail with the expand control and an unsaved marker, no content.
    assert.equal(await title.count(), 0);
    await sidebar.getByRole('button', { name: 'Show properties (unsaved changes)' }).click();
    await page.getByRole('separator', { name: 'Resize properties sidebar' }).press('ArrowLeft');
    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('dark')));
    await page.waitForTimeout(1200);
    assert.equal(await title.inputValue(), 'Draft title');
    assert.equal(patches.length, 0);
    assert.ok(await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true });
        dispatchEvent(event);
        return event.defaultPrevented;
    }), 'beforeunload protects a dirty draft');

    // Reverting clears dirty state; Discard restores the baseline locally.
    await title.fill('');
    await status.getByText('No unsaved changes.').waitFor();
    await title.fill('Draft title');
    await publicationType.selectOption('wiki');
    await discard.click();
    assert.equal(await publicationType.inputValue(), 'article');
    assert.equal(await title.inputValue(), '');
    assert.equal(patches.length, 0);

    // Exactly one atomic PATCH with changed fields only and the exact If-Match.
    const before = etag(pub);
    await title.fill('Workshop');
    const tagList = sidebar.getByRole('list', { name: 'Tags' });
    for (const tag of [' KW3 ', 'KW3', 'Methods', 'é']) {
        await sidebar.getByPlaceholder('Add a tag').fill(tag);
        await sidebar.getByPlaceholder('Add a tag').press('Enter');
    }
    await sidebar.getByPlaceholder('Add a tag').fill('   ');
    await sidebar.getByRole('button', { name: 'Add', exact: true }).click();
    await sidebar.getByText('A tag cannot be empty.').waitFor();
    assert.deepEqual(await tagList.locator('li').allTextContents(), ['KW3', 'Methods', 'é']);
    await publicationType.selectOption('book');
    patchDelay = 300;
    await save.dblclick();
    await status.getByText('Saved.').waitFor();
    patchDelay = 0;
    assert.equal(patches.length, 1, 'duplicate submissions are prevented');
    assert.deepEqual(patches[0], {
        id: pub.id, ifMatch: before, type: 'application/json',
        body: { title: 'Workshop', tags: ['KW3', 'Methods', 'é'], metadata: { publicationType: 'book' } },
    });
    assert.equal(await save.isDisabled(), true);
    assert.ok(!await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true });
        dispatchEvent(event);
        return event.defaultPrevented;
    }));

    // Reset edits the draft until Save.
    await sidebar.getByRole('button', { name: 'Reset Publication Type to default' }).click();
    assert.equal(await publicationType.inputValue(), 'article');
    assert.equal(patches.length, 1);
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(patches.at(-1).body, { metadata: { publicationType: 'article' } });
    assert.notEqual(patches.at(-1).ifMatch, before, 'the PATCH response ETag is the new baseline');

    // Registry field types: number text, zero, false, date, unsupported type.
    await row('Notes').click();
    await uuid(notes.id).waitFor();
    await sidebar.getByText('unsupported type “color”', { exact: false }).waitFor();
    const pages = sidebar.getByLabel('Pages', { exact: true });
    await pages.fill('1,5');
    await sidebar.getByText('Enter a number.').waitFor();
    assert.equal(await pages.inputValue(), '1,5');
    assert.equal(await save.isDisabled(), true);
    await pages.fill('0');
    await sidebar.getByLabel('Draft', { exact: true }).selectOption('false');
    await sidebar.getByLabel('Due', { exact: true }).fill('2024-02-29');
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(patches.at(-1).body, { metadata: { pages: 0, draft: false, due: '2024-02-29' } });
    assert.deepEqual(notes.meta.metadata, { pages: 0, draft: false, due: '2024-02-29' });

    const keywords = sidebar.locator('[data-field="keywords"]');
    const author = keywords.getByRole('textbox', { name: 'Keywords' });
    await keywords.getByText('Not set').waitFor();
    for (const name of [' Bob ', 'Alice', 'Alice']) {
        await author.fill(name);
        await author.press('Enter');
    }
    assert.deepEqual(await keywords.locator('li').allTextContents(), ['Alice', 'Bob']);
    assert.equal(notes.meta.metadata.keywords, undefined);
    await discard.click();
    await keywords.getByText('Not set').waitFor();
    await author.fill(' Alice ');
    await keywords.getByRole('button', { name: 'Add Keywords' }).click();
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(notes.meta.metadata.keywords, ['Alice']);
    await keywords.getByRole('button', { name: 'Remove Keywords Alice' }).click();
    await keywords.getByText('Empty set').waitFor();
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(notes.meta.metadata.keywords, []);
    await keywords.getByRole('button', { name: 'Unset Keywords' }).click();
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(patches.at(-1).body, { metadata: { keywords: null } });

    const authors = sidebar.locator('[data-field="authors"]');
    const picker = authors.getByRole('combobox');
    await picker.click();
    await authors.getByRole('option', { name: /alice/ }).waitFor();
    await picker.press('ArrowDown');
    await picker.press('Enter');
    await authors.getByRole('option', { name: /alice/ }).click();
    await picker.press('Escape');
    assert.equal(await authors.getByRole('button', { name: /^Remove/ }).count(), 2);
    assert.equal(notes.meta.metadata.authors, undefined);
    await discard.click();
    await authors.getByText('Not set').waitFor();
    await picker.fill('offline');
    await authors.getByText('Search failed. Retry').waitFor();
    await picker.fill('missing');
    await authors.getByText('No users found.').waitFor();
    await picker.fill('slow');
    await page.waitForTimeout(280);
    await picker.fill('ali');
    await authors.getByRole('option', { name: /alice/ }).waitFor();
    await page.waitForTimeout(500);
    await picker.press('Enter');
    await picker.press('Escape');
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(notes.meta.metadata.authors, [people[0].id]);
    const unresolved = randomUUID();
    notes.meta.metadata.authors.push(unresolved);
    failLookup = true;
    await page.reload();
    await row('Notes').click();
    await uuid(notes.id).waitFor();
    await authors.getByText('Retry user lookup').waitFor();
    failLookup = false;
    await authors.getByText('Retry user lookup').click();
    await authors.getByText(/Unknown user/).waitFor();
    await authors.getByText(/Alex Doe/).waitFor();
    const resolved = lookups;
    await title.fill('Still selected');
    await page.waitForTimeout(250);
    assert.equal(lookups, resolved);
    await discard.click();
    await authors.getByRole('button', { name: /Remove Unknown/ }).click();
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(notes.meta.metadata.authors, [people[0].id]);

    // Long values do not overflow horizontally.
    await sidebar.getByPlaceholder('Add a tag').fill('x'.repeat(400));
    await sidebar.getByPlaceholder('Add a tag').press('Enter');
    assert.ok(await sidebar.evaluate(element => {
        const body = element.querySelector('.overflow-y-auto');
        return body.scrollWidth <= body.clientWidth + 1;
    }), 'no horizontal overflow');
    await discard.click();

    // Dirty draft + other selection: Cancel keeps context and Explorer highlight.
    await row('Pub').click();
    await uuid(pub.id).waitFor();
    await title.fill('Unsaved');
    await row('Other').click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => true);
    await settle();
    assert.equal(await pressed('Pub'), true);
    assert.equal(await pressed('Other'), false);
    assert.equal(await title.inputValue(), 'Unsaved');
    await uuid(pub.id).waitFor();
    // The same row can be chosen again: Discard continues.
    await row('Other').click();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await uuid(other.id).waitFor();
    assert.equal(await pressed('Other'), true);
    assert.equal(pub.meta.title, 'Workshop');

    // Save in the dialog continues only after a confirmed save.
    await row('Pub').click();
    await uuid(pub.id).waitFor();
    await title.fill('Saved via dialog');
    await row('Other').click();
    const count = patches.length;
    await dialog.getByRole('button', { name: 'Save' }).click();
    await uuid(other.id).waitFor();
    assert.equal(patches.length, count + 1);
    assert.equal(pub.meta.title, 'Saved via dialog');

    // Lock: the draft stays, navigation stays blocked, explicit retry works.
    await row('Pub').click();
    await uuid(pub.id).waitFor();
    await title.fill('Locked');
    patchMode = 'locked';
    await row('Other').click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await dialog.getByText(/temporarily read-only/).waitFor();
    assert.equal(await dialog.isVisible(), true);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await settle();
    assert.equal(await pressed('Pub'), true);
    assert.equal(await title.inputValue(), 'Locked');
    patchMode = 'ok';
    await save.click();
    await status.getByText('Saved.').waitFor();

    // 422 field error keeps the draft.
    await title.fill('Rejected');
    patchMode = 'invalid';
    await save.click();
    await sidebar.getByText('The server rejected this value.').waitFor();
    assert.equal(await title.inputValue(), 'Rejected');
    patchMode = 'ok';
    await discard.click();

    // 412: never replayed; explicit review and rebase, then an explicit Save.
    await title.fill('Mine');
    pub.meta.description = 'Theirs';
    pub.meta.title = 'Server title';
    pub.revision = randomUUID();
    const stale = patches.length;
    await save.click();
    await sidebar.getByText('These properties were changed elsewhere. Your changes have not been saved.').waitFor();
    assert.equal(patches.length, stale + 1);
    await sidebar.getByText('Server title').waitFor();
    assert.equal(await save.isDisabled(), true);
    await sidebar.getByRole('button', { name: 'Keep my changes' }).click();
    assert.equal(await sidebar.getByLabel('Description', { exact: true }).inputValue(), 'Theirs');
    assert.equal(await title.inputValue(), 'Mine');
    assert.equal(patches.length, stale + 1, 'no automatic retry');
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.deepEqual(patches.at(-1).body, { title: 'Mine' });
    assert.notEqual(patches.at(-1).ifMatch, patches.at(-2).ifMatch, 'the rebased draft uses the new ETag');
    assert.equal(pub.meta.description, 'Theirs');

    // Remote change while dirty is indicated, not applied.
    await title.fill('Local');
    pub.meta.tags = ['remote'];
    pub.revision = randomUUID();
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await sidebar.getByText('These properties were changed elsewhere. Your changes are kept.').waitFor();
    assert.equal(await title.inputValue(), 'Local');
    await discard.click();
    assert.deepEqual(await sidebar.getByRole('list', { name: 'Tags' }).locator('li').allTextContents(), ['remote']);

    // Lost response: re-fetch and reconcile; a 500 without effect is "not saved".
    await title.fill('Lost');
    patchMode = 'lost';
    await save.click();
    await status.getByText('Saved.').waitFor();
    assert.equal(pub.meta.title, 'Lost');
    await title.fill('Not applied');
    patchMode = 'notApplied';
    await save.click();
    await status.getByText('The changes were not saved. Your changes are kept.').waitFor();
    assert.equal(await title.inputValue(), 'Not applied');
    patchMode = 'ok';

    // Ctrl/Cmd-click opens a new tab without leaving the dirty context or a dialog.
    const popup = page.waitForEvent('popup');
    await row('Other').click({ modifiers: ['Control'] });
    const tab = await popup;
    assert.equal(tab.url(), origin + '/editor/' + other.id);
    await tab.close();
    await settle();
    assert.equal(await dialog.count(), 0);
    assert.equal(await pressed('Pub'), true);
    assert.equal(await title.inputValue(), 'Not applied');

    // Shift-click: select + open produce one dialog and one navigation.
    await row('Other').click({ modifiers: ['Shift'] });
    await dialog.waitFor();
    assert.equal(await dialog.count(), 1);
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await page.waitForURL(origin + '/editor/' + other.id);
    await uuid(other.id).waitFor();
    await editorReady(other.id);
    await settle();
    assert.equal(await dialog.count(), 0);

    // Editor: metadata guard first, then the unchanged content guard.
    await title.fill('Editor title');
    await page.getByRole('link', { name: 'Knowledge Workspace 3' }).click();
    await dialog.getByRole('button', { name: 'Save' }).click();
    const leave = page.getByRole('dialog', { name: 'Leave document' });
    await leave.getByText('This document has unsaved changes.').waitFor();
    assert.equal(other.meta.title, 'Editor title');
    await leave.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(page.url(), origin + '/editor/' + other.id);
    // Only content dirty: only the content guard asks.
    await page.getByRole('link', { name: 'Knowledge Workspace 3' }).click();
    await leave.getByRole('button', { name: 'Discard changes' }).click();
    await page.waitForURL(origin + '/files');
    assert.equal(await dialog.count(), 0);
    // Neither: content reports saved, no dialog at all.
    await page.goto(origin + '/editor/' + other.id);
    await uuid(other.id).waitFor();
    await editorReady(other.id);
    await page.evaluate(() => { window.editorLeaveStatus = 'saved'; });
    await page.getByRole('link', { name: 'Knowledge Workspace 3' }).click();
    await page.waitForURL(origin + '/files');
    // Metadata only, history Back + Cancel: stay in the editor, then Discard leaves.
    await row('Other').click({ modifiers: ['Shift'] });
    await page.waitForURL(origin + '/editor/' + other.id);
    await uuid(other.id).waitFor();
    await editorReady(other.id);
    await page.evaluate(() => { window.editorLeaveStatus = 'saved'; });
    await title.fill('Cancelled');
    await page.goBack();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(page.url(), origin + '/editor/' + other.id);
    assert.equal(await title.inputValue(), 'Cancelled');
    await page.getByRole('link', { name: 'Knowledge Workspace 3' }).click();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await page.waitForURL(origin + '/files');
    await row('Pub').waitFor();

    // Opening the selected entry keeps its context: no dialog, draft retained.
    await row('Pub').click();
    await uuid(pub.id).waitFor();
    await title.fill('Carried');
    await row('Pub').click();
    await page.waitForURL(origin + '/editor/' + pub.id);
    await editorReady(pub.id);
    assert.equal(await title.inputValue(), 'Carried');
    await page.evaluate(() => { window.editorLeaveStatus = 'saved'; });
    await page.goBack();
    await dialog.getByRole('button', { name: 'Discard' }).click();
    await page.waitForURL(origin + '/files');

    // Deleted entry: the dirty draft stays read-only with Discard; Save disabled.
    await row('Notes').click();
    await uuid(notes.id).waitFor();
    await title.fill('Orphan');
    store.delete(notes.id);
    await refreshExplorer();
    await sidebar.getByText('This entry no longer exists.').waitFor();
    await sidebar.getByText(/no longer the current selection/).waitFor();
    assert.equal(await save.isDisabled(), true);
    assert.equal(await title.isDisabled(), true);
    assert.equal(await title.inputValue(), 'Orphan');
    await discard.click();
    await uuid(root).waitFor();

    // Late responses of an old context never populate the active form.
    let release;
    slowGate = new Promise(resolve => { release = resolve; });
    await row('Slow').click();
    await row('Other').click();
    await uuid(other.id).waitFor();
    await settle();
    release();
    slowGate = null;
    await settle();
    await uuid(other.id).waitFor();
    assert.equal(await title.inputValue(), 'Editor title');

    // Folders: generic fields only.
    await row('Folder').click();
    await uuid(folder.id).waitFor();
    await sidebar.getByText('Folder (directory)').waitFor();
    assert.equal(await sidebar.getByRole('combobox', { name: /^Publication Type/ }).count(), 0);

    // Preferences persist; collapse and resize never save.
    const separator = page.getByRole('separator', { name: 'Resize properties sidebar' });
    const width = Number(await separator.getAttribute('aria-valuenow'));
    await separator.press('ArrowLeft');
    assert.equal(Number(await separator.getAttribute('aria-valuenow')), width + 16);
    await sidebar.getByRole('button', { name: 'Hide properties' }).click();
    registry.publication.metadataFields[0].default = 'wiki';
    await page.reload();
    await row('Pub').waitFor();
    assert.equal(await title.count(), 0);
    const railWidth = (await sidebar.boundingBox()).width;
    assert.ok(railWidth < 60, String(railWidth));
    const toggle = sidebar.getByRole('button', { name: 'Show properties' });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.click();
    assert.equal(Number(await separator.getAttribute('aria-valuenow')), width + 16);

    // Narrow viewport with both sidebars: rails and overlays. Unsaved drafts,
    // selection and the stored desktop layout survive.
    await row('Pub').click();
    await uuid(pub.id).waitFor();
    assert.equal(await publicationType.inputValue(), 'article');
    assert.deepEqual(await publicationType.locator('option').allTextContents(),
        ['Article', 'Handout', 'Blog', 'Wiki (Default)', 'Report', 'Book']);
    await title.fill('Narrow draft');
    const preferences = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)
        .filter(([key]) => key.includes('Sidebar'))));
    const stored = await preferences();
    await page.setViewportSize({ width: 600, height: 700 });
    await settle();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await separator.count(), 0);
    assert.ok((await sidebar.boundingBox()).width < 60);
    const showProperties = page.getByRole('button', { name: 'Show properties (unsaved changes)' });
    const showWorkspace = page.getByRole('button', { name: 'Show workspace' });
    await showProperties.click();
    const overlay = page.locator('#properties-sidebar');
    assert.equal(await title.inputValue(), 'Narrow draft');
    assert.equal(await overlay.getByRole('button', { name: 'Hide properties' }).evaluate(node => node === document.activeElement), true);
    assert.ok((await overlay.boundingBox()).width <= 600 - 48);
    await page.keyboard.press('Escape');
    await title.waitFor({ state: 'detached' });
    assert.equal(await showProperties.evaluate(node => node === document.activeElement), true);
    await showProperties.click();
    await title.waitFor();
    // Only one overlay at a time.
    await showWorkspace.click();
    await page.locator('#workspace-sidebar').getByRole('heading', { name: 'Services' }).waitFor();
    assert.equal(await title.count(), 0);
    await page.getByTestId('workspace-sidebar-backdrop').click({ position: { x: 420, y: 300 } });
    await page.locator('#workspace-sidebar').getByRole('heading', { name: 'Services' }).waitFor({ state: 'detached' });
    assert.equal(await pressed('Pub'), true);
    assert.deepEqual(await preferences(), stored);
    // Enough space again: the stored docked layout returns.
    await page.setViewportSize({ width: 1280, height: 720 });
    await settle();
    assert.equal(Number(await separator.getAttribute('aria-valuenow')), width + 16);
    await page.getByRole('separator', { name: 'Resize workspace sidebar' }).waitFor();
    assert.equal(await title.inputValue(), 'Narrow draft');
    await sidebar.getByRole('button', { name: 'Discard' }).click();

    assert.deepEqual(errors, []);
    console.log('Properties sidebar context, fields, saving, conflicts, guards, layout and races passed.');
} finally {
    await browser.close();
    proxy.close();
}
