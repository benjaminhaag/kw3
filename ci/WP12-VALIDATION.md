# WP12 validation results

These are historical results from before the release inventory correction.
The [current inventory](README.md#production-inventory-and-docker-hub)
consists of ten release images. Proxy and Keycloak are local development fixtures.
WP12.2 replaced the zero-finding rule described here with the
[internal beta reporting policy](README.md#internal-beta-security-reporting-policy).

The local validation used Docker Desktop with isolated development and
production Compose stacks and a separate Buildx builder. The test release version was `1.0.0` on the
working tree. Its manifest, OCI archives and SBOMs are local validation
artifacts. They are unsuitable as deployment references.

## Code and workflow checks

- The ten npm projects passed their project checks. npm audits reported zero
  findings, including development dependencies. The checks ran 119 Node
  tests, the standalone BE-05 reproduction and the configured lint,
  TypeScript and build steps. The exporter was linted using the existing
  backend's locked Oxlint.
- actionlint validated all four workflow definitions. Eight Python tests
  passed in Linux, including lightweight and annotated tags against a
  temporary Git repository, SemVer ordering, publication conflicts,
  partial retry and OCI/SBOM validation. `git diff --check` passed.
- All twelve production images built locally. The OCI build resolved and
  recorded Linux/amd64 upstream digests. The production smoke test
  imported the same layer contents and execution configuration, brought up
  all 14 services to readiness and confirmed the proxy health endpoint.
- An isolated development stack passed the File API data-management and
  directory suites, including full and incremental backup and restore, and
  all twelve Chromium regression suites. The authenticated smoke test
  passed Keycloak login, save and retry behavior after HTTP 423, and edits
  synchronized between two clients in both Block Editor and draw.io.
- The health and properties browser fixtures now wait for the startup
  discovery and editor handshake before exercising the existing assertions.
- BE-05 was reproduced before the fix. After the fix the original
  reproduction passed repeatedly. Backend coverage preserved a peer's
  nested edit through undo, redo, serialization without Yjs mutation and
  reopening. Chromium also exercised the nested operation in two
  synchronized editor instances. [Root cause and fix](README.md#collaboration-integrity-regression-be-05)

GitHub Actions execution, external branch rules and Docker Hub publication
remain unverified. Local tests used the Compose and Actions scripts directly.
No release tags, GitHub Releases or published registry images were created.

## Container vulnerability results

Before WP12.1, Trivy 0.69.3 scanned the twelve OCI images and the pinned PostgreSQL runtime
image on 15 December 2026. It reported 1,044 matches, including six critical
matches. A finding is one package/advisory match in an
image. Multiple images can contain the same finding. The zero-finding gate
rejected the candidate and twelve CycloneDX SBOMs were generated.

| Image | Findings | Critical |
| --- | ---: | ---: |
| `zyberbase/kw3-block-editor` | 4 | 0 |
| `zyberbase/kw3-block-editor-backend` | 60 | 0 |
| `drawio` service | 4 | 0 |
| `drawio-adapter` service | 4 | 0 |
| `drawio-backend` service | 28 | 0 |
| `drawio-export` service | 681 | 4 |
| `zyberbase/kw3-explorer` | 4 | 0 |
| `zyberbase/kw3-file-api` | 94 | 1 |
| `zyberbase/kw3-frontend` | 4 | 0 |
| Keycloak development fixture | 68 | 0 |
| Proxy development fixture | 4 | 0 |
| `zyberbase/kw3-source-editor` | 4 | 0 |
| `postgres:18-alpine` (both database services) | 85 | 1 |

The Alpine web images share findings in BusyBox, ssl_client and zlib.
The Node images also contain vulnerable tooling from the base image or
installed binaries, despite a clean audit of the kw3 npm lockfiles.
Trivy flagged CVE-2025-68121 in the Go standard library embedded in the
File API's esbuild binary and PostgreSQL's gosu binary. The exporter has
four critical findings in Debian packages, including GLib, SQLite,
libxml2 and zlib. Trivy did not report a fixed version for those critical
findings on the current exporter base. Keycloak reports include the base
OS, JVM and Java packages.

The Debian variant `postgres:18` was evaluated as a candidate and returned
542 findings. For the shared Alpine and Node findings, evaluate updated
upstream digests or remove demonstrably build-only tooling through a
reviewed runtime build change. For PostgreSQL, a base variant change must
be evaluated against existing volumes and locale behavior. For the
exporter, a different supported Chromium base needs export and browser
regressions. A Keycloak base update needs realm, login and upgrade testing.
Those are separate remediation decisions. The current images and
zero-finding rule remain in force.

## Publication state

Publication requires the security gate to pass and the draw.io trademark and
redistribution review to be resolved. The policy blocks the entire public
release. See the [approved branding and distribution conditions](LICENSING.md#approved-branding-and-repository-names).
