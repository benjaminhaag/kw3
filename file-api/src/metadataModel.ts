import { createHash } from "node:crypto";

export const userId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type Base = { key: string; label: string; description?: string; required?: boolean };
export type MetadataField = Base & (
    | { type: "string" | "text"; default?: string; minLength?: number; maxLength?: number }
    | { type: "select"; default?: string; options: { value: string; label: string }[] }
    | { type: "number"; default?: number; min?: number; max?: number }
    | { type: "boolean"; default?: boolean }
    | { type: "stringSet"; valueProvider?: "users"; default?: string[] }
    | { type: "date"; default?: string }
);
export type MetadataValue = string | number | boolean | string[];
type Values = Record<string, MetadataValue>;
export interface Metadata {
    title: string | null;
    description: string | null;
    tags: string[];
    metadata: Values;
}

export class MetadataError extends Error {
    readonly status: number;
    readonly field?: string;
    constructor(status: number, code: string, field?: string) {
        super(code);
        this.status = status;
        this.field = field;
    }
}

function invalid(field: string): never {
    throw new MetadataError(422, "INVALID_METADATA_VALUE", field);
}

function object(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): value is string {
    return typeof value === "string" && !value.includes("\0") && value.isWellFormed();
}

function check(field: MetadataField, value: unknown): MetadataValue {
    const path = "metadata." + field.key;
    switch (field.type) {
        case "stringSet": {
            const values = stringSet(value, path);
            if (field.required && !values.length) invalid(path);
            if (field.valueProvider === "users" && values.some(id => !userId.test(id))) invalid(path);
            return values;
        }
        case "boolean":
            if (typeof value !== "boolean") invalid(path);
            return value;
        case "number":
            if (typeof value !== "number" || !Number.isFinite(value) ||
                (field.min !== undefined && value < field.min) ||
                (field.max !== undefined && value > field.max)) invalid(path);
            return value === 0 ? 0 : value;
        case "date":
            if (!text(value) || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) ||
                !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) invalid(path);
            return value;
        case "select":
            if (!text(value) || !field.options.some(option => option.value === value)) invalid(path);
            return value;
        case "string":
        case "text": {
            if (!text(value)) invalid(path);
            if (field.minLength !== undefined || field.maxLength !== undefined) {
                let length = 0;
                for (const _point of value) length++;
                if (length < (field.minLength ?? 0) || length > (field.maxLength ?? Infinity)) invalid(path);
            }
            return value;
        }
        default: return invalid(path);
    }
}

const attributes = {
    string: ["minLength", "maxLength"], text: ["minLength", "maxLength"],
    number: ["min", "max"], select: ["options"], boolean: [], date: [], stringSet: ["valueProvider"]
};

export function validateFields(fields: readonly MetadataField[]): void {
    if (!Array.isArray(fields)) invalid("metadataFields");
    const keys = new Set<string>();
    for (const field of fields as readonly MetadataField[]) {
        if (!field || !text(field.key) || !field.key.trim() || keys.has(field.key) ||
            !text(field.label) || !field.label.trim() || typeof field.type !== "string" || !Object.hasOwn(attributes, field.type) ||
            (field.description !== undefined && !text(field.description)) ||
            (field.required !== undefined && typeof field.required !== "boolean")) invalid("metadataFields");
        keys.add(field.key);
        const allowed = ["key", "label", "description", "required", "type", "default", ...attributes[field.type]];
        if (Object.keys(field).some(k => !allowed.includes(k))) invalid(field.key);
        if (field.type === "stringSet" && field.valueProvider !== undefined && field.valueProvider !== "users") {
            invalid(field.key);
        }
        if (field.type === "select") {
            if (!Array.isArray(field.options) || !field.options.length ||
                field.options.some(o => !o || !text(o.value) || !text(o.label) || !o.label.trim() ||
                    Object.keys(o).some(k => k !== "value" && k !== "label")) ||
                new Set(field.options.map(o => o.value)).size !== field.options.length) invalid(field.key);
        }
        if (field.type === "number") {
            if ([field.min, field.max].some(n => n !== undefined && !Number.isFinite(n)) ||
                (field.min ?? -Infinity) > (field.max ?? Infinity)) invalid(field.key);
        }
        if (field.type === "text" || field.type === "string") {
            if ([field.minLength, field.maxLength].some(n => n !== undefined && (!Number.isInteger(n) || n < 0)) ||
                (field.minLength ?? 0) > (field.maxLength ?? Infinity)) invalid(field.key);
        }
        if (field.default !== undefined) check(field, field.default);
    }
}

function plain(value: unknown, key: string): string | null {
    if (value === null) return null;
    if (!text(value)) invalid(key);
    return value.trim() ? value : null;
}

export function stringSet(value: unknown, path: string): string[] {
    if (!Array.isArray(value)) invalid(path);
    const unique = new Set<string>();
    for (const tag of value) {
        if (!text(tag) || !tag.trim()) invalid(path);
        unique.add(tag.trim());
    }
    return [...unique].map(tag => ({ tag, bytes: Buffer.from(tag) }))
        .sort((a, b) => Buffer.compare(a.bytes, b.bytes)).map(item => item.tag);
}

export const empty: Metadata = { title: null, description: null, tags: [], metadata: {} };

export function resolve(fields: readonly MetadataField[], base: Metadata, patch: unknown = {}): Metadata {
    if (!object(patch)) throw new MetadataError(400, "INVALID_METADATA_PATCH");
    for (const key of Object.keys(patch)) {
        if (!Object.hasOwn(empty, key)) invalid(key);
    }
    const updates = patch.metadata === undefined ? {} : patch.metadata;
    if (!object(updates)) throw new MetadataError(400, "INVALID_METADATA_PATCH", "metadata");
    const values = new Map(Object.entries(base.metadata));
    for (const [key, value] of Object.entries(updates)) {
        const field = fields.find(f => f.key === key);
        if (!field) invalid("metadata." + key);
        if (value === null) values.delete(key);
        else values.set(key, check(field, value));
    }
    const explicit = new Map<string, MetadataValue>();
    for (const field of fields) {
        const value = values.get(field.key);
        if (value !== undefined) explicit.set(field.key, check(field, value));
        else if (field.required) invalid("metadata." + field.key);
    }
    if (explicit.size !== values.size) invalid("metadata");
    return {
        title: plain(patch.title === undefined ? base.title : patch.title, "title"),
        description: plain(patch.description === undefined ? base.description : patch.description, "description"),
        tags: stringSet(patch.tags === undefined ? base.tags : patch.tags, "tags"),
        metadata: Object.fromEntries(explicit)
    };
}

export function validator(id: string, revision: string, fields: readonly MetadataField[]): string {
    const schema = JSON.stringify(fields, (_, value) => object(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
        : value);
    return '"' + createHash("sha256").update(JSON.stringify([id, revision, schema])).digest("hex") + '"';
}
