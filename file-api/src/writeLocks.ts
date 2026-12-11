import { sql } from "drizzle-orm";
import { db, type Transaction } from "./db/index.ts";
import { protectPublishedBlobs } from "./storageCoordination.ts";

// Reserved PostgreSQL advisory lock key for File API data management.
const barrier = 6473202601;

export class WriteLocked extends Error {
    readonly reason: string;

    constructor(reason: string) {
        super("WRITE_LOCKED");
        this.reason = reason;
    }
}

export function coordinated<T>(
    mode: "content" | "structure",
    operation: (tx: Transaction) => Promise<T>,
    publishesBlobs = false
): Promise<T> {
    return db.transaction(async tx => {
        await tx.execute(sql`SET LOCAL lock_timeout = '10s'`);
        await tx.execute(sql`SET LOCAL synchronous_commit = 'on'`);
        if (publishesBlobs) await protectPublishedBlobs(tx);
        await tx.execute(mode === "content"
            ? sql`SELECT pg_advisory_xact_lock_shared(${barrier}::bigint)`
            : sql`SELECT pg_advisory_xact_lock(${barrier}::bigint)`);
        return operation(tx);
    }, { isolationLevel: "read committed" });
}

export async function assertWritable(
    tx: Transaction,
    ancestorsOf: (string | null)[],
    subtree: string | null = null,
    global = false,
    ownLeaseId: string | null = null
): Promise<void> {
    const ids = sql.join(ancestorsOf.map(id => sql`${id}::uuid`), sql`, `);
    const conflict = await tx.execute<{ reason: string }>(sql`
        WITH RECURSIVE ancestors AS (
            SELECT id, parent_id FROM entries WHERE id = ANY(ARRAY[${ids}]::uuid[])
            UNION
            SELECT e.id, e.parent_id FROM entries e JOIN ancestors a ON e.id = a.parent_id
        ), descendants AS (
            SELECT id FROM entries WHERE id = ${subtree}::uuid
            UNION
            SELECT e.id FROM entries e JOIN descendants d ON e.parent_id = d.id
        )
        SELECT reason FROM write_locks
        WHERE expires_at > clock_timestamp()
            AND id IS DISTINCT FROM ${ownLeaseId}::uuid
            AND (${global} OR entry_id IS NULL
                OR entry_id IN (SELECT id FROM ancestors)
                OR entry_id IN (SELECT id FROM descendants))
        LIMIT 1
    `);
    if (conflict.rows[0]) {
        throw new WriteLocked(conflict.rows[0].reason);
    }
}

type Lease = {
    id: string;
    entryId: string | null;
    reason: string;
    expiresAt: Date;
};

const leaseColumns = sql`id, entry_id AS "entryId", reason, expires_at AS "expiresAt"`;

function validateLease(seconds: number): void {
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 300) {
        throw new Error("INVALID_LEASE");
    }
}

export function acquireLock(entryId: string | null, owner: string, reason: string, seconds: number) {
    validateLease(seconds);
    return coordinated("structure", async tx => {
        await tx.execute(sql`DELETE FROM write_locks WHERE expires_at <= clock_timestamp()`);
        if (entryId !== null) {
            const result = await tx.execute(sql`SELECT id FROM entries WHERE id = ${entryId}`);
            if (!result.rows.length) {
                throw new Error("ENTRY_NOT_FOUND");
            }
        }
        await assertWritable(tx, [entryId], entryId, entryId === null);
        const result = await tx.execute<Lease>(sql`
            INSERT INTO write_locks (entry_id, owner, reason, expires_at)
            VALUES (${entryId}, ${owner}, ${reason}, clock_timestamp() + ${seconds} * interval '1 second')
            RETURNING ${leaseColumns}
        `);
        return result.rows[0];
    });
}

export function renewLock(id: string, owner: string, seconds: number) {
    validateLease(seconds);
    return coordinated("structure", async tx => {
        const result = await tx.execute<Lease>(sql`
            UPDATE write_locks SET expires_at = clock_timestamp() + ${seconds} * interval '1 second'
            WHERE id = ${id} AND owner = ${owner} AND expires_at > clock_timestamp()
            RETURNING ${leaseColumns}
        `);
        return result.rows[0];
    });
}

export function releaseLock(id: string, owner: string) {
    return coordinated("structure", async tx => {
        const result = await tx.execute(sql`
            DELETE FROM write_locks WHERE id = ${id} AND owner = ${owner} RETURNING id
        `);
        return result.rows.length > 0;
    });
}

export async function lockStatus(id: string, owner: string) {
    const result = await db.execute<Lease>(sql`
        SELECT ${leaseColumns} FROM write_locks
        WHERE id = ${id} AND owner = ${owner} AND expires_at > clock_timestamp()
    `);
    return result.rows[0];
}
