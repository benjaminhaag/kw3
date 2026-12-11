import { sql } from "drizzle-orm";
import { config } from "./config.ts";
import type { Transaction } from "./db/index.ts";

type Membership = { id: string; scopes: string[] };
const MAX_JOURNAL_BYTES = 32 * 1024 * 1024;
const MAX_GROUP_ENTRIES = 20_000;

export async function captureMembership(
    tx: Transaction, id: string, recursive = false
): Promise<Membership[]> {
    const result = await tx.execute<Membership>(sql`
        WITH RECURSIVE ancestors AS (
            SELECT id, parent_id, ARRAY[id] AS scopes FROM entries WHERE id = ${id}
            UNION ALL
            SELECT a.id, e.parent_id, a.scopes || e.id
            FROM ancestors a JOIN entries e ON a.parent_id = e.id
        ), subtree AS (
            SELECT id, scopes FROM ancestors WHERE parent_id IS NULL
            UNION ALL
            SELECT e.id, s.scopes || e.id
            FROM subtree s JOIN entries e ON e.parent_id = s.id
            WHERE ${recursive}
        )
        SELECT id, scopes FROM subtree LIMIT ${MAX_GROUP_ENTRIES + 1}
    `);
    return result.rows;
}

export async function recordChange(
    tx: Transaction, before: Membership[], after: Membership[], subtree?: string
): Promise<void> {
    // Every mutation records exactly one group. Structural writes own the exclusive
    // barrier, and content writes acquire at most one entry row before this counter.
    const state = await tx.execute<{ revision: string; count: number; bytes: string }>(sql`
        UPDATE change_state SET current_revision = current_revision + 1 WHERE singleton
        RETURNING current_revision AS revision, journal_entries AS count, journal_bytes AS bytes
    `);
    const { revision, count, bytes } = state.rows[0];
    const rows = new Map<string, { before: string[]; after: string[] }>();
    for (const { id, scopes } of before) rows.set(id, { before: scopes, after: [] });
    for (const { id, scopes } of after) rows.set(id, { before: rows.get(id)?.before ?? [], after: scopes });

    const payload = JSON.stringify([...rows].map(([id, scope]) => ({ id, ...scope })));
    const payloadBytes = Buffer.byteLength(payload);
    const maxEntries = config.BACKUP_JOURNAL_MAX_ENTRIES;
    const oversized = rows.size > Math.min(maxEntries, MAX_GROUP_ENTRIES) || payloadBytes > MAX_JOURNAL_BYTES;
    if (subtree && oversized) {
        await tx.execute(sql`
            WITH RECURSIVE affected AS (
                SELECT id FROM entries WHERE id = ${subtree}
                UNION ALL
                SELECT e.id FROM entries e JOIN affected a ON e.parent_id = a.id
            )
            UPDATE entries SET changed_revision = ${revision} WHERE id IN (SELECT id FROM affected)
        `);
    } else {
        await tx.execute(sql`
            UPDATE entries SET changed_revision = ${revision}
            WHERE id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(after.map(({ id }) => id))}::jsonb))
        `);
    }

    if (oversized) {
        await tx.execute(sql`DELETE FROM change_journal`);
        await tx.execute(sql`
            UPDATE change_state SET journal_floor = ${revision}, journal_entries = 0, journal_bytes = 0
            WHERE singleton
        `);
        return;
    }

    const inserted = await tx.execute<{ bytes: string }>(sql`
        WITH inserted AS (
            INSERT INTO change_journal (revision, entry_id, before_scopes, after_scopes, payload_bytes)
            SELECT ${revision}, (event->>'id')::uuid, event->'before', event->'after', octet_length(event::text)
            FROM jsonb_array_elements(${payload}::jsonb) AS event
            RETURNING payload_bytes
        )
        SELECT COALESCE(sum(payload_bytes), 0) AS bytes FROM inserted
    `);
    const nextCount = count + rows.size;
    const nextBytes = Number(bytes) + Number(inserted.rows[0].bytes);
    if (nextCount <= maxEntries && nextBytes <= MAX_JOURNAL_BYTES) {
        await tx.execute(sql`
            UPDATE change_state SET journal_entries = ${nextCount}, journal_bytes = ${nextBytes} WHERE singleton
        `);
        return;
    }

    await tx.execute(sql`
        WITH groups AS (
            SELECT revision, count(*) AS entries, sum(payload_bytes) AS bytes
            FROM change_journal GROUP BY revision
        ), remaining AS (
            SELECT revision, sum(entries) OVER (ORDER BY revision DESC) AS entries,
                sum(bytes) OVER (ORDER BY revision DESC) AS bytes
            FROM groups
        ), removed AS (
            DELETE FROM change_journal
            WHERE revision <= (SELECT max(revision) FROM remaining
                WHERE entries > ${maxEntries} OR bytes > ${MAX_JOURNAL_BYTES})
            RETURNING revision, payload_bytes
        )
        UPDATE change_state SET
            journal_floor = COALESCE((SELECT max(revision) FROM removed), journal_floor),
            journal_entries = ${nextCount} - (SELECT count(*) FROM removed),
            journal_bytes = ${nextBytes} - (SELECT COALESCE(sum(payload_bytes), 0) FROM removed)
        WHERE singleton
    `);
}
