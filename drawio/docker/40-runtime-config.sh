#!/bin/sh

set -eu

: "${RT_WEBSOCKET_URL:?RT_WEBSOCKET_URL required}"
: "${FILE_API_URL:?FILE_API_URL required}"
: "${KW3_FRONTEND_ORIGIN:?KW3_FRONTEND_ORIGIN required}"

{
    jq -nr \
        --arg websocketUrl "$RT_WEBSOCKET_URL" \
        --arg fileApiUrl "$FILE_API_URL" \
        --arg frontendOrigin "$KW3_FRONTEND_ORIGIN" \
        '
        "window.RT_WEBSOCKET_URL = \($websocketUrl | tojson);",
        "window.FILE_API_URL = \($fileApiUrl | tojson);",
        "window.KW3_FRONTEND_ORIGIN = \($frontendOrigin | tojson);"
        '

    printf '\n'

    cat /opt/kw3/config/PreConfig.js

} > /usr/share/nginx/html/js/PreConfig.js