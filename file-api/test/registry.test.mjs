// Run: docker exec kw3-file-api-1 node --test test/registry.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseRegistry } from "../src/fileTypeConfig.ts";

const env = {
    DIAGRAM_EDITOR_URL: "http://localhost:8000/services/diagram-adapter/",
    SOURCE_EDITOR_URL: "http://localhost:8000/services/source-editor/",
    BLOCK_EDITOR_URL: "http://localhost:8000/services/block-editor/",
    DIAGRAM_EXPORT_URL: "http://diagram-export:3000",
};
const templates = new Set(["initial.drawio", "initial.cite", "initial.block", "initial.publication"]);
const context = (extra = {}) => ({ source: "test", env: { ...env, ...extra }, templateExists: name => templates.has(name) });
const defaultText = await readFile(new URL("../file-types.default.json", import.meta.url), "utf8");
const parse = (value, extra) => parseRegistry(typeof value === "string" ? value : JSON.stringify(value), context(extra));
const base = JSON.parse(defaultText);

test("the bundled registry defines the default types and publication options", () => {
    const publicationType = {
        key: "publicationType", type: "select", label: "Publication Type", required: true, default: "article",
        options: ["article", "handout", "blog", "wiki", "report", "book"].map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) })),
    };
    assert.deepEqual(parse(defaultText), {
        unknown: { label: "Unknown", icon: "file", editor: null },
        diagram: {
            template: "initial.drawio", label: "Diagram", icon: "diagram-flow-horizontal", editor: env.DIAGRAM_EDITOR_URL,
            export: { providerUrl: env.DIAGRAM_EXPORT_URL, formats: ["svg"], defaultFormat: "svg" },
        },
        cite: { template: "initial.cite", label: "Source", icon: "book-open", editor: env.SOURCE_EDITOR_URL },
        block: { template: "initial.block",
            metadataFields: [{ key: "authors", label: "Authors", type: "stringSet", valueProvider: "users", required: false }],
            label: "Block", icon: "file-text", editor: env.BLOCK_EDITOR_URL, collaborative: true },
        publication: {
            template: "initial.publication", metadataFields: [publicationType], label: "Publication", icon: "library",
            editor: env.BLOCK_EDITOR_URL, collaborative: true,
        },
    });
});

test("administrators can replace publication options and the default", () => {
    const registry = structuredClone(base);
    const [field] = registry.publication.metadataFields;
    field.options = [{ value: "manual", label: "Manual" }];
    assert.throws(() => parse(registry));
    field.default = "manual";
    assert.deepEqual(parse(registry).publication.metadataFields, [field]);
});

test("placeholders: literal values, several and embedded placeholders, no recursion, no names", () => {
    const registry = parse({
        ...base,
        note: { template: "initial.cite", label: "Note $5", icon: "notebook", editor: "${SCHEME}://${HOST}/notes/?a=$x&b=${NEXT}" },
        plain: { template: "initial.cite", label: "Plain", icon: "file", editor: "https://editor.example/plain/" },
    }, { SCHEME: "https", HOST: "editor.example", NEXT: "${SECRET}", SECRET: "nope" });
    assert.equal(registry.note.editor, "https://editor.example/notes/?a=$x&b=${SECRET}", "no recursive expansion");
    assert.equal(registry.plain.editor, "https://editor.example/plain/");
    assert.equal(registry.note.label, "Note $5");
    // Property names are never substituted, so "${X}" is not a valid type identifier.
    assert.throws(() => parse({ ...base, "${X}": base.cite }, { X: "cite" }), /type identifiers/);
});

for (const [name, change, message] of [
    ["missing variable", { cite: { ...base.cite, editor: "${MISSING_EDITOR_URL}" } }, /MISSING_EDITOR_URL is not set/],
    ["malformed placeholder", { cite: { ...base.cite, editor: "${BROKEN" } }, /malformed placeholder/],
    ["placeholder outside URL fields", { cite: { ...base.cite, label: "${SOURCE_EDITOR_URL}" } }, /only supported in editor/],
    ["placeholder in metadata", { publication: { ...base.publication, metadataFields: [{ key: "x", type: "string", label: "${A}" }] } }, /only supported/],
    ["secret-like variable", { cite: { ...base.cite, editor: "${DATABASE_URL}" } }, /cite\.editor: must use http or https/],
    ["credentials", { cite: { ...base.cite, editor: "https://user:pw@example.com/" } }, /credentials/],
    ["relative editor", { cite: { ...base.cite, editor: "/services/source-editor/" } }, /absolute/],
    ["unknown property", { cite: { ...base.cite, script: "x" } }, /cite\.script: unknown property/],
    ["reserved identifier", { directory: base.cite }, /reserved/],
    ["invalid identifier", { "Bad-Type": base.cite }, /type identifiers/],
    ["missing unknown", { unknown: undefined }, /unknown type is required/],
    ["creatable unknown", { unknown: { ...base.unknown, template: "initial.cite" } }, /must not define/],
    ["missing template", { cite: { ...base.cite, template: "initial.missing" } }, /does not exist/],
    ["template path", { cite: { ...base.cite, template: "../secrets" } }, /plain file name/],
    ["collaborative type", { cite: { ...base.cite, collaborative: "yes" } }, /boolean/],
    ["invalid metadata", { publication: { ...base.publication, metadataFields: [{ key: "x", type: "json", label: "X" }] } }, /invalid field definition/],
    ["required without default", { publication: { ...base.publication, metadataFields: [{ key: "x", type: "string", label: "X", required: true }] } }, /needs a default/],
    ["export default format", { diagram: { ...base.diagram, export: { ...base.diagram.export, defaultFormat: "png" } } }, /one of the formats/],
    ["export property", { diagram: { ...base.diagram, export: { ...base.diagram.export, command: "rm" } } }, /unknown property/],
]) {
    test(`rejects ${name}`, () => {
        const registry = { ...base, ...change };
        for (const key of Object.keys(change)) if (change[key] === undefined) delete registry[key];
        assert.throws(() => parse(registry, { DATABASE_URL: "postgres://user:secret@db/kw3" }), error => {
            assert.match(error.message, message);
            assert.doesNotMatch(error.message, /secret/);
            return true;
        });
    });
}

test("rejects malformed JSON and non-object roots", () => {
    assert.throws(() => parse("{"), /malformed JSON/);
    assert.throws(() => parse("[]"), /must be an object/);
});

test("collaborative is a configurable capability for any type", () => {
    assert.equal(parse({ ...base, cite: { ...base.cite, collaborative: true } }).cite.collaborative, true);
});

function startRegistry(extraEnv) {
    // Loads the registry module as the File API does at startup.
    return spawnSync(process.execPath, ["--input-type=module", "-e", `
        const registry = await import("./src/filetyperegistry.ts");
        console.log(JSON.stringify({ types: registry.getPublicFileTypes(),
            removed: registry.getEffectiveFileType("removedtype").label,
            registered: registry.getFileType("removedtype") === undefined }));
    `], { env: { ...process.env, ...env, ...extraEnv }, encoding: "utf8" });
}

test("startup: complete override, additional editor, restart applies changes, failures stop startup", async () => {
    const directory = await mkdtemp(join(tmpdir(), "kw3-registry-"));
    const path = join(directory, "file-types.json");
    // A complete replacement registering an additional editor for an existing template.
    const override = { ...base, markdown: {
        template: "initial.cite", label: "Markdown", icon: "file-code", editor: "${MARKDOWN_EDITOR_URL}",
    } };
    delete override.diagram;
    await writeFile(path, JSON.stringify(override));
    await chmod(path, 0o444);
    let result = startRegistry({ FILE_API_FILE_TYPES_PATH: path, MARKDOWN_EDITOR_URL: "https://md.example/editor/" });
    assert.equal(result.status, 0, result.stderr);
    const loaded = JSON.parse(result.stdout);
    assert.equal(loaded.types.markdown.editor, "https://md.example/editor/");
    assert.equal(loaded.types.diagram, undefined, "an override replaces the default completely");
    assert.equal(loaded.removed, "Unknown", "unregistered stored types behave as unknown");
    assert.equal(loaded.registered, true);
    assert.doesNotMatch(result.stdout, /providerUrl|template|MARKDOWN_EDITOR_URL/);

    // Without the override the bundled default applies again (restart, no rebuild).
    result = startRegistry({ FILE_API_FILE_TYPES_PATH: "" });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(JSON.parse(result.stdout).types.diagram);

    for (const [file, content, message] of [
        [join(directory, "missing.json"), null, /Cannot read file type registry override .*missing\.json.*ENOENT/],
        [join(directory, "broken.json"), "{ not json", /malformed JSON/],
        [join(directory, "invalid.json"), JSON.stringify({ ...base, cite: { ...base.cite, icon: "Bad Icon" } }), /cite\.icon/],
        [path, null, /MARKDOWN_EDITOR_URL is not set/],
    ]) {
        if (content !== null) await writeFile(file, content);
        result = startRegistry({ FILE_API_FILE_TYPES_PATH: file });
        assert.notEqual(result.status, 0, file);
        assert.match(result.stderr, message);
    }
});

test("string set defaults use canonical membership and required sets cannot be empty", () => {
    const field = { key: "names", label: "Names", type: "stringSet", required: true };
    const register = overrides => parse({ ...base, cite: { ...base.cite,
        metadataFields: [{ ...field, ...overrides }] } }).cite.metadataFields[0];
    assert.deepEqual(register({ default: [" b ", "a", "a"] }).default, ["a", "b"]);
    assert.deepEqual(register({ required: false, default: [] }).default, []);
    for (const value of [undefined, [], null, "a", [" "], [1], [null], [[]]]) {
        assert.throws(() => register({ default: value }));
    }
});

test("only string sets accept the users provider and its defaults must be UUIDs", () => {
    const field = { key: "reviewers", label: "Reviewers", type: "stringSet", valueProvider: "users" };
    const register = overrides => parse({ ...base, cite: { ...base.cite,
        metadataFields: [{ ...field, ...overrides }] } }).cite.metadataFields[0];
    const id = "32fd8548-30de-49e3-bb41-2b534cf10980";
    assert.deepEqual(register({ default: [id, id] }).default, [id]);
    for (const bad of [{ type: "text" }, { valueProvider: "other" }, { default: ["Alice"] }]) {
        assert.throws(() => register(bad));
    }
});
