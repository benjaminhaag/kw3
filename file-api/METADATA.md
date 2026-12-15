# Entry metadata

All routes below use the default proxy prefix. Authenticate with the same
Bearer token as other File API routes. The API requires authentication
before parsing request bodies. Existing write locks on the entry or its
ancestors apply. The zero UUID is a synthetic directory with empty,
read-only metadata. It has no database row. Its children remain writable.

## Contract

`GET /api/files/file-types` includes the optional array `metadataFields`
on registered types. The first field is publication `publicationType`, a required
select labeled **Publication Type**. It describes the intended kind of publication.
The bundled options are article (default), handout, blog, wiki, report and book.
Administrators can change or replace the options in the registry selected by
`FILE_API_FILE_TYPES_PATH`. Keep the default and stored values valid. This field
does not trigger publishing or affect editing, rendering or export.

This alpha rename has no automatic migration or compatibility aliases. Earlier
registry definitions and archives using the previous key are unsupported.
Take a new full backup after updating local data and configuration.

`GET /api/files/files/:id/metadata` returns JSON with a strong quoted ETag
and `Cache-Control: no-store`. A new publication returns

```json
{"title":null,"description":null,"tags":[],"metadata":{"publicationType":"article"}}
```

Send the exact ETag from this response in `If-Match` on
`PATCH /api/files/files/:id/metadata` with `Content-Type: application/json`.
For example

```json
{"title":"Workshop notes","tags":["Methods"," KW3 ","KW3"],"metadata":{"publicationType":"book"}}
```

The response is HTTP 200 with the current ETag and the full representation

```json
{"title":"Workshop notes","description":null,"tags":["KW3","Methods"],"metadata":{"publicationType":"book"}}
```

Omission leaves values untouched. Null clears a title or description.
Whitespace-only plain text becomes null. Other whitespace is preserved.
Tags replace the entire set. Use an empty array to clear them. Tags are
trimmed, nonempty, deduplicated and sorted by UTF-8 bytes. Case and distinct
Unicode representations are preserved.

The only type-specific value map is `metadata`. Missing optional fields are
absent. Send null for an optional key to clear it permanently until reassigned.
Removing a required field, including `publicationType`, fails with HTTP 422
and rejects the entire patch. To select Article, send
`{"metadata":{"publicationType":"article"}}`. An empty object makes no changes.
Generic titles never rename files. JSON descriptors include title, while
the content response header `X-File-Descriptor` retains its bounded set of
original fields. Listings read no tags or typed values.

| HTTP | Meaning |
| --- | --- |
| 400 | Malformed JSON or structure, invalid UUID, weak, wildcard or malformed validator |
| 401 / 403 | Authentication required / synthetic root is read-only |
| 404 | Missing entry |
| 412 | Stale validator. Read again before deciding whether to retry |
| 413 / 415 | Existing request size limit / unsupported media type |
| 422 | Unknown property, invalid value or failed constraint |
| 423 | Existing WRITE_LOCKED response and retry behavior |
| 428 | Missing If-Match |

A field failure returns e.g. `{"code":"INVALID_METADATA_VALUE","field":"metadata.publicationType"}`.
PATCH is atomic. A true no-op preserves all revisions, timestamps and the
ETag. A change updates modifiedDate, the journal and a local UUID revision
in one transaction under the shared write barrier and an entry row lock.
The metadata ETag hashes the entry ID, revision and complete canonical field
definitions, including labels and defaults. Content writes and metadata
writes use independent validators. Metadata writes never touch blobs,
restore epochs or collaboration generations.

## User directory

Both endpoints require the existing bearer authentication and a verified
`azp` in `OIDC_HUMAN_CLIENTS`. Only configure human-only clients with service
accounts disabled. Each eligible request first registers or refreshes the
profile from verified claims. Migration `0008_users` makes (issuer, subject)
unique. Registration rechecks under the shared revision lock and skips unchanged
profiles. Empty or missing claims cannot erase a known name. The API returns
only `id`, nullable `username` and `displayName`. If no display name exists it
uses the username, then a neutral label with a shortened internal ID. The
directory does not store tokens, roles or the email claim.

Send JSON by POST. The server does not log the search body. Both responses
use Cache-Control no-store. All eligible clients can see all directory names.

| Route | Request | Response |
|---|---|---|
| `/api/files/users/search` | `{"query":"ali","limit":25,"offset":0}` | `{"users":[...],"hasMore":false}` |
| `/api/files/users/resolve` | `{"ids":["a1b2c3d4-1234-4567-8901-123456789012"]}` | `{"users":[...],"missingIds":[]}` |

Search accepts an empty object to list users. It matches literal substrings
case-insensitively in either name. It sorts by display label, username and
internal UUID. Offset starts at zero and limit defaults to 25 (1–100).
Resolve accepts at most 100 UUIDs per batch and returns matches in UUID order.
Invalid input returns 400, invalid authentication 401, ineligible clients 403
and unavailable registration 503. Other authenticated clients retain existing
File API permissions. Directory records persist independently of account status.

## String sets

The bundled block type has one optional user-reference field without a default.

```json
{"key":"authors","label":"Authors","type":"stringSet","valueProvider":"users","required":false}
```

Only `stringSet` accepts `valueProvider`, and only `users` is supported.
Any type can use it. Omit the provider for free text. Provider values are
lowercase, hyphenated internal UUIDs. Registry validation checks their syntax.
Creation verifies the existence of all configured default references in the
creation transaction. Required sets need a nonempty default and at least one
member. Optional fields may be absent or empty. No publication processing occurs.

PATCH replaces each supplied set. Omitted keys are unchanged.

| PATCH body | Stored result |
|---|---|
| `{"metadata":{"authors":["a1b2c3d4-1234-4567-8901-123456789012"]}}` | One existing user ID |
| `{"metadata":{"authors":[]}}` | Present, empty set |
| `{"metadata":{"authors":null}}` | Optional key removed |
| `{"metadata":{"keywords":[" B ","A","B"]}}` | `["A","B"]` for a configured free-text set |

New unknown IDs fail atomically with 422 and `UNKNOWN_USER_REFERENCE`.
Existing unresolved IDs may be retained or explicitly removed. Copy and
backup reject unresolved identities. Inspect the affected field, recover the
original mapping from a trusted archive or explicitly remove the missing ID.
Never infer mappings from names. Profile changes have no effect on document
ETags, timestamps or metadata revisions.

As for tags, members are trimmed, deduplicated and sorted by UTF-8 bytes.
Comparison is case sensitive and preserves distinct Unicode representations.
Non-string members, including null, and blank strings reject the whole PATCH.
Changing only order or duplicates preserves the metadata ETag, revision,
modified date and journal.

Migration `0007_metadata_string_set` adds `entry_metadata_string_set` with
one non-null PostgreSQL `text[]` per (entry_id, key). Null members are forbidden.
An empty array occupies a row. An unset key has no row. Deleting the entry
cascades to its sets. No existing entries are backfilled. Full and incremental
format 4 backups store the canonical arrays directly in each entry's metadata.

## Storage and schema evolution

Migration 0006 adds nullable title and description plus metadata_revision
to entries. Tags have a cascading FK, entry index and hash equality index.
A PostgreSQL hash exclusion constraint compares the fixed-width UUID prefix
plus the entire tag with C collation. Hash collisions trigger exact
comparison. This SQL-only constraint must be retained in future migrations.

The [file type registry](../README.md#file-type-registry) (`metadataFields`) defines fields per immutable type.
The shared model validates keys, labels, options, constraints and defaults.
A required field needs a default for the current creation workflow.
Use an explicit migration before changing keys, storage types or constraints
that would invalidate stored values. Deploy registry changes consistently
across replicas. The File API validates and stores all configured defaults
in the same transaction as the new entry and its creation journal record.
Fields without defaults remain absent. Reads and edits never fill missing values.
Changing a default changes the schema ETag but leaves stored values, revisions
and the journal untouched. Copy and restore preserve the source metadata exactly.
Archives missing required values fail validation. Move, rename and content writes
leave metadata unchanged.

The five cascading tables use (entry_id, key) primary keys. Only registry
keys are indexed as B-tree text. String, text and select use TEXT with a
hash equality index on value. Numbers, booleans and dates have ordered
(key, value, entry_id) indexes. Field storage is checked on read and routed through
one validated replacement path for changes, copies and restores.

String length constraints count Unicode code points. PostgreSQL text cannot
store NUL or malformed Unicode. Dates are valid YYYY-MM-DD values in years
0001 through 9999. Numbers use finite JavaScript binary64 values and canonical
JSON spelling through NUMERIC. Negative zero becomes zero. Input may round at
JSON parsing. Existing HTTP, database, runtime and archive limits still apply.
No application-specific tag counts or free text sizes are imposed.

## Verification

In the development stack with a PostgreSQL role allowed to create temporary
test databases, run

```sh
docker exec kw3-file-api-1 npm run typecheck
docker exec kw3-file-api-1 npm run lint
docker exec kw3-file-api-1 node test/data-management.mjs
docker build -t kw3-test-file-api file-api
```

The test harness creates isolated databases and temporary storage. It uses
a test JWKS issuer for HTTP requests. See [backup format 4](../backup/README.md)
and [browser checks](../README.md#browser-checks) for additional coverage.


Run `node test/directory.mjs` from file-api with the normal registry URLs,
a local PostgreSQL DATABASE_URL capable of creating test databases, installed
project dependencies and Python 3.10+. It uses disposable databases and a local
signed OIDC fixture. An optional absolute format 4 full ZIP path also exercises
restore into another disposable database.
