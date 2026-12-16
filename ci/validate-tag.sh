#!/usr/bin/env bash
set -euo pipefail

tag=${1:?Expected Git tag}
event_revision=${2:?Expected Git revision}
if [[ ! $event_revision =~ ^[0-9a-f]{40}$ ]]; then
    echo "Invalid event revision" >&2
    exit 1
fi

version=$(python3 - "$tag" <<'PY'
import sys
sys.path.insert(0, "ci")
from registry import version_key

tag = sys.argv[1]
if not tag.startswith("v"):
    raise SystemExit("A stable release tag starts with v")
version_key(tag[1:])
print(tag[1:])
PY
)
git fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main
git fetch --no-tags origin "refs/tags/$tag"
revision=$(git rev-parse --verify "FETCH_HEAD^{commit}")
event_commit=$(git rev-parse --verify "$event_revision^{commit}")
if [[ $revision != "$event_commit" || $revision != "$(git rev-parse HEAD)" ]]; then
    echo "The current Git tag, triggering revision and checked-out commit must match" >&2
    exit 1
fi
git merge-base --is-ancestor "$revision" refs/remotes/origin/main
printf 'version=%s\nrevision=%s\n' "$version" "$revision"
