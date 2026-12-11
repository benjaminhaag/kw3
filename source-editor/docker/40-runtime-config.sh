#!/bin/sh

set -eu

: "${FILE_API_URL:?FILE_API_URL required}"
: "${HOST_ORIGINS:?HOST_ORIGINS required}"

CONFIG=$(jq -n \
    --arg fileApiUrl "$FILE_API_URL" \
    --argjson hostOrigins "$HOST_ORIGINS" \
    '{
        FILE_API_URL: $fileApiUrl,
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