import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
    page.setDefaultTimeout(15_000);
    const origin = 'http://diagram-editor';
    const url = origin + '/?offline=1&mode=device&ui=atlas&splash=0';
    const favicon = 'link[data-kw3-icon][type="image/svg+xml"]';

    await page.route('**/js/main.js', route => route.abort());
    await page.goto(url + '&dark=1');
    assert.equal(await page.title(), 'kw3 Diagram Editor');
    assert.match(await page.locator(favicon).getAttribute('href'), /kw3-diagram-editor\.svg$/);
    assert.match(await page.locator('.geSplashLogo').getAttribute('src'), /kw3-diagram-editor\.svg$/);
    assert.ok(await page.locator('.geSplashLogo').evaluate(async image => {
        await image.decode();
        return image.width === 72 && image.height === 72;
    }));
    await page.unroute('**/js/main.js');

    await page.goto(url);
    const menu = page.locator('.geMenubar');
    const popup = page.locator('.mxPopupMenu');
    async function setTheme(theme) {
        await menu.getByText('Extras', { exact: true }).click();
        await popup.getByText('Appearance', { exact: true }).hover();
        await popup.getByText(theme, { exact: true }).click();
    }
    async function openAbout() {
        await menu.getByText('Help', { exact: true }).click();
        await popup.getByText(/^v32\.7\.4$/).click();
    }
    await setTheme('Light');
    await page.waitForFunction(selector => document.querySelector(selector).href.endsWith('-light.svg'), favicon);
    await openAbout();
    await page.getByText('is based on the draw.io source code', { exact: false }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Licenses and attribution' }).getAttribute('href'),
        'upstream-notices/kw3-NOTICE');
    const aboutLogo = page.locator('.geDialog img[data-kw3-logo]');
    await aboutLogo.waitFor();
    assert.match(await aboutLogo.getAttribute('src'), /-light\.svg$/);
    if (process.env.KW3_BRANDING_SCREENSHOTS) await page.screenshot({ path: '/tmp/kw3-diagram-editor-light.png' });
    await page.keyboard.press('Escape');
    await setTheme('Dark');
    await page.waitForFunction(selector => document.querySelector(selector).href.endsWith('kw3-diagram-editor.svg'), favicon);
    await openAbout();
    assert.match(await aboutLogo.getAttribute('src'), /kw3-diagram-editor\.svg$/);
    if (process.env.KW3_BRANDING_SCREENSHOTS) await page.screenshot({ path: '/tmp/kw3-diagram-editor-dark.png' });
    await page.reload();
    await page.waitForFunction(selector => document.querySelector(selector).href.endsWith('kw3-diagram-editor.svg'), favicon);

    const manifest = await (await page.request.get(origin + '/images/manifest.json')).json();
    assert.equal(manifest.name, 'kw3 Diagram Editor');
    assert.deepEqual(manifest.file_handlers[0].accept['application/vnd.jgraph.mxfile'], ['.drawio']);
    for (const icon of manifest.icons) {
        assert.ok((await page.request.get(new URL(icon.src, origin + '/images/manifest.json').href)).ok());
    }
    for (const path of ['upstream-notices/LICENSE', 'img/LICENSE', 'stencils/LICENSE', 'shapes/LICENSE', 'templates/LICENSE']) {
        assert.ok((await page.request.get(origin + '/' + path)).ok(), path);
    }
    for (const path of ['favicon.ico', 'images/drawlogo48.png', 'images/logo-flat-small.png',
        'images/logo.png', 'images/logo-white.png', 'images/logo-small.gif',
        'images/github-logo.svg', 'images/github-logo-white.svg']) {
        assert.equal((await page.request.get(origin + '/' + path)).status(), 404, path);
    }
    const app = await (await page.request.get(origin + '/js/app.min.js')).text();
    assert.match(app, /kw3-github-link/);
    console.log('Diagram branding, splash, standalone theme, attribution, manifest and notices passed.');
} finally {
    await browser.close();
}
