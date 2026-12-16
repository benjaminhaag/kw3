# Knowledge Workspace 3

[Backup and restore](backup/README.md) · [Metadata API and storage](file-api/METADATA.md) · [File type registry](#file-type-registry) · [Build information](#build-information) · [Service health](#service-health) · [CI and releases](ci/README.md)

This version is built on top of nodejs 26 (current LTS as of Dec 2026)

The original kw3 code is licensed under the GNU Affero General Public License
v3.0 only ([AGPL-3.0-only](LICENSE)). See [third-party licenses and corresponding
source](ci/LICENSING.md) for bundled components and public release requirements.

The workspace and **kw3 Diagram Editor** use the supplied open-book assets
from [kw3-branding](kw3-branding/). The diagram editor opens existing
`.drawio` files and is based on the draw.io source code. Workspace information
provides a source link for the running release. The editor's Help menu
provides upstream attribution and licensing information. [Branding and builds](ci/README.md#branding-and-upstream-updates)

## Start

```sh
docker compose -f docker-compose.base.yml -f docker-compose.full.yml -f docker-compose.dev.yml up -d --build
```

Use a local `.env` based on `env.example`. The development stack includes a
local reverse proxy and Keycloak realm. The ten [release images](ci/README.md#production-inventory-and-docker-hub)
are defined in the base Compose file. Production reverse proxy and identity
provider provisioning are part of WP13.

## Entry types and deployment

The File API uses a single immutable `type` on every entry. The root and folders
use `directory`. The available file types are listed by `GET /api/files/file-types`.
Create an entry with `POST /api/files/files`, for example

```json
{"parentId":"00000000-0000-0000-0000-000000000000","name":"Architecture.v2","type":"block"}
```

Use `block`, `publication`, `cite`, `diagram` or `directory`. The registry selects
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
3. Deploy the collaboration backend, Block Editor, Source Editor, Diagram adapter,
   Explorer and frontend together. Reload open clients before reopening access.
   Earlier clients may append suffixes or select the wrong editor.
4. Replace the backup scripts and make a [new full backup](backup/README.md)
   for each scope before enabling incremental jobs. An older archive cannot
   roll back this upgrade. Restore both offline copies with the old release if needed.

### Upgrade to the `diagram` type id

Diagrams previously used the type id `drawio`. Their names, content, the
`initial.drawio` template and the `.drawio` file format are unchanged.

1. Stop access, finish pending saves, close editor sessions and pause backup
   jobs. Take a consistent offline copy of PostgreSQL and the file storage
   volume together for rollback. Keep the matching old images.
2. If `FILE_API_FILE_TYPES_PATH` names an administrator registry, rename its
   `drawio` key to `diagram` before starting the new File API. Existing
   diagrams are otherwise unavailable as an unregistered type.
3. Start the new File API first. Its Drizzle startup applies
   `0009_diagram_type` transactionally. If a diagram shares its parent and name
   with an existing entry of type `diagram`, the migration reports the UUIDs
   and changes nothing. Resolve them with the old release and retry.
4. Deploy the frontend and the Diagram adapter together with the File API and
   reload open clients. Earlier clients do not recognize the new type id.
5. Make a [new full backup](backup/README.md) for each scope before enabling
   incremental jobs. The migration invalidates the previous backup lineage.
   Full archives from before the upgrade remain restorable: the File API
   maps their `drawio` entries to `diagram`. An older delta archive cannot be
   applied. To roll back, restore both offline copies with the old release.

## File type registry

The File API reads its file types at startup from JSON. The bundled
[`file-api/file-types.default.json`](file-api/file-types.default.json) is used
unless `FILE_API_FILE_TYPES_PATH` names an administrator file, which then
**replaces** it completely (no merging). Mount it read-only, for example

```yaml
file-api:
  environment:
    FILE_API_FILE_TYPES_PATH: /etc/kw3/file-types.json
  volumes:
    - ./file-types.json:/etc/kw3/file-types.json:ro
```

A restart applies a change; no image rebuild is needed. The registry is only
declarative: each key is a type ID (lowercase letters and digits; `directory`
and `file` are reserved) with `label`, `icon` (a lucide icon name), `editor`
(absolute http(s) URL or `null`) and optionally `template`, `metadataFields`,
`collaborative` (boolean) and `export` (`providerUrl`, `formats`,
`defaultFormat`). `unknown` is required and cannot be created, collaborative
or exported. Templates are file names in `file-api/templates` (in the image
`/app/templates`); mount additional templates there. Unknown properties,
invalid URLs, missing templates and invalid field definitions stop the File
API with a message naming the file and the property. There is no fallback.

**Environment placeholders.** `editor` and `export.providerUrl` may contain
`${NAME}` placeholders (letters, digits and `_`), alone or several within a
string. The file is parsed as JSON first, then placeholders in these two
fields are replaced by the variable's value, then everything is validated.
A missing or empty variable stops startup. Values are inserted literally:
no shell expressions, defaults or recursive expansion, and property names are
never substituted. Placeholders elsewhere are rejected. Only resolved URLs
are published by `GET /file-types` (without templates or export providers).

```json
{
    "unknown": { "label": "Unknown", "icon": "file", "editor": null },
    "notes": {
        "template": "initial.cite",
        "label": "Notes",
        "icon": "notebook",
        "editor": "${NOTES_EDITOR_URL}",
        "collaborative": false
    },
    "diagram": {
        "template": "initial.drawio",
        "label": "Diagram",
        "icon": "diagram-flow-horizontal",
        "editor": "https://kw3.example/services/diagram-adapter/",
        "export": { "providerUrl": "${DIAGRAM_EXPORT_URL}", "formats": ["svg"], "defaultFormat": "svg" }
    }
}
```

The bundled file references `DIAGRAM_EDITOR_URL`, `SOURCE_EDITOR_URL`,
`BLOCK_EDITOR_URL` and `DIAGRAM_EXPORT_URL`. An editor registered for a new
type must implement the editor protocol of the existing editors.

**Compatibility is the administrator's responsibility.** The File API does not
compare the registry with stored data. Entries whose type is no longer
registered keep their stored type, content and metadata unchanged and behave
like `unknown` (readable, copyable, backed up, no editor, export or creation).
Registering the type again restores the previous behaviour. Removing or
incompatibly changing a metadata field (key, type or constraints) makes reads
of affected entries fail with HTTP 500 until the definition is restored or the
data is migrated; there is no automatic migration. Restoring a backup requires
every type it contains to be registered. Deploy the same registry to every File
API replica. Run the registry tests with
`docker exec kw3-file-api-1 node --test test/registry.test.mjs test/health.test.mjs`.

## Build information

`VERSION` supplies the version for local builds. Stable Git tags supply the
release version in [GitHub Actions](ci/README.md). Application images
(including the Diagram Editor) embed
`/kw3/build-info.json` with `service`, `version`, `revision` and `builtAt`
from the build arguments `KW3_VERSION`, `KW3_REVISION` (a git commit hash) and
`KW3_BUILT_AT` (UTC, `YYYY-MM-DDTHH:MM:SSZ`). Upstream versions stay separate
(`upstream`, e.g. the Diagram Editor's draw.io source tag). Without arguments the values are
`dev`, `null` and `null`; invalid values fail the build. The runtime
environment cannot override them. Production Dockerfiles use the same build
arguments in their OCI labels. To build production images locally with common
development metadata:

```sh
KW3_VERSION=$(cat VERSION) KW3_REVISION=$(git rev-parse HEAD) \
KW3_BUILT_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ) docker compose -f docker-compose.base.yml build
```

Windows CMD:

```bat
set /p KW3_VERSION=<VERSION
for /f %i in ('git rev-parse HEAD') do set KW3_REVISION=%i
for /f %i in ('powershell -NoProfile -Command "(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')"') do set KW3_BUILT_AT=%i
docker compose -f docker-compose.base.yml build
```

(Use `%%i` inside a `.bat` file.) The base file uses the documented
Docker Hub repositories with `${KW3_IMAGE_TAG:-local}`. The development
overlay adds digest-pinned upstream Nginx and Keycloak with read-only
configuration mounts.

## Service health

Every service answers `GET /health` with `{"status":"healthy"}` (HTTP 200)
or `{"status":"unhealthy"}` (HTTP 503). It is public, uncached and never
contains details. The File API checks the database and the storage directory;
the Diagram exporter checks its browser; the other services report that they
serve requests.

`GET /health/details` describes a service:

```json
{
    "service": "file-api", "version": "0.1.0-alpha", "revision": "4712e16…",
    "builtAt": "2026-12-13T12:00:00Z", "checkedAt": "2026-12-13T12:00:05.120Z",
    "status": "degraded",
    "dependencies": {
        "database": { "required": true, "status": "healthy" },
        "block-editor-backend": { "required": false, "status": "unhealthy" }
    },
    "relatedServices": []
}
```

`status` is `unhealthy` when a required dependency is unhealthy, otherwise
`unknown` when a required dependency could not be verified (2 s timeout),
otherwise `degraded` when an optional one is unhealthy or unknown, otherwise
`healthy`; `not-configured` dependencies are ignored. HTTP 200 means healthy or
degraded, 503 unhealthy or unknown. Results, failures included, are cached
for 10 s; concurrent requests share one check; nothing polls or retries.
Dependency probes call the minimal `/health` of the target without
credentials and without following redirects.

| Service | `/health/details` | Dependencies |
| --- | --- | --- |
| File API | token (existing OIDC) | database, storage, oidc (JWKS); optional block-editor-backend, `export:<types>` per exporter in the registry |
| Collaboration backend | token | oidc, file-api |
| Diagram backend | token | oidc |
| Diagram exporter | internal only (no proxy route) | browser |
| Frontend, Explorer, editors, Diagram Editor | public, static | none |

Static services report `checkedAt: null` and declare `relatedServices` derived
from their runtime configuration: the Block Editor its collaboration backend,
the Diagram adapter the Diagram Editor, and the Diagram Editor its backend. A
`healthUrl` may be relative to the declaring details URL. The reverse proxy
and Keycloak are not part of kw3 and have no health contract;
`/health/details` on the host origin is the frontend's.
Responses contain no addresses, connection strings, paths or errors.

**Discovery in the host.** `refreshServiceHealth()` and
`useServiceHealth()` in `frontend/src/health/serviceHealth.ts` collect the
host, File API and Explorer, the editors from the file type registry and the
OpenID provider's discovery document, then follow `relatedServices` (depth 3,
32 endpoints, 4 at a time, 2 s timeout, 64 KiB, no redirects, no cookies,
duplicates and cycles probed once). Each endpoint reports `details`,
`authentication-required` or `authentication-failed` (with the minimal
`/health` result, so authentication problems are not outages),
`network-error`, `timeout`, `http-error` or `invalid-response`. A refresh
during a run queues one follow-up run. Nothing refreshes automatically;
the [workspace sidebar](#workspace-sidebar) shows the results.

**Token trust.** Discovery sends the user's access token only to health URLs
under the File API or under a prefix in `FRONTEND_HEALTH_TOKEN_URL_PREFIXES`
(runtime config `HEALTH_TOKEN_URL_PREFIXES`), a JSON array of absolute URLs
or paths on the host origin. The default trusts the bundled backends behind
the proxy, `["${PROXY_BLOCK_EDITOR_WS_PATH}/","${PROXY_DIAGRAM_BACKEND_PATH}/"]`.
URLs are normalized first; the origin must match exactly and the path must
lie at or below the prefix on a segment boundary (`/api/files/` does not cover
`/api/filesystem/`). Encoded slashes, credentials and fragments are rejected.
A service cannot make itself trusted: other discovered endpoints are asked
without a token and, on 401/403, reported as `authentication-required` with
their public `/health`. The trust applies only to health requests. List
only endpoints you operate: each receives users' access tokens, which are
also valid for the File API and the other kw3 backends.

Check the endpoints with

```sh
docker exec kw3-file-api-1 node --test test/health.test.mjs
docker exec kw3-frontend-1 node --test
docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/health.mjs
docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/workspace.mjs
```

## Metadata upgrade

Deploy the File API, clients and backup scripts together after a consistent
offline backup of PostgreSQL and the file volume. Drizzle migration
`0006_entry_metadata` preserves the existing entries, timestamps, journal
revisions and blobs. It initializes empty metadata and replaces the backup
lineage. Create a **new v4 full backup per scope** before resuming incremental
jobs. See [the upgrade instructions](backup/README.md).

Every JSON entry descriptor includes nullable `title`. Use the separate
[metadata endpoints](file-api/METADATA.md) for descriptions, tags and typed
fields. The File API saves configured defaults in the creation transaction.
Every required field needs a valid default. New publications store
`publicationType` as `article`. Changing a default affects future creations only.
Copies and restores preserve stored values, including absent optional fields.
The registry offers Article, Handout, Blog, Wiki, Report and Book by default.
Administrators can replace these choices. Publication Type describes the intended
use only and has no publishing or rendering effects.
Citation keys and internal link text are independent of these attributes.

## Local directory and block authors

Migration `0007_metadata_string_set` adds storage for unordered sets of strings.
Migration `0008_users` adds a local directory owned by the File API. Users become
selectable after their first successfully authenticated File API request from
a configured human client. No external account list is imported.

Compose passes `FILE_API_OIDC_HUMAN_CLIENTS` to the File API as
`OIDC_HUMAN_CLIENTS`. It defaults to `FRONTEND_OIDC_CLIENT_ID` in Compose.
Use a comma-separated list of exact client IDs. An empty list disables
registration and directory access. Standalone deployments must set it explicitly.
Only include clients exclusively used for human sign-in with service accounts
disabled. A verified `azp` identifies a client and cannot prove that the caller
is human. Configure the provider to supply `azp`, `preferred_username` and
`name` in access tokens. Use non-email profile names.

The File API verifies tokens before using claims. The verified issuer and
subject identify one persistent internal UUID. A changed name updates the
profile on the next request without rewriting documents. Missing claims preserve
known values. Logout, external account deletion and account suspension do not
remove directory entries. Directory membership grants no access. Matching names
never merge accounts. There is no background sync or local login.

The optional **Authors** field on blocks uses this registry definition.

```json
{"key":"authors","label":"Authors","type":"stringSet","valueProvider":"users","required":false}
```

Search by display name or username in Properties. Use the arrow keys and Enter
to toggle a result, or click it. Escape closes the list. Remove chips individually
or unset the whole field. Removing the last chip leaves an empty set. Save and
Discard apply to the entire draft. Unknown references remain visible until
removed. A failed lookup can be retried without losing the selection.
The current user is never added automatically. Publications do not aggregate authors.
Other registered types may use the same provider. Omitting it keeps free-text input.

See [directory API](file-api/METADATA.md#user-directory) and
[archive privacy and restore](backup/README.md#format-4). Use a new format 4
full backup for every scope before resuming incremental backups.

## Workspace search

On the main Explorer page, search by name, title or description, or open
Filters to select types, tags and registry fields. Search covers persisted
metadata only. Choose the entire workspace (default), descendants of the
starting directory or just its children. A scope alone leaves browsing active.
Clear all returns to the starting directory. See the [search contract and
navigation guide](file-api/SEARCH.md) for filter rules, pagination, history,
iframe messages and database plans.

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
change or a new browsing iframe session starts with no selection. In search,
the host restores a still-visible selection after iframe initialization. Refresh, reorder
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
  include `newTab: true` for files. Pickers emit both in order on modified
  activation. For a new tab the main Explorer sends only open so that the host
  can retain an unsaved selection in the original tab.
- `listingStatus` carries `directoryId` and `status` (loading, ready or error).
  The up button sends `directoryChanged` with `previousDirectoryId` and
  `directoryId`. The host commits navigation and sends `navigate` back.
- Read-only pickers navigate on folder open. They validate a file on select
  and ignore file open and tab preferences. After rejection the host sends
  `{ action: 'clearSelection', directoryId, id }` to reset only the matching
  selection. The same row can then be selected again.
- `{ action: 'setSelection', directoryId, entry }` sets the selection of the
  current directory to `{ id, type }` or clears it with null, **silently**: it
  emits no select or open event. The request waits for a successful listing.
  An entry that is not visible there (missing, filtered, other type) clears
  the selection and emits `{ event: 'select', entry: null }`. Requests for
  another directory are ignored. A directory change drops pending requests.

### Browser checks

With the development stack running, pass one script at a time to Chromium.
For example, from the project root on a shell with input redirection

```sh
docker exec -i kw3-diagram-export-1 node --input-type=module < explorer/browser-tests/types.mjs
docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/selection.mjs
docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/properties.mjs
docker exec -i kw3-diagram-export-1 node --input-type=module < block-editor/browser-tests/pickers.mjs
docker exec -i kw3-diagram-export-1 node --input-type=module < block-editor/browser-tests/citation.mjs
docker exec -i kw3-diagram-export-1 node --input-type=module < block-editor/browser-tests/publication.mjs
docker exec -i kw3-diagram-export-1 node --input-type=module < frontend/browser-tests/health.mjs
```

These use real frames and simulated API responses. The frontend test also
simulates authentication. For an authenticated check, use a disposable
development user with `file-api/test/browser-smoke.mjs` and set
`KW3_TEST_BROWSER_PASSWORD` in the test process. Manually check the gestures
above in both themes and verify Back/Forward after entering a folder.

## Properties sidebar

The frontend shows a **Properties** sidebar to the right of the Explorer or
editor. It edits the generic title, description and tags and the typed fields
that the registry declares for the entry type (`metadataFields`), through the
[metadata API](file-api/METADATA.md). Embedded editors never edit metadata.

**Context.** In the Explorer the sidebar follows the selected entry, otherwise
the current folder. In an editor it shows the opened entry. For the workspace
root it shows only the technical information, without fields or Save. While the Explorer listing loads or after a temporary failure
the context is unverified: the draft stays and Save is disabled. A technical
section shows the name, type, UUID, modified date and, for files, the size.

**Layout.** The sidebar is 280 px wide by default. Drag its left edge or focus
the edge and use the arrow keys (Shift for larger steps, Home and End) to resize
it from 220 to 560 px. The hide button collapses it to a narrow
rail with only an expand button, which shows a dot while changes are unsaved.
Width and visibility are stored per browser (`localStorage`). Narrow windows
follow the shared [sidebar layout](#sidebar-layout). Resizing, hiding, overlays and theme
changes keep the draft and never save.

**Fields.** Tags are trimmed, nonempty, case-sensitive, deduplicated and
ordered by UTF-8 bytes, like the server. Whitespace-only titles and
descriptions are stored as null. The sidebar shows stored values. Select options appear once each.
The suffix `(Default)` marks the current creation default. Choosing it or using
Reset puts that value in the draft. Save writes the changes and Discard cancels
them. Required fields must keep a valid value. Optional fields can be cleared
even if they have a default. They stay unset until assigned again.
Numbers keep invalid text locally and must be finite.
Dates are calendar days without time zone. Unsupported field types and unknown
stored keys are listed read-only and never sent.

**Explicit saving.** Nothing is saved automatically: not on typing, blur,
timers, hiding, unmount or navigation. **Save** sends one PATCH with only the
changed fields and the exact metadata ETag in `If-Match`; the response and its
ETag become the new baseline. **Discard** restores the baseline locally.
Editing is disabled while saving, so a second submission cannot start.

**Conflicts and errors.** A stale ETag (412) is never replayed. The sidebar
loads the server state and shows original, local and server values of every
locally changed field. **Keep my changes** applies only those fields (tags as a
whole set) to the server state and its ETag; another explicit Save is needed.
**Use server version** discards the draft. If the server changes while the
draft is dirty (on Explorer refresh, focus or visibility), this is only
indicated. A lock (423) uses the existing retry and then keeps the draft.
Field errors (400/422) are shown at the field. A missing or forbidden entry
keeps a dirty draft read-only with Discard. When a save response is lost, the
sidebar reads the server: an unchanged ETag means "not saved", the expected
state means "saved", anything else opens the conflict review.

**Leaving.** The application has one central leave guard for router
navigation, which runs the metadata guard before the existing editor guard
(prepareLeave/saveAndLeave are unchanged). A selection change in the Explorer
asks as well. Save continues only after a confirmed save, Discard continues and
Cancel restores the previous Explorer selection with `setSelection`. Select
followed by open (Shift) asks once. Ctrl/Cmd-click opens the new tab directly
and keeps the current selection and draft. Opening the selected entry in the
editor keeps its draft. Browser reload and close use the native `beforeunload`
prompt. After a save, the Explorer listing refreshes.

Tests: `docker exec kw3-frontend-1 node --test` (draft model) and the
[properties browser test](frontend/browser-tests/properties.mjs) (see
[browser checks](#browser-checks)). Deploy Explorer and frontend together.

## Workspace sidebar

The main Explorer view (`/files`) shows a **Workspace** sidebar on the left. It
is not shown in editors or in Explorers embedded in pickers. It is visible on
first use and collapses to a rail like the properties sidebar (stored as
`kw3.workspaceSidebar.open` and `kw3.workspaceSidebar.width`, independent of
the properties sidebar).

- **Workspace:** kw3, the host's release from its own health details
  (`Development build` for `dev`), revision, build time, upstream versions and
  the address of this page. Unavailable values say so. If services report
  different releases, a note lists them; a service is never marked unavailable
  for that, and a missing version is not a difference.
- **Services:** every discovered service in discovery order with its status as
  text and colour and its version; expanding a row shows its build, the time
  it reported, why it was found (e.g. `Editor for notes`) and its dependencies.
  Related services appear once, below the first service that declares them.
  Internal services such as the Diagram exporter appear only as dependencies
  of the services that report them. Nothing is hardcoded: a new editor or
  backend appears when the registry or a service declares it.
- **External:** the identity provider, checked through its OpenID discovery
  document.

**Refresh.** The sidebar runs a discovery
([service health](#service-health)) when it is first visible in the session,
and when **Refresh** is pressed. There is no polling. Reopening, resizing,
selecting entries and editing metadata reuse the last result. During a
refresh the previous results stay visible and the footer says which time
they are from; it shows when the last discovery finished.

**What the status means.** *Healthy*, *Degraded*, *Unhealthy* and *Unknown*
are the service's own report. *Available, details restricted* means the
details need a token this page does not send to that service (or rejected
it), but its public health check answered: an authentication problem is not
an outage. *Unreachable*, *No response*, *HTTP …* and *Invalid response*
describe the request. A parent's failure says nothing about the services
below it. A health check does not prove that a feature works end to end, and
a reachable identity provider does not prove that sign-in works.

## Sidebar layout

Both sidebars use one layout. While docked they keep their stored widths and
the content keeps at least 320 px; if space is short both shrink evenly, down
to 220 px. If even that does not fit, both become rails and open as overlays
over the content: one at a time (opening one closes the other), closed with
its hide button, Escape or a click beside it, and limited to the window
width. Focus moves into an overlay and back to its rail. Overlays are
temporary: stored widths and visibility are not changed, and the docked
layout returns when the window is wide enough again. Drafts, the Explorer
selection and editors are unaffected.

Opening a collapsed sidebar always opens it. If the docked layout fits with it
collapsed but not with it open (for example at 700 px with the other sidebar
docked), clicking its rail stores it as open and shows it as the overlay; the
other sidebar becomes a rail until the window is wide enough for both.

An editor can take part with a sidebar of its own (see
[Editor sidebars](#editor-sidebars)): the host lays it out with the same
calculation, so the editor view behaves like the Explorer.

### Editor sidebars

An editor in the host's frame may have a left sidebar (the block editor's
[outline](#editor-outline)). The editor owns its content, rendering and stored
preferences; the host owns the layout: it computes the editor's sidebar with
its own sidebars in the shared layout (`frontend/src/layout/sidebarLayout.ts`)
and keeps only one overlay open. Three additive, layout-only messages of the
editor protocol (`frontend/src/components/Editors/protocol.ts`) carry this; no
document data and nothing editor-specific reaches the host:

- `{ event: 'sidebar', sidebar: { side: 'left', open, width } | null }`
  (editor → host): the sidebar and its stored preferences, sent after init and
  whenever they change; `null` when it has none (any more).
- `{ event: 'sidebarOverlay', open }` (editor → host): the user clicked the
  rail (`true`) or closed the overlay (`false`). The host decides: in overlay
  mode, or when opening needs overlays, the sidebar becomes the overlay and the
  host's own overlay closes.
- `{ action: 'sidebarLayout', presentation, mode, width, maxWidth }`
  (host → editor): render as `docked`, `rail` or `overlay` at `width` px,
  resizable up to `maxWidth`; `mode` (`docked` or `overlay`) tells whether
  opening means an overlay. Sent only when it changes.

Flow: the editor sends `ready`, the host `init`; the editor declares its
sidebar and renders its stored preferences until the first `sidebarLayout`.
Resizing changes the editor's preference (coalesced per frame), which it
declares again; the host answers with the new layout. A rail click while
docked stores "open" and asks for the overlay, so the host can show it as one
if it does not fit docked. Responsive layouts never change stored preferences.

The host accepts these messages only from the initialized editor frame and
origin, and only complete ones (`side: 'left'`, boolean `open`, a finite
`width` from 220 to 560 px); the editor accepts layouts only from its host
(origin and parent frame) with a known `presentation` and `mode` and finite
widths up to 560 px. `ready` (a reload) and leaving the editor clear the
declared sidebar, and the editor ignores layouts after it declared none.
Closing never answers, so there are no loops. Focus moves into an overlay;
when the editor closes it, focus returns to its rail; when the host closes it
by opening its own, focus stays in the host's overlay. Editors without a
sidebar (Source Editor, Diagram Editor) send nothing and get nothing. Without a host
(the editor opened directly) the outline is docked or a rail by preference.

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
depth. Each block import (`blockImport`, `props.fileId`) shows one block
document read-only. Its own heading is visible by default. Choose **Hide
heading** or **Show heading** in the import's native block menu to change it
for that instance. The same handle remains available in the left gutter in
both states. The block menu also offers **Open source**. Only visible headings
can collapse their imported content. A headingless import follows the collapse
state of its enclosing section.

Visible titles are edited inline. An import with an empty or blank override
shows the source's generic title when available, otherwise its complete name.
This automatic title uses the muted foreground color. An explicit title uses
the normal heading color and is retained when the heading is hidden. The file
stores the inline title as `props.title` and stores `props.showHeading: false`
for a hidden heading. An absent value means the heading is visible, including
in existing publications. The file stores the BlockNote IDs and source
references. It never stores imported content, resolved source names, heading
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

Levels follow depth (root = 1). An import at depth N renders source heading
level H at H + N with its own heading, or H + N − 1 with the heading hidden.
Levels above six render as `role="heading"` with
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

### Heading numbering

The publication editor numbers every section, every visible import heading and every
heading inside imported content in document order: `1`, `2`, `2.1`, `2.1.1`.
Sections and imports are numbered by their nesting; children extend their
parent's number and counters restart below each parent. A source heading's
parent is the nearest preceding heading of the same import with a smaller
effective level. When there is no such heading, it is numbered below the
import heading if visible, or in the surrounding hierarchy if hidden. Missing levels are
skipped without zeros or invented headings: a source starting with H2, or
jumping from H1 to H3, can get `2.1.1`, `2.1.1.1`. Depths beyond six are
numbered in full. Paragraphs and other content
are not counted. Collapsed sections and imports are numbered exactly as open
ones. Every import instance is numbered on its own, so repeated imports of one
source get their own numbers.

Source headings are numbered once content is available, including the last
loaded content after a failed refresh. A headingless import consumes no
number of its own. Its top-level source headings share the surrounding
counter with the publication headings that follow. If the source has no
headings or is unavailable, the headingless import consumes no numbers.

Numbers are derived presentation only: they are never stored in the
publication, the sources, metadata, Yjs or collaboration messages, and they
cause no saves, undo steps or transactions. They are shown before the title,
outside the editable text, and are part of the heading's accessible name. The
normal block editor does not number headings. The calculation is
`numberPublication` in `block-editor/src/publication/numbering.ts`; it returns
each heading's key (block ID, or `<import block ID>/<source heading ID>`),
kind, parent, order, rendered level and number for later use by an outline or
publishing. `PublicationNumbering.tsx` recomputes it when the structure or an
imported source changes; titles, selection and collapse do not.

Tests: `docker compose exec -T block-editor node --test`,
`docker compose exec -T block-editor-backend node --test test/*.test.ts`, the
[numbering browser test](block-editor/browser-tests/numbering.mjs) and the
[publication browser test](block-editor/browser-tests/publication.mjs), which
runs like the citation browser test (see [Source Editor](source-editor/README.md)).

## Editor outline

The block and publication editors show a read-only outline on the left of the
document: a navigation aid, not an editing interface. It belongs to the block
editor (`block-editor/src/outline/`); the host knows nothing of the document's
structure, and no headings, numbers or targets cross the iframe boundary. Other
editors, embedded pickers and the host have no outline.

**Content.** Block documents list every heading in document order, also nested
ones, without numbers. A heading's parent is the nearest preceding heading with
a smaller level; missing levels are skipped (H1 then H3 is one step deeper).
Publications list the result of `numberPublication` (see "Heading numbering")
with its numbers, hierarchy, order, levels and keys. It lists sections,
visible import headings and available source headings. For headingless imports,
the source headings appear in the surrounding hierarchy. Repeated source
headings have separate navigation targets per import instance. An unavailable
source contributes only the import's own heading if it is visible. Titles are
read from the current document and sources, so a title edit shows at once
without renumbering. Empty section and source headings show their fallback
in italics. Import rows use the explicit or resolved title when available.
Collapsed content is listed.
An empty document shows "No headings". The outline follows local and remote
edits, undo and redo, moves and source updates through the editor's state and
the existing source subscriptions: it makes no requests, is never stored or
synchronized, and causes no transactions or saves.

**Navigation.** Clicking a row, or Enter/Space on it, scrolls the editor to that
exact heading, in the right import instance for repeated imports. Collapsed
sections, imports and other toggles that hide it are opened first with their
own toggle buttons (local view state, as by hand); the scroll happens once the
heading is rendered. Neither the caret nor the selection changes, nothing is
edited, and the source editor does not open. A newer click, or the row
disappearing, cancels a pending navigation; a target that does not appear
within 3 s (e.g. a source that stays unavailable) is not scrolled to. Near the
end of a document the heading is scrolled as far as the document allows.

**Active row.** The row of the last visible heading whose top is at or above
24 px below the editor's status bar is marked (`aria-current="location"`);
above the first heading, the first visible one. Headings hidden by a collapsed
ancestor are skipped. After a navigation the target stays marked until the
reader scrolls. The outline list scrolls to keep the marked row visible; the
document is never scrolled by the outline updating.

**Layout.** Like the host's sidebars: it spans the editor frame's full height
(the editor's status bar sits in the document column beside it), uses the
host's surface color, the host's Geist font (bundled in the block editor,
`@fontsource-variable/geist`; document content keeps its own fonts) and the host's sizes (in em of the host's 17 px base), a
left-hand rail with "Show outline" when collapsed, "Hide outline" in the header, resizable from 220 to 560 px
(pointer or arrow keys, Shift for larger steps, Home/End), 280 px and open by
default. Rows are indented by depth up to six levels; deeper rows keep that
indentation and show their depth in the number. Long titles are truncated,
the full title is the row's tooltip and accessible name. Arrow keys, Home and
End move between rows; the list has one tab stop. Width and visibility are
local preferences of this browser (`kw3.outline.open`, `kw3.outline.width` in
the editor's origin), shared by both editor modes and independent of the
host's sidebars. Docked, rail or overlay and the effective width are the
host's decision ([Editor sidebars](#editor-sidebars)): in the editor the
outline and the Properties sidebar behave exactly like the Workspace and
Properties sidebars in the Explorer, shrinking together and switching to
overlays at the same widths. As an overlay it is closed with Hide, Escape or a
click beside it, and navigating from it closes it; focus moves into it and back
to the rail.

Tests: `test/outline.test.ts` (model), the
[outline browser test](block-editor/browser-tests/outline.mjs) (both modes,
navigation, active row, preferences, the editor's side of the sidebar contract
against a scripted host, standalone use; a fixture with a synchronized second
editor and a mocked File API) and the
[editor sidebar layout test](frontend/browser-tests/outline-overlay.mjs) (the
real host and Explorer with the outline fixture and a plain editor: the same
layout as the Explorer at every width, opening into overlays, both overlay
directions, reloads, editors without a sidebar, drafts and document changes). Both run like the other
browser tests. They use simulated authentication and local Yjs documents; real
Keycloak and Hocuspocus sessions are not covered.

Limitations: block documents have no collapsible blocks, so only publication
navigation opens collapsed ancestors.
