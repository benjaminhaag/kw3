import type { Express } from "express";
import { sql, type SQL } from "drizzle-orm";
import { db } from "./db/index.ts";
import { getRegistry, getFileType } from "./filetyperegistry.ts";
import { stringSet, userId, type MetadataField } from "./metadataModel.ts";
import { ROOT_ID } from "./archiveSnapshot.ts";

class InvalidSearch extends Error {}
function requireValid(value: unknown): asserts value {
    if (!value) throw new InvalidSearch();
}
type Input = Record<string, unknown>;
function object(value: unknown, keys: string[]): asserts value is Input {
    requireValid(value && typeof value === "object" && !Array.isArray(value) &&
        Object.keys(value).every(key => keys.includes(key)));
}
function text(value: unknown) {
    requireValid(typeof value === "string" && !value.includes("\0") && value.isWellFormed());
    return value.trim();
}
function strings(value: unknown) {
    try { return stringSet(value, "values"); } catch { throw new InvalidSearch(); }
}
function array(values: string[]) {
    return sql`ARRAY(SELECT json_array_elements_text(${JSON.stringify(values)}::json))`;
}
function matches(column: SQL, query: string) {
    return sql`strpos(lower(${column}),lower(${query})) > 0`;
}
function typeIs(type: string) {
    requireValid(type === "directory" || getFileType(type));
    return type === "unknown"
        ? sql`e.type <> ALL(${array(["directory", ...Object.keys(getRegistry()).filter(t => t !== "unknown")])})`
        : sql`e.type = ${type}`;
}
function definition(type: unknown, key: unknown) {
    requireValid(typeof type === "string" && typeof key === "string");
    const field = getFileType(type)?.metadataFields?.find(item => item.key === key);
    requireValid(field);
    return field;
}

function rangeValue(field: MetadataField, value: unknown) {
    if (field.type === "number") {
        requireValid(typeof value === "number" && Number.isFinite(value));
        return value;
    }
    requireValid(typeof value === "string" && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
    return value;
}

function condition(raw: unknown, seen: Set<string>): SQL | undefined {
    object(raw, ["type", "key", "text", "value", "values", "min", "max"]);
    const field = definition(raw.type, raw.key);
    const type = raw.type as string;
    const applicable = typeIs(type);
    const unique = JSON.stringify([type, field.key]);
    requireValid(!seen.has(unique));
    seen.add(unique);
    const exists = (table: SQL, test: SQL) => sql`(${applicable} AND EXISTS (
        SELECT FROM ${table} m WHERE m.entry_id=e.id AND m.key=${field.key} AND ${test}))`;
    const only = (...keys: string[]) => object(raw, ["type", "key", ...keys]);
    switch (field.type) {
        case "string":
        case "text": {
            only("text");
            const query = text(raw.text);
            return query ? exists(sql`entry_metadata_text`, matches(sql`m.value`, query)) : undefined;
        }
        case "select": {
            only("values");
            const options = raw.values;
            requireValid(Array.isArray(options) && options.every(v => field.options.some(o => o.value === v)));
            return options.length ? exists(sql`entry_metadata_text`, sql`m.value = ANY(${array(options)})`) : undefined;
        }
        case "stringSet": {
            only("values");
            const values = strings(raw.values);
            if (field.valueProvider === "users") requireValid(values.every(id => userId.test(id)));
            return values.length ? exists(sql`entry_metadata_string_set`, sql`m.value && ${array(values)}`) : undefined;
        }
        case "boolean":
            only("value");
            requireValid(typeof raw.value === "boolean");
            return exists(sql`entry_metadata_boolean`, sql`m.value = ${raw.value}`);
        case "date":
        case "number": {
            const table = field.type === "date" ? sql`entry_metadata_date` : sql`entry_metadata_number`;
            if ("value" in raw) {
                only("value");
                return exists(table, sql`m.value = ${rangeValue(field, raw.value)}`);
            }
            only("min", "max");
            const min = "min" in raw ? rangeValue(field, raw.min) : undefined;
            const max = "max" in raw ? rangeValue(field, raw.max) : undefined;
            requireValid(min !== undefined || max !== undefined);
            if (min !== undefined && max !== undefined) requireValid(min <= max);
            return exists(table, sql`(${min === undefined ? sql`true` : sql`m.value >= ${min}`} AND
                ${max === undefined ? sql`true` : sql`m.value <= ${max}`})`);
        }
    }
}

function conditions(body: Input) {
    const query = text(body.text === undefined ? "" : body.text);
    const types = strings(body.types === undefined ? [] : body.types);
    const tags = strings(body.tags === undefined ? [] : body.tags);
    const fields = body.fields === undefined ? [] : body.fields;
    requireValid(Array.isArray(fields));
    const filters: SQL[] = [];
    if (query) filters.push(sql`(${matches(sql`e.name`, query)} OR ${matches(sql`e.title`, query)}
        OR ${matches(sql`e.description`, query)})`);
    if (types.length) filters.push(sql`(${sql.join(types.map(typeIs), sql` OR `)})`);
    if (tags.length) filters.push(sql`EXISTS (SELECT FROM entry_tags t WHERE t.entry_id=e.id AND t.tag=ANY(${array(tags)}))`);
    const seen = new Set<string>();
    let applicableType: string | undefined;
    for (const raw of fields) {
        const filter = condition(raw, seen);
        if (filter) {
            requireValid(!applicableType || applicableType === raw.type);
            applicableType = raw.type;
            filters.push(filter);
        }
    }
    return filters;
}

function discovery(body: Input) {
    const source = body.source;
    object(source, ["kind", "type", "key"]);
    if (source.kind === "tags") {
        object(source, ["kind"]);
        return sql`SELECT t.tag AS value FROM entries e JOIN entry_tags t ON t.entry_id=e.id WHERE true`;
    }
    requireValid(source.kind === "field");
    const field = definition(source.type, source.key);
    requireValid(field.type === "stringSet" && !field.valueProvider);
    return sql`SELECT unnest(s.value) AS value FROM entries e JOIN entry_metadata_string_set s ON s.entry_id=e.id
        WHERE ${typeIs(source.type as string)} AND s.key=${field.key}`;
}

export async function search(body: unknown, values = false) {
    object(body, ["scope", "limit", "offset", ...(values ? ["source", "query"] : ["text", "types", "tags", "fields"])]);
    object(body.scope, ["mode", "directoryId"]);
    const { mode, directoryId: id } = body.scope;
    requireValid(typeof id === "string" && userId.test(id) &&
        (mode === "recursive" || mode === "children" || (mode === "workspace" && id === ROOT_ID)));
    const { limit = values ? 25 : 50, offset = 0 } = body;
    requireValid(typeof limit === "number" && Number.isInteger(limit) && limit >= 1 && limit <= 100 &&
        typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0);
    const filters = values ? [] : conditions(body);
    const source = values ? discovery(body) : undefined;
    const query = values && body.query !== undefined ? text(body.query) : "";
    const parent = id === ROOT_ID ? sql`parent_id IS NULL` : sql`parent_id = ${id}`;
    const recursive = mode === "recursive" && id !== ROOT_ID;
    const tree = recursive ? sql`subtree AS (
        SELECT id FROM entries WHERE ${parent}
        UNION ALL SELECT child.id FROM entries child JOIN subtree ON subtree.id=child.parent_id
    ),` : sql.empty();
    const scope = recursive ? sql`e.id IN (SELECT id FROM subtree)`
        : mode === "children" ? sql`e.${parent}` : sql`true`;
    return db.transaction(async tx => {
        if (id !== ROOT_ID && !(await tx.execute(sql`SELECT 1 FROM entries WHERE id=${id} AND type='directory'`)).rows.length) {
            return null;
        }
        const paging = sql`LIMIT ${limit + 1} OFFSET ${offset}`;
        if (source) {
            const { rows } = await tx.execute<{ value: string }>(sql`WITH RECURSIVE ${tree}
                candidates AS (${source} AND ${scope})
                SELECT DISTINCT value COLLATE "C" AS value FROM candidates
                WHERE ${matches(sql`value`, query)} ORDER BY 1 ${paging}`);
            return { values: rows.slice(0, limit).map(row => row.value), hasMore: rows.length > limit };
        }
        const order = sql`(e.type='directory') DESC, e.name, e.type, e.id`;
        const { rows } = await tx.execute(sql`WITH RECURSIVE ${tree}
            page AS (
                SELECT e.id,e.name,e.title,e.type,e.parent_id FROM entries e
                WHERE ${sql.join([scope, ...filters], sql` AND `)} ORDER BY ${order} ${paging}
            ), ancestors AS (
                SELECT id AS result, parent_id AS parent, '[]'::jsonb AS path FROM page
                UNION ALL SELECT a.result,d.parent_id,jsonb_build_object('id',d.id,'name',d.name) || a.path
                FROM ancestors a JOIN entries d ON d.id=a.parent
            )
            SELECT e.id,e.name,e.title,e.type,coalesce(e.parent_id,${ROOT_ID}::uuid) AS "parentId",a.path AS location
            FROM page e JOIN ancestors a ON a.result=e.id AND a.parent IS NULL ORDER BY ${order}`);
        return { entries: rows.slice(0, limit), hasMore: rows.length > limit };
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function searchRoutes(app: Express) {
    for (const values of [false, true]) {
        app.post(values ? "/search/values" : "/search", async (req, res) => {
            try {
                const result = await search(req.body, values);
                if (!result) res.status(404).json({ code: "DIRECTORY_NOT_FOUND" });
                else res.json(result);
            } catch (error) {
                if (error instanceof InvalidSearch) res.status(400).json({ code: "INVALID_SEARCH_QUERY" });
                else res.status(500).json({ code: "SEARCH_FAILED" });
            }
        });
    }
}
