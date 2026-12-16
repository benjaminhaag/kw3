-- Rename the persisted diagram type id from drawio to diagram. Drizzle runs
-- this migration in one transaction. Names, content, the initial.drawio
-- template and the .drawio file format are unchanged.
LOCK TABLE entries IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
DECLARE duplicates uuid[];
BEGIN
    SELECT array_agg(legacy.id) INTO duplicates
    FROM entries legacy JOIN entries existing
        ON existing.type = 'diagram' AND legacy.type = 'drawio'
        AND existing.parent_id IS NOT DISTINCT FROM legacy.parent_id AND existing.name = legacy.name;
    IF duplicates IS NOT NULL THEN
        RAISE EXCEPTION 'Existing diagram entries share a name with drawio entries %. Rename them before retrying', duplicates;
    END IF;
END $$;
--> statement-breakpoint
-- Types stay immutable for the application; only this rename bypasses the guard.
ALTER TABLE entries DISABLE TRIGGER entries_immutable_type;
--> statement-breakpoint
UPDATE entries SET type = 'diagram' WHERE type = 'drawio';
--> statement-breakpoint
ALTER TABLE entries ENABLE TRIGGER entries_immutable_type;
--> statement-breakpoint
-- Earlier archives describe entries with the former type. Invalidate both
-- backup lineages, so only a new full backup can resume incremental backups.
UPDATE change_state SET history_id = gen_random_uuid();
--> statement-breakpoint
UPDATE restore_state SET source_id = gen_random_uuid();
