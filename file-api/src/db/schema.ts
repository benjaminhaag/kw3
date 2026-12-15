import type { EntryType } from "../types.ts";
import {
    pgTable,
    numeric,
    date,
    uuid,
    text,
    timestamp,
    unique,
    type AnyPgColumn,
    index,
    bigint,
    integer,
    jsonb,
    primaryKey,
    check,
    boolean
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const entries = pgTable("entries", {
    id: uuid("id")
        .primaryKey()
        .defaultRandom(),

    name: text("name")
        .notNull(),

    parentId: uuid("parent_id")
        .references((): AnyPgColumn => entries.id),

    type: text("type").$type<EntryType>()
        .notNull(),

    title: text("title"),
    description: text("description"),
    metadataRevision: uuid("metadata_revision").notNull().defaultRandom(),
    storageKey: uuid("storage_key"),
    restoreEpoch: uuid("restore_epoch"),
    changedRevision: bigint("changed_revision", { mode: "bigint" }).notNull().default(sql`0`),

    modifiedDate: timestamp("modified_date", {
        withTimezone: true,
        mode: "date"
    })
        .notNull()
        .defaultNow()
}, (table) => [
    unique("entries_parent_name_unique")
        .on(table.parentId, table.name, table.type)
        .nullsNotDistinct(),
    check("entries_type_valid", sql`${table.type} ~ '^[a-z0-9]+$' AND ${table.type} <> 'file' AND ((${table.type} = 'directory') = (${table.storageKey} IS NULL))`),
    index("entries_modified_date_idx")
        .on(table.modifiedDate)
]);

export const changeState = pgTable("change_state", {
    singleton: boolean("singleton").primaryKey().default(true),
    historyId: uuid("history_id").notNull().defaultRandom(),
    currentRevision: bigint("current_revision", { mode: "bigint" }).notNull().default(sql`0`),
    journalFloor: bigint("journal_floor", { mode: "bigint" }).notNull().default(sql`0`),
    journalEntries: integer("journal_entries").notNull().default(0),
    journalBytes: bigint("journal_bytes", { mode: "bigint" }).notNull().default(sql`0`),
}, table => [check("change_state_singleton_check", sql`${table.singleton}`)]);

export const changeJournal = pgTable("change_journal", {
    revision: bigint("revision", { mode: "bigint" }).notNull(),
    entryId: uuid("entry_id").notNull(),
    beforeScopes: jsonb("before_scopes").$type<string[]>().notNull(),
    afterScopes: jsonb("after_scopes").$type<string[]>().notNull(),
    payloadBytes: integer("payload_bytes").notNull(),
}, table => [primaryKey({ columns: [table.revision, table.entryId] })]);

export const restoreState = pgTable("restore_state", {
    scope: uuid("scope").primaryKey(),
    sourceId: uuid("source_id").notNull(),
    fullBackupId: uuid("full_backup_id").notNull(),
    appliedRevision: bigint("applied_revision", { mode: "bigint" }).notNull(),
    localRevision: bigint("local_revision", { mode: "bigint" }).notNull(),
});

export const writeLocks = pgTable("write_locks", {
    id: uuid("id").primaryKey().defaultRandom(),
    entryId: uuid("entry_id").references(() => entries.id),
    reason: text("reason").notNull(),
    owner: text("owner").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull()
}, (table) => [
    index("write_locks_entry_idx").on(table.entryId),
    index("write_locks_expiry_idx").on(table.expiresAt)
]);

// The collision-safe tag exclusion constraint is SQL-only (migration 0006).
export const entryTags = pgTable("entry_tags", {
    entryId: uuid("entry_id").notNull().references(() => entries.id, { onDelete: "cascade" }),
    tag: text("tag").notNull()
}, table => [
    index("entry_tags_entry_idx").on(table.entryId),
    index("entry_tags_tag_idx").using("hash", table.tag)
]);

function fieldColumns() {
    return {
        entryId: uuid("entry_id").notNull().references(() => entries.id, { onDelete: "cascade" }),
        key: text("key").notNull()
    };
}

export const metadataText = pgTable("entry_metadata_text", {
    ...fieldColumns(),
    value: text("value").notNull()
}, table => [
    primaryKey({ columns: [table.entryId, table.key] }),
    index("entry_metadata_text_value_idx").using("hash", table.value)
]);

export const metadataNumber = pgTable("entry_metadata_number", {
    ...fieldColumns(),
    value: numeric("value").notNull()
}, table => [
    primaryKey({ columns: [table.entryId, table.key] }),
    index("entry_metadata_number_value_idx").on(table.key, table.value, table.entryId)
]);

export const metadataBoolean = pgTable("entry_metadata_boolean", {
    ...fieldColumns(),
    value: boolean("value").notNull()
}, table => [
    primaryKey({ columns: [table.entryId, table.key] }),
    index("entry_metadata_boolean_value_idx").on(table.key, table.value, table.entryId)
]);

export const metadataDate = pgTable("entry_metadata_date", {
    ...fieldColumns(),
    value: date("value").notNull()
}, table => [
    primaryKey({ columns: [table.entryId, table.key] }),
    index("entry_metadata_date_value_idx").on(table.key, table.value, table.entryId)
]);

export const metadataStringSet = pgTable("entry_metadata_string_set", {
    ...fieldColumns(),
    value: text("value").array().notNull()
}, table => [
    primaryKey({ columns: [table.entryId, table.key] }),
    check("entry_metadata_string_set_no_null", sql`array_position(${table.value}, NULL) IS NULL`)
]);

export const users = pgTable("users", {
    id: uuid("id").defaultRandom().primaryKey(),
    issuer: text("issuer").notNull(),
    subject: text("subject").notNull(),
    username: text("username"),
    displayName: text("display_name"),
    changedRevision: bigint("changed_revision", { mode: "bigint" }).notNull()
}, table => [unique("users_identity_unique").on(table.issuer, table.subject)]);
