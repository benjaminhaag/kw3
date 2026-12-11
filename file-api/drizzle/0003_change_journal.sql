CREATE TABLE "change_journal" (
	"revision" bigint NOT NULL,
	"entry_id" uuid NOT NULL,
	"before_scopes" jsonb NOT NULL,
	"after_scopes" jsonb NOT NULL,
	"payload_bytes" integer NOT NULL,
	CONSTRAINT "change_journal_revision_entry_id_pk" PRIMARY KEY("revision","entry_id")
);
--> statement-breakpoint
CREATE TABLE "change_state" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"history_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"current_revision" bigint DEFAULT 0 NOT NULL,
	"journal_floor" bigint DEFAULT 0 NOT NULL,
	"journal_entries" integer DEFAULT 0 NOT NULL,
	"journal_bytes" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "changed_revision" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "change_state" ADD CONSTRAINT "change_state_singleton_check" CHECK ("singleton");
--> statement-breakpoint
INSERT INTO "change_state" ("singleton") VALUES (true);
