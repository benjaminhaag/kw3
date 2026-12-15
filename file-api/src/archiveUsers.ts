import { eq, or, and, sql } from "drizzle-orm";
import type { Transaction } from "./db/index.ts";
import { users } from "./db/schema.ts";
import { getRegistry } from "./filetyperegistry.ts";
import { ArchiveError, ROOT_ID } from "./archiveSnapshot.ts";
import { nextUserRevision, type Identity } from "./users.ts";
import { userId } from "./metadataModel.ts";
import { entryObjects } from "./archiveEntries.ts";

// Include references on unchanged entries too, so profile-only deltas respect scope.
async function references(tx: Transaction, scope: string) {
    const keys = Object.fromEntries(Object.entries(getRegistry()).map(([type, config]) =>
        [type, (config.metadataFields ?? []).filter(f => f.type === "stringSet" && f.valueProvider === "users")
            .map(f => f.key)]));
    const result = await tx.execute<{ id: string }>(sql`
        WITH RECURSIVE tree AS (
            SELECT id,type FROM entries WHERE id = ${scope} OR (${scope} = ${ROOT_ID} AND parent_id IS NULL)
            UNION ALL
            SELECT e.id,e.type FROM entries e JOIN tree t ON t.id = e.parent_id
        )
        SELECT DISTINCT unnest(m.value) AS id FROM tree t JOIN entry_metadata_string_set m ON m.entry_id=t.id
        WHERE (coalesce(${JSON.stringify(keys)}::jsonb -> t.type, ${JSON.stringify(keys.unknown)}::jsonb)) ? m.key`);
    return new Set(result.rows.map(row => row.id));
}

export async function snapshotUsers(tx: Transaction, scope: string, since: string | undefined, needed: Set<string>) {
    const referenced = await references(tx, scope);
    for (const id of needed) referenced.add(id);
    const ids = JSON.stringify([...referenced]);
    const result = await tx.execute<Identity & { changed: boolean }>(sql`
        SELECT id, issuer, subject, username, display_name AS "displayName",
               changed_revision > ${since ?? "-1"}::bigint AS changed
        FROM users WHERE (${scope} = ${ROOT_ID} AND changed_revision > ${since ?? "-1"}::bigint)
            OR id IN (SELECT value::uuid FROM jsonb_array_elements_text(${ids}::jsonb))
        ORDER BY id`);
    const included: Identity[] = [];
    for (const { changed, ...row } of result.rows) {
        referenced.delete(row.id);
        if (!since || changed || needed.has(row.id)) included.push(row);
    }
    if (referenced.size) throw new ArchiveError(409, "BACKUP_MISSING_USER_REFERENCE");
    return included;
}

const valid = (value: unknown) => typeof value === "string" && value.trim() && value.isWellFormed() && !value.includes("\0");

export async function readUsers(path: string, signal: AbortSignal) {
    const records = new Map<string, Identity>();
    const mappings = new Set<string>();
    for await (const user of entryObjects(path, signal)) {
        const mapping = JSON.stringify([user.issuer, user.subject]);
        if (typeof user.id !== "string" || !userId.test(user.id) || user.id === ROOT_ID ||
            !valid(user.issuer) || !valid(user.subject) || Object.keys(user).length !== 5 ||
            (user.username !== null && !valid(user.username)) ||
            (user.displayName !== null && !valid(user.displayName)) ||
            records.has(user.id) || mappings.has(mapping)) throw new ArchiveError(400, "INVALID_ARCHIVE_USER");
        records.set(user.id, user);
        mappings.add(mapping);
    }
    return records;
}

export async function restoreUsers(tx: Transaction, scope: string, records: Map<string, Identity>) {
    let revision: bigint | undefined;
    for (const user of records.values()) {
        const rows = await tx.select().from(users).where(or(eq(users.id, user.id),
            and(eq(users.issuer, user.issuer), eq(users.subject, user.subject))));
        if (rows.some(row => row.id !== user.id || row.issuer !== user.issuer || row.subject !== user.subject)) {
            throw new ArchiveError(409, "RESTORE_IDENTITY_CONFLICT");
        }
        const current = rows[0];
        if (current && (scope !== ROOT_ID ||
            (current.username === user.username && current.displayName === user.displayName))) continue;
        revision ??= await nextUserRevision(tx);
        if (current) {
            await tx.update(users).set({ username: user.username, displayName: user.displayName,
                changedRevision: revision }).where(eq(users.id, user.id));
        } else {
            await tx.insert(users).values({ ...user, changedRevision: revision });
        }
    }
}

export async function checkScopedUsers(tx: Transaction, scope: string, records: Map<string, Identity>) {
    if (scope === ROOT_ID || !records.size) return;
    const ids = await references(tx, scope);
    for (const id of records.keys()) {
        if (!ids.has(id)) throw new ArchiveError(400, "UNRELATED_ARCHIVE_USER");
    }
}
