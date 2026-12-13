# Entry metadata

All routes below use the default proxy prefix. Authenticate with the same
Bearer token as other File API routes. The API requires authentication
before parsing request bodies. Existing write locks on the entry or its
ancestors apply. The zero UUID is a synthetic directory with empty,
read-only metadata. It has no database row. Its children remain writable.

## Contract

`GET /api/files/file-types` includes the optional array `metadataFields`
on registered types. The first field is publication `layout`, a required
select with values article (default), blog, report and book.

`GET /api/files/files/:id/metadata` returns JSON with a strong quoted ETag
and `Cache-Control: no-store`. A new publication returns

```json
{"title":null,"description":null,"tags":[],"metadata":{},"effectiveMetadata":{"layout":"article"}}
```

Send the exact ETag from this response in `If-Match` on
`PATCH /api/files/files/:id/metadata` with `Content-Type: application/json`.
For example

```json
{"title":"Workshop notes","tags":["Methods"," KW3 ","KW3"],"metadata":{"layout":"book"}}
```

The response is HTTP 200 with the current ETag and the full representation

```json
{"title":"Workshop notes","description":null,"tags":["KW3","Methods"],"metadata":{"layout":"book"},"effectiveMetadata":{"layout":"book"}}
```

Omission leaves values untouched. Null clears a title or description.
Whitespace-only plain text becomes null. Other whitespace is preserved.
Tags replace the entire set. Use an empty array to clear them. Tags are
trimmed, nonempty, deduplicated and sorted by UTF-8 bytes. Case and distinct
Unicode representations are preserved.

`{"metadata":{"layout":null}}` removes the explicit layout and restores the
registry fallback. Explicitly assigning article stores a value even though
the effective result is unchanged. An empty object makes no changes.
The effective map is read-only. Fields without a value or default are absent.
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

A field failure returns e.g. `{"code":"INVALID_METADATA_VALUE","field":"metadata.layout"}`.
PATCH is atomic. A true no-op preserves all revisions, timestamps and the
ETag. A change updates modifiedDate, the journal and a local UUID revision
in one transaction under the shared write barrier and an entry row lock.
The metadata ETag hashes the entry ID, revision and complete canonical field
definitions, including labels and defaults. Content writes and metadata
writes use independent validators. Metadata writes never touch blobs,
restore epochs or collaboration generations.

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
across replicas. No default rows are materialized.

The four cascading tables use (entry_id, key) primary keys. Only registry
keys are indexed as B-tree text. String, text and select use TEXT with a
hash equality index on value. Numbers, booleans and dates have ordered
(key, value, entry_id) indexes. Future queries must also consider entries
with implicit defaults. Field storage is checked on read and routed through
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
a test JWKS issuer for HTTP requests. See [backup format 3](../backup/README.md)
and [browser checks](../README.md#browser-checks) for additional coverage.
