CREATE TABLE "restore_state" (
	"scope" uuid PRIMARY KEY NOT NULL,
	"source_id" uuid NOT NULL,
	"full_backup_id" uuid NOT NULL,
	"applied_revision" bigint NOT NULL,
	"local_revision" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "restore_epoch" uuid;