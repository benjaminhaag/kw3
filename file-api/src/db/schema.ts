import {
    pgTable,
    pgEnum,
    uuid,
    text,
    timestamp,
    unique,
    type AnyPgColumn,
    index
} from "drizzle-orm/pg-core";

export const entryType = pgEnum("entry_type", [
    "file",
    "directory"
]);

export const entries = pgTable("entries", {
    id: uuid("id")
        .primaryKey()
        .defaultRandom(),

    name: text("name")
        .notNull(),

    parentId: uuid("parent_id")
        .references((): AnyPgColumn => entries.id),

    type: entryType("type")
        .notNull(),

    modifiedDate: timestamp("modified_date", {
        withTimezone: true,
        mode: "date"
    })
        .notNull()
        .defaultNow()
}, (table) => [
    unique("entries_parent_name_unique")
        .on(table.parentId, table.name)
        .nullsNotDistinct(),
    index("entries_modified_date_idx")
        .on(table.modifiedDate)
]);