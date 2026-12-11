#!/bin/sh

set -eu

: "${HOST_ORIGINS:?HOST_ORIGINS required}"
: "${FILE_API_URL:?FILE_API_URL required}"

CONFIG=$(jq -n \
    --argjson hostOrigins "$HOST_ORIGINS" \
    --arg fileApiUrl "$FILE_API_URL" \
    '{
        HOST_ORIGINS: $hostOrigins,
        FILE_API_URL: $fileApiUrl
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