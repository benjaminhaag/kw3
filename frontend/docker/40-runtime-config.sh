#!/bin/sh

set -eu

: "${FILE_API_URL:?FILE_API_URL required}"
: "${EXPLORER_URL:?EXPLORER_URL required}"
: "${OIDC_URL:?OIDC_URL required}"
: "${OIDC_REALM:?OIDC_REALM required}"
: "${OIDC_CLIENT_ID:?OIDC_CLIENT_ID required}"

CONFIG=$(jq -n \
    --arg fileApiUrl "$FILE_API_URL" \
    --arg explorerUrl "$EXPLORER_URL" \
    --arg oidcUrl "$OIDC_URL" \
    --arg oidcRealm "$OIDC_REALM" \
    --arg oidcClientId "$OIDC_CLIENT_ID" \
    --arg accountUrl "${ACCOUNT_URL:-}" \
    --argjson healthTokenUrlPrefixes "${HEALTH_TOKEN_URL_PREFIXES:-[]}" \
    '{
        FILE_API_URL: $fileApiUrl,
        EXPLORER_URL: $explorerUrl,
        OIDC_URL: $oidcUrl,
        OIDC_REALM: $oidcRealm,
        OIDC_CLIENT_ID: $oidcClientId,
        ACCOUNT_URL: $accountUrl,
        HEALTH_TOKEN_URL_PREFIXES: $healthTokenUrlPrefixes
    } | if (
        (.HEALTH_TOKEN_URL_PREFIXES | type) == "array"
        and all(.HEALTH_TOKEN_URL_PREFIXES[]; type == "string" and length > 0)
    ) then . else error("Invalid HEALTH_TOKEN_URL_PREFIXES: expected a JSON array of URL prefixes") end')

printf 'window.KW3_CONFIG = %s;\n' "$CONFIG" \
    > /usr/share/nginx/html/config.js