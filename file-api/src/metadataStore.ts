import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { eq, inArray, sql, type SQL } from "drizzle-orm";
import { db, type Transaction } from "./db/index.ts";
import { entries, entryTags, metadataText, metadataNumber, metadataBoolean, metadataDate, metadataStringSet, users } from "./db/schema.ts";
import { getEffectiveFileType } from "./filetyperegistry.ts";
import { empty, MetadataError, resolve, validator, type Metadata, type MetadataField,
    type MetadataValue } from "./metadataModel.ts";
import { assertWritable, coordinated } from "./writeLocks.ts";
import { captureMembership, recordChange } from "./changeJournal.ts";

const tables = { text: metadataText, number: metadataNumber, boolean: metadataBoolean, date: metadataDate,
    stringSet: metadataStringSet };
function storage(field: MetadataField) {
    return field.type === "select" || field.type === "string" ? "text" : field.type;
}

export function fieldsFor(type: string): readonly MetadataField[] {
    return getEffectiveFileType(type).metadataFields ?? [];
}

export function* userReferences(type: string, data: Metadata) {
    for (const field of fieldsFor(type)) {
        const ids = data.metadata[field.key];
        if (field.type === "stringSet" && field.valueProvider === "users" && Array.isArray(ids)) {
            yield { key: field.key, ids };
        }
    }
}

async function validateReferences(tx: Transaction, type: string, data: Metadata, before?: Metadata) {
    for (const { key, ids } of userReferences(type, data)) {
        const previous = before?.metadata[key];
        const existing = new Set(Array.isArray(previous) ? previous : []);
        const added = ids.filter(id => !existing.has(id));
        for (let i = 0; i < added.length; i += 1000) {
            const batch = added.slice(i, i + 1000);
            const found = await tx.select({ id: users.id }).from(users).where(inArray(users.id, batch));
            if (found.length !== batch.length) {
                throw new MetadataError(422, "UNKNOWN_USER_REFERENCE", "metadata." + key);
            }
        }
    }
}

// Avoid fetching unbounded values for an entire subtree, or issuing per-row
// metadata queries for the common case of entries without metadata.
export function hasExplicitMetadata(alias: SQL) {
    return sql`(${alias}.title IS NOT NULL OR ${alias}.description IS NOT NULL OR
        EXISTS (SELECT FROM entry_tags WHERE entry_id = ${alias}.id) OR
        EXISTS (SELECT FROM entry_metadata_string_set WHERE entry_id = ${alias}.id) OR
        EXISTS (SELECT FROM entry_metadata_text WHERE entry_id = ${alias}.id) OR
        EXISTS (SELECT FROM entry_metadata_number WHERE entry_id = ${alias}.id) OR
        EXISTS (SELECT FROM entry_metadata_date WHERE entry_id = ${alias}.id) OR
        EXISTS (SELECT FROM entry_metadata_boolean WHERE entry_id = ${alias}.id))`;
}

// All reads run in a stable snapshot or under a write barrier/row lock.
export async function readMetadata(tx: Transaction, id: string, type: string) {
    const fields = fieldsFor(type);
    const [row] = await tx.select({ title: entries.title, description: entries.description })
        .from(entries).where(eq(entries.id, id));
    const tags = await tx.select({ tag: entryTags.tag }).from(entryTags).where(eq(entryTags.entryId, id));
    const values = new Map<string, MetadataValue>();
    for (const [kind, table] of Object.entries(tables)) {
        const rows = await tx.select().from(table).where(eq(table.entryId, id));
        for (const { key, value } of rows) {
            const field = fields.find(f => f.key === key);
            if (!field || storage(field) !== kind || values.has(key)) {
                throw new Error("Stored metadata requires migration: " + id + "/" + key);
            }
            values.set(key, kind === "number" ? Number(value) : value);
        }
    }
    return resolve(fields, { ...row, tags: tags.map(t => t.tag), metadata: Object.fromEntries(values) });
}

export async function initializeMetadata(tx: Transaction, id: string, type: string) {
    const fields = fieldsFor(type);
    if (!fields.length) return;
    const defaults = new Map<string, MetadataValue>();
    for (const field of fields) {
        if (field.default !== undefined) defaults.set(field.key, field.default);
    }
    const data = resolve(fields, { ...empty, metadata: Object.fromEntries(defaults) });
    await validateReferences(tx, type, data);
    await insertValues(tx, id, fields, data.metadata);
}

async function insertValues(tx: Transaction, id: string, fields: readonly MetadataField[], metadata: Metadata["metadata"]) {
    for (const [key, value] of Object.entries(metadata)) {
        const field = fields.find(f => f.key === key)!;
        if (Array.isArray(value)) {
            await tx.insert(metadataStringSet).values({ entryId: id, key, value });
            continue;
        }
        const table = tables[storage(field)];
        await tx.execute(sql`INSERT INTO ${table} (entry_id, key, value) VALUES
            (${id}, ${key}, ${typeof value === "number" ? JSON.stringify(value) : value})`);
    }
}

// PATCH, recursive copy and restore all validate and replace through this path.
// No content columns, generation or journal counters are touched here.
export async function replaceMetadata(tx: Transaction, id: string, type: string, input: Metadata,
    before?: Metadata) {
    const fields = fieldsFor(type);
    const data = resolve(fields, input);
    await validateReferences(tx, type, data, before);
    const revision = randomUUID();
    await tx.update(entries).set({
        title: data.title, description: data.description, metadataRevision: revision,
        ...(before ? { modifiedDate: sql`clock_timestamp()` } : {})
    }).where(eq(entries.id, id));
    await tx.execute(sql`
        WITH removed_text AS (DELETE FROM entry_metadata_text WHERE entry_id = ${id}),
             removed_sets AS (DELETE FROM entry_metadata_string_set WHERE entry_id = ${id}),
             removed_number AS (DELETE FROM entry_metadata_number WHERE entry_id = ${id}),
             removed_date AS (DELETE FROM entry_metadata_date WHERE entry_id = ${id}),
             removed_boolean AS (DELETE FROM entry_metadata_boolean WHERE entry_id = ${id})
        DELETE FROM entry_tags WHERE entry_id = ${id}
    `);
    if (data.tags.length) {
        await tx.execute(sql`INSERT INTO entry_tags (entry_id, tag)
            SELECT ${id}::uuid, value FROM json_array_elements_text(${JSON.stringify(data.tags)}::json)`);
    }
    await insertValues(tx, id, fields, data.metadata);
    return { data, etag: validator(id, revision, fields) };
}

async function current(tx: Transaction, id: string, lock: boolean) {
    const query = tx.select({ type: entries.type, revision: entries.metadataRevision })
        .from(entries).where(eq(entries.id, id));
    const [entry] = await (lock ? query.for("update") : query);
    if (!entry) throw new MetadataError(404, "ENTRY_NOT_FOUND");
    return { type: entry.type, etag: validator(id, entry.revision, fieldsFor(entry.type)) };
}

export function getMetadata(id: string) {
    return db.transaction(async tx => {
        const { type, etag } = await current(tx, id, false);
        return { data: await readMetadata(tx, id, type), etag };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function rootMetadata(id: string) {
    return { data: resolve([], empty), etag: validator(id, "root", []) };
}

export function patchMetadata(id: string, match: string, patch: unknown) {
    return coordinated("content", async tx => {
        const { type, etag } = await current(tx, id, true);
        await assertWritable(tx, [id]);
        if (match !== etag) throw new MetadataError(412, "METADATA_CONFLICT");
        const before = await readMetadata(tx, id, type);
        const data = resolve(fieldsFor(type), before, patch);
        if (isDeepStrictEqual(before, data)) return { data, etag };
        const result = await replaceMetadata(tx, id, type, data, before);
        const scopes = await captureMembership(tx, id);
        await recordChange(tx, scopes, scopes);
        return result;
    });
}
