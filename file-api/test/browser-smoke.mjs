import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, connect } from "node:net";
import { once } from "node:events";
import { chromium } from "playwright";

const BASE = "http://localhost:8000";
const api = BASE + "/api/files/files";
const password = process.env.KW3_TEST_BROWSER_PASSWORD;
assert.ok(password, "Provide credentials for a disposable dev user");

function forward(local, host, port) {
    return createServer(client => {
        const upstream = connect(port, host);
        client.on("error", () => upstream.destroy());
        upstream.on("error", () => client.destroy());
        client.pipe(upstream).pipe(client);
    }).listen(local);
}
const proxies = [forward(8000, "proxy", 80), forward(8081, "keycloak", 8080)];
await Promise.all(proxies.map(proxy => once(proxy, "listening")));
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const context = await browser.newContext();
const page = await context.newPage();
page.setDefaultTimeout(20_000);
let authorization;
page.on("request", request => {
    if (request.url().startsWith(BASE + "/api/files/") && request.headers().authorization) {
        authorization = request.headers().authorization;
    }
});
const id = randomUUID().slice(0, 8);
let directory;

async function retryFirst(url, method, predicate = () => true) {
    let attempts = 0;
    await page.route(url, async route => {
        if (route.request().method() === method && predicate(route.request()) && ++attempts === 1) {
            await route.fulfill({ status: 423, json: { code: "WRITE_LOCKED", reason: "backup" } });
        } else await route.continue();
    });
    return () => attempts;
}

try {
    await page.goto(BASE + "/files");
    await page.locator("#username").fill(process.env.KW3_TEST_BROWSER_USER || "alice");
    await page.locator("#password").fill(password);
    const authenticated = page.waitForRequest(request =>
        request.url().startsWith(BASE + "/api/files/") && request.headers().authorization);
    await page.locator("#kc-login").click();
    await page.getByRole("button", { name: "New" }).waitFor();
    await authenticated;

    const name = `smoke-${id}`;
    const createPath = "**/api/files/files";
    const attempts = await retryFirst(createPath, "POST", request => request.postDataJSON().name === name);
    const created = page.waitForResponse(response => response.url() === api && response.status() === 201);
    await page.getByRole("button", { name: "New" }).click();
    await page.getByRole("menuitem", { name: "Folder" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill(name);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    directory = (await (await created).json()).id;
    assert.equal(attempts(), 2);
    await page.unroute(createPath);
    await page.goto(`${BASE}/files/${directory}`);
    console.log("browser: Keycloak login and Explorer 423 retry passed");

    async function openCreate(name) {
        await page.getByRole("button", { name: "New" }).click();
        await page.getByRole("menuitem", { name: "Folder" }).click();
        await page.getByRole("textbox", { name: "Name" }).fill(name);
        await page.getByRole("button", { name: "Create", exact: true }).click();
    }

    let cancelledAttempts = 0;
    await page.route(createPath, async route => {
        if (route.request().method() === "POST") {
            if (route.request().postDataJSON().name === "cancel-this") cancelledAttempts++;
            await route.fulfill({ status: 423, json: { code: "WRITE_LOCKED", reason: "backup" } });
        } else await route.continue();
    });
    const firstLock = page.waitForResponse(response => response.url() === api && response.status() === 423);
    await openCreate("cancel-this");
    await firstLock;
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.waitForTimeout(750);
    assert.equal(cancelledAttempts, 1);
    await openCreate("locked-this");
    const toast = page.getByText("This area is temporarily read-only.", { exact: false });
    await toast.waitFor();
    assert.equal(await toast.count(), 1);
    assert.equal(await page.getByRole("textbox", { name: "Name" }).inputValue(), "locked-this");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.unroute(createPath);
    console.log("browser: Explorer cancellation and one toast after the retry budget passed");

    async function createFile(type) {
        const response = await page.request.post(api, {
            headers: { Authorization: authorization },
            data: { name: `test-${id}`, parentId: directory, type }
        });
        assert.equal(response.status(), 201);
        return (await response.json()).id;
    }

    const block = await createFile("block");
    const blockPath = `**/api/files/files/${block}/content`;
    const blockSaves = await retryFirst(blockPath, "PUT");
    await page.goto(`${BASE}/editor/${block}`);
    const editor = page.frameLocator('iframe[title="Document editor"]');
    const content = editor.locator('[contenteditable="true"]').first();
    await content.click();
    const blockSaved = page.waitForResponse(response =>
        response.url().endsWith(`/files/${block}/content`) && response.request().method() === "PUT" && response.ok());
    await content.press("End");
    await content.press("Space");
    await content.press("KeyX");
    await editor.getByText("Saving is temporarily blocked.", { exact: false }).waitFor();
    await content.press("KeyY");
    assert.match((await blockSaved).request().postData(), /xy/i);
    assert.ok(blockSaves() >= 2);
    await page.unroute(blockPath);
    console.log("browser: Block Editor kept the document open and saved after 423");
    const blockPeer = await page.context().newPage();
    try {
        await blockPeer.goto(`${BASE}/editor/${block}`);
        const peerEditor = blockPeer.frameLocator('iframe[title="Document editor"]');
        await peerEditor.getByText("Connected", { exact: true }).waitFor();
        const peerContent = peerEditor.locator('[contenteditable="true"]').first();
        await peerContent.click();
        await peerContent.press("End");
        await peerContent.press("Enter");
        await blockPeer.keyboard.insertText("Peer edit checkpoint");
        await peerEditor.getByText("Peer edit checkpoint", { exact: false }).first().waitFor();
        await page.bringToFront();
        await editor.getByText("Peer edit checkpoint", { exact: false }).first().waitFor();
        console.log("browser: two Block Editor clients synchronized edits");
    } finally {
        await blockPeer.close();
    }

    const diagram = await createFile("diagram");
    const diagramPath = `**/api/files/files/${diagram}/content`;
    const diagramSaves = await retryFirst(diagramPath, "PUT");
    const frameReady = page.waitForEvent("framenavigated", frame => frame.url().includes("/services/diagram-editor/?"));
    await page.goto(`${BASE}/editor/${diagram}`);
    const frame = await frameReady;
    await frame.waitForFunction(() => window.kw3ActiveFile);
    const adapter = frame.parentFrame();
    const favicon = 'link[data-kw3-icon][type="image/svg+xml"]';
    await frame.waitForFunction(selector => document.querySelector(selector).href.endsWith('-light.svg'), favicon);
    await adapter.waitForFunction(selector => document.querySelector(selector).href.endsWith('-light.svg'), favicon);
    await frame.evaluate(() => { window.brandingTestFile = window.kw3ActiveFile; });
    await page.getByRole('button', { name: 'Change theme' }).click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    await frame.waitForFunction(selector => document.querySelector(selector).href.endsWith('kw3-diagram-editor.svg'), favicon);
    await adapter.waitForFunction(selector => document.querySelector(selector).href.endsWith('kw3-diagram-editor.svg'), favicon);
    assert.ok(await frame.evaluate(() => window.brandingTestFile === window.kw3ActiveFile));
    const diagramSaved = page.waitForResponse(response =>
        response.url().endsWith(`/files/${diagram}/content`) && response.request().method() === "PUT" && response.ok());
    await frame.evaluate(() => {
        const file = window.kw3ActiveFile;
        const graph = file.ui.editor.graph;
        graph.insertVertex(graph.getDefaultParent(), null, "Write-lock smoke", 40, 40, 120, 40);
        file.setModified(true);
        if (!file.savingFile) file.save(false, () => {}, () => {});
    });
    await editor.getByText("Saving is temporarily blocked.", { exact: false }).waitFor();
    await frame.evaluate(() => {
        const graph = window.kw3ActiveFile.ui.editor.graph;
        graph.insertVertex(graph.getDefaultParent(), null, "Edit during lock", 60, 90, 120, 40);
    });
    const diagramXml = (await diagramSaved).request().postData();
    assert.ok(await frame.evaluate(xml => {
        if (xml.includes("Edit during lock")) return true;
        const document = new DOMParser().parseFromString(xml, "text/xml");
        return [...document.querySelectorAll("diagram")].some(diagram =>
            Graph.decompress(diagram.textContent.trim()).includes("Edit during lock"));
    }, diagramXml));
    assert.ok(diagramSaves() >= 2);
    for (const theme of ['light', 'dark']) {
        const exported = await fetch('http://localhost:3000/export/svg?theme=' + theme, {
            method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: diagramXml,
        });
        assert.equal(exported.status, 200);
        assert.match(await exported.text(), /<svg[\s\S]*Edit during lock/);
    }
    console.log("browser: Diagram Editor retained its diagram and saved after 423");
    const diagramPeer = await page.context().newPage();
    try {
        const peerReady = diagramPeer.waitForEvent("framenavigated", frame => frame.url().includes("/services/diagram-editor/?"));
        await diagramPeer.goto(`${BASE}/editor/${diagram}`);
        const peerFrame = await peerReady;
        await peerFrame.waitForFunction(() => window.kw3ActiveFile);
        await peerFrame.evaluate(() => {
            const graph = window.kw3ActiveFile.ui.editor.graph;
            graph.insertVertex(graph.getDefaultParent(), null, "Edit from peer", 85, 170, 120, 40);
        });
        await frame.waitForFunction(() => {
            const graph = window.kw3ActiveFile.ui.editor.graph;
            return Object.values(graph.getModel().cells).some(cell => cell.value === "Edit from peer");
        }, undefined, { timeout: 15_000 });
        console.log("browser: two Diagram Editor clients synchronized edits");
    } finally {
        await diagramPeer.close();
    }
} finally {
    try {
        if (directory && authorization) {
            const deleted = await page.request.delete(`${api}/${directory}?recursive=true`, {
                headers: { Authorization: authorization }
            });
            assert.equal(deleted.status(), 204, "Could not remove the browser test directory");
        }
    } finally {
        await browser.close();
        for (const proxy of proxies) proxy.close();
    }
}
