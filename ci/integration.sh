#!/usr/bin/env bash
set -euo pipefail

export KW3_CI_ID=${1:?Pass a unique Compose project name}
export MSYS2_ARG_CONV_EXCL='*'
compose=(docker compose --env-file env.example -p "$KW3_CI_ID"
    -f docker-compose.base.yml -f docker-compose.full.yml -f docker-compose.dev.yml
    -f ci/integration.compose.yml)

cleanup() {
    local status=$?
    if (( status != 0 )); then
        "${compose[@]}" ps
        "${compose[@]}" logs --tail=80
    fi
    "${compose[@]}" down -v --remove-orphans
    while IFS= read -r image; do
        if [[ $image == kw3/*:"$KW3_CI_ID" ]] && docker image inspect "$image" >/dev/null 2>&1; then
            docker image rm "$image"
        fi
    done < <("${compose[@]}" config --images)
    exit "$status"
}
trap cleanup EXIT

"${compose[@]}" up -d --build --wait --wait-timeout 420

failed=0
check() {
    if ! "$@"; then
        failed=1
    fi
}

# These suites create their own databases and storage in this disposable stack.
check "${compose[@]}" exec -T file-api apk add --no-cache python3
check "${compose[@]}" exec -T file-api node test/data-management.mjs
check "${compose[@]}" exec -T file-api node test/directory.mjs

for suite in */browser-tests/*.mjs; do
    echo "Browser suite: $suite"
    check "${compose[@]}" exec -T -e "KW3_BRANDING_SCREENSHOTS=${KW3_BRANDING_SCREENSHOTS:+1}" \
        diagram-export node --input-type=module < "$suite"
done
if [[ -n ${KW3_BRANDING_SCREENSHOTS:-} ]]; then
    mkdir -p "$KW3_BRANDING_SCREENSHOTS"
    for product in workspace diagram-editor; do
        for theme in light dark; do
            image="kw3-$product-$theme.png"
            check "${compose[@]}" cp "diagram-export:/tmp/$image" "$KW3_BRANDING_SCREENSHOTS/$image"
        done
    done
fi

# The development realm already includes the disposable alice account.
# Replace its password through the administration CLI on the isolated instance.
password=$("${compose[@]}" exec -T diagram-export node -p "require('node:crypto').randomBytes(24).toString('base64url')")
"${compose[@]}" exec -T keycloak /opt/keycloak/bin/kcadm.sh set-password --no-config \
    --server http://localhost:8080 --realm master --user admin --password change-me \
    --target-realm kw3 --username alice --new-password "$password"
check "${compose[@]}" exec -T -e KW3_TEST_BROWSER_PASSWORD="$password" diagram-export \
    node --input-type=module < file-api/test/browser-smoke.mjs
exit "$failed"
