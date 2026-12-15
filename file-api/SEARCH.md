# Workspace metadata search

Only the main Explorer page provides search controls. The host builds filters
from the File Type Registry, grouping them by type. The Explorer requests
one page from the authenticated File API. Embedded pickers retain their own
restrictions and browsing protocol. Editor content is never inspected.

## POST /api/files/search

Send JSON with a required scope. All other properties are optional.

```json
{
  "scope": {"mode": "workspace", "directoryId": "00000000-0000-0000-0000-000000000000"},
  "text": "Draft",
  "types": ["block"],
  "tags": ["Architecture", "Infrastructure"],
  "fields": [
    {"type": "block", "key": "authors", "values": ["12345678-1234-4321-8123-123456789abc"]}
  ],
  "limit": 50,
  "offset": 0
}
```

Use the synthetic root UUID above for workspace. For recursive descendants
or direct children use `recursive` or `children` with the starting directory
UUID. Neither includes that directory itself. The synthetic root never appears.
Changing only scope in the UI leaves an unfiltered directory listing intact.

Text is trimmed and matched as a literal case-insensitive substring in any
of name, title and description. Percent and underscore are ordinary characters.
Blank text and empty selections have no effect. Types include registry IDs,
`directory` and `unknown`. Unknown includes unregistered stored types and leaves
their stored IDs intact. Multiple values within one group are alternatives.
Scope, text, types, tags and each field must all match.

A field is identified by its owning registry type and key. Supply one condition
per pair. The registry determines which JSON properties are legal.

| Field type | Condition |
| --- | --- |
| string, text | `text` for literal substring matching |
| select | `values` containing configured option values |
| boolean | `value` as a JSON boolean |
| number, date | Exact `value` or inclusive `min`, `max` or both. Use finite numbers or YYYY-MM-DD dates |
| stringSet | `values` with at least one member in common to match |
| stringSet with users provider | Same membership test using internal UUIDs from the existing user directory |

Tags and sets use trimmed, deduplicated, case-sensitive equality. Profile
labels help find users and never participate in membership comparisons.
Missing persisted attributes and empty sets cannot satisfy value filters.
Creation defaults are ignored. Active field conditions from different owners
are incompatible even for identical keys. The UI disables other owners and
explains conflicts with explicitly selected types. A conflicting type selection
yields no matches and stays editable.

The response contains `entries` and boolean `hasMore`. Each entry has `id`,
`name`, `type`, `title`, actual `parentId` and `location`, an ordered array
of ancestor objects with `id` and `name`, outermost first. Root children have
an empty location. Directories sort first, then name, stored type and UUID
ascending. Offset defaults to zero. Page size defaults to 50 and is capped
at 100. Previous and Next use offsets. Concurrent edits may shift results
between pages. Changing conditions resets the page and a refresh that empties
a later page steps back until a valid page is reached.

## POST /api/files/search/values

```json
{
  "scope": {"mode": "children", "directoryId": "00000000-0000-0000-0000-000000000000"},
  "source": {"kind": "tags"},
  "query": "arch",
  "limit": 25,
  "offset": 0
}
```

For free-text sets use `{"kind":"field","type":"…","key":"…"}` as source.
Discovery ignores other active filters. Optional query uses the same literal
substring rule. The response has unique `values` in PostgreSQL C collation
order and `hasMore`. Default limit is 25, maximum 100. User fields instead
use the existing users/search and users/resolve endpoints.

Both routes reject invalid query shapes, operators, values or pagination
with HTTP 400. A missing scope directory returns 404. Existing authentication
applies. Keep request bodies out of logs because they may contain personal data.

## Host and Explorer lifecycle

The host debounces typing and stores committed conditions, page and selection
in memory under the current router location key. Changes reuse that history
entry. Opening a folder exits search, opening a file uses the usual editor.
Back and Forward restore matching session state. Reloading the host clears
it. Search terms never enter URLs or browser storage.

Main Explorer init includes optional `search` and a host-generated
`queryRevision`. The host sends `setSearch` with directoryId, a fresh
queryRevision and search (query or null) on changes and refresh. Reinitializing
also advances the revision and replays search selection using setSelection.
The host checks origin, source, directory and revision on listing, selection
and open events. Explorer cancels superseded requests and ignores late replies.
Ready listingStatus reports hasMore and empty. Errors remain distinct from
empty results. An invalidated selection reports select with null and
`invalidated: true`.

The existing Save, Discard and Cancel guard runs before changes that would
lose a draft. If a refresh removes the selected result, a dirty sidebar stays
attached to its original UUID with a notice. Saving remains possible while
the entry is writable. Existing unavailable-entry handling applies otherwise.
Rename and delete target the result UUID. Drag onto a visible directory to
move there. Flat results omit the parent drop target. New identifies the
starting directory as destination. Local mutations refresh results. Use manual
refresh or reactivate the tab after external changes, including restores.

## PostgreSQL observations

Parameterized queries use a read-only repeatable-read transaction. A recursive
CTE resolves subtrees. EXISTS predicates avoid duplicates and array overlap
tests set membership. The result query fetches one extra row and assembles
ancestors for that bounded page in one recursive query. No paths are stored.
Authentication can still synchronize user profiles independently.

Local EXPLAIN ANALYZE of the generated queries with only two entries showed
a bitmap scan using entries_parent_name_unique followed by sorting for direct
root children. A combined workspace substring, tag and user-set query used
nested loops with entries_parent_name_unique, entry_tags_entry_idx and
entry_metadata_string_set_entry_id_key_pk. Ancestor resolution used a recursive
union with a hash join. Tag discovery scanned entries and entry_tags, joined,
aggregated and sorted. A simpler isolated predicate check instead used a
sequential entries scan and entry_tags_tag_idx.
These checks do not predict production timings. Substrings, large subtrees,
distinct set discovery and high offsets can require substantial scanning.
No new indexes, extensions or migrations were added. Representative workload
measurements are deferred to QA. Search does not change backup format 4,
cursor semantics, entry revisions or ETags.
