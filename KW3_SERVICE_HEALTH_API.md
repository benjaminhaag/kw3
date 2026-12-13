# KW3 — Work Package 5
## Configurable File Type Registry, Service Discovery & Health APIs

### 1. Objective

Prepare kw3 for a generic workspace/server overview without coupling the host frontend to specific editors, exporters or their backends. Externalize the file type registry so administrators can register compatible services without rebuilding kw3 core images. Provide consistent health and immutable build information. Do not implement the workspace sidebar in this package.

### 2. Mandatory repository review and clarification procedure

Inspect the current repository before implementation, including the registry (`const definitions`), initialization templates, metadata validation, ETags, backup/restore, runtime configuration, proxy routes, OIDC validation, Dockerfiles, Compose variants, existing health checks and actual service dependencies. Preserve established conventions and existing functionality.

If a requirement is ambiguous, incompatible with existing code, or requires an unapproved architectural decision, stop the affected work and ask for clarification. Describe the requirement, existing implementation, conflict, options, tradeoffs, recommendation and concrete question. Group questions where practical. Independent work may continue only if it does not constrain the pending decision. In particular, ask before changing public contracts beyond this specification, persistence, authentication, collaboration, backup compatibility, deployment architecture, adding dependencies or introducing new services. Do not silently weaken protections, omit requirements or implement workarounds. Document routine implementation decisions. Do not commit.

### 3. Externalize the file type registry

Move the existing declarative definitions out of compiled TypeScript into runtime-loadable JSON. Proposed names: `file-types.default.json` (bundled with the image), `file-types.json` (administrator-provided complete replacement), and `FILE_API_FILE_TYPES_PATH` (optional override path). Adapt names to established conventions if appropriate and document them.

- Without an override, use the bundled definitions. Preserve existing default behavior and type identifiers.
- An explicitly configured override is a complete replacement, not an implicit merge. Support read-only bind mounts. No rebuild required; restart the File API to apply changes. No hot reload or administration UI.
- Validate the entire registry before serving requests. Missing/unreadable explicitly configured files, malformed JSON and invalid definitions must fail startup with actionable diagnostics, never silently fall back.
- Keep definitions declarative: no executable code, arbitrary module loading, shell commands or expressions. Preserve runtime URL configuration; do not bake deployment-specific URLs into images. Inspect existing template and exporter mappings and ask if their representation cannot be safely externalized without changing behavior.
- Preserve the existing `/file-types` API and its semantics; extend only as needed for approved discovery. Keep the File API authoritative. Do not introduce a second central service registry.
- Preserve immutable entry types, reserved types, existing creation templates, editor routing, collaboration requirements, export behavior, metadata validation/defaults and metadata ETag invalidation on schema changes. Do not make protected invariants administratively bypassable.
- Never silently migrate, delete or reinterpret stored entries or metadata when a definition is removed or changed. Inspect existing compatibility behavior and obtain an explicit decision on handling incompatible overrides before implementing that behavior. Preserve backup/restore semantics and format; no format change is authorized.
- Document a complete override example and how to register a compatible editor without recompiling the core. This does not imply arbitrary new backend capabilities can be introduced through JSON alone.

### 4. Build and version information

Use one common kw3 release version across all first-party images, with per-image build provenance. Provide `service` (stable technical identifier), `version`, `revision` (Git commit) and `builtAt` (UTC ISO 8601 timestamp). Build information must be embedded at build time, not overridable through runtime deployment environment variables. Local development may use `dev` and null for unavailable provenance. Do not invent commit hashes or timestamps. Preserve existing upstream product versions where relevant; distinguish them from kw3 release versions. Document build arguments and local development behavior. No CI/CD implementation or image distribution changes in this package.

### 5. Minimal health endpoint

`GET /health` remains unauthenticated and lightweight. HTTP 200 means ready according to the service's local readiness criteria; HTTP 503 means not ready. Target minimal JSON: `{ "status": "healthy" }` or `{ "status": "unhealthy" }`. Preserve compatibility with existing health consumers and Docker checks; identify incompatible existing response contracts before changing them.

Do not include version, topology or detailed diagnostics. No recursive HTTP dependency checks. Necessary local resources such as the File API database and storage may be checked with bounded cost. Optional exporter failures must not make this endpoint fail. Do not silently weaken existing readiness guarantees. If existing readiness checks require remote services, raise the conflict before changing them.

### 6. Detailed health endpoint

`GET /health/details` provides a common JSON contract. Example (illustrative values):

```json
{
  "service": "file-api",
  "version": "0.1.0-alpha",
  "revision": "a1b2c3d",
  "builtAt": "2026-12-13T12:00:00Z",
  "checkedAt": "2026-12-13T14:00:00Z",
  "status": "degraded",
  "dependencies": {
    "database": { "required": true, "status": "healthy" },
    "storage": { "required": true, "status": "healthy" },
    "drawio-export": { "required": false, "status": "unhealthy" }
  },
  "relatedServices": []
}
```

`dependencies` contains observed results from direct checks; `relatedServices` contains declarative references, not observed results. Empty collections are valid. Dependency version information may be included only if actually available through an authorized mechanism; the minimal health endpoint does not expose it. Do not fabricate missing information.

Detailed status: `healthy` = local service and configured relevant dependencies ready; `degraded` = service usable with impaired optional functionality; `unhealthy` = required functionality unavailable; `unknown` = reliable determination not possible. HTTP 200 for healthy/degraded, 503 for unhealthy/unknown at service level. A required dependency that cannot be verified must not produce an overall healthy result. An optional dependency that cannot be verified must not be reported healthy. An intentionally unconfigured optional dependency may be represented as `not-configured` and does not degrade the service. Document the precise aggregation rules. Preserve structured status bodies on 503; consumers must not discard them merely because HTTP status is non-2xx.

For static services, status describes their own serving capability only; related services are not implicitly healthy. A static response cannot claim a fresh server-side dependency check: use null for `checkedAt` where no dynamic check occurred and record the actual observation time on the consumer side. Never use build time as check time.

### 7. Authentication and exposure

- Publicly routed static frontend services (host frontend, Explorer, editor frontends, static draw.io components and reverse proxy where applicable): public `/health` and `/health/details`, limited to safe build/status information and browser-facing discovery references. No new backend solely for authentication or status generation.
- Publicly routed backend services: public minimal `/health`, authenticated `/health/details` using existing OIDC validation and access rules. Preserve issuer/audience checks. No new service accounts or token exchange.
- Internal exporters: both endpoints remain internal; no public proxy routes to them. Their availability is reported by the responsible backend. Internal-only details must not be exposed merely to obtain version information.
- External identity providers and Keycloak: use existing supported OIDC/health interfaces; do not require a custom kw3 contract or expose management endpoints. A discovery-document response is not proof that login works. Respect browser CORS and existing deployment boundaries.
- Verify actual service classification and proxy topology in the repository. Do not expose an internal service just to complete the overview. Ask if a needed observation cannot be obtained safely within the approved architecture.

### 8. Direct dependency checks

Each dynamic backend reports its own direct operational dependencies only. The File API reports database, storage and configured exporters, plus other actual direct dependencies where relevant. Exporters are optional for ordinary file operations. Determine the real dependency graph from code/configuration; do not introduce dependencies solely for reporting.

Use the target's minimal `/health` for service checks. Never recursively fetch `/health/details` server-side. This avoids cycles such as File API and collaboration backend checking each other. Do not forward user tokens for minimal health probes. Database/storage checks must be bounded and non-destructive; do not perform actual exports or launch expensive browser jobs just for a probe. Report what is actually tested, not inferred end-to-end functionality.

Defaults: two-second timeout per check, ten-second internal result cache, parallel independent checks, coalesce concurrent refreshes, no background polling, no automatic retries. Bound overall request time and resource usage, including database and filesystem checks where feasible. Cache failure results as well as successes; preserve the real observation timestamp. HTTP responses use `Cache-Control: no-store`. Validate configured targets and avoid redirect-based exposure or unbounded response processing. No request-supplied probe targets.

### 9. Declarative service discovery

The host must remain editor/plugin agnostic. It may know its existing core infrastructure configuration, but must not contain a hardcoded list of editor types, editor backends or exporters.

Use existing host configuration for File API, Explorer and OIDC; the host's own health endpoint and a declarative proxy entry point where applicable. Use the existing File Type Registry as the entry point for registered editor URLs. Deduplicate editors shared by multiple file types. Determine the precise health URL convention from existing runtime configuration and proxy prefixes; do not assume origin-root paths or hardcode deployment addresses. If an explicit registry health URL is necessary, document and validate it.

Each embeddable service declares its own related browser-reachable services in `/health/details`, for example:

```json
{
  "service": "block-editor",
  "version": "dev",
  "revision": null,
  "builtAt": null,
  "checkedAt": null,
  "status": "healthy",
  "dependencies": {},
  "relatedServices": [
    {
      "service": "block-editor-backend",
      "healthUrl": "/api/block-editor/health/details"
    }
  ]
}
```

The URL above is illustrative, not an approved new proxy path. Static frontends generate/serve declarative JSON using existing build/runtime configuration mechanisms (including development mode). They do not execute backend health probes. Backend details may also declare related services where appropriate. Runtime references must work with configured subpaths and supported external deployments. No new central catalog, no new status service.

`relatedServices` is a discovery edge; `dependencies` is an observed direct dependency result. Do not conflate them. Internally reachable exporters appear through observed dependency results rather than browser-followable URLs. A service may be reported from multiple observation perspectives; do not overwrite contradictory observations or imply that internal reachability equals browser reachability.

### 10. Generic host discovery logic

Implement a reusable, UI-independent discovery/collection layer for work package 6, using existing API/auth/configuration conventions. No sidebar or navigation UI in this package.

- Discover configured core services and registered editors, follow related service references generically, validate responses, retain provenance and deduplicate requests by canonical endpoint. Handle shared editors, cycles, duplicate references and inconsistent service identifiers without infinite traversal.
- Use bounded traversal depth, total endpoints, concurrency, timeouts and response size. Document chosen limits. Prevent stale responses from overwriting newer results. Isolate individual failures; do not fail the whole collection because one service is down.
- Validate URLs and protocols, reject credentials in URLs and unsafe targets. Never send bearer tokens to arbitrary discovered origins. Only use existing explicitly trusted API destinations and existing token handling; a discovery declaration alone cannot authorize token forwarding. Prevent redirect-based token leakage. Public static health requests need no bearer token. Ask before extending the trust model for cross-origin plugins.
- Distinguish network/HTTP errors, invalid or unsupported responses, authentication failures and valid unhealthy responses. Do not treat 401/403 as proof of service outage. If a parent service is unreachable, its known children have unknown status unless independently observed. If its descriptor has never been fetched, undiscovered children cannot be listed; document this limitation of decentralized discovery. Do not add a central fallback catalog.
- No automatic background polling or persistent topology cache required. Provide a callable refresh operation suitable for later UI use. Do not introduce editor-specific conditionals.

### 11. Security and operational constraints

Do not expose secrets, internal network addresses, database connection strings, filesystem paths, raw environment variables or stack traces in public or authenticated health responses. Browser-facing discovery URLs are allowed only as intentional public routing information. Do not add Docker socket access, container privileges, container control, new services or unnecessary dependencies. Preserve existing auth, authorization, write locks, collaboration, backup and restore behavior. Keep production and Docker-based development configurations working. No changes to left/right sidebars, publication numbering, document schemas or publishing/export functionality beyond health reporting.

### 12. Verification and acceptance

Run all applicable commands through Docker; do not assume host Node/npm/npx installations. Add regression tests using existing test infrastructure.

- Default registry equivalence; valid complete override; invalid/missing override fails startup; runtime changes after restart without rebuild; metadata/default/ETag and immutable type regressions. Test a compatible additional editor registration without host changes. Test agreed incompatible-definition policy.
- Minimal and detailed health contracts, HTTP status, no-store, immutable build provenance, public/static versus authenticated/backend access, unauthorized/expired tokens, internal-only exporter exposure.
- Required dependency outage, optional exporter outage (File API remains ready), timeout, unknown/unconfigured state, cache expiry, concurrent probe coalescing, no recursive checks, no actual export, safe recovery. Verify actual database/storage and exporter behavior in Docker where feasible.
- Discovery of shared editor URLs, related backends, cycles, duplicate endpoints, malformed responses, unreachable parent, partial results, 503 bodies, 401/403, URL subpaths, cross-origin and redirect/token safety, traversal bounds and stale response handling.
- Verify production and development proxy routing and runtime configuration, Docker health checks and affected production image builds. Run affected typechecks, lint, unit, integration and existing browser regression suites. Test real File API and real OIDC integration where available; explicitly report if unavailable. Mocked tests are not a substitute for claiming real integration was verified.
- Confirm no UI changes, no new services/dependencies, no database or backup format changes and no commit. Do not delete existing data or unrelated user changes.

### 13. Documentation and handover

Update README and relevant service/configuration documentation with registry override instructions, complete example, validation rules, build arguments, endpoint contracts, authentication/exposure matrix, discovery rules, status semantics, dependency ownership, timeout/cache behavior and known limitations. Document coordinated deployment requirements and any new configuration variables in the established example configuration.

Report changed files, architectural decisions, deviations, blockers, test commands/results, lint warnings, untested scenarios and manual verification steps. Identify any remaining decisions explicitly. Do not claim completion for unverified functionality. Do not commit.

### 14. Subsequent work packages (out of scope)

6. Explorer Workspace Sidebar in the host frontend, consuming generic discovery results; no sidebar in embedded file pickers.
7. Publication Heading Numbering, including imported block headings and import instances; derived, not persisted.
8. Block & Publication Editor Sidebar, implemented inside the editor service and consuming the derived outline/numbering.
