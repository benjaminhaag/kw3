# Licensing and corresponding source

The original Knowledge Workspace 3 code is licensed under GNU Affero General
Public License v3.0 only, SPDX `AGPL-3.0-only`. The [root license](../LICENSE)
contains the official [GNU license text](https://www.gnu.org/licenses/agpl-3.0.txt).
The ISC declarations in the manifests and root lockfile entries for the original
kw3 npm packages were updated together. Third-party lockfile entries and their
licenses retain their own terms.

OCI images identify the project repository, version, revision and build
timestamp. The OCI license expression identifies the original kw3 software
and applicable principal bundled upstream components. Third-party package and
base-image licenses remain applicable. The release manifest and SBOMs record
the corresponding build inputs. The GitHub Release will link the exact Git
commit, including source, patches, lockfiles, Dockerfiles and workflow build
instructions. The publication job checks repository visibility and stages the
verified source assets on the GitHub release draft before writing image tags.
AGPL section 13 requires a modified application that supports remote interaction
to give its remote users a prominent offer to obtain the corresponding source
from a network server at no charge. The existing Workspace information links
to the project's source at the revision reported by the running frontend.
Development builds without a revision display a general project link. Operators
of modified builds must ensure the link resolves to the actual corresponding
source and is accessible to their users, including build scripts and patches.
The project link alone does not provide the source for an untracked local build
or a fork. The release manifest identifies the matched sources for the full
stack and complements the running application's link. [AGPL sections 1, 6 and 13](../LICENSE)

## Inventory and notices

| Component | Findings and distribution obligations |
| --- | --- |
| BlockNote | The installed core, React, shadcn and server-util packages declare MPL-2.0. The lockfiles do not include BlockNote XL packages. Keep MPL notices and provide access to the exact MPL source. The exact versions under `@blocknote/*` identify the packages to review for corresponding source. The browser build emits bundled dependency notices, and the backend retains npm license files. [BlockNote licensing](https://github.com/TypeCellOS/BlockNote#license) · [Mozilla MPL FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) |
| Yjs | The pinned Yjs package retains its MIT notice. The first-party BE-05 install script records the exact change applied to Yjs 13.6.33. Distribute that script with the corresponding kw3 source. [Yjs license](https://github.com/yjs/yjs/blob/main/LICENSE) |
| draw.io | The editor source at v32.7.4 is Apache-2.0. kw3 compiles it from the pinned source revision and applies cursor-timing, independent-branding and public beta feature-removal patches. A fail-closed asset gate filters the bundled libraries, templates and vendor graphics before the build. See [Diagram Editor asset compliance](#diagram-editor-asset-compliance). The Apache license does not grant use of the draw.io marks. [Pinned license](https://github.com/jgraph/drawio/blob/v32.7.4/LICENSE) · [Pinned README](https://github.com/jgraph/drawio/blob/v32.7.4/README.md) · [Trademark guidelines](https://www.drawio.com/trust/trademarks/) |
| Development Keycloak and proxy | The local Keycloak fixture retains the upstream Apache-2.0 distribution and notices alongside the kw3 realm and build configuration. The local proxy uses Nginx. These fixtures have separate CI scan records. [Pinned Keycloak license](https://github.com/keycloak/keycloak/blob/26.8.2/LICENSE.txt) |
| Fonts and icons | Geist is OFL-1.1 and ships with its npm license. The BlockNote Inter font identifies version 3.019 at upstream revision `0a5106e0b`; the matching OFL notice ships in the block-editor web root. The apps also use npm icon packages including Lucide and React Icons. Retain the package and icon-set attribution in bundled notices. [Geist](https://www.npmjs.com/package/geist) · [Inter notice](https://github.com/rsms/inter/blob/0a5106e0b/LICENSE.txt) · [React Icons licensing](https://github.com/react-icons/react-icons#licence) |
| npm packages and browser builds | Vite emits `THIRD-PARTY-NOTICES.md` for dependencies used in its output. CSS-loaded fonts have their accompanying license files copied explicitly. Node images retain license files in shipped packages. The lockfile inventory also includes Can I Use data under CC-BY-4.0, used by build tooling. [Vite license output](https://vite.dev/config/build-options.html#build-license) · [Can I Use license](https://github.com/browserslist/caniuse-lite/blob/main/LICENSE) |
| Other upstream components | Nginx, Node, Chromium and OS packages remain governed by their individual terms. Debian packages ship their copyright files under `/usr/share/doc`. The [release image license gate](#release-image-license-gate) classifies every declared license and lists the components that carry source obligations. PostgreSQL is referenced separately in Compose and is not distributed by kw3. |

An SBOM does not by itself establish distribution permission or satisfy source
offer requirements. The checks below enforce the reviewed state; they do not
replace a legal review.

## Approved branding and repository names

The maintainer approved the name **kw3 Diagram Editor**, the supplied light and
dark open-book artwork for the editor and workspace, and these Docker Hub
repositories.

| Existing Compose service | Approved public repository |
| --- | --- |
| `diagram-editor` | `docker.io/zyberbase/kw3-diagram-editor` |
| `diagram-backend` | `docker.io/zyberbase/kw3-diagram-backend` |
| `diagram-adapter` | `docker.io/zyberbase/kw3-diagram-adapter` |
| `diagram-export` | `docker.io/zyberbase/kw3-diagram-export` |

The branded editor identifies its draw.io origin and independent maintenance
in its About dialog and distribution notices. The rights holder's guidelines
permit accurate upstream attribution and require a distinct name and logo for
a modified distribution. No separate trademark permission has been confirmed.
The `.drawio` extension identifies the existing document format. The File
API type id is `diagram`. The renamed first-party services use the diagram component
names in the table. The release inventory includes ten first-party images.
Nginx and Keycloak are pinned upstream images used by development and CI.
[Trademark guidelines](https://www.drawio.com/trust/trademarks/)

## Public beta status

Knowledge Workspace 3 is beta software maintained by Benjamin Haag. It is
not production-ready, has known unremediated vulnerabilities (see the
[security baseline](README.md#internal-beta-security-reporting-policy)) and
comes without warranty or liability to the extent permitted by applicable law,
as stated in AGPL-3.0 sections 15 and 16. Third-party components carry their
own disclaimers. Nothing in this repository is legal advice, and the automated
checks do not guarantee legal compliance.

Public distribution requires the maintainer's explicit approval in
`ci/publication-policy.json`. Report vulnerabilities privately as described in
[SECURITY.md](../SECURITY.md).

## Diagram Editor asset compliance

The Diagram Editor is built from the pinned draw.io revision
`f411a11f4f6b8994d869bdbc45f4d4d9e2284f34` (v32.7.4). Everything that ships is
governed by files under [`diagram-editor/licensing/`](../diagram-editor/licensing/):

| File | Role |
| --- | --- |
| `asset-policy.json` | 105 asset families. Each family has a stable id, publisher, license, evidence, conditions, attribution, trademark and modification notes, dependencies, the desired disposition (KEEP, REMOVE, REPLACE, PARTIAL_KEEP), the review status (PENDING, APPROVED, APPROVED_WITH_CONDITIONS, REJECTED), the reason and the compatibility effect. Only APPROVED or APPROVED_WITH_CONDITIONS families with KEEP or PARTIAL_KEEP disposition are distributed; KEEP with PENDING is not. |
| `upstream-inventory.json` | The baseline: 4,804 items with SHA-256 hashes. These cover every upstream file, every stencil family inside `js/stencils.min.js`, and every embedded data-URI image (at least 64 characters) in JavaScript, XML and templates. The `reviewed` field records individual decisions. Group coverage is verified separately. |
| `THIRD-PARTY-NOTICES.md` | Attribution for every kept family, addressed by `<!-- notice:ID -->` markers that the gate requires. The image ships it as `licenses/THIRD-PARTY-NOTICES.md`, with the license texts under `licenses/third-party/`. |
| `evidence/` | Byte-exact copies of the pinned upstream license files, third-party license texts, the pending decision records and the web sources consulted. |
| `assets.py` | The gate and the filter, described below. |

### Build sequence

The Dockerfile runs every step in the builder stage, before anything is
compiled or copied into the runtime image:

1. `assets.py verify-upstream` checks the pristine checkout. It verifies the
   revision, the reviewed inventory and the hash of every license text. It stops before filtering when a family
   with a keep disposition is pending. It also
   checks evidence files, notice markers and dependencies from kept content on
   excluded content. Any new, changed, renamed, removed or unreviewed item blocks
   the build.
2. The kw3 patches are applied one at a time, in file name order.
3. `assets.py filter` makes these changes:
   - deletes excluded files and removes excluded stencil families from
     `js/stencils.min.js`;
   - neutralises excluded sidebar palettes and cuts inline palette code;
   - removes the remote library lists and withdrawn templates from
     `templates/index.xml`;
   - limits `Sidebar.enabledLibraries` to the kept palette ids.
4. Ant compiles the bundles from the filtered source.
5. The web root is assembled with notices, branding and plugins, then
   `assets.py verify-dist` checks every file. It blocks on:
   - excluded paths;
   - excluded content under any name, matched by hash;
   - unknown files, unknown or excluded stencil families, and unknown or
     excluded embedded images inside generated bundles;
   - references to excluded inline palettes;
   - missing notices.
6. The runtime stage copies the verified web root in a single layer. No later
   layer deletes anything.

CI and the release workflow then run `assets.py verify-image` on the exact OCI
archive that would be published. It inspects every layer, including files that
a later layer deletes, and every path outside the web root. It writes JSON and
Markdown reports, and `assets.py validate-report` rejects malformed reports.

### Updating upstream

1. Change `UPSTREAM_DRAWIO_VERSION` and the pinned revision as before.
2. Run `python3 diagram-editor/licensing/assets.py inventory <checkout> --write`.
   It writes the new baseline and prints every addition, change, rename and
   removal. New and changed items are written with `reviewed: false`. The
   command never approves anything.
3. Review the diff. Classify new content in `asset-policy.json`, with evidence,
   and update the license-text hashes if the terms changed.
4. Record a family digest in `family-review.json` only after verifying the
   common provenance, terms and obligations for that exact set. Use
   `family_digest(policy, family, members)` with the inventory entries keyed
   by identity, excluding individual exceptions. A digest is a binding to the
   evidence and membership, never an independent grant of rights.

## Release image license gate

`ci/licenses.py check` reads each release archive's CycloneDX SBOM, verifies
Alpine and Debian package provenance against their installed databases, and reads bundle
notices from the browser images. The Diagram Editor check also identifies
bundled JavaScript by the pinned draw.io revision and the shipped bytes.
Standard open-source components can qualify without an individual approval.
For each exact observation the check reads the installed Alpine license field,
the Debian package copyright file and SBOM declarations, or the npm package
manifest and matching license text. The release report records these inputs
in `distributionEvidence`. An automatic decision does not change an inventory
status or attest a personal review. New standard packages can qualify on
their own current evidence. Every build still needs exact versions and origins.

Official Debian, Alpine, Node.js, NGINX and Chromium distribution records
and upstream license files are accepted evidence. Keep applicable copyright
and license texts in the images and release source. The [distribution
notices](distribution-notices/README.md) document the upstream grants,
including the MIT license shipped with @npmcli/redact 4.0.0. Its ISC
registry declaration remains visible.

Missing individual decisions, stale internal references and nonstandard
scanner labels are informational in `license-summary.json`. They confer no
rights. Check concrete conflicts against the applicable distribution terms.
Explicit redistribution restrictions, missing required notices and unavailable
required sources block licensing. Technical integrity checks, the Diagram
Editor allowlist and exclusions, and publication authorization remain separate
mandatory controls.

Run `python3 ci/licenses.py inventory --images DIR --write` to record exact
observations as PENDING. The inventory stores the version, origin and the
declared expressions independently from the reviewed expressions. For an
approval, record the effective `licenses`, an explicit `obligations` list
and `evidence` entries with `path` and `sha256`. Evidence paths in the checked-in
inventory are relative to the repository root and must document the specific component's license
and redistribution conditions. Treat the legacy entries as a historical list
for review. A new version, distribution revision or different declared terms
requires fresh verification.

A review group shares one status, declared expression, effective license
expressions, evidence and obligations. Set `group` on each corresponding
inventory entry and explicitly list its `image` and `identity` in the
group's `members`. Use a group only when that evidence and those conditions
apply to every listed exact component. Where group members require different
source packages, map `image:identity` to the corresponding source record in
the group's `source` field.

## Corresponding source

For each third-party source obligation, use the exact source reference
or resolve a unique compatible entry in `ci/source-packages.json` using
the collector’s name, version, revision and material checks. Missing internal
references alone do not block release. An unmatched source lock entry needs
reconciliation. It does not prove that upstream source is unavailable.
The collector still requires the actual archives and checksums. First-party npm packages with
matching manifests in the image and release checkout use the kw3 source archive.
Each third-party source package records its `kind`,
`name`, `version`, `revision` and every required material with its `name`,
`role`, direct HTTPS `url` and SHA-256 `sha256`. The component evidence
must establish correspondence and completeness, including patches and scripts
needed to build the shipped form. Add required additional files using the
`patch` and `build` roles.

| Package kind | What the collector verifies |
| --- | --- |
| `apk` | Binary and source package names, source version, installed aports commit, `APKBUILD` at that commit, and every file listed in its SHA-512 checksums. Include the distribution's patches and build files. |
| `deb` | The installed source package name and full version, including any epoch and distribution revision. The matching `.dsc` supplies the size and SHA-256 of each source file, including distribution patches. |
| `npm` | The exact tarball's `package.json` name and version and the lockfile integrity when available. The review must identify whether the tarball ships the preferred form for modification and include additional source and build files where needed. A Vite bundle can use the same source package if its evidence establishes that it was built from those inputs. |
| `browser` | Checksummed source and build materials. Use the `source-and-build` role for an artifact containing both. Draw.io packages also list the shipped bundle's draw.io `revision` and `sha256` under `bundles`. |
| `reviewed` | Checksummed, reviewed source for another ecosystem. The package record must still match the exact component and version. |

The tag workflow writes the exact Git archive to the source output directory
and collects the approved third-party source materials with
`python3 ci/corresponding_source.py collect --reports DIR --output DIR`.
It verifies individual materials, deduplicates shared source across images,
and splits the archive into assets of at most 1 GiB. Publication recomputes
requirements from the exact image artifacts and rechecks the manifest, archive
parts and material checksums before publishing. Missing packages or materials
block publication. Generic source URLs and package search pages are leads for
evidence review.

The release page contains `kw3-<tag>-source.tar.gz` for the exact kw3 Git
revision, `SOURCE-ACCESS.md`, `source-manifest.json` and any third-party
archive parts. The manifest maps versions, origins and checksums to the
release images. Each tagged OCI image points to that page in
`io.zyberbase.kw3.corresponding-source`. The running workspace also links
to kw3 source at its reported revision.

The release also carries `license-summary.json`, `license-summary.md`,
`corresponding-source.json` and the Diagram Editor OCI inspection report.

## Compatibility with existing exclusions

The existing exclusions cover vendor and logo collections, affected templates,
upstream branding and unused integrations. See the [asset policy](../diagram-editor/licensing/asset-policy.json)
for the exact families and the [review record](../diagram-editor/licensing/evidence/decisions.md)
for their provenance.

Shapes from excluded libraries render as plain rectangles with their labels and
colours. Missing images render as placeholders, including clip-art references
in some Gliffy and Lucidchart imports. Saving preserves the original style
strings. User images and custom libraries continue to work. The filtered
template catalog omits remote libraries.

## Public beta decisions (WP12.3.4)

The maintainer's WP12.3.4 decisions close the pending asset decisions. See
[the asset review record](../diagram-editor/licensing/evidence/decisions.md).

| Decision | Status | Effect |
| --- | --- | --- |
| `implicit-asset-license` | APPROVED_WITH_CONDITIONS | 28 draw.io-authored library families are distributed with the library terms, the upstream license and README beside them. Kubernetes keeps its CC BY 4.0 attribution and Bootstrap its MIT attribution. |
| `vendor-symbol-risk` | REJECTED | Cisco, Cisco 2019, Cisco SAFE, Cisco rack, OpenStack, Active Directory, Apple `ios7/misc` and Microsoft `mscae/intune` are removed. |
| `bundled-library-risk` | REJECTED | The PlantUML converter, libavoid and the Eclipse Layout Kernel bundle are removed. |
| `vendor-default-exclusion` | REJECTED | Unchanged, plus `prebuilt-bundles`: the upstream prebuilt bundles are deleted before Ant regenerates them, so content of excluded libraries embedded in them is never allowed by hash. |

Bootstrap and Infographic are PARTIAL_KEEP: reviewed replacements remove the
three carousel entries and the Ribbon List entry that depended on removed
symbols. The dependency check applies those replacements before it looks for
references to excluded content. Templates that depend on removed symbols are
withdrawn.

### Evidence-based component and asset review

Automated checks may verify identical origins, licensing terms and distribution
obligations across a component or asset family. Each decision must cite evidence
and cover the exact version or revision. The editor verifies the complete family
record, pinned upstream identity, local evidence bytes and inventory membership.
It accepts only approved KEEP or PARTIAL_KEEP content for distribution.
REJECTED REMOVE records authorize exclusion only. An unknown, changed,
unclassified or unauthorized asset blocks verification.

Mark exceptions, ambiguous provenance and conflicting evidence with
`individualReviewRequired: true`. Exclude them from family decisions and
document the individual evidence and disposition before setting `reviewed: true`.
Remove optional assets with unresolved rights from the beta. A group cannot
override an exception or substitute for license texts, notices, attribution,
source availability or other obligations. No personal attestation is implied
by automated verification. Public release authorization remains independent.

## Optional functionality unavailable in the public beta

| Removed | Effect on existing diagrams and use |
| --- | --- |
| Cisco, Cisco 2019, Cisco SAFE and Cisco rack symbols, OpenStack, Apple iOS 7 misc and Microsoft Intune symbols | The libraries are not offered. Existing shapes keep their style strings and render as plain rectangles with their labels and colours. Saving does not change them. |
| Active Directory symbols | Not offered. Existing image references render as broken-image placeholders and are saved unchanged. |
| Bootstrap carousels with controls, indicators or captions; Infographic Ribbon List | Not offered in the palettes. Existing copies keep their content; the iOS 7 chevrons and Intune icons inside them render as plain rectangles. |
| Cisco network templates and the data-flow templates that use iOS 7 UI shapes | Not offered in the template dialog. |
| Upstream rating banner | The rating prompt and its embedded star graphic are omitted. No document data depends on the prompt. |
| PlantUML conversion | Insert > Advanced > PlantUML is removed. Diagrams created from PlantUML keep their shapes and stored PlantUML text; editing that text reports that the converter is unavailable. |
| ELK layouts | The ELK entries in Arrange > Layout and the layout picker are hidden. CSV imports and layout containers that request an ELK-based layout report that the layout is unavailable; stored geometry is unchanged. Mermaid imports use Mermaid's own layout without the ELK relayout. |
| libavoid orthogonal routing | Arrange > Layout > Orthogonal Routing and the auto-routing controls are hidden. Edges keep their stored waypoints and `libavoidRouting` styles. |

No data migration is applied. Documents, stored diagram data and the `.drawio`
format are unchanged, and the removed functionality may be reconsidered after
the public beta.

### Runtime and source checks added in WP12.3.3

The release inventory requires all ten services. It compares OS packages with
the installed database and joins the OCI files and configuration with the
browser registry, font payloads, project lockfiles and draw.io pin. Runtime
records preserve exact identities. For esbuild, verify the installed package,
version, lockfile integrity metadata and executable path against the dependency
graph. Record binary hashes for traceability. Reproducing a binary hash is
not an independent licensing condition.

All nine TypeScript projects pin the JavaScript compiler from the official
[TypeScript 6.0.3 package](https://registry.npmjs.org/typescript/6.0.3)
with SHA-512 lockfile integrity. The registry records source revision
[050880ce](https://github.com/microsoft/TypeScript/tree/050880ce59e30b356b686bd3144efe24f875ebc8).
This replaces the native compiler reporting a modified Go checkout. The
existing typecheck commands and tsconfig coverage remain in place. The
block-editor-backend build removes the optional compiler peer after pruning.

The source lock includes the four BlockNote 0.57.0 npm archives with original
TypeScript sources and license files. Source lock entries cover individual
packages. The complete release still requires the image-bound source manifest,
the matching kw3 archive and successful collection and verification.

The exporter installs only the Chromium headless shell and discards the
Playwright video recorder in the same Docker instruction. Every release layer
is checked before whiteouts. The regression test exercises the SVG API and
browser screenshot and print paths. See diagram-export/browser-tests/render.mjs.

The musl build input named `__stack_chk_fail_local.c` is a specific filename
exception. No other leading underscore or path separator is enabled.
The collector verifies locked public distribution packages against their
origin, revision, recipe where applicable and checksums. It retains them
unmodified without extracting upstream archives. Public test data and unusual
archive members have no independent licensing effect. Keep safe paths and
exact membership checks on the outer release archive. Scan kw3 source,
release metadata, reports and locally supplied materials for credentials
before publication. Never add private build credentials to a release.

### WP12.3.4 evidence locations

The version-specific records in `ci/license-inventory.json` reference the
original npm license texts in `ci/npm-notices/`, revision-specific Alpine
recipes in `ci/apk-evidence/` and applicable Debian copyright records in
`ci/deb-evidence/`. The recipes identify distribution metadata. They do
not replace upstream copyright notices. Preserve the referenced notices
and license texts with the corresponding release. PENDING means no individual decision was recorded. The release check
evaluates current evidence and obligations independently of that label.

The editor's Ant extensions target rebuilds `js/orgchart.min.js` from the
two Bridge files, OrgChart.Layout and the draw.io adapter. This byte-identical
output has a separate family with Apache-2.0 and MIT obligations. The public
beta patch modifies `js/diagramly/Dialogs.js` to remove optional functionality.
The checked-in rating banner removal patch removes the prompt before compilation.
