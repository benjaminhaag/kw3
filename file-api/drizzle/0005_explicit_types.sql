-- Drizzle runs this migration in one transaction. Freeze the complete mapping
-- before dropping the old uniqueness constraint (even a valid swap can fail it).
LOCK TABLE entries IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
CREATE TEMP TABLE entry_mapping ON COMMIT DROP AS
WITH legacy AS (
    SELECT id, parent_id, name, type,
        lower(substring(name COLLATE "C" FROM '(?i)[^/]\.(block|publication|cite|drawio)/*$')) AS suffix
    FROM entries
)
SELECT id, parent_id,
    CASE WHEN type = 'file' AND suffix IS NOT NULL
         THEN regexp_replace(name COLLATE "C", '\.[^. /]+(/*)$', '\1')
         ELSE name END AS name,
    CASE WHEN type = 'directory' THEN 'directory' ELSE coalesce(suffix, 'unknown') END AS type
FROM legacy;
--> statement-breakpoint
DO $$
DECLARE bad uuid; duplicates uuid[];
BEGIN
    SELECT id INTO bad FROM entry_mapping
    WHERE btrim(name, U&'\0009\000A\000B\000C\000D \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') = '' LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'Empty migrated name. Rename legacy entry % before retrying', bad; END IF;
    SELECT array_agg(id) INTO duplicates FROM entry_mapping
    GROUP BY parent_id, name, type HAVING count(*) > 1 LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'Duplicate migrated name and type. Resolve legacy entries % before retrying', duplicates; END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "entries" DROP CONSTRAINT "entries_parent_name_unique";--> statement-breakpoint
ALTER TABLE "entries" ALTER COLUMN "type" SET DATA TYPE text USING type::text;--> statement-breakpoint
UPDATE entries e SET name = m.name, type = m.type FROM entry_mapping m WHERE e.id = m.id;
--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_parent_name_unique" UNIQUE NULLS NOT DISTINCT("parent_id","name","type");--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_type_valid" CHECK ("entries"."type" ~ '^[a-z0-9]+$' AND "entries"."type" <> 'file' AND (("entries"."type" = 'directory') = ("entries"."storage_key" IS NULL)));--> statement-breakpoint
DROP TYPE "public"."entry_type";
--> statement-breakpoint
CREATE FUNCTION prevent_entry_type_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.type IS DISTINCT FROM OLD.type THEN
        RAISE EXCEPTION 'Immutable type for entry %', OLD.id;
    END IF;
    RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER entries_immutable_type BEFORE UPDATE OF type ON entries
FOR EACH ROW EXECUTE FUNCTION prevent_entry_type_change();
--> statement-breakpoint
-- Retain journal revisions and restore confirmation/overlap guards, but
-- invalidate both directions of the old lineage. Only a new full can resume.
UPDATE change_state SET history_id = gen_random_uuid();
--> statement-breakpoint
UPDATE restore_state SET source_id = gen_random_uuid();
