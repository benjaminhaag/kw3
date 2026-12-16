// Run inside the integration exporter. Its HTTP API accepts SVG only.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const xml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="2" value="Grüße Ω 日本語" style="rounded=1;whiteSpace=wrap;html=1;fontFamily=Arial;" vertex="1" parent="1">
<mxGeometry x="20" y="20" width="220" height="90" as="geometry"/></mxCell>
<mxCell id="3" style="ellipse;fillColor=#00cc88;" vertex="1" parent="1">
<mxGeometry x="320" y="20" width="80" height="80" as="geometry"/></mxCell>
<mxCell id="4" edge="1" source="2" target="3" parent="1">
<mxGeometry relative="1" as="geometry"/></mxCell></root></mxGraphModel>`;

const browser = await chromium.launch();
try {
    for (const theme of ['light', 'dark']) {
        const response = await fetch('http://localhost:3000/export/svg?theme=' + theme, {
            method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: xml,
        });
        assert.equal(response.status, 200);
        const svg = await response.text();
        assert.match(svg, /Grüße Ω 日本語/);
        assert.match(svg, /<ellipse/);
        const page = await browser.newPage();
        await page.setContent(svg);
        await page.evaluate(() => document.fonts.ready);
        const png = await page.screenshot();
        const pdf = await page.pdf({ printBackground: true });
        assert.equal(png.toString('ascii', 1, 4), 'PNG');
        assert.equal(pdf.toString('ascii', 0, 4), '%PDF');
        console.log(theme, 'SVG export, PNG screenshot and PDF printing passed');
        await page.close();
    }
} finally {
    await browser.close();
}
