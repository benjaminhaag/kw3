# Beta acceptance, in-place update and rollback

Use the existing production checkout, Compose project, environment and
production overlays. This procedure updates only the ten application services.
It assumes a healthy existing deployment with digest-addressable images,
unchanged storage mounts and a compatible schema. Stop if these conditions
are unmet. Never use development Compose files, reset a volume, reseed a realm
or run a migration as a workaround.

## Release prerequisites

1. Check the [ten Docker Hub repositories](README.md#production-inventory-and-docker-hub)
   under `zyberbase`. Only exact stable versions should be immutable. Keep
   major, minor and latest aliases movable.
2. Use a public GitHub repository with Actions enabled, protected `main`
   and restricted release tags. Configure required reviewers and environment
   secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` in `dockerhub-release`.
   Give the token write access to the ten repositories. The publication job
   needs GitHub contents write permission. Keep credentials out of the checkout.
3. Require passing technical, licensing and matching source checks. Obtain
   separate explicit authorization before changing `publicReleaseApproved`.
   The workflow requires a stable `vX.Y.Z` tag reachable from origin/main.
   A beta product label does not change this syntax. An untagged validation
   build cannot be promoted. Use the approved tagged workflow and verify
   that the published assets include the manifest, ten SBOMs, license reports,
   kw3 archive, source manifest, instructions and all archive parts.
4. After interrupted publication, rerun the failed publication job with the
   original validated artifact. Do not rebuild over an existing tag. Compare
   digests across all repositories first. Conflicting immutable tags require
   investigation. Missing writes can be retried. The draft must have all
   source assets before registry writes. Verify all aliases after recovery.

## Prepare on the production host

Use Bash with Docker Compose v2+, Python 3 and GitHub CLI. Run from the
accepted release checkout. Set PROJECT to the current production project
and RELEASE_TAG to the authorized published tag. Keep the existing env file
and exactly the same overlays and project directory as the running stack.
The example uses the full overlay. For an external identity provider and
proxy, retain the existing base-only configuration instead. Review changes
to bind-mounted files before switching a checkout.

```bash
set -euo pipefail
: "${PROJECT:?existing Compose project}" "${RELEASE_TAG:?published stable tag}"
export PROJECT RELEASE_TAG
umask 077
state=$(mktemp -d "$HOME/kw3-release.XXXXXXXX")
printf 'Keep this rollback directory %s\n' "$state"
dc=(docker compose --env-file .env -p "$PROJECT" -f docker-compose.base.yml -f docker-compose.full.yml)
apps=(block-editor block-editor-backend diagram-editor diagram-adapter diagram-backend diagram-export explorer file-api frontend source-editor)
"${dc[@]}" config --quiet
"${dc[@]}" ps
gh release download "$RELEASE_TAG" --repo benjaminhaag/kw3 --dir "$state"
PYTHONPATH=ci python3 - "$state" <<'PY'
import json, os, subprocess, sys
from pathlib import Path
from images import inventory, validate_image_inventory
from registry import DIGEST, version_key
from corresponding_source import release_identity, plan, verify
p = Path(sys.argv[1])
load = lambda name: json.loads((p / name).read_bytes())
m = load("release-manifest.json")
version_key(m["version"])
if (m["gitTag"] != os.environ["RELEASE_TAG"] or m["gitTag"] != "v" + m["version"]
        or m["revision"] != subprocess.check_output(["git","rev-parse","HEAD"], text=True).strip()):
    raise SystemExit("Wrong release checkout")
validate_image_inventory(m["images"], inventory()[0])
report = load("license-summary.json")
if report["passed"] is not True or report["findings"] or release_identity(report) != release_identity(m):
    raise SystemExit("Missing or mismatched licensing evidence")
from corresponding_source import record_kw3_archive
doc, files = plan(m, report["correspondingSource"], json.loads(Path("ci/source-packages.json").read_text()))
record_kw3_archive(doc, p / doc["firstParty"]["archive"])
verify(p, doc, files)
services = {}
for image in m["images"]:
    if not DIGEST.fullmatch(image["digest"]):
        raise SystemExit("Invalid digest")
    services[image["service"]] = {"image": image["repository"] + "@" + image["digest"]}
(p / "candidate.json").write_text(json.dumps({"services": services}))
PY
for app in "${apps[@]}"; do
  cid=$("${dc[@]}" ps -q "$app")
  test -n "$cid"
  id=$(docker inspect --format '{{.Image}}' "$cid")
  ref=$(docker image inspect --format '{{index .RepoDigests 0}}' "$id")
  [[ "$ref" =~ @sha256:[a-f0-9]{64}$ ]]
  printf '%s %s\n' "$app" "$ref" >> "$state/previous.txt"
done
awk 'BEGIN {print "services:"} {print "  " $1 ":\n    image: " $2}' "$state/previous.txt" > "$state/rollback.yml"
docker cp "$("${dc[@]}" ps -q file-api):/app/drizzle" "$state/drizzle"
diff -qr "$state/drizzle" file-api/drizzle
"${dc[@]}" -f "$state/rollback.yml" config --quiet
"${dc[@]}" -f "$state/candidate.json" pull "${apps[@]}"
```

The File API startup command runs Drizzle. Require confirmation from the
existing database migration history that all matching migrations have already
been applied. A matching directory alone does not establish this. Stop for
any pending change. Confirm the existing OIDC audience, issuer, proxy routes,
volume identities and client IDs. Save the original Compose configuration
and environment securely. Take a consistent offline snapshot of the existing
databases and file storage during a write freeze before the update. Keep old
images available. Do not proceed if restore has not been tested.

## Authorized deployment

In the same shell and maintenance window, after all checks pass, run

```bash
"${dc[@]}" -f "$state/candidate.json" up -d --no-deps --no-build --pull never --wait --wait-timeout 420 "${apps[@]}"
"${dc[@]}" -f "$state/candidate.json" ps
```

Verify login with an existing user, permissions, opening and saving a disposable
document, a synchronized edit and diagram export. Reopen traffic only after
these checks. Keep the digest override for subsequent Compose operations.

## Rollback

Keep writes frozen. Restore the original checkout and configuration if changed.
Use the same project, env, overlays, apps and saved state directory. Run

```bash
"${dc[@]}" -f "$state/rollback.yml" up -d --no-deps --no-build --pull never --wait --wait-timeout 420 "${apps[@]}"
"${dc[@]}" -f "$state/rollback.yml" ps
```

Repeat the functional checks. This only reverts application images. If data or
schema compatibility is uncertain, keep traffic closed and follow the existing
recovery procedure. Never restore an old snapshot over newer user writes
without a separate recovery decision.

## Local WP12.4 acceptance record

The working-tree build uses revision label `7b28836c2438ce99b65ad2b1c76e4ee873772ba5`
and version `0.1.0-alpha`. It includes uncommitted inputs. The release manifest
has no Git tag. These archives cannot be used as a tagged release.

The ten application images, config references and SBOM hashes matched. The
existing product tests and OCI smoke tests apply to the unchanged image inputs.
The refreshed npm and Trivy checks had no technical failures. Publication,
draft recovery, exact tags and alias handling were tested locally with fixtures.
Live environment protections, credentials and registry writes were not tested.
No production project was running in the local Docker context.

### Local licensing validation

The ten-image check and the independent Diagram Editor archive check passed.
The working-tree source plan covered 313 component observations, including
four first-party observations. All 560 materials across 123 third-party
source packages passed the collector's material checks. Keep the approved
commit, source manifest and actual downloads together in the tagged run.
The tagged build must repeat the checks because its revision and image
digests will differ. Verify that the GitHub draft includes the distribution
notices before releasing the images.
