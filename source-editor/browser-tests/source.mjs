import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { chromium } from 'playwright';

const origin = 'http://localhost:8000';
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
    const page = await browser.newPage();
    page.on('dialog', dialog => dialog.accept());
    let version = 1;
    let writes = 0;
    let failure = 0;
    let body = JSON.stringify({
        formatVersion: 1,
        source: { type: 'book', title: 'The TeXbook', publisher: 'Addison-Wesley', note: 'Keep this' },
    });
    await page.route(origin + '/test-host', route => route.fulfill({
        contentType: 'text/html',
        body: `<script>
            window.addEventListener('message', ({data, source}) => {
                if (data.event === 'ready') {
                    source.postMessage({action: 'init', id: '${fileId}', accessToken: 'test-token', theme: 'light'}, location.origin);
                }
                if (data.event === 'leaveStatus') document.body.dataset.status = data.status;
            });
        </script>
        <iframe src="/services/source-editor/?hostOrigin=${encodeURIComponent(origin)}"></iframe>`,
    }));
    await page.route(origin + '/api/files/files/' + fileId + '/content', async route => {
        const headers = { 'X-File-Descriptor': encodeURIComponent(JSON.stringify({ id: fileId, type: 'cite' })), ETag: '"' + version + '"' };
        assert.equal(route.request().headers().authorization, 'Bearer test-token');
        if (route.request().method() === 'GET') return route.fulfill({ status: 200, headers, body });
        writes++;
        if (failure) {
            const status = failure;
            failure = 0;
            return route.fulfill({ status, headers: { 'Retry-After': '1' } });
        }
        assert.equal(route.request().headers()['if-match'], headers.ETag);
        body = route.request().postData();
        version++;
        return route.fulfill({ status: 200, headers: { ETag: '"' + version + '"' } });
    });
    await page.goto(origin + '/test-host');
    const editor = page.frameLocator('iframe');
    await editor.getByText('Saved', { exact: true }).waitFor();

    const types = {
        'article-journal': 'Journal', book: 'ISBN', chapter: 'Book title', webpage: 'Website name',
        report: 'Report number', 'paper-conference': 'Proceedings / conference', standard: 'Standard number',
        thesis: 'Thesis type',
    };
    for (const [type, field] of Object.entries(types)) {
        await editor.getByLabel('Source type').selectOption(type);
        await editor.getByLabel(field, { exact: true }).fill('Value for ' + type);
        await editor.getByRole('button', { name: 'Save', exact: true }).click();
        await editor.getByText('Saved', { exact: true }).waitFor();
        assert.equal(JSON.parse(body).source.type, type);
        await Promise.all([
            page.waitForResponse(response => response.url().endsWith('/content') && response.request().method() === 'GET'),
            page.locator('iframe').evaluate(iframe => iframe.contentWindow.location.reload()),
        ]);
        await editor.getByText('Saved', { exact: true }).waitFor();
        assert.equal(await editor.getByLabel(field, { exact: true }).inputValue(), 'Value for ' + type);
    }

    assert.equal(JSON.parse(body).source.note, 'Keep this');
    await editor.getByLabel('Source type').selectOption('book');
    await editor.getByRole('button', { name: 'Add person' }).click();
    await editor.getByLabel('Family name').fill('Knuth');
    await editor.getByRole('button', { name: 'Add organization' }).click();
    await editor.getByLabel('Name', { exact: true }).fill('Example Organization');
    await editor.getByLabel('Publication date').fill('1984-05');
    failure = 423;
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.getByText('Writes are temporarily locked.', { exact: false }).waitFor();
    await editor.getByText('Saved', { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(body).source.issued['date-parts'], [[1984, 5]]);
    assert.equal(JSON.parse(body).source.author[1].literal, 'Example Organization');

    failure = 500;
    await editor.getByLabel('Title', { exact: true }).fill('Failed save');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.getByText('File API returned HTTP 500.').waitFor();
    assert.equal(await editor.getByLabel('Title', { exact: true }).inputValue(), 'Failed save');
    await page.locator('iframe').evaluate(iframe => iframe.contentWindow.postMessage({
        action: 'prepareLeave', requestId: 'test',
    }, location.origin));
    await page.locator('body[data-status="error"]').waitFor();
    await page.locator('iframe').evaluate(iframe => iframe.contentWindow.postMessage({
        action: 'cancelLeave', requestId: 'test',
    }, location.origin));

    failure = 412;
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.getByRole('button', { name: 'Download draft' }).waitFor();
    await editor.getByLabel('Title', { exact: true }).fill('Retained draft');
    const before = writes;
    assert.equal(await editor.getByRole('button', { name: 'Save', exact: true }).isDisabled(), true);
    await page.waitForTimeout(800);
    assert.equal(writes, before);
    await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/content') && response.request().method() === 'GET'),
        editor.getByRole('button', { name: 'Reload source' }).click(),
    ]);
    await editor.getByText('Saved', { exact: true }).waitFor();
    assert.equal(await editor.getByLabel('Title', { exact: true }).inputValue(), 'The TeXbook');

    for (const invalid of ['{', '{"formatVersion":2}']) {
        body = invalid;
        await page.goto(origin + '/test-host');
        await editor.getByRole('alert').waitFor();
        assert.equal(await editor.getByRole('button', { name: 'Save', exact: true }).count(), 0);
    }
    console.log('Source Editor browser tests passed (mocked File API, development proxy).');
} finally {
    await browser.close();
    proxy.close();
}
