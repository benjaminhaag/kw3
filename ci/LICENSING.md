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
instructions. The publication job requires the repository and release
source to be publicly accessible before writing image tags.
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
| BlockNote | The installed core, React, shadcn and server-util packages declare MPL-2.0. The lockfiles do not include BlockNote XL packages. Keep MPL notices and provide access to the exact MPL source. The published package tarballs and the locked versions under `@blocknote/*` identify the sources. The browser build emits bundled dependency notices, and the backend retains npm license files. [BlockNote licensing](https://github.com/TypeCellOS/BlockNote#license) · [Mozilla MPL FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/) |
| Yjs | The pinned Yjs package retains its MIT notice. The first-party BE-05 install script records the exact change applied to Yjs 13.6.33. Distribute that script with the corresponding kw3 source. [Yjs license](https://github.com/yjs/yjs/blob/main/LICENSE) |
| draw.io | The editor source at v32.7.4 is Apache-2.0. kw3 compiles it from the pinned source revision and applies cursor-timing and independent-branding patches. Ship the upstream LICENSE and README and preserve original source notices, including notices for the icon, stencil, template and shape libraries. Keep the kw3 modification notice and source patch. The libraries have distinct asset terms, and the Apache license does not grant use of the draw.io marks. [Pinned license](https://github.com/jgraph/drawio/blob/v32.7.4/LICENSE) · [Pinned README](https://github.com/jgraph/drawio/blob/v32.7.4/README.md) · [Trademark guidelines](https://www.drawio.com/trust/trademarks/) |
| Development Keycloak and proxy | The local Keycloak fixture retains the upstream Apache-2.0 distribution and notices alongside the kw3 realm and build configuration. The local proxy uses Nginx. These fixtures have separate CI scan records. [Pinned Keycloak license](https://github.com/keycloak/keycloak/blob/26.8.2/LICENSE.txt) |
| Fonts and icons | Geist is OFL-1.1 and ships with its npm license. The BlockNote Inter font identifies version 3.019 at upstream revision `0a5106e0b`; the matching OFL notice ships in the block-editor web root. The apps also use npm icon packages including Lucide and React Icons. Retain the package and icon-set attribution in bundled notices. [Geist](https://www.npmjs.com/package/geist) · [Inter notice](https://github.com/rsms/inter/blob/0a5106e0b/LICENSE.txt) · [React Icons licensing](https://github.com/react-icons/react-icons#licence) |
| npm packages and browser builds | Vite emits `THIRD-PARTY-NOTICES.md` for dependencies used in its output. CSS-loaded fonts have their accompanying license files copied explicitly. Node images retain license files in shipped packages. The lockfile inventory also includes Can I Use data under CC-BY-4.0, used by build tooling. [Vite license output](https://vite.dev/config/build-options.html#build-license) · [Can I Use license](https://github.com/browserslist/caniuse-lite/blob/main/LICENSE) |
| Other upstream components | Nginx, Node, Chromium and OS packages remain governed by their individual terms. Preserve the package notices and make applicable corresponding sources accessible when distributing. The exact upstream image digests and per-image SBOMs are release artifacts. PostgreSQL is referenced separately in Compose. |

This inventory identifies distribution obligations and leaves the final review
of per-component notices, bundled third-party diagram assets, the starter SVG
and PNG assets in the source tree, and non-npm upstream components open.
An SBOM does not by itself establish distribution permission or satisfy source
offer requirements.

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

## Pinned upstream asset terms and distribution clearance

The review covers v32.7.4 at
`f411a11f4f6b8994d869bdbc45f4d4d9e2284f34`. The process retains these
notices in the built editor beside the content they cover.

| Source | Finding |
| --- | --- |
| `LICENSE` and source headers | Apache-2.0 applies to the upstream editor source. Preserve copyright and license notices and mark modified files. Retain the upstream README and the kw3 change notice. [Pinned license](https://github.com/jgraph/drawio/blob/v32.7.4/LICENSE) |
| `img/LICENSE`, `stencils/LICENSE`, `shapes/LICENSE` | All three files impose the same Atlassian restriction on libraries and derivatives, and exempt diagram output created by end users. They do not state a broad affirmative redistribution grant in isolation. The upstream README confirms these terms and says third-party asset licenses were reviewed for use in upstream draw.io. Confirm permission and required attribution for redistribution of the exact bundled libraries in kw3, including vendor marks and third-party icon sets. [img](https://github.com/jgraph/drawio/blob/v32.7.4/src/main/webapp/img/LICENSE) ? [stencils](https://github.com/jgraph/drawio/blob/v32.7.4/src/main/webapp/stencils/LICENSE) ? [shapes](https://github.com/jgraph/drawio/blob/v32.7.4/src/main/webapp/shapes/LICENSE) ? [README](https://github.com/jgraph/drawio/blob/v32.7.4/README.md) |
| `templates/LICENSE` | The directory carries CC BY 4.0. Preserve credit, notices, the license reference and supplied attribution details. Identify changes if templates are modified. Verify the origin and license of any third-party content inside templates before distribution. The upstream README groups templates with the diagram assets in its introduction, so confirm the intended scope of those terms. [Pinned template license](https://github.com/jgraph/drawio/blob/v32.7.4/src/main/webapp/templates/LICENSE) ? [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Fonts, providers and libraries | The editor bundles fonts, third-party client libraries, cloud-provider marks and vendor shapes. Keep local notices including `js/libavoid-js/LICENSE`. The final distribution review must confirm the applicable notices and permission for these assets and any remaining upstream marks in functional content. |

The editor OCI label lists the principal SPDX licenses AGPL-3.0-only,
Apache-2.0 and CC-BY-4.0. The separate upstream asset terms are included as
files in the image. Keep corresponding sources available by revision.
Third-party distribution rights require separate clearance. Keep the public release blocked until the
asset and trademark review is cleared, the security policy has been
reassessed for the public beta and the maintainer explicitly authorizes
publication. The internal beta [security reporting policy](README.md#internal-beta-security-reporting-policy)
does not affect this distribution blocker. Functional libraries remain
available under their original terms.
