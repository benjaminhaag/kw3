# Diagram Editor asset review record

The family records in `asset-policy.json` identify the existing dispositions and
their review status. WP12.3.4 closed the pending decisions for the public beta.

## implicit-asset-license

**Status: APPROVED_WITH_CONDITIONS (WP12.3.4).** The pinned upstream README
states that the source code is licensed under Apache-2.0 and that "the icon
sets, stencil libraries, and diagram templates are provided under" the quoted
library terms. Those terms and the template license are preserved byte-exact in
`upstream/`. The library terms restrict use as software assets in, distribution
for use with, or incorporation into Atlassian products or products distributed
through the Atlassian marketplace or plugin ecosystem without explicit written
permission, and exempt end-user diagram output. kw3 is not such a product.

The approval covers the draw.io-authored library families whose records name
this decision: General, Basic, Arrows, Flowchart, ER, UML 2.5, C4, DFD,
Cabinets, Floorplan, BPMN, SysML, ArchiMate, EIP, Electrical, Fluid Power, P&ID,
Lean Mapping, Network, Rack (General only), Mockup, Infographic, Signs,
Sitemap, Threat Modeling, Emoji, Kubernetes and Bootstrap. Conditions:

- distribute the families unmodified, apart from the recorded removals;
- keep `img/LICENSE`, `shapes/LICENSE`, `stencils/LICENSE`, the upstream
  `LICENSE` and `README.md` beside the assets;
- pass the library terms on in `THIRD-PARTY-NOTICES.md` (`notice:drawio-libraries`);
- Kubernetes: keep the CC BY 4.0 attribution and trademark statement
  (`third-party/kubernetes-icons-README.md`, `web-sources.md`);
- Bootstrap: keep the MIT attribution (`web-sources.md`). The three carousel
  entries that used the removed iOS 7 chevron are removed by reviewed
  replacements in `asset-policy.json`;
- Infographic: the Ribbon List entry that used the removed Intune icon is
  removed by a reviewed replacement.

## vendor-symbol-risk

**Status: REJECTED (WP12.3.4 maintainer decision).** Cisco, Cisco 2019, Cisco
SAFE, Cisco rack fronts, Active Directory, OpenStack, Apple `ios7/misc` and
Microsoft `mscae/intune` are not distributed in the public beta because their
redistribution rights were not established. The evidence that was collected is
kept in [the recorded sources](web-sources.md). The Cisco network templates and
the data-flow templates that use iOS 7 UI shapes are withdrawn with them
(`tpl-withdrawn`).

## vendor-default-exclusion

The existing exclusions cover the WP12.3 vendor default removal list, Web Icons
and Web Logos, vendor rack fronts other than Cisco, upstream branding,
storage-service logos and unused integrations. The withdrawn templates include
templates that depend on excluded libraries, embed images of undocumented
origin, or load remote fonts or icons.

WP12.3.4 adds `prebuilt-bundles`: the upstream prebuilt `app.min.js`,
`integrate.min.js`, `viewer.min.js`, `viewer-static.min.js`, `extensions.min.js`,
`shapes-14-6-5.min.js` and `orgchart.min.js` embed content of excluded
libraries, for example cloud vendor icons from excluded sidebars. Ant
regenerates all seven from the filtered source, so the prebuilt files are
deleted before the build and their embedded images are not allowed by hash.

## bundled-library-risk

**Status: REJECTED (WP12.3.4 maintainer decision).** Removed from the public beta:

| Bundle | Missing evidence |
| --- | --- |
| PlantUML (`js/plantuml/drawio-plantuml.min.js`) | Origin and license of the exact bundle. The PlantUML conversion is removed by the maintainer's decision. |
| libavoid (`js/libavoid-js/libavoid.min.js`) | Complete corresponding LGPL source: the patched Adaptagrams revision, the draw.io embind binding and the Emscripten wasm2js build. None is published by the upstream project. |
| Eclipse Layout Kernel (`js/elk/drawio-elk.min.js`) | The bundle identifies itself as `@drawio/elk 0.1.0+commit.d2d0c30`. That build is not published on npm or in a public jgraph repository, so the exact EPL-2.0 source and build materials cannot be established. |

`patches/0003-public-beta-optional-features.patch` removes ELK and libavoid
from `extensions.min.js`, removes the PlantUML menu entries and removes the
three bundles from the service worker lists. The texts in
`not-distributed/` are kept as review evidence and are not shipped.

## Family review at the pinned revision

The evidence below supports family decisions. No personal item attestations
were recorded. The family hashes bind membership and the cited local evidence.
The earlier review recorded these observations.

- all 4,804 items were re-scanned at the pinned revision and assigned to the
  final families (`assets.py inventory --write`);
- 682 files, 185 embedded images and 84 stencil sets are distributable;
- every distributable raster or SVG file and every distributable embedded image
  (181 unique digests) was rendered in contact sheets and inspected. They are
  generic interface icons, the draw.io-authored library previews and the
  approved CC BY 4.0 template previews. No vendor logo was found;
- the Signs, Network, Network 2, Sitemap and Mockup previews were inspected at
  full size;
- the JavaScript bundles classified as draw.io source were checked for
  third-party license headers. The Visio and Gliffy converters identify as
  JGraph Apache-2.0 code;
- the original contact sheets were unavailable in the recovered workspace.

## Other recorded decisions

- The persisted File API type id is `diagram`. The `.drawio` extension and file
  format are unchanged.
- Existing filtering preserves document styles. Shapes from excluded libraries
  render as plain rectangles, and missing images render as placeholders.
