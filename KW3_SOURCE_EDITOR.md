# kw3 – Source Editor and inline citations

## Objective

Implement native `.cite` files and inline citations in the block editor. Each source is an ordinary file in the existing workspace tree. Preserve the semantic independence of the File API. Follow existing service, UI, authentication and runtime configuration conventions. Inspect the current repository before implementing; reuse existing mechanisms rather than introducing parallel infrastructure.

## 1. Source file format

Register `.cite` as a native editable file type. One file represents one bibliographic source. Its stable identity is the existing file UUID. Its citation display label is the current filename without the final `.cite` extension. Do not persist a separate tag or citation key.

Use versioned JSON with bibliographic fields based on CSL-JSON:

```json
{
  "formatVersion": 1,
  "source": {
    "type": "book",
    "title": "The TeXbook",
    "author": [{"given": "Donald E.", "family": "Knuth"}],
    "issued": {"date-parts": [[1984]]},
    "publisher": "Addison-Wesley"
  }
}
```

The enclosing file UUID is authoritative; do not generate a second source identity. The Source Editor owns parsing and validation. The File API treats the content as opaque bytes. Provide a valid initial JSON template for newly created files.

## 2. Source Editor

Create a new standalone `source-editor` service, following the existing embedded editor integration pattern. It is a stateless frontend; no dedicated backend, database, storage or real-time collaboration service is needed.

Provide a source type dropdown and type-dependent form fields. Support at least the following types (use valid CSL type identifiers):

| Type | Fields |
| --- | --- |
| Journal article (`article-journal`) | Authors, title, journal, publication date, volume, issue, pages, DOI, URL |
| Book (`book`) | Authors, title, publication date, publisher, edition, ISBN, URL |
| Book chapter (`chapter`) | Authors, chapter title, book title, editors, publication date, publisher, pages, DOI, URL |
| Website (`webpage`) | Authors, title, website name, publication date, access date, URL |
| Report (`report`) | Authors, title, institution, publication date, report number, DOI, URL |
| Conference paper (`paper-conference`) | Authors, title, proceedings/conference, publication date, pages, DOI, URL |
| Standard (`standard`) | Organization, title, standard number, publication date, URL |
| Thesis (`thesis`) | Authors, title, university, publication date, thesis type, URL |

Use appropriate CSL fields, e.g. `container-title`, `publisher`, `issued`, `accessed`, `DOI`, `ISBN`, `URL`, `page`, `number`, `genre`. Support multiple authors/editors and organizational authors (literal names), partial dates and optional fields. Do not require DOI or URL for all sources. Preserve valid metadata that is not represented by the current form; do not silently discard populated fields when changing type. Validate malformed or unsupported content without overwriting it. Follow existing UI styling and language conventions.

### Persistence

- Load and save through the existing File API with existing authentication and ETag/If-Match semantics.
- Preserve dirty state until successful persistence; use the existing host navigation/unsaved-changes integration.
- On HTTP 423, retain edits and retry according to existing editor conventions.
- On HTTP 412, stop automatic writes, retain unsaved edits and offer explicit reload/conflict handling. Never silently overwrite concurrent changes or restored content.
- No WebSocket or collaborative editing implementation.

## 3. Inline citations in the Block Editor

Add `/cite` to the existing inline insertion workflow. Open the Explorer in selection mode, analogous to `/image`, filtering selectable files to `.cite`. Keep directories navigable. Cancel must leave the document unchanged. On selection insert an atomic semantic inline citation at the intended insertion position, using the existing BlockNote extension conventions.

Persist only the source file UUID, e.g.:

```json
{"type":"citation","props":{"fileId":"fae8d3f0-8543-590e-9c5b-e550ddfbb377"}}
```

Adapt the exact representation to the current editor schema. Do not persist the filename, display label, URL, bibliographic metadata or formatted citation text. Ensure serialization, deserialization, copy/paste, undo/redo and collaborative synchronization work. Keep the existing hyperlink/reference feature unchanged.

### Rendering and navigation

Render `Knuth1984.cite` as `[Knuth1984]`, with the name inside the brackets clickable. Use the existing internal document navigation mechanism (`kw3-item:<uuid>` or its existing host integration) to open the source in the Source Editor. Do not turn the citation into an ordinary hyperlink in the persisted content model.

Resolve the current filename through existing authenticated File API metadata endpoints. Strip only the final `.cite` suffix. Reuse the existing dynamic resource loading/refresh patterns where applicable, including those used for draw.io images. No source exporter or new export endpoint is required.

- Resolve on document load and citation insertion; refresh on relevant existing resource-change events and/or reactivation of the editor. If no suitable event exists, use a bounded revalidation mechanism for visible documents.
- Deduplicate concurrent metadata requests and share cached results for repeated citations of the same UUID. Avoid per-render requests and unbounded polling. Ensure stale responses cannot overwrite newer results.
- Rename updates the displayed label without changing persisted block content or creating a collaborative edit. Moving a source preserves its identity.
- Deleted, inaccessible or wrong-type targets display a clear unresolved citation placeholder; transient failures display a retryable loading/error state. Never remove the persisted citation automatically.
- Identical filenames in different folders are permitted; UUIDs distinguish the sources.

## 4. Integration and deployment

- File API: register the native file type, template and editor routing using existing conventions. No bibliographic parsing, dependency graph, citation tables or special backup semantics.
- Explorer: create `.cite` files, show a suitable icon/type label, support the selection filter and existing file operations.
- Frontend: integrate the embedded Source Editor with existing navigation, authentication, host messaging and dirty-state handling.
- Proxy: add routing for the new service using existing configurable subpath and runtime configuration conventions.
- Docker: integrate into base/full/dev Compose configurations as appropriate, with healthcheck, dependency declarations, development workflow and production build. Follow existing build-once/deploy-anywhere configuration conventions; no build-time environment-specific URLs or secrets in frontend config. Update image/build lists and `.env.example` where necessary.
- Update relevant repository documentation and architecture/service descriptions.

## 5. Backup and publishing boundaries

`.cite` files are ordinary files and must participate in existing Copy-on-Write, ETags, write locks, change journal, full/incremental backup and restore without special handling. A partial backup includes only sources inside its scope; references to external sources may be unresolved on another instance. Do not expand backup scope automatically.

Future publishing will resolve source UUIDs, read complete bibliographic metadata, assign unique publication citation keys, format citations and generate bibliographies. Do not implement publishing now. The editor display label is not a globally unique publication key.

## 6. Explicitly out of scope

Central or hierarchical citation stores, enforced ancestor visibility, DOI/URL deduplication, source merging, reference integrity constraints, semantic analysis by the File API, automatic source metadata retrieval, BibTeX import/export, Zotero integration, bibliography generation, Source Exporter and source collaboration backend.

## 7. Acceptance criteria and tests

- Create, open, edit, save and reopen each supported source type; verify valid JSON and preservation of optional metadata.
- Verify multiple authors, organizations, partial dates, type changes, invalid JSON and unsupported versions.
- Verify stale ETags, write locks, failed requests, dirty-state navigation and restore conflicts without silent data loss.
- Verify Explorer filter, folder navigation, selection and cancellation.
- Verify inline citation round-trip, insertion position, undo/redo, copy/paste and synchronization between two block editor clients.
- Verify clickable navigation, repeated citations, dynamic rename refresh without block-content mutation, move, deletion, inaccessible targets and transient metadata failures.
- Verify ordinary hyperlinks and images remain unaffected.
- Verify `.cite` files survive full and incremental backup/restore with UUID and content preserved; verify unresolved references outside partial backup scope are handled gracefully.
- Verify development and production builds, runtime configuration, proxy routing and healthchecks. Run relevant existing regression tests.

Report implemented changes, test results, any deviations from this specification and remaining limitations. Do not claim tests passed unless actually executed.
