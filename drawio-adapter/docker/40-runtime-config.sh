#!/bin/sh

set -eu

: "${FILE_API_URL:?FILE_API_URL required}"
: "${DRAWIO_URL:?DRAWIO_URL required}"
: "${HOST_ORIGINS:?HOST_ORIGINS required}"

CONFIG=$(jq -n \
    --arg fileApiUrl "$FILE_API_URL" \
    --arg drawioUrl "$DRAWIO_URL" \
    --argjson hostOrigins "$HOST_ORIGINS" \
    '{
        FILE_API_URL: $fileApiUrl,
        DRAWIO_URL: $drawioUrl,
        HOST_ORIGINS: $hostOrigins
    } |
    if (
        (.HOST_ORIGINS | type) == "array"
        and (.HOST_ORIGINS | length) > 0
        and all(.HOST_ORIGINS[]; type == "string" and length > 0)
    )
    then .
    else error("Invalid HOST_ORIGINS")
    end')

printf 'window.KW3_CONFIG = %s;\n' "$CONFIG" \
    > /usr/share/nginx/html/config.js

# Declared related services for /health/details (45-health-details.sh).
jq -n --arg drawioUrl "$DRAWIO_URL" '
    def health_url: sub("^ws"; "http") | sub("[?#].*$"; "") | sub("[^/]*$"; "") + "health/details";
    [{ service: "drawio", healthUrl: ($drawioUrl | health_url) }]
' > /kw3/related-services.json
