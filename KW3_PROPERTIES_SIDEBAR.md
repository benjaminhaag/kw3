# KW3 — Work Package 4: Properties Sidebar

## 1. Objective and scope

Implement a generic right-hand Properties Sidebar exclusively in the central host frontend. Use the existing explicit immutable entry types, Explorer selection protocol, metadata API and declarative file-type registry delivered by work packages 1–3. This is a standalone implementation assignment for Claude Code; do not assume access to earlier conversations.

Do not implement autosave for metadata. Do not introduce left sidebars, search, publishing, new services, a shared UI library, new dependencies or database changes. Do not redesign the Explorer or embedded editors. Minimal protocol integration changes require justification and prior approval if they change public behavior. Preserve all existing content editing, collaboration, authentication and backup behavior.

## 2. Mandatory repository inspection and clarification gate

Inspect the current repository before editing. Locate the host layout, tabs, routing, existing unsaved-content guards, iframe protocol, selection verification state, authentication client, File API client, registry, metadata API, error contracts, styling and test infrastructure. Verify the contracts below against actual code; do not assume historical filenames or interfaces are current.

Ask the user before implementing any affected functionality if requirements are ambiguous, incompatible with existing code, or require architectural decisions. In particular clarify unresolved navigation/selection rollback, dirty drafts across tabs, conflict resolution, registry field semantics, root GET behavior, cross-tab freshness, or any required API/protocol change. Present the relevant code, conflict, options, consequences, recommendation and concrete decision question. Group questions and wait for approval. Independent work may proceed only if it cannot constrain the decision. Routine implementation details may follow existing conventions; report them. Never silently weaken guards, discard drafts or change scope.

Use Docker exclusively for Node/npm/npx, builds and tests. Do not install local Node. Inspect actual compose commands and service names. Do not reset databases or delete volumes. Do not commit.

## 3. Ownership and context

The host owns the sidebar and communicates directly with File API using existing authentication. No metadata editing inside embedded editors. Use existing verified entry context, keyed by UUID, not name or type. Context precedence for the active host tab:

- Explorer with selected file or subdirectory: selected entry.
- Explorer without selection: current directory.
- Editor: actual opened entry.
- Synthetic root (zero UUID): read-only context; no PATCH, no restriction on child operations. Use existing root API semantics; do not invent persisted root metadata.
- No valid context: neutral empty state.

Retain the existing select/open/clearSelection protocol and modifier-key behavior. A temporary load failure retains the previous context as unverified; show this explicitly, preserve drafts and disable writes until reverified. A confirmed missing or inaccessible entry must not remain editable. Never silently discard a dirty draft on context invalidation. Handle rename, move, deletion, refresh and tab changes without confusing entries. A late response from an old context must not populate the active form.

## 4. Layout and appearance

Use existing host styling, components, typography, icons and light/dark theme. Sidebar sits to the right of the active content area; resize the content/iframe rather than overlay it. Default width 280 CSS px, resizable and collapsible, with local persisted width and visibility preferences. Choose practical responsive bounds consistent with existing layout; document them. Provide an accessible keyboard-operable toggle and resize alternative, visible focus, labels and scrollable body. Keep Save/Discard and status accessible with long forms. Avoid horizontal overflow, including long tags, names and UUIDs. Collapsing, resizing and theme changes must not discard drafts or trigger saves. Do not add a left sidebar.

## 5. Generic fields and technical information

Provide optional Title (single-line plain text), Description (multiline plain text) and Tags (free text chips with add/remove). No central tag registry, suggestions service or new length/count limits. Match server normalization: trim tag edges, reject empty tags, deduplicate exact matches, case-sensitive, no Unicode normalization, deterministic UTF-8 byte order. Preserve title/description except whitespace-only values normalize to null. Treat all user values as plain text, never HTML. Show clear field-level validation. Ensure long values remain usable.

Show a separate read-only technical information section: entry name, immutable type (registry label if available), UUID, modified date, and size where available/applicable. Do not invent creation dates or directory sizes. Reuse existing rename functionality if exposed here; do not make name or type part of the metadata PATCH. Do not append or infer filename extensions. Generic title is independent of entry name and bibliographic title. Do not change reference text or citation keys.

## 6. Registry-driven specific fields

Render fields from the actual registry metadataFields definitions, not hardcoded type-specific forms. Support all declared types: string, text, select, number, boolean and date (verify exact discriminator names). Use labels, descriptions, required flags, options and applicable constraints. Number input must preserve invalid intermediate text locally and validate finite Number semantics; zero and false are real values. Dates use calendar YYYY-MM-DD without timezone conversion. Select options use stable values, not labels. Unsupported schema must be surfaced, not silently ignored or overwritten.

Distinguish explicit stored values from effective defaults. Display effective defaults and indicate inherited/default state. Provide an explicit reset-to-default/unset operation where valid. Reset sends null for the specific key; setting an explicit value equal to its default is still a meaningful change. Optional absent fields without defaults remain absent. Required fields without defaults cannot be reset to invalid state. Do not materialize defaults on load or save unrelated fields. Publication layout is the first specific field (article default; article/blog/report/book); do not implement layout rendering or publishing. Directory generic metadata works without specific fields.

## 7. API and draft model

Use existing GET and PATCH /api/files/files/:id/metadata and existing registry endpoint. Expected GET/PATCH response: title, description, tags, metadata (explicit values), effectiveMetadata (resolved values), strong metadata ETag response header. Verify actual contract and use shared types/helpers where appropriate. GET with existing auth and no stale cache. PATCH uses application/json and exact current If-Match. Only send changed generic fields and changed explicit specific keys. Omitted fields unchanged; title/description null clear; tags array replaces all; specific null deletes explicit key. Never send effectiveMetadata or content ETag. Consume successful PATCH response and returned ETag as authoritative baseline without an unnecessary GET. If response lacks required validator, treat as uncertain, not saved.

Maintain authoritative baseline, independent local draft, explicit/default state, metadata ETag, context identity and request status. Compute dirty state from semantic changes including explicitness; reverting to baseline clears dirty state. Do not confuse invalid local input with unchanged data. Prevent stale GET/PATCH responses, duplicate submissions and cross-entry writes using identity/request sequencing and cancellation where appropriate. Aborting a request does not prove a server mutation was cancelled.

## 8. Explicit save and discard

No autosave, debounce-triggered PATCH, blur save, periodic save, unmount save or background save. Save only through explicit Save action or explicit Save choice in navigation confirmation. Save sends all changes atomically in one PATCH. Discard restores the last authoritative baseline locally without PATCH. Both disabled when clean; Save disabled for invalid/unverified/read-only state or in-flight save. Prevent concurrent saves; preferably disable editing during save to avoid losing newer input. Show loading, clean, dirty, saving, saved, validation, lock, conflict and failure states using existing UI conventions. Preserve all draft values on failure. Never claim success until confirmed by server. Do not change editor content dirty state or trigger content writes.

## 9. Conflicts and errors

Handle 412 stale ETag without overwriting remote changes. Preserve draft; offer explicit reload/review of current server state and deliberate reconciliation before another save. Never automatically replace the ETag and replay a stale patch, never use wildcard If-Match. If implementing a merge, clarify policy first; tags and explicit/default states require special care. A simple safe conflict UI is sufficient, provided local input is not lost without confirmation. Handle 423 using existing lock error conventions; preserve draft and allow explicit retry, no automatic save. Handle 400/422 field errors, 401/403 authorization, 404 missing entry, 413 technical size limit, 415/428 contract errors, network and server failures. Reuse existing authentication refresh behavior without bypassing guards. For uncertain PATCH outcomes (lost response), re-fetch and reconcile safely; never assume failure means no mutation. Do not expose raw sensitive errors or tokens.

## 10. Navigation and unsaved changes

Integrate with existing host navigation and unsaved-content protection rather than replacing it. Metadata and content dirty states remain independent; both must be respected when leaving an affected context. For a dirty metadata context, intercept selection changes, directory navigation, opening another entry, tab switches/closures and host route changes as applicable. Offer Save / Discard / Cancel. Save continues the pending action only after confirmed success; Discard continues after explicit discard; Cancel preserves draft and original context. Failed save keeps pending navigation blocked. Do not issue duplicate navigation or dialogs for select followed by open (Shift/Ctrl/Cmd). Preserve existing new-tab semantics; opening another browser tab without leaving the current context must not discard its draft. Ensure Explorer highlight and host context remain consistent if navigation is cancelled; inspect existing protocol and ask before introducing a new contract. Handle rapid clicks and pending saves deterministically. Browser reload/close uses native beforeunload protection where supported; do not promise a custom async Save dialog during unload. Sidebar collapse is not navigation. Never disable existing editor guards to simplify integration.

## 11. Freshness and lifecycle

Refresh metadata on appropriate existing context activation/refresh events without overwriting dirty drafts. After confirmed save update or invalidate existing host descriptor/listing caches through established mechanisms so title and modified date do not remain stale. Preserve publication title fallback already implemented: explicit import title, generic source title, entry name. Do not persist derived titles or dirty publications due to source metadata updates. No new polling service or cross-editor metadata protocol unless approved. Existing metadata revisions, content ETags, restore epochs and backup v3 semantics remain unchanged.

## 12. Tests and acceptance

Add focused unit/integration and real-iframe browser tests using existing infrastructure. Cover:

- Explorer current folder, selection, subdirectory, root, editor, empty and unverified contexts; all entry types and context races.
- Layout resize/collapse, preference persistence, light/dark, keyboard access, long values and responsive overflow.
- All generic and registry field types, null/reset, required/default/explicit-equal-default, false/zero, invalid number/date, tags and normalization.
- No PATCH on load, typing, blur, collapse, discard, clean navigation or timer; exactly one atomic PATCH on Save with correct If-Match and changed fields only.
- Successful baseline update, no-op/reverted draft, failed save, stale ETag, lock, auth, missing entry, lost response, rapid context changes and duplicate submissions.
- Save/Discard/Cancel navigation, failed save blocking navigation, select+open sequencing, cancelled selection consistency, tabs, beforeunload and independent content guards.
- Existing Explorer, picker, editor, publication and collaboration regressions. Metadata changes must not write content or change content validators.

Run affected TypeScript checks, lint, unit tests, browser tests and Docker production builds. Use real authenticated integration tests if credentials are available through existing safe mechanisms; otherwise report explicitly what was not tested. Do not claim mocked tests are real Keycloak integration. Report existing warnings separately. Update relevant documentation for sidebar behavior, explicit saving, conflict handling and tests.

## 13. Final report

Report changed files and architecture, decisions and clarifications, actual commands and results, limitations, untested paths, regressions, and manual acceptance steps. Confirm no autosave, no database/backup changes, no left sidebar/search, no additional dependencies and no commit. If any requirement could not be met, explain why and ask before substituting a workaround.
