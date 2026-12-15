import { userId } from "./metadataModel.ts";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Express } from "express";
import { db, type Transaction } from "./db/index.ts";
import { users } from "./db/schema.ts";

export type Profile = Pick<typeof users.$inferSelect, "issuer" | "subject" | "username" | "displayName">;
export type Identity = Profile & { id: string };


export async function nextUserRevision(tx: Transaction) {
    const result = await tx.execute<{ revision: string }>(sql`
        UPDATE change_state SET current_revision = current_revision + 1 WHERE singleton
        RETURNING current_revision AS revision`);
    return BigInt(result.rows[0].revision);
}

export async function register(profile: Profile) {
    return db.transaction(async tx => {
        const lookup = async () => (await tx.select().from(users).where(and(
            eq(users.issuer, profile.issuer), eq(users.subject, profile.subject))))[0];
        const unchanged = (row: Identity | undefined) => row &&
            (!profile.username || profile.username === row.username) &&
            (!profile.displayName || profile.displayName === row.displayName);
        if (unchanged(await lookup())) return;
        // Serialize missing identities and profile writes with restore and the shared cursor.
        await tx.execute(sql`SELECT 1 FROM change_state WHERE singleton FOR UPDATE`);
        const row = await lookup();
        if (unchanged(row)) return;
        const changedRevision = await nextUserRevision(tx);
        if (row) {
            await tx.update(users).set({ username: profile.username ?? row.username,
                displayName: profile.displayName ?? row.displayName, changedRevision }).where(eq(users.id, row.id));
        } else {
            await tx.insert(users).values({ ...profile, changedRevision });
        }
    });
}

const columns = { id: users.id, username: users.username, displayName: users.displayName };
function present(row: Pick<Identity, "id" | "username" | "displayName">) {
    return { ...row, displayName: row.displayName ?? row.username ?? "User " + row.id.slice(0, 8) };
}

export function directoryRoutes(app: Express) {
    for (const action of ["search", "resolve"]) {
        app.post("/users/" + action, async (req, res) => {
            if (!res.locals.user.profile) {
                res.status(403).json({ code: "DIRECTORY_FORBIDDEN" });
                return;
            }
            const invalid = () => { res.status(400).json({ code: "INVALID_DIRECTORY_REQUEST" }); };
            const body = req.body;
            if (!body || typeof body !== "object" || Array.isArray(body)) return invalid();
            if (action === "resolve") {
                const ids: unknown = body.ids;
                if (Object.keys(body).length !== 1 || !Array.isArray(ids) || ids.length > 100 ||
                    !ids.every(id => typeof id === "string" && userId.test(id))) return invalid();
                const rows = await db.select(columns).from(users).where(inArray(users.id, ids)).orderBy(users.id);
                const found = new Set(rows.map(row => row.id));
                res.json({ users: rows.map(present), missingIds: [...new Set(ids)].filter(id => !found.has(id)) });
                return;
            }
            const { query = "", limit = 25, offset = 0 } = body;
            if (Object.keys(body).some(k => !["query", "limit", "offset"].includes(k)) ||
                typeof query !== "string" || !query.isWellFormed() || query.includes("\0") ||
                !Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
                !Number.isSafeInteger(offset) || offset < 0) return invalid();
            const rows = await db.select(columns).from(users)
                .where(sql`strpos(lower(coalesce(display_name, '')),lower(${query.trim()})) > 0
                    OR strpos(lower(coalesce(username, '')),lower(${query.trim()})) > 0`)
                .orderBy(sql`lower(coalesce(display_name,username,'User ' || left(id::text,8)))`,
                    sql`lower(username)`, users.id).limit(limit + 1).offset(offset);
            res.json({ users: rows.slice(0, limit).map(present), hasMore: rows.length > limit });
        });
    }
}
