# kw3 Diagram Editor: third-party notices

The kw3 Diagram Editor is based on the draw.io source code and is independently
maintained by the Knowledge Workspace 3 (kw3) project. It is not affiliated with
or endorsed by the draw.io project, its trademark owners, or any vendor named
below.

## First-party code

Original kw3 code is licensed under AGPL-3.0-only (`AGPL-3.0.txt`). The
independently licensed components and assets below retain their original terms.
Their license texts are in `third-party/` and beside the covered files.

The [kw3 release page](https://github.com/benjaminhaag/kw3/releases) provides
the exact-revision kw3 source archive and third-party source access instructions
for each public release. Match the release to the version and revision in the
image metadata.

The public beta distribution is provided **without warranty**, to the extent
permitted by the applicable licenses and law.

## draw.io application and libraries

<!-- notice:drawio -->
**draw.io** v32.7.4 (revision `f411a11f4f6b8994d869bdbc45f4d4d9e2284f34`),
Copyright JGraph Ltd, draw.io Ltd and draw.io AG. Licensed under the Apache
License 2.0 (`../upstream-notices/LICENSE`). The upstream README is in
`../upstream-notices/README.md`.

kw3 changes the upstream files listed in the kw3 source repository under
`diagram-editor/patches/`. Those patches cover cursor timing and independent
branding. Before the build, kw3 also removes or neutralises excluded content as
recorded in `diagram-editor/licensing/asset-policy.json`.

<!-- notice:drawio-libraries -->
**draw.io shape and stencil libraries.** The libraries and their derivatives are
subject to the original terms in `../img/LICENSE`, `../shapes/LICENSE` and
`../stencils/LICENSE`. Those terms restrict use as software assets in,
distribution for use with, and incorporation into Atlassian products or products
distributed through the Atlassian marketplace or plugin ecosystem without
explicit written permission. End-user diagram output is exempt.

<!-- notice:drawio-templates -->
**draw.io diagram templates**, Copyright JGraph Ltd and draw.io AG, licensed
under Creative Commons Attribution 4.0 International (`../templates/LICENSE`,
https://creativecommons.org/licenses/by/4.0/). kw3 distributes a filtered
selection of the templates without modifying them, and the template catalog
(`templates/index.xml`) is reduced to that selection.

## Diagram symbols of third parties

<!-- notice:kubernetes -->
**Kubernetes icons**, Copyright The Kubernetes Authors, licensed under CC BY 4.0
(alternatively Apache-2.0); source https://github.com/kubernetes/community/tree/main/icons.
The draw.io stencils are adaptations of these icons. Kubernetes is a registered
trademark of The Linux Foundation.

<!-- notice:bootstrap -->
**Bootstrap mockup shapes** depict components of Bootstrap, which is MIT
licensed by The Bootstrap Authors (https://github.com/twbs/bootstrap). The
Bootstrap name and logo belong to their respective owners.

<!-- notice:cisco -->
**Cisco, Cisco 2019, Cisco SAFE and Cisco rack symbols** depict Cisco network
topology icons and products. Cisco and related marks are trademarks of Cisco
Systems, Inc. Cisco publishes these icons for use without alteration; no
endorsement by Cisco is implied.

<!-- notice:microsoft -->
**Active Directory and Intune symbols** depict Microsoft product icons, including
Windows logos. Microsoft, Windows, Active Directory and Intune are trademarks of
the Microsoft group of companies; no endorsement is implied.

<!-- notice:apple -->
**iOS 7 interface stencils** include outlines of iPhone and iPad devices.
iPhone and iPad are trademarks of Apple Inc.; no endorsement is implied.

<!-- notice:openstack -->
**OpenStack resource symbols** depict OpenStack Heat resource types. Some
correspond to icons of the Apache-2.0 licensed openstack/heat-dashboard project.
OpenStack is a trademark of the OpenInfra Foundation; no endorsement is implied.

## Bundled software

<!-- notice:pako -->
**pako** 2.2.0, Copyright (C) 2014-2017 Vitaly Puzrin and Andrei Tuputcyn. MIT and
Zlib licenses (`third-party/pako.txt`).

<!-- notice:crypto-js -->
**crypto-js** 4.2.0, Copyright (c) 2009-2013 Jeff Mott and (c) 2013-2016 Evan
Vosberg. MIT license (`third-party/crypto-js.txt`).

<!-- notice:jquery -->
**jQuery** 3.6.0, Copyright OpenJS Foundation and other contributors. MIT license
(`third-party/jquery.txt`).

<!-- notice:jszip -->
**JSZip** 3.10.1, Copyright Stuart Knightley, David Duponchel, Franz Buchinger and
António Afonso. JSZip is dual licensed; kw3 distributes it under the MIT option
(`third-party/jszip.txt`).

<!-- notice:perfect-freehand -->
**perfect-freehand** 1.2.3, Copyright (c) 2021 Stephen Ruiz Ltd. MIT license
(`third-party/perfect-freehand.txt`).

<!-- notice:roughjs -->
**Rough.js** 4.6.6, Copyright (c) 2019 Preet Shihn. MIT license
(`third-party/roughjs.txt`).

<!-- notice:spin -->
**spin.js** 2.0.0, Copyright (c) 2011-2018 Felix Gnass. MIT license (`third-party/spin.txt`).

<!-- notice:dompurify -->
**DOMPurify** 3.4.18, Copyright Cure53 and other contributors. DOMPurify is dual
licensed under MPL-2.0 and Apache-2.0; kw3 distributes it under Apache-2.0
(`third-party/dompurify.txt`).

<!-- notice:simple-peer -->
**simple-peer** 9.10.0, Copyright (c) Feross Aboukhadijeh. MIT license
(`third-party/simple-peer.txt`).

<!-- notice:mermaid -->
**Mermaid**, Copyright (c) 2014 - 2026 Knut Sveidqvist, as bundled by draw.io.
MIT license (`third-party/mermaid.txt`).

<!-- notice:elk -->
**Eclipse Layout Kernel (elkjs)**, Copyright Kiel University and contributors, as
bundled by draw.io in `js/elk/drawio-elk.min.js`. Eclipse Public License 2.0
(`third-party/EPL-2.0.txt`). The exact corresponding source and build materials
for this bundle are pending verification.

<!-- notice:bridge -->
**Bridge.NET** 15.6.0 runtime, Copyright (c) 2008-2016 Object.NET, Inc. Apache
License 2.0 (`third-party/bridge.txt`).

<!-- notice:orgchart-layout -->
**OrgChart.Layout**, Copyright (c) 2017 Roman Polunin. MIT license
(`third-party/orgchart-layout.txt`); source https://github.com/romanpolunin/OrgChart.

<!-- notice:mathjax -->
**MathJax** 4.1.3, Copyright The MathJax Consortium. Apache License 2.0
(`third-party/mathjax.txt`).

<!-- notice:workbox -->
**Workbox**, Copyright 2018 Google LLC. MIT license (`third-party/workbox.txt`).

<!-- notice:architects-daughter -->
**Architects Daughter** font, Copyright (c) 2010 Kimberly Geswein. SIL Open Font
License 1.1 (`third-party/architects-daughter.txt`).

<!-- notice:libavoid -->
**libavoid** (Adaptagrams), Copyright Monash University and contributors, as
compiled by draw.io into `js/libavoid-js/libavoid.min.js`. GNU Lesser General
Public License 2.1 (`../js/libavoid-js/LICENSE`). The original libavoid project
is at https://github.com/mjwybrow/adaptagrams. The exact patched source, binding
and build materials for draw.io's bundle are pending verification.

<!-- notice:plantuml -->
**PlantUML** bundle (`js/plantuml/drawio-plantuml.min.js`), as bundled by draw.io.
The bundle carries no license notice, and its license has not been determined. See
https://plantuml.com/ for the licenses PlantUML is published under.
