# Knowledge Workspace 3

[Backup and restore](backup/README.md)

This version is built on top of nodejs 26 (current LTS as of Dec 2026)

## Start

```
docker compose up -d
```

## Source files and citations

Create a **Source** in Explorer to open a `.cite` file in the [Source Editor](source-editor/README.md).
In a block document, use `/cite` to select a source. The citation stores the
source file UUID. Its link displays the current filename without the final
`.cite` suffix, so renames and moves preserve the reference. Open block
editors check source names on activation and every 30 seconds while visible.

Sources participate in the ordinary full and incremental backup workflow.
A partial backup includes sources within its scope. Citations pointing at
sources outside that scope can appear unresolved after restore. The filename
shown by the editor can be shared by multiple sources and is independent of
future publication citation keys.

## Publications

Create a **Publication** in Explorer to assemble existing block documents into
a hierarchical `.publication` file. It opens in the block editor service in
publication mode. The editor selects that mode from the file extension reported
by the File API. The collaboration backend determines the type independently.
It refuses editors in the wrong mode (`document-type-mismatch`). Rooms,
authentication, autosave, ETags, generations, 423 retries and backups are the
same as for block documents. The File API requires a room generation for
writes to both types (registry flag `collaborative`) and refuses renames or
copies that would change a file into or out of them (`409 FILE_TYPE_CHANGE`).
The frontend only protects unsaved changes for `.publication` like for
`.block`. The type is registered in the File API file type registry with the
`initial.publication` template (`[]`).

Publication mode is the regular BlockNote editor with two block types. A
section (`publicationHeading`) is a collapsible heading whose level follows its
depth. A block import (`blockImport`, `props.fileId`) is a collapsible leaf
that shows one block document read-only. Both titles are inline text and edited
in place. An import with an empty or blank title shows the source filename
without `.block`. In the file, titles are stored as `props.title`, so a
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
`.block` filter. The editor checks the selected type again, so `.publication`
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
