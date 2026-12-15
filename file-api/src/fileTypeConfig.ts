// Loads and validates the declarative file type registry (JSON).
// Pure apart from the injected environment and template lookup, so it can be tested.
import { MetadataError, stringSet, validateFields, type MetadataField } from "./metadataModel.ts";

export interface FileExportConfig {
    providerUrl: string;
    formats: readonly string[];
    defaultFormat: string;
}

export interface FileTypeConfig {
    template?: string;
    metadataFields?: readonly MetadataField[];
    label: string;
    icon: string;
    editor: string | null;
    // Content is owned by a collaboration room: content writes must carry the
    // room's document generation, and renames cannot change this type.
    collaborative?: boolean;
    export?: FileExportConfig;
}

export type FileTypeRegistry = Readonly<Record<string, FileTypeConfig>>;

export class RegistryError extends Error {
    constructor(source: string, path: string, problem: string) {
        super(`Invalid file type registry ${source}: ${path}: ${problem}`);
        this.name = "RegistryError";
    }
}

/** Reserved identifiers that can never be file types. */
const RESERVED = new Set(["directory", "file"]);
const TYPE_ID = /^[a-z0-9]+$/;
const TEMPLATE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ICON = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FORMAT = /^[a-z0-9]+$/;
const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const TYPE_KEYS = ["template", "metadataFields", "label", "icon", "editor", "collaborative", "export"];
const EXPORT_KEYS = ["providerUrl", "formats", "defaultFormat"];

interface Context {
    source: string;
    env: Readonly<Record<string, string | undefined>>;
    templateExists: (name: string) => boolean;
}

function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

function fail(context: Context, path: string, problem: string): never {
    throw new RegistryError(context.source, path, problem);
}

/**
 * Resolves `${NAME}` placeholders in one string value. The result is not
 * scanned again (no recursive expansion). `$` outside a placeholder is literal.
 */
function substitute(context: Context, path: string, value: string): string {
    const result = value.replace(PLACEHOLDER, (_match, name: string) => {
        const resolved = context.env[name];
        if (resolved === undefined || !resolved.trim()) {
            fail(context, path, `environment variable ${name} is not set`);
        }
        return resolved;
    });
    // Anything left that looks like a placeholder is malformed.
    if (value.replace(PLACEHOLDER, "").includes("${")) {
        fail(context, path, "malformed placeholder; use ${NAME} with letters, digits and underscores");
    }
    return result;
}

function noPlaceholder(context: Context, path: string, value: string): void {
    if (value.includes("${")) {
        fail(context, path, "placeholders are only supported in editor and export.providerUrl");
    }
}

/** Absolute http(s) URL without credentials. Never echoes the value (it may come from the environment). */
function httpUrl(context: Context, path: string, value: string): string {
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        fail(context, path, "must be an absolute http or https URL");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        fail(context, path, "must use http or https");
    }
    if (url.username || url.password) fail(context, path, "must not contain credentials");
    return value;
}

function nonEmptyString(context: Context, path: string, value: unknown): string {
    if (typeof value !== "string" || !value.trim()) fail(context, path, "must be a nonempty string");
    return value;
}

function validateType(context: Context, id: string, value: unknown): FileTypeConfig {
    const at = (key: string) => `${id}.${key}`;
    if (!object(value)) fail(context, id, "must be an object");
    for (const key of Object.keys(value)) {
        if (!TYPE_KEYS.includes(key)) fail(context, at(key), "unknown property");
    }

    const label = nonEmptyString(context, at("label"), value.label);
    noPlaceholder(context, at("label"), label);
    const icon = nonEmptyString(context, at("icon"), value.icon);
    if (!ICON.test(icon)) fail(context, at("icon"), "must be a lucide icon name (lowercase, digits, hyphens)");

    let editor: string | null;
    if (value.editor === null) {
        editor = null;
    } else {
        const raw = nonEmptyString(context, at("editor"), value.editor);
        editor = httpUrl(context, at("editor"), substitute(context, at("editor"), raw));
    }

    const config: FileTypeConfig = { label, icon, editor };

    if (value.template !== undefined) {
        const template = nonEmptyString(context, at("template"), value.template);
        if (!TEMPLATE.test(template)) fail(context, at("template"), "must be a plain file name in the templates directory");
        if (!context.templateExists(template)) fail(context, at("template"), `template ${template} does not exist`);
        config.template = template;
    }

    if (value.collaborative !== undefined) {
        if (typeof value.collaborative !== "boolean") fail(context, at("collaborative"), "must be a boolean");
        config.collaborative = value.collaborative;
    }

    if (value.metadataFields !== undefined) {
        if (!Array.isArray(value.metadataFields)) fail(context, at("metadataFields"), "must be an array");
        const fields = value.metadataFields as MetadataField[];
        try {
            validateFields(fields);
        } catch (error) {
            const field = error instanceof MetadataError && error.field ? ` (${error.field})` : "";
            fail(context, at("metadataFields"), "invalid field definition" + field);
        }
        if (JSON.stringify(fields).includes("${")) {
            fail(context, at("metadataFields"), "placeholders are only supported in editor and export.providerUrl");
        }
        const required = fields.find(field => field.required && field.default === undefined);
        if (required) fail(context, at("metadataFields"), `required field ${required.key} needs a default for creation`);
        config.metadataFields = fields.map(field => field.type === "stringSet" && field.default !== undefined
            ? { ...field, default: stringSet(field.default, "metadata." + field.key) }
            : field);
    }

    if (value.export !== undefined) {
        const exportConfig = value.export;
        if (!object(exportConfig)) fail(context, at("export"), "must be an object");
        for (const key of Object.keys(exportConfig)) {
            if (!EXPORT_KEYS.includes(key)) fail(context, at("export." + key), "unknown property");
        }
        const raw = nonEmptyString(context, at("export.providerUrl"), exportConfig.providerUrl);
        const providerUrl = httpUrl(context, at("export.providerUrl"),
            substitute(context, at("export.providerUrl"), raw));
        const formats = exportConfig.formats;
        if (!Array.isArray(formats) || formats.length === 0 ||
            formats.some(format => typeof format !== "string" || !FORMAT.test(format)) ||
            new Set(formats).size !== formats.length) {
            fail(context, at("export.formats"), "must be a nonempty list of distinct lowercase format names");
        }
        if (typeof exportConfig.defaultFormat !== "string" || !formats.includes(exportConfig.defaultFormat)) {
            fail(context, at("export.defaultFormat"), "must be one of the formats");
        }
        config.export = { providerUrl, formats: formats as string[], defaultFormat: exportConfig.defaultFormat };
    }

    return config;
}

/** Parses JSON first, then resolves placeholders inside allowed string values, then validates everything. */
export function parseRegistry(text: string, context: Context): FileTypeRegistry {
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch (error) {
        fail(context, "(file)", "malformed JSON: " + (error instanceof Error ? error.message : String(error)));
    }
    if (!object(data)) fail(context, "(root)", "must be an object of file type definitions");
    const registry: Record<string, FileTypeConfig> = {};
    for (const [id, definition] of Object.entries(data)) {
        if (!TYPE_ID.test(id)) fail(context, id, "type identifiers use lowercase letters and digits only");
        if (RESERVED.has(id)) fail(context, id, "reserved identifier");
        registry[id] = validateType(context, id, definition);
    }
    // Entries whose type is not registered (and migrated entries) behave as "unknown".
    const unknown = registry.unknown;
    if (!unknown) fail(context, "unknown", "the unknown type is required");
    if (unknown.template || unknown.collaborative || unknown.export) {
        fail(context, "unknown", "must not define template, collaborative or export");
    }
    return Object.freeze(registry);
}
