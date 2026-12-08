#!/bin/sh

set -eu

: "${FILE_API_URL:?FILE_API_URL required}"
: "${EXPLORER_URL:?EXPLORER_URL required}"
: "${HOST_ORIGINS:?HOST_ORIGINS required}"
: "${COLLABORATION_URL:?COLLABORATION_URL required}"

CONFIG=$(jq -n \
    --arg fileApiUrl "$FILE_API_URL" \
    --arg explorerUrl "$EXPLORER_URL" \
    --argjson hostOrigins "$HOST_ORIGINS" \
    --arg collaborationUrl "$COLLABORATION_URL" \
    '{
        FILE_API_URL: $fileApiUrl,
        EXPLORER_URL: $explorerUrl,
        HOST_ORIGINS: $hostOrigins,
        COLLABORATION_URL: $collaborationUrl
    } | if (
        (.HOST_ORIGINS | type) == "array"
        and (.HOST_ORIGINS | length) > 0
        and all(.HOST_ORIGINS[]; type == "string" and length > 0)
    ) then . else error("Invalid HOST_ORIGINS") end')

printf 'window.KW3_CONFIG = %s;\n' "$CONFIG" \
    > /usr/share/nginx/html/config.js