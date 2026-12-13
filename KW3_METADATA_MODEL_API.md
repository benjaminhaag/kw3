# KW3 — Work Package 3: Metadata Model & API

## 1. Objective and scope

Implement persistent generic and type-specific entry metadata, a declarative registry schema, and a dedicated File API contract. Integrate metadata with existing consistency, authorization, locking, lifecycle and backup mechanisms. Do not implement the properties sidebar, search UI, query language, publishing, left sidebars or changes to the Explorer protocol.

Work packages 1 and 2 are prerequisites: immutable explicit `type`, extensionless names, `directory` as reserved directory type, and separate `select`/`open` events. Preserve these decisions. Inspect the current repository before implementation; this specification was prepared from the agreed architecture and implementation reports, not a fresh checkout.

## 2. Mandatory clarification gate

Inspect the current schema, migrations, registry, API, authorization, write locks, journal, backup/restore, editor integrations and tests. Ask the user before implementing any affected functionality if a requirement is ambiguous, incomplete, incompatible with existing behavior, or requires an architectural or user-visible decision. Describe the affected requirement, actual implementation, conflict, options, consequences, recommendation and concrete question. Group questions and wait for explicit approval; independent work may proceed only if it does not constrain the decision.

In particular, confirm tag case sensitivity and normalization, whether metadata changes update `modifiedDate`, numeric precision/JSON round-trip semantics, indexing of unrestricted text and tags, the backup version/cursor transition, and how registry default changes invalidate metadata validators. Do not silently add field limits, change public contracts, weaken locks, introduce dependencies or compatibility layers, or alter existing editor semantics. Routine implementation details consistent with existing conventions may be chosen and documented. No automatic commit. Use Docker for all builds, migrations and tests; do not require host Node/npm.

## 3. Generic metadata

All persisted entries, including directories, support nullable plain-text `title` and `description`, and a set of free-text tags. Store title and description directly in `entries`. Store tags in a separate `entry_tags` association table with cascading entry FK and uniqueness per entry/tag. No central tag registry, tag UUIDs or taxonomy. Empty tags are invalid or removed according to the agreed normalization policy; duplicates must not persist. Proposed policy: trim tags, case-sensitive equality, reject empty normalized tags, deduplicate identical tags. Confirm before implementation. Title and description null represent absence; whitespace-only input normalizes to null. Preserve meaningful plain text. Title is not the entry name and must not rename an entry.

Do not introduce additional application-level length, count or magnitude limits. Existing transport limits and inherent database/representation constraints remain; explain unavoidable constraints and ask before choosing a workaround. In particular, unrestricted PostgreSQL TEXT cannot safely be used as an unrestricted B-tree key: long tags and values must not fail merely because of an index. Evaluate collision-safe uniqueness and suitable equality indexes, and obtain approval before selecting the physical design. Do not silently truncate or rely on hash equality alone.

The synthetic zero-UUID root is not persisted. Expose empty read-only metadata for it, with no mutation or artificial database row. Root children remain fully operable.

## 4. Declarative registry

Extend the existing registry endpoint (`GET /file-types`, subject to current repository verification) with optional `metadataFields`. The registry is the sole authority for definitions; no definition table, executable expressions or frontend duplicate schema. Stable keys are scoped to immutable entry type. Supported discriminated field definitions:

```ts
type Base = { key: string; label: string; description?: string; required?: boolean };
type MetadataField =
  | (Base & { type: 'string' | 'text'; default?: string; minLength?: number; maxLength?: number })
  | (Base & { type: 'select'; default?: string; options: { value: string; label: string }[] })
  | (Base & { type: 'number'; default?: number; min?: number; max?: number })
  | (Base & { type: 'boolean'; default?: boolean })
  | (Base & { type: 'date'; default?: string });
```

Constraint properties are supported schema capabilities, not a mandate to introduce limits. Validate definitions at startup: unique keys and option values, valid defaults, coherent constraints and supported types. Dates are real calendar dates in YYYY-MM-DD format; numbers must be finite and round-trip according to the approved numeric policy. Directories and unknown entries have no specific fields unless explicitly defined in the future. Changing keys, storage types or incompatible constraints requires an explicit migration. No silent loss of explicit values.

First field: publication `layout`, select, required, default `article`, options `article`, `blog`, `report`, `book` with human-readable labels. No layout rendering or publishing implementation. Existing publications immediately resolve the default without writing rows.

## 5. Typed EAV persistence

Use typed tables `entry_metadata_text` (TEXT for string/text/select), `entry_metadata_number` (NUMERIC), `entry_metadata_boolean` (BOOLEAN), and `entry_metadata_date` (DATE). Each has entry UUID FK with cascade, key TEXT, non-null value, primary key (entry_id, key). One explicit value per entry/key, exclusively in the registry-designated table. Enforce consistency through a shared validated persistence path for PATCH, copy and restore. Do not store specific metadata as JSON/JSONB. JSON is acceptable in API and backup representations.

Missing rows mean no explicit value. Reset deletes the row. Resolve defaults centrally without materializing them. Explicitly setting a value equal to its default is meaningful and distinct from absence. Required fields must have valid effective values. Preserve existing creation workflow; ask before introducing mandatory creation parameters for future required fields without defaults.

Provide practical indexes for entry lookup and future equality/range searches (key/value/entry ID where safe). Avoid unsafe unrestricted TEXT B-tree keys. No search endpoint or UI. Future search must account for implicit defaults. Ordinary listings must not perform per-entry EAV queries.

## 6. API contract

Relative to existing File API base:

- `GET /files/:id/metadata`
- `PATCH /files/:id/metadata`
- Extend existing registry endpoint, no separate schema or per-field endpoints.

```ts
type MetadataValue = string | number | boolean;
interface EntryMetadata {
  title: string | null;
  description: string | null;
  tags: string[];
  metadata: Record<string, MetadataValue>;
  effectiveMetadata: Record<string, MetadataValue>;
}
interface EntryMetadataPatch {
  title?: string | null;
  description?: string | null;
  tags?: string[];
  metadata?: Record<string, MetadataValue | null>;
}
```

GET returns 200, JSON, Cache-Control: no-store and strong opaque metadata ETag. `metadata` contains explicit values only; `effectiveMetadata` contains explicit values plus defaults. Omit absent optional keys without defaults. Use deterministic tag ordering. Example new publication:

```json
{"title":null,"description":null,"tags":[],"metadata":{},"effectiveMetadata":{"layout":"article"}}
```

PATCH requires JSON and exact current metadata `If-Match`. Return 200 with the complete resulting representation and current ETag; no follow-up GET required. Omitted properties and nested keys remain unchanged. Null title/description clears; tags replaces the entire set, [] clears, null invalid. Nested non-null values set explicit values; nested null deletes; empty object does nothing; metadata:null invalid. Reject unknown top-level properties, effectiveMetadata writes and unknown registry keys. Validate the entire resulting effective state atomically. No partial success. Root PATCH must be rejected; confirm existing error convention.

Status contract: 400 malformed JSON/structure, 401 unauthenticated, 403 forbidden, 404 missing, 412 stale validator, 413 existing transport limit, 415 unsupported media type, 422 invalid attribute/value/constraint, 423 existing WRITE_LOCKED, 428 missing If-Match. Reuse existing error envelope with field identification. Ask before resolving conflicts with established conventions. No wildcard or weak validator bypass.

Extend existing public entry descriptors with `title: string | null`; retain other fields and immutable type. Do not include full EAV or tags in ordinary listings. Ensure all relevant descriptors and clients remain coherent.

## 7. Concurrency and lifecycle

Use independent persistent metadata revision/validator, not content ETag, collaboration generation or content hash. Compare and mutate atomically under existing authorization and write-lock mechanisms. Metadata changes must not rewrite blobs, change content ETag, invalidate collaboration rooms or alter content generation. Content changes must not invalidate metadata ETags. Registry changes affecting effective representation must invalidate affected validators. Never reuse stale validators after deletion/recreation or restore. Ask how to implement this using current revision/restore mechanisms.

A true no-op does not increment metadata revision, update timestamps or journal. Explicit equal-to-default assignment is a change if previously absent. Journal and metadata changes commit in the same transaction. Proposed: metadata changes update existing modifiedDate and changedRevision, but no new creation timestamp; confirm. Create starts empty with effective defaults; rename/move preserve metadata; copy duplicates generic and explicit values with independent identity/validator; delete cascades. Maintain all existing hierarchy and immutable-type rules. No N+1 reads in normal listing paths.

## 8. Backup and restore

Extend the current versioned format to include authoritative explicit metadata for persisted entries: title, description, tags, metadata. Do not serialize effective defaults, registry definitions, EAV table rows or local metadata validators. Preserve UUIDs and immutable types. Restore replaces metadata, never merges; empty explicit map clears old values. Validate types, keys, values and required effective state before commit. Use the same validated persistence path and existing staging/atomic restore, lock and generation guarantees. Do not rewind local revisions or reuse stale validators.

Metadata-only changes must appear in incremental backups and preserve full/partial scope semantics. Avoid unnecessary blob copies if the current archive design safely permits it; ask before changing archive representation. Test metadata-only increments, moves, copies, deletions and restore conflicts.

No legacy backup readers, converters or compatibility layers. Current format is reported as v2; assess and confirm the new version and cursor invalidation mechanism (proposed v3 with new full backup required). Reject unsupported archives/cursors before data mutation. Do not silently continue old incremental chains. Update backup scripts and documentation as needed. Preserve existing live database data through migration.

## 9. Existing semantic consumers

Internal references remain links with manually controlled text. Do not derive or dynamically replace link text from generic titles. Citation keys remain entry names; bibliographic titles in cite content remain independent of generic metadata.

Publication import heading fallback: explicit import title, then nonempty generic source title, then source entry name. Resolve dynamically using existing source loading/descriptor mechanism; no persistence of resolved title, no publication dirty state or collaboration mutation on source metadata change. Preserve source error behavior and existing refresh semantics. No new editor UI. If this integration requires architectural changes beyond the existing source descriptor mechanism, ask before proceeding.

## 10. Migration, security and deployment

Use existing Drizzle migration workflow; no database reset. Preserve existing IDs, types, hierarchy, names, content, timestamps and existing revisions during schema migration. Initialize metadata empty; no default EAV rows. Keep production and development Docker workflows reproducible. No new services, ports, dependencies or authorization models without approval. Use existing authentication and entry-level permissions for all reads/writes. Treat strings as plain text, use parameterized database operations and validate all restore/API input. Preserve write-lock behavior, including 423 and retry semantics. Update API, registry, architecture and backup documentation.

## 11. Tests and acceptance

Run Docker-based migration tests on existing data and fresh database; verify unchanged content checksums and entry identity. Test all field types, defaults, explicit equal-to-default values, reset, invalid registry definitions, unknown keys, invalid dates/numbers, required constraints, normalization, duplicate tags and long unrestricted values (including index safety). Test generic metadata on directories, read-only synthetic root, unknown type, atomic invalid PATCH, permissions, stale/missing validators, no-op behavior, concurrent writes, write locks and independent content/metadata validators. Test lifecycle create/rename/move/copy/delete, immutable types and descriptor titles. Test full/incremental/partial backups and restores, metadata-only changes, authoritative replacement, invalid archives, unsupported versions/cursors, atomicity and concurrent operations. Verify publication fallback and unchanged reference/citation behavior. Run existing regression tests, typechecks, lint, production builds for affected services and relevant browser tests. Report actual results and any missing credentials or untested scenarios; do not claim simulated tests prove authenticated integration.

## 12. Implementation sequence and final report

1. Inventory current code and obtain mandatory clarifications.
2. Implement schema, migration, registry validation and shared persistence/default resolution.
3. Implement API, validators, locking and journal integration.
4. Integrate lifecycle, descriptors, backup/restore and existing semantic consumers.
5. Run tests and update documentation.

Acceptance requires all agreed invariants, no sidebar or search implementation, no unrelated refactoring, no legacy backup support, and no data loss. Report changed files, migration outcome, approved decisions, API examples, backup transition procedure, test commands/results, remaining risks and blockers. Do not create a commit.
