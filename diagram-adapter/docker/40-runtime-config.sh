#!/bin/sh

set -eu

: "${FILE_API_URL:?FILE_API_URL required}"
: "${DIAGRAM_EDITOR_URL:?DIAGRAM_EDITOR_URL required}"
: "${HOST_ORIGINS:?HOST_ORIGINS required}"

CONFIG=$(jq -n \
    --arg fileApiUrl "$FILE_API_URL" \
    --arg diagramEditorUrl "$DIAGRAM_EDITOR_URL" \
    --argjson hostOrigins "$HOST_ORIGINS" \
    '{
        FILE_API_URL: $fileApiUrl,
        DIAGRAM_EDITOR_URL: $diagramEditorUrl,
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
jq -n --arg diagramEditorUrl "$DIAGRAM_EDITOR_URL" '
    def health_url: sub("^ws"; "http") | sub("[?#].*$"; "") | sub("[^/]*$"; "") + "health/details";
    [{ service: "diagram-editor", healthUrl: ($diagramEditorUrl | health_url) }]
' > /kw3/related-services.json
