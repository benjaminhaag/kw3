#!/bin/sh
# kw3 health details for a static service (README "Service health").
# Written once at container start from the embedded build information and
# the related services declared by 40-runtime-config.sh. Copy of the same
# script in every static kw3 image; keep the copies identical.

set -eu

BUILD_INFO=/kw3/build-info.json
RELATED=/kw3/related-services.json
OUTPUT=/kw3/health-details.json

if [ -f "$BUILD_INFO" ]; then build=$(cat "$BUILD_INFO"); else build='{}'; fi
if [ -f "$RELATED" ]; then related=$(cat "$RELATED"); else related='[]'; fi

jq -n --argjson build "$build" --argjson related "$related" '
    ($build.service // error("build-info.json has no service")) as $service
    | {
        service: $service,
        version: ($build.version // "dev"),
        revision: ($build.revision // null),
        builtAt: ($build.builtAt // null)
    }
    + (if ($build.upstream | type) == "object" then { upstream: $build.upstream } else {} end)
    + {
        checkedAt: null,
        status: "healthy",
        dependencies: {},
        relatedServices: $related
    }' > "$OUTPUT.tmp"
mv "$OUTPUT.tmp" "$OUTPUT"
