// Run: docker exec kw3-file-api-1 node --test test/health.test.mjs
// src/health.ts is copied into every Node.js backend; this covers all copies.
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { aggregate, createHealthReporter, httpStatusFor, readBuildInfo, runProbe } from "../src/health.ts";

const dep = (required, status) => ({ required, status });

test("aggregation rules and HTTP mapping", () => {
    assert.equal(aggregate({}), "healthy");
    assert.equal(aggregate({ a: dep(true, "healthy"), b: dep(false, "not-configured") }), "healthy");
    assert.equal(aggregate({ a: dep(true, "healthy"), b: dep(false, "unknown") }), "degraded");
    assert.equal(aggregate({ a: dep(true, "healthy"), b: dep(false, "unhealthy") }), "degraded");
    assert.equal(aggregate({ a: dep(true, "unknown"), b: dep(false, "unhealthy") }), "unknown");
    assert.equal(aggregate({ a: dep(true, "unknown"), b: dep(true, "unhealthy") }), "unhealthy");
    assert.equal(aggregate({ a: dep(true, "not-configured") }), "unknown");
    assert.deepEqual(["healthy", "degraded", "unhealthy", "unknown"].map(httpStatusFor), [200, 200, 503, 503]);
});

test("probes: timeout is unknown, exceptions are unhealthy, the signal aborts", async () => {
    let aborted = false;
    assert.equal(await runProbe(signal => new Promise(() => {
        signal.addEventListener("abort", () => { aborted = true; });
    }), 20), "unknown");
    assert.ok(aborted);
    assert.equal(await runProbe(async () => { throw new Error("down"); }), "unhealthy");
    assert.equal(await runProbe(async () => "healthy"), "healthy");
});

test("reporter: parallel checks, cache including failures, coalescing", async () => {
    let time = 1_000_000;
    let calls = 0;
    const reporter = createHealthReporter({
        buildInfo: { service: "test", version: "dev", revision: null, builtAt: null },
        now: () => time,
        ttlMs: 10_000,
        checks: [
            { name: "slow", required: true, probe: async () => { calls++; await new Promise(r => setTimeout(r, 30)); return "unhealthy"; } },
            { name: "fast", required: false, probe: async () => { calls++; return "healthy"; } },
        ],
        relatedServices: [{ service: "other", healthUrl: "/other/health/details" }],
    });
    const started = Date.now();
    const [a, b] = await Promise.all([reporter.details(), reporter.details()]);
    assert.ok(Date.now() - started < 200);
    assert.equal(a, b, "concurrent requests share one run");
    assert.equal(calls, 2);
    assert.equal(a.status, "unhealthy");
    assert.equal(a.checkedAt, new Date(1_000_000).toISOString());
    assert.deepEqual(a.relatedServices, [{ service: "other", healthUrl: "/other/health/details" }]);
    time += 9_999;
    assert.equal(await reporter.details(), a, "failures are cached too");
    assert.equal(calls, 2);
    time += 1;
    await reporter.details();
    assert.equal(calls, 4);
});

test("build info: embedded values, fallbacks and sanitizing", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kw3-build-"));
    const path = join(directory, "build-info.json");
    assert.deepEqual(readBuildInfo("svc", join(directory, "missing.json")),
        { service: "svc", version: "dev", revision: null, builtAt: null });
    await writeFile(path, JSON.stringify({ service: "other", version: "1.2.0", revision: "4712e16a",
        builtAt: "2026-12-13T12:00:00Z", upstream: { keycloak: "26.8.2", bad: 5 } }));
    assert.deepEqual(readBuildInfo("svc", path), { service: "svc", version: "1.2.0", revision: "4712e16a",
        builtAt: "2026-12-13T12:00:00Z", upstream: { keycloak: "26.8.2" } });
    await writeFile(path, JSON.stringify({ version: "<script>", revision: "HEAD", builtAt: "yesterday" }));
    assert.deepEqual(readBuildInfo("svc", path), { service: "svc", version: "dev", revision: null, builtAt: null });
});
