CREATE TABLE "entry_metadata_string_set" (
	"entry_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" text[] NOT NULL,
	CONSTRAINT "entry_metadata_string_set_entry_id_key_pk" PRIMARY KEY("entry_id","key"),
	CONSTRAINT "entry_metadata_string_set_no_null" CHECK (array_position("entry_metadata_string_set"."value", NULL) IS NULL)
);
--> statement-breakpoint
ALTER TABLE "entry_metadata_string_set" ADD CONSTRAINT "entry_metadata_string_set_entry_id_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."entries"("id") ON DELETE cascade ON UPDATE no action;