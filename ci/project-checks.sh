#!/usr/bin/env bash
set -euo pipefail

mode=${1:-validate}
reports=${2:?Pass a directory for npm audit reports}
mkdir -p "$reports"
reports=$(cd "$reports" && pwd)

mount_path() {
    if command -v cygpath >/dev/null; then cygpath -am "$1"; else printf '%s\n' "$1"; fi
}

python=python3
"$python" -c '' 2>/dev/null || python=python
"$python" ci/security_report.py policy

export MSYS2_ARG_CONV_EXCL='*'
failed=0
projects=()
for lock in */package-lock.json; do
    project=${lock%/package-lock.json}
    projects+=("$project")
    rm -f "$reports/$project.audit.json" "$reports/$project.audit-meta.json"
    echo "Checking $project ($mode)"
    if ! docker run --rm --platform linux/amd64 \
        -v "$(mount_path "$PWD/$project"):/source:ro" -v "$(mount_path "$reports"):/reports" \
        -v "$(mount_path "$PWD/diagram-export/src"):/diagram-export-src:ro" \
        -v "$(mount_path "$PWD/kw3-branding"):/kw3-branding:ro" \
        -e "KW3_CHECK_MODE=$mode" -e "KW3_CHECK_PROJECT=$project" node:26-alpine sh -eu -c '
            mkdir /work
            tar -C /source --exclude=node_modules --exclude=dist --exclude=.env --exclude=".env.*" -cf - . |
                tar -xf - -C /work
            cd /work
            report="/reports/$KW3_CHECK_PROJECT.audit.json"
            status=0
            npm_version=$(npm --version)
            scanned_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
            # The host validates the report and applies ci/security-policy.json to the findings.
            audit_status=0
            npm audit --include=dev --json --audit-level=low > "$report" || audit_status=$?
            node --input-type=commonjs -e "
                const [project, version, scannedAt, auditExitCode] = process.argv.slice(1);
                console.log(JSON.stringify({ project, scanner: \"npm audit\", version, scannedAt,
                    auditExitCode: Number(auditExitCode) }));
            " "$KW3_CHECK_PROJECT" "$npm_version" "$scanned_at" "$audit_status" \
                > "/reports/$KW3_CHECK_PROJECT.audit-meta.json"
            if [ "$KW3_CHECK_MODE" = validate ]; then
                case "$KW3_CHECK_PROJECT" in
                    frontend|diagram-adapter)
                        mkdir -p public/branding
                        cp /kw3-branding/* public/branding/
                        ;;
                esac
                npm ci || exit 1
                npm run lint --if-present || status=1
                npm run typecheck --if-present || status=1
                npm run build --if-present || status=1
                case "$KW3_CHECK_PROJECT" in
                    diagram-backend)
                        # Reuse the locked backend linter for the exporter.
                        node_modules/.bin/oxlint --config .oxlintrc.json /diagram-export-src || status=1
                        ;;
                    block-editor|frontend|source-editor)
                        node node_modules/typescript/bin/tsc --project tsconfig.test.json || status=1
                        ;;
                esac
                case "$KW3_CHECK_PROJECT" in
                    block-editor|frontend|source-editor)
                        node --test test/*.test.ts || status=1
                        ;;
                    block-editor-backend)
                        OIDC_ISSUER=http://127.0.0.1:1/realms/test OIDC_AUDIENCE=kw3-test \
                        OIDC_JWKS_URL=http://127.0.0.1:1/jwks FILE_API_URL=http://127.0.0.1:1 \
                        node --test test/*.test.ts || status=1
                        node test/reproduce-undo.mjs || status=1
                        ;;
                    file-api)
                        node --test test/*.test.mjs || status=1
                        ;;
                esac
            fi
            exit "$status"
        '; then
        failed=1
    fi
done
# Missing or invalid audit reports block; findings block only if the policy says so.
"$python" ci/security_report.py npm "$(mount_path "$reports")" "${projects[@]}" || failed=1
exit "$failed"
