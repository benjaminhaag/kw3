CREATE TABLE "write_locks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid,
	"reason" text NOT NULL,
	"owner" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "storage_key" uuid;
--> statement-breakpoint
UPDATE "entries" SET "storage_key" = "id" WHERE "type" = 'file' AND "storage_key" IS NULL;
--> statement-breakpoint
ALTER TABLE "write_locks" ADD CONSTRAINT "write_locks_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "write_locks_entry_idx" ON "write_locks" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "write_locks_expiry_idx" ON "write_locks" USING btree ("expires_at");
