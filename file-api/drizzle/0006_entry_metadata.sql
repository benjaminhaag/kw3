CREATE TABLE "entry_tags" (
	"entry_id" uuid NOT NULL,
	"tag" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entry_metadata_boolean" (
	"entry_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" boolean NOT NULL,
	CONSTRAINT "entry_metadata_boolean_entry_id_key_pk" PRIMARY KEY("entry_id","key")
);
--> statement-breakpoint
CREATE TABLE "entry_metadata_date" (
	"entry_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" date NOT NULL,
	CONSTRAINT "entry_metadata_date_entry_id_key_pk" PRIMARY KEY("entry_id","key")
);
--> statement-breakpoint
CREATE TABLE "entry_metadata_number" (
	"entry_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" numeric NOT NULL,
	CONSTRAINT "entry_metadata_number_entry_id_key_pk" PRIMARY KEY("entry_id","key")
);
--> statement-breakpoint
CREATE TABLE "entry_metadata_text" (
	"entry_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	CONSTRAINT "entry_metadata_text_entry_id_key_pk" PRIMARY KEY("entry_id","key")
);
--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "metadata_revision" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "entry_tags" ADD CONSTRAINT "entry_tags_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_metadata_boolean" ADD CONSTRAINT "entry_metadata_boolean_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_metadata_date" ADD CONSTRAINT "entry_metadata_date_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_metadata_number" ADD CONSTRAINT "entry_metadata_number_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_metadata_text" ADD CONSTRAINT "entry_metadata_text_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entry_tags_entry_idx" ON "entry_tags" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "entry_tags_tag_idx" ON "entry_tags" USING hash ("tag");--> statement-breakpoint
CREATE INDEX "entry_metadata_boolean_value_idx" ON "entry_metadata_boolean" USING btree ("key","value","entry_id");--> statement-breakpoint
CREATE INDEX "entry_metadata_date_value_idx" ON "entry_metadata_date" USING btree ("key","value","entry_id");--> statement-breakpoint
CREATE INDEX "entry_metadata_number_value_idx" ON "entry_metadata_number" USING btree ("key","value","entry_id");--> statement-breakpoint
CREATE INDEX "entry_metadata_text_value_idx" ON "entry_metadata_text" USING hash ("value");
--> statement-breakpoint
-- Fixed-width UUID prefix makes this encoding injective. PostgreSQL rechecks
-- equality on hash collisions, including for values too large for a B-tree.
ALTER TABLE entry_tags ADD CONSTRAINT entry_tags_unique
    EXCLUDE USING hash (((entry_id::text || tag) COLLATE "C") WITH =);
--> statement-breakpoint
UPDATE change_state SET history_id = gen_random_uuid();
--> statement-breakpoint
UPDATE restore_state SET source_id = gen_random_uuid();
