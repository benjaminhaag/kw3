# Diagram Editor asset review record

The family records in `asset-policy.json` identify the existing dispositions and
their review status. Pending families require asset-specific maintainer decisions.

## implicit-asset-license

**Status: PENDING.** The pinned upstream README describes source code under
Apache-2.0 and points to separate terms for icon sets and stencil libraries.
Those terms and the template license are preserved in `upstream/`. The asset
restriction concerns use as software assets in, distribution for use with, or
incorporation into Atlassian products or products distributed through the
Atlassian marketplace or plugin ecosystem without explicit written permission.
The restriction exempts end-user diagram output. The redistribution conditions
for the individual library families remain open.

## vendor-symbol-risk

**Status: PENDING.** Evidence for Cisco, Cisco 2019, Cisco SAFE, Cisco rack
fronts, Active Directory, OpenStack, Apple `ios7/misc` and Microsoft
`mscae/intune` remains incomplete. The last two sets are dependencies of
Bootstrap and Infographic respectively. The OpenStack evidence traces 9 of 18
icons to openstack/heat-dashboard. See [the recorded sources](web-sources.md)
for the remaining provenance and redistribution questions.

## vendor-default-exclusion

The existing exclusions cover the WP12.3 vendor default removal list, Web Icons
and Web Logos, vendor rack fronts other than Cisco, upstream branding,
storage-service logos and unused integrations. The withdrawn templates include
templates that depend on excluded libraries, embed images of undocumented
origin, or load remote fonts or icons.

## bundled-library-risk

**Status: PENDING.** The exact patched source, bindings and build materials for
draw.io's libavoid bundle have not been established. The exact upstream variant
and license of draw.io's PlantUML bundle have not been established. The Eclipse
Layout Kernel bundle also awaits the exact source and build materials that
correspond to the shipped JavaScript.

## Other recorded decisions

- The persisted File API type id is `diagram`. The `.drawio` extension and file
  format are unchanged.
- Existing filtering preserves document styles. Shapes from excluded libraries
  render as plain rectangles, and missing images render as placeholders.
