"""Registry identities used by production builds, scans and publication."""

import hashlib
import json
import re
import subprocess

PLATFORM = "linux/amd64"
NAMESPACE = "docker.io/zyberbase"
VERSION = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")


def version_key(version):
    match = VERSION.fullmatch(version)
    if not match or len(version) > 64:
        raise ValueError(f"Invalid stable version: {version}")
    return tuple(map(int, match.groups()))


def run(*args, capture=False, data=None, env=None, cwd=None):
    return subprocess.run(
        args, check=True, input=data, capture_output=capture, env=env, cwd=cwd,
    ).stdout


def digest(raw):
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def inspect_raw(transport, *, missing=False):
    result = subprocess.run(
        ["skopeo", "inspect", "--raw", transport], capture_output=True,
    )
    if result.returncode:
        error = result.stderr.decode().strip()
        if missing and "manifest unknown" in error.lower():
            return None
        raise RuntimeError(f"Registry lookup failed for {transport}: {error}")
    return result.stdout


def repository(reference):
    name = reference.split("@", 1)[0]
    if ":" in name.rsplit("/", 1)[-1]:
        name = name.rsplit(":", 1)[0]
    if "/" not in name:
        return "docker.io/library/" + name
    host = name.split("/", 1)[0]
    if "." not in host and ":" not in host and host != "localhost":
        return "docker.io/" + name
    return name


def resolve(reference):
    """Return the manifest digest for the selected platform, even for an index."""
    transport = "docker://" + reference
    raw = inspect_raw(transport)
    manifest = json.loads(raw)
    if "manifests" in manifest:
        candidates = [
            item["digest"] for item in manifest["manifests"]
            if item.get("platform", {}).get("os") == "linux"
            and item.get("platform", {}).get("architecture") == "amd64"
        ]
        if len(candidates) != 1 or not DIGEST.fullmatch(candidates[0]):
            raise RuntimeError(f"Expected one {PLATFORM} manifest for {reference}")
        return candidates[0]
    config = json.loads(run("skopeo", "inspect", "--config", transport, capture=True))
    if (config.get("os"), config.get("architecture")) != ("linux", "amd64"):
        raise RuntimeError(f"Image {reference} does not target {PLATFORM}")
    return digest(raw)
