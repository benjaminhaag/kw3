# Knowledge Workspace 3

[Backup and restore](backup/README.md) · [Metadata API and storage](file-api/METADATA.md)

This version is built on top of nodejs 26 (current LTS as of Dec 2026)

## Start

```
docker compose up -d
```

## Entry types and deployment

The File API uses a single immutable `type` on every entry. The root and folders
use `directory`. The available file types are listed by `GET /api/files/file-types`.
Create an entry with `POST /api/files/files`, for example

```json
{"parentId":"00000000-0000-0000-0000-000000000000","name":"Architecture.v2","type":"block"}
```

Use `block`, `publication`, `cite`, `drawio` or `directory`. The registry selects
the template internally. The API rejects the previous `template` selector,
the generic `file` value and separate `fileType` fields. A successful create
returns HTTP 201 and a Location header. Rename and move accept only the
existing name and parent fields. A copy gets new IDs and retains all types.
Names are case-sensitive and unique per parent and type, including at the
root. A folder, a block and a diagram can all be named `Architecture.block`.
Every dot is part of the name. Embedded Explorer filters use `types` with
registry IDs. See [Explorer selection and navigation](#explorer-selection-and-navigation).

### Upgrade from extension-based installations

1. Stop access, finish pending saves, close editor sessions and pause backup
   jobs. Take a consistent offline copy of PostgreSQL and the file storage volume
   together for rollback. Keep the matching old images.
2. Build all affected services together. Start PostgreSQL and the new File API
   first. Its normal Drizzle startup applies `0005_explicit_types` transactionally.
   No volume reset is required. The migration removes one recognized final
   suffix case-insensitively. Folder names stay intact. Unrecognized files keep
   their full names as `unknown` and remain readable and copyable without an editor
   or creation template. If a name would be blank or conflict, resolve the reported
   UUIDs with the old release and retry. No automatic rename occurs.
3. Deploy the collaboration backend, Block Editor, Source Editor, draw.io adapter,
   Explorer and frontend together. Reload open clients before reopening access.
   Earlier clients may append suffixes or select the wrong editor.
4. Replace the backup scripts and make a [new full backup](backup/README.md)
   for each scope before enabling incremental jobs. An older archive cannot
   roll back this upgrade. Restore both offline copies with the old release if needed.

## Metadata upgrade

Deploy the File API, clients and backup scripts together after a consistent
offline backup of PostgreSQL and the file volume. Drizzle migration
`0006_entry_metadata` preserves the existing entries, timestamps, journal
revisions and blobs. It initializes empty metadata and replaces the backup
lineage. Create a **new v3 full backup per scope** before resuming incremental
jobs. See [the upgrade instructions](backup/README.md).

Every JSON entry descriptor includes nullable `title`. Use the separate
[metadata endpoints](file-api/METADATA.md) for descriptions, tags and typed
fields. A publication resolves `layout` to `article` until explicitly set.
Layouts do not change rendering. Citation keys and internal link text are
independent of these attributes.

## Explorer selection and navigation

The Explorer has one local selection per directory view. Tab and Shift+Tab
move focus. Enter or Space activate the focused entry like a click.

| Gesture | Result in the workspace |
| --- | --- |
| Click an unselected file or folder | Select it and stay in this directory |
| Activate the selected entry again | Open it |
| Shift-click or Shift+Enter | Select and then open in this tab |
| Ctrl/Cmd-click | Select and open a file in a new tab |
| Click empty space in the listing | Clear the selection |

Folders always open in the current Explorer. The up button, browser history
and host navigation change directories without opening a file. A directory
change or a new iframe session starts with no selection. Refresh, reorder
and rename keep a visible selection by UUID. Changing the theme or renewing
a token leaves it intact. Losing access (403/404), moving out, deleting or
filtering out the entry clears it. During loading or a temporary failure
the host retains the previous context with `verified: false`. Rows cannot
be opened until the listing succeeds.

The frontend's `EntryContext` supplies the selection or, by default, the
current directory. Its synthetic root is read-only. Creating and moving
entries under the root still work. An editor supplies the opened entry.

### Embedded Explorer protocol

Deploy Explorer, frontend and Block Editor together. Reload old clients.
The host checks origin, source window, handshake, directory and message
shape. Messages express intent only. File API permissions still apply.

- After `ready`, the host sends `init`. Existing theme, access token, filter,
  navigation and refresh actions remain available.
- `{ event: 'select', directoryId, entry }` carries `{ id, type }` or null.
  `{ event: 'open', directoryId, entry }` always carries an entry and can
  include `newTab: true` for files. Modified activation emits both in order.
- `listingStatus` carries `directoryId` and `status` (loading, ready or error).
  The up button sends `directoryChanged` with `previousDirectoryId` and
  `directoryId`. The host commits navigation and sends `navigate` back.
- Read-only pickers navigate on folder open. They validate a file on select
  and ignore file open and tab preferences. After rejection the host sends
  `{ action: 'clearSelection', directoryId, id }` to reset only the matching
  selection. The same row can then be selected again.

### Browser checks

With the development stack running, pass one script at a time to Chromium.
For example, from the project root on a shell with input redirection

```sh
docker exec -i kw3-drawio-export-1 node --input-type=module < explorer/browser-tests/types.mjs
docker exec -i kw3-drawio-export-1 node --input-type=module < frontend/browser-tests/selection.mjs
docker exec -i kw3-drawio-export-1 node --input-type=module < block-editor/browser-tests/pickers.mjs
docker exec -i kw3-drawio-export-1 node --input-type=module < block-editor/browser-tests/citation.mjs
docker exec -i kw3-drawio-export-1 node --input-type=module < block-editor/browser-tests/publication.mjs
```

These use real frames and simulated API responses. The frontend test also
simulates authentication. For an authenticated check, use a disposable
development user with `file-api/test/browser-smoke.mjs` and set
`KW3_TEST_BROWSER_PASSWORD` in the test process. Manually check the gestures
above in both themes and verify Back/Forward after entering a folder.

## Source files and citations

Create a **Source** in Explorer to open a `cite` file in the [Source Editor](source-editor/README.md).
In a block document, use `/cite` to select a source. The citation stores the
source file UUID. Its link displays the complete current filename, so renames and moves preserve the reference. Open block
editors check source names on activation and every 30 seconds while visible.

Sources participate in the ordinary full and incremental backup workflow.
A partial backup includes sources within its scope. Citations pointing at
sources outside that scope can appear unresolved after restore. The filename
shown by the editor can be shared by multiple sources and is independent of
future publication citation keys.

## Publications

Create a **Publication** in Explorer to assemble existing block documents into
a hierarchical `publication` file. It opens in the block editor service in
publication mode. The editor selects that mode from the entry type reported
by the File API. The collaboration backend determines the type independently.
It refuses editors in the wrong mode (`document-type-mismatch`). Rooms,
authentication, autosave, ETags, generations, 423 retries and backups are the
same as for block documents. The File API requires a room generation for
writes to both types (registry flag `collaborative`). Rename and copy preserve the type.
The type is registered in the File API file type registry with the
`initial.publication` template (`[]`).

Publication mode is the regular BlockNote editor with two block types. A
section (`publicationHeading`) is a collapsible heading whose level follows its
depth. A block import (`blockImport`, `props.fileId`) is a collapsible leaf
that shows one block document read-only. Both titles are inline text and edited
in place. An import with an empty or blank override shows the source's generic title when available, otherwise its complete name. In the file, titles are stored as `props.title`, so a
publication stores only structure, titles, file IDs and title overrides with
BlockNote block IDs. It never stores imported content, source names, heading
levels or collapse state. Empty paragraphs are BlockNote's input lines: new
lines, the line of an empty document and lines holding a slash menu query.
They are never saved.

Sections and imports are inserted with the slash menu (`/`, or the side menu's
`+`). Enter in an open section's title starts its children, as for BlockNote's
toggle headings. BlockNote's side menu, block menu, drag handle, drag and drop,
Tab nesting and keyboard moves work as in block mode. A block dropped onto a
section becomes its first child. The import picker is the Explorer with a
`block` filter. The editor checks the selected type again, so `publication`
and other types cannot be imported. Repeated imports of the same source are
allowed. Formatting and link toolbars are off because titles are plain text.

Local edits that would break the structure are rejected. This covers free
text, paste, API calls, drops and nesting under an import. Synchronized
transactions, including undo and redo, are never rejected. Invalid structures
received through collaboration are kept, saved unchanged, marked in red and
reported, and can be deleted or moved. A room refuses to open a file with block
types the publication schema cannot represent.

Levels follow depth (root = 1). An import at level N renders source heading
level H at H + N. Levels above six render as `role="heading"` with
`aria-level`. Imported content renders read-only with the block editor's own
schema and renderers (`src/blockRendering.ts`), without a nested collaboration
session. It is frame chrome (`renderFrame`), so the publication editor ignores
its events and DOM changes. Sources refresh on activation and every 30 seconds
while visible. Unchanged sources are not downloaded again. A refresh never
changes the publication, its ETag or its dirty state. Missing, forbidden,
malformed or temporarily unavailable sources keep the reference and offer retry
and removal. Whether a section or import is open is stored per browser like
BlockNote's toggles (`localStorage`, open by default).

A partial backup includes only the publications and sources in its scope.
Imports of sources outside the scope show as missing after restore.

Tests: `docker compose exec -T block-editor node --test`,
`docker compose exec -T block-editor-backend node --test test/*.test.ts` and the
[publication browser test](block-editor/browser-tests/publication.mjs), which
runs like the citation browser test (see [Source Editor](source-editor/README.md)).
