# CI and releases

See [WP12 validation results](WP12-VALIDATION.md) for the local qualification
of these workflows and the release blockers, and the
[WP12.2 validation](WP12.2-VALIDATION.md) for the internal beta
[security reporting policy](#internal-beta-security-reporting-policy).

The **CI** workflow validates every push to `main`, every pull request to
`main`, and manual runs. Require the **CI required** status check on `main`
and require pull requests in your branch protection rule or ruleset. Configure
the check after GitHub has reported it once. Pull request validation uses
read-only repository permissions and disposable services with the sample
configuration.

## Validation inventory

| Project | npm audit | Lint and TypeScript | Existing tests |
| --- | --- | --- | --- |
| block-editor | Yes | Oxlint, Vite project build and test config | All `test/*.test.ts` and browsers `citation`, `numbering`, `outline`, `pickers`, `publication` |
| block-editor-backend | Yes | Oxlint, full TypeScript project and production build | All `test/*.test.ts` plus standalone `reproduce-undo.mjs` |
| diagram-editor | Yes | Oxlint for configuration and plugins, upstream Ant production build with the [asset gate](LICENSING.md#diagram-editor-asset-compliance) (`verify-upstream`, `filter`, `verify-dist`; `verify-image` on the release archive) | Integrated editor and API are exercised through the existing stack |
| diagram-adapter | Yes | Oxlint and Vite project build | Production container readiness |
| diagram-backend | Yes | Oxlint, full TypeScript project and production build | Production container readiness |
| diagram-export | Yes | Oxlint from the locked diagram-backend toolchain, TypeScript through the production build | Provides existing Chromium runner; readiness checks its browser |
| explorer | Yes | Oxlint and Vite project build | `types.mjs` and embedded Explorer browser coverage |
| file-api | Yes | Oxlint, full TypeScript project and production build | All `test/*.test.mjs`, `data-management.mjs`, `directory.mjs`, authenticated `browser-smoke.mjs` |
| frontend | Yes | Oxlint, Vite project build and test config | All `test/*.test.ts` and browsers `health`, `outline-overlay`, `properties`, `selection`, `workspace` |
| source-editor | Yes | Oxlint, Vite project build and test config | All `test/*.test.ts` and browser `source.mjs` |
| backup | Python standard library | Python bytecode compilation | `file-api/test/directory.mjs` invokes both Python CLIs in disposable environments |
| keycloak, proxy | — | Pinned upstream images and separate Trivy reports | Service readiness, Keycloak login and File API authorization in authenticated Chromium smoke |
| CI tooling | — | actionlint with ShellCheck, inventory and Git whitespace checks | `ci/test_release.py`, `ci/test_branding.py`, `ci/test_security.py`, `ci/test_licensing.py` |
| Release licensing | — | `ci/licenses.py check` on the ten release archives, blocking | Reports in `license-reports-*`; see [release image license gate](LICENSING.md#release-image-license-gate) |

File API data-management tests invoke the metadata, search and crash-worker
suites. The test scripts create disposable databases, signed test identities
and filesystem roots. The Chromium suite uses the existing development proxy,
including the route fixtures already used by the browser regressions. For
authenticated smoke, CI assigns a random password to the disposable realm's
`alice` account. Its PostgreSQL instances, volumes and network are scoped to
that run, and the script waits for Compose health checks before starting tests.

## Local checks

Start the existing development stack with your local environment. Examples
for an existing development installation and for an isolated CI stack follow.
The existing service names and development image tags are used in both shells.

| Check | Bash | PowerShell |
| --- | --- | --- |
| Editor unit tests | `docker compose -f docker-compose.base.yml -f docker-compose.full.yml -f docker-compose.dev.yml exec -T block-editor node --test` | Same command |
| Publication browser test | `docker exec -i kw3-diagram-export-1 node --input-type=module < block-editor/browser-tests/publication.mjs` | Set `$OutputEncoding = [System.Text.UTF8Encoding]::new($false)`, then run `Get-Content -Raw -Encoding utf8 block-editor/browser-tests/publication.mjs \| docker exec -i kw3-diagram-export-1 node --input-type=module` |
| npm project checks | `bash ci/project-checks.sh validate /tmp/kw3-npm-reports` | `& 'C:/Program Files/Git/bin/bash.exe' ci/project-checks.sh validate ./kw3-npm-reports` |
| Isolated integration | `bash ci/integration.sh kw3-ci-local` | `& 'C:/Program Files/Git/bin/bash.exe' ci/integration.sh kw3-ci-local` |

Use a unique Compose project name for each concurrent isolated run. Open
logs for each failed job from the Actions run, then download
`dependency-reports-*`, `image-reports-*`, `license-reports-*` or `development-image-reports-*` as applicable. Security reports identify
the scanned project or digest and include package versions, severity and
fixed versions when available. Local runs print the same vulnerability
summary that CI writes to the job summary. CI uses Node 26 images, the repository
lockfiles and the existing npm installation script policy. npm can report
install-script approval warnings for esbuild. The workflows use no blanket
script approvals.

## Production inventory and Docker Hub

The official release inventory consists of exactly ten repositories, all
under `docker.io/zyberbase`. Create the nine marked **Create** as public
repositories. The maintainer already
created `kw3-frontend`. Keep the published repository names fixed. The Compose
tag is configurable through `KW3_IMAGE_TAG`, which defaults to `local`.

| Public repository | Suggested description | Setup |
| --- | --- | --- |
| `zyberbase/kw3-frontend` | Knowledge Workspace 3 web application shell | Exists |
| `zyberbase/kw3-explorer` | File and directory browser for Knowledge Workspace 3 | Create |
| `zyberbase/kw3-file-api` | File storage, access control, metadata, and archive API | Create |
| `zyberbase/kw3-block-editor` | Collaborative block document and publication editor | Create |
| `zyberbase/kw3-block-editor-backend` | Collaboration server for block documents and publications | Create |
| `zyberbase/kw3-source-editor` | Bibliographic source editor for Knowledge Workspace 3 | Create |
| `zyberbase/kw3-diagram-editor` | kw3 Diagram Editor, based on the draw.io source | Create |
| `zyberbase/kw3-diagram-backend` | Diagram collaboration backend for Knowledge Workspace 3 | Create |
| `zyberbase/kw3-diagram-adapter` | Diagram editor adapter for Knowledge Workspace 3 | Create |
| `zyberbase/kw3-diagram-export` | Headless diagram export service for Knowledge Workspace 3 | Create |

`docker-compose.base.yml` defines the release image build inventory and the
separate PostgreSQL runtime dependency. The manifest records PostgreSQL by
digest as an upstream dependency. Backup and restore run as host-based
Python CLIs.

`docker-compose.full.yml` adds upstream Nginx 1.31 Alpine and Keycloak 26.8.2
at pinned digests. Nginx mounts the repository templates read-only and
renders them to its writable configuration directory. Keycloak mounts the
realm seed read-only. The full overlay uses `start --import-realm` with
standard runtime optimization, and the development override uses
`start-dev --import-realm` and the development realm seed. The health
probes, ports and named PostgreSQL volumes use their existing settings.
Release-image smoke tests use those upstream fixtures and load the ten
application images from their OCI archives. WP13 covers production reverse
proxy and identity provider provisioning.

The diagram services use `diagram-editor`, `diagram-adapter`,
`diagram-backend` and `diagram-export`. The proxy routes are
`/services/diagram-editor/`, `/services/diagram-adapter/` and
`/api/diagram-backend/`. For a fresh Keycloak realm, the backend expects
the seeded OIDC audience `kw3-diagram-backend`. Keycloak skips startup
imports for an existing realm. An existing realm with the previous
audience needs a separately coordinated OIDC change before use with the
renamed backend. The `.drawio` file extension and the diagram content keep
their existing format. The File API type id is `diagram`. [Keycloak realm import behavior](https://www.keycloak.org/server/importExport)

Create a protected GitHub environment named `dockerhub-release` with
required reviewers. Add `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` to that
environment as secrets. Use a scoped write token for these repositories.
On GitHub Free, Pro and Team, required reviewers are available only for
public repositories. Leave the repository publication policy closed if
the required protection cannot be configured. [GitHub environment protection](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
Restrict creation, modification and deletion of release tags to trusted
maintainers. Configure [Docker Hub tag immutability](https://docs.docker.com/docker-hub/repos/manage/hub-images/immutable-tags/)
for exact versions with `^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`.
Keep minor, major and `latest` aliases movable. Release jobs serialize registry
writes. If GitHub replaces a pending job in the concurrency group, rerun it
with its validated artifact after the current publisher finishes.

## Branding and upstream updates

`kw3-branding/` is the authoritative asset directory. Each product has an SVG,
ICO and 32, 192 and 512 pixel PNG in both themes. The unsuffixed files are dark
and `-light` files are light. Compose and the OCI builder pass the directory as
a named build context while retaining the service-specific contexts. Dev
Compose mounts the same directory into the Vite public tree.

The workspace uses its saved Light, Dark or System preference. Its static
initial favicon is light until the existing theme provider runs. The adapter
uses the existing host theme, with a light favicon before session
initialization. The embedded editor uses that theme for the splash and
receives live updates over its existing message channel. The standalone
editor uses the upstream theme configuration and uses light when no theme
can be resolved. Tab icons follow the current theme via separate local SVG
and ICO URLs. Browsers and installed applications may cache icons. Install
metadata and Apple touch icons use the light variant.

The independent-branding source patch is applied alongside the cursor patch
to the pinned upstream commit, before Ant compiles the browser bundles. For an
upstream update, review the exact upstream source and asset terms, re-audit the
visible and distributed artwork, refresh both patches as needed and update the
reviewed commit guard only after validation. Run the browser and production
smoke checks. Preserve the upstream notice files and licenses shipped in the
editor. Technical service IDs and URLs are stable.

For local branding screenshots, set `KW3_BRANDING_SCREENSHOTS` to an output
directory before running `ci/integration.sh`. The two relevant browser suites
capture and copy the light and dark screenshots for both products.

## Release preparation and recovery

The publication policy is closed pending upstream asset redistribution
clearance, the security policy reassessment required before the public beta
and explicit maintainer approval. Tag runs can build, test, scan and prepare
artifacts. Under the [internal beta policy](#internal-beta-security-reporting-policy)
vulnerability findings do not stop a tag run or an authorized publication,
but scanner and evidence failures do. The publication job requires a reviewed change
to the checked-in policy and approval in the protected GitHub environment.

Once approved, create and push a stable tag on a commit reachable from
`origin/main`, for example `git tag -a v1.2.3 -m "kw3 1.2.3"` and
`git push origin refs/tags/v1.2.3`. Both tag kinds are supported. The workflow
revalidates the exact tag and commit, then applies the same validation as CI
with version `1.2.3`. It builds linux/amd64 OCI archives, pins the resolved
base image manifests for the build and records them. The draw.io source tag
and peeled Git revision are recorded and the build verifies the checkout.
Smoke tests use the exact image configs and layers imported from the archives.
Trivy scans the OCI archives, then generates CycloneDX SBOMs from them. The
publisher copies those archives with digest preservation. The tagged images
carry an `io.zyberbase.kw3.corresponding-source` label pointing to the release
page. Download the exact kw3 archive and follow `SOURCE-ACCESS.md` there
for third-party source. The workflow verifies the versioned license approvals,
source manifest and source archive parts before publishing.
[Licensing and corresponding source](LICENSING.md)

The publisher checks all exact tags for conflicts before writing any. It
copies missing tags, verifies the complete set from the registry, then moves
aliases. For `1.2.3`, the aliases are `1.2`, `1` and `latest`. Each alias
tracks the greatest complete matching stable version in numeric version order.
The registry can expose a partial set of exact tags during an interrupted
publication. The publisher uploads the verified source and reports to the GitHub draft
before writing image tags. It finalizes the release after verifying the exact
tags and aliases. GitHub latest-release selection uses the same stable
version order.

For a transient publication error, rerun the **failed publication job** of the
same workflow run. It uses the original validated archives, accepts exact
tags that already match, resumes missing writes and finishes any GitHub draft.
Each publication attempt refreshes the npm and Trivy security checks before
using Docker Hub credentials. Their reports are kept as
`publication-reports-*`.
Keep that run's `validated-release-images` artifact for recovery (requested
retention 90 days). If it has expired after a partial release, publication can
resume only with a retained copy of the exact validated archives. A rebuild
with a different digest is a conflict. Preserve the existing tags and resolve
the pending release before making any operator changes in Docker Hub.

The GitHub Release attaches `release-manifest.json` and one
`<repository suffix>.cdx.json` SBOM per image, such as `diagram-editor.cdx.json`.
The manifest, ten SBOMs and release aliases cover the same ten repositories.
Untagged validation runs attach the same evidence under `build-evidence-*`.
The manifest includes the original tag,
Git revision, timestamp, platform, exact registry digests, upstream Docker
and draw.io inputs, runtime image digests, and SBOM filenames and checksums.
Use `repository@sha256:…` from the manifest for an immutable reference.

## Security scans

Daily at 04:21 UTC, the scheduled workflow audits all npm lockfiles on
`main`, scans PostgreSQL and checks the ten release repositories at the
immutable digests in each published stable release manifest. If an older
manifest lists the former local fixture entries, the published scan ignores
those two entries and still requires the complete release inventory.

The separate development security job scans the pinned upstream proxy and
Keycloak images in branch CI and daily on `main`. Its reports appear with
their CycloneDX SBOMs in `development-image-reports-*`. The shared
PostgreSQL image is covered by the runtime dependency scan. Per-digest
report metadata includes the category `first-party-release`,
`third-party-runtime` or `development-infrastructure`. The runtime
dependency SBOM appears with its scan report. The ten first-party SBOMs
appear in the release evidence.

Trivy 0.69.3 is pinned by digest. It downloads the current vulnerability
database per scan job. OS packages, Java artifacts, npm dependencies and
other supported application packages are covered where discoverable. Browser
bundles, assets, statically linked programs and upstream packages are subject
to Trivy's detection and advisory coverage. Every scan includes all
severities, including unknown severity and unfixed findings, without ignore
files or severity filters. npm audits include production and development
dependencies and inspect the JSON result. This reports what the tools could
detect with their current databases. Official tool behavior is documented in
the [Trivy image reference](https://trivy.dev/docs/latest/guide/references/configuration/cli/trivy_image/)
and [Docker OCI exporter reference](https://docs.docker.com/build/exporters/oci-docker/).

### Internal beta security reporting policy

For the internal beta the maintainer has accepted the currently reported
vulnerability findings. `ci/security-policy.json` sets
`vulnerabilityFindings` to `report`. Findings are recorded and summarized
but do not fail CI, the daily security workflow, a release tag run or the
security refresh of an authorized publication. Remediation is deferred to
public beta preparation. **Reassess this policy explicitly before the
public beta.** Setting the value to `block` restores the previous
zero-finding gate in every workflow. The policy file accepts only its four
documented keys, so it cannot carry ignore lists or severity exclusions.

| Outcome | Effect |
| --- | --- |
| Trivy exits 42 with a valid report containing findings, or npm audit exits nonzero with a valid report containing findings | Reported in the job summary, the warning annotation and `security-summary.*`; not blocking |
| Trivy exits with any other code, or the vulnerability database download fails | Blocking |
| A report is missing, unreadable, malformed, has no package results or contradicts the scanner exit code | Blocking |
| npm audit reports an error, for example an unreachable registry | Blocking |
| A required CycloneDX SBOM is missing or invalid, a scan has no targets, or a workflow evidence upload finds no files | Blocking |
| Lint, type checks, builds, unit, integration, browser and smoke tests | Blocking, unchanged |
| Publication | Still requires the checked-in publication approval and the protected `dockerhub-release` environment |

`ci/scan.py` passes `--exit-code 42` to Trivy so findings and scanner errors
have different exit codes. `ci/security_report.py` validates the reports,
counts findings and applies the policy. The scanner and the npm checks use
the same code. Each report directory contains the raw JSON reports,
per-digest `*.scan.json` records with severity and unfixed counts,
`security-summary.json` and `security-summary.md`. The Trivy summary
groups findings by category with critical, high, medium, low, unknown and
unfixed counts, followed by a per-image table. The npm summary lists the
vulnerable packages per project by npm severity and without an available
fix. In GitHub Actions the summaries are appended to the job summary, and
findings raise a warning annotation. Configure GitHub Actions notifications
for failed runs. Review the daily summaries for changes to the baseline.

#### Accepted baseline

Trivy 0.69.3 scanned the ten first-party OCI archives, the pinned
PostgreSQL runtime image and the two development fixtures on 16 December
2026. A finding is one package/advisory match in an image.

| Scope | Images | Findings | Critical | High | Medium | Low | Unknown | Unfixed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| First-party release images | 10 | 887 | 5 | 279 | 338 | 198 | 67 | 602 |
| PostgreSQL runtime dependency | 1 | 66 | 1 | 25 | 31 | 3 | 6 | 0 |
| Development infrastructure (Keycloak, Nginx) | 2 | 72 | 0 | 5 | 34 | 33 | 0 | 62 |
| **Total** | 13 | **1,025** | **6** | 309 | 403 | 234 | 73 | 664 |

npm audit reported no findings in the ten lockfiles. Deferred remediation
areas for public beta preparation:

- Alpine and Nginx packages.
- Node.js runtime tooling and compiled dependencies.
- PostgreSQL and gosu.
- Diagram Exporter operating system and browser dependencies.
- Keycloak dependencies.

The [WP12 analysis](WP12-VALIDATION.md#container-vulnerability-results)
describes the affected packages and remediation options. The policy covers
vulnerability findings only. Unresolved upstream asset redistribution
rights remain an independent publication blocker. See the
[licensing review](LICENSING.md).

GitHub Actions pins are checkout 4.3.1, upload-artifact 4.6.2 and
download-artifact 4.3.0. Workflow lint uses actionlint 1.7.11 by image
digest. Release transport is Skopeo from the Ubuntu 24.04 runner packages.

## Collaboration integrity regression BE-05

A BlockNote Yjs container holds the block content first, followed by its
optional child group. When Undo restores a replaced content element,
Yjs 13.6.33 can replay its old tombstone anchor after a child group that
another session added meanwhile. The resulting inverted order fails
ProseMirror validation. The upstream projection then deletes the rejected
container from the live Yjs document, so serialization can lose both blocks.

The editor and backend apply the same version-checked patch to their pinned
Yjs installation. When replaying a block content element beside one surviving
child group, it inserts the element immediately before that group. The
remote group and its identities stay in place, and the change is propagated
with normal Yjs operations. JSON persistence, schemas, collaboration
protocols and API contracts keep their existing formats. Roll out the editor
and collaboration backend together and reload open editor sessions.

CI checks that the two patch scripts agree. It runs the original
`reproduce-undo.mjs`, a backend test covering two peers, a peer edit between
undo and redo, non-mutating serialization and reopening, and a Chromium
regression exercising the same sequence in synchronized editors.
