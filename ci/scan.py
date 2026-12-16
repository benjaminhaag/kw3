"""Trivy scans for locally built images or immutable published releases."""

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import subprocess
import tarfile
from tempfile import TemporaryDirectory

from images import (
    DEVELOPMENT_IMAGES, development_inventory, external_images, inventory,
    sbom_filename, validate_image_inventory, validate_runtime_inventory,
)
from registry import DIGEST, NAMESPACE, PLATFORM, digest, repository, run
from security_report import TRIVY_FINDINGS_EXIT, load_policy, trivy_counts, trivy_findings, trivy_summary, validate_sbom

TRIVY = "docker.io/aquasec/trivy:0.69.3@sha256:7228e304ae0f610a1fad937baa463598cadac0c2ac4027cc68f3a8b997115689"


def extract_layout(archive, directory, identity):
    with tarfile.open(archive, "r") as oci:
        oci.extractall(directory, filter="data")
    (descriptor,) = json.loads((directory / "index.json").read_text(encoding="utf-8"))["manifests"]
    algorithm, expected = identity.split(":", 1)
    if descriptor["digest"] != identity or digest((directory / "blobs" / algorithm / expected).read_bytes()) != identity:
        raise ValueError(f"OCI layout does not match the recorded manifest digest: {archive}")


def published_targets():
    internal, external = inventory()
    releases = run(
        "gh", "api", "--paginate", "repos/{owner}/{repo}/releases?per_page=100",
        "--jq", '.[] | select(.draft == false and .prerelease == false) | .tag_name',
        capture=True,
    ).decode().splitlines()
    targets = []
    for tag in releases:
        manifest = json.loads(run(
            "gh", "release", "download", tag, "--pattern", "release-manifest.json", "--output", "-", capture=True,
        ))
        if manifest["gitTag"] != tag or manifest["platform"] != PLATFORM:
            raise ValueError(f"Unexpected manifest for {tag}")
        # Older manifests may have listed the local fixtures as kw3 products.
        legacy = {(name, f"{NAMESPACE}/kw3-{name}") for name in DEVELOPMENT_IMAGES}
        records = [item for item in manifest["images"] if (item["service"], item["repository"]) not in legacy]
        validate_image_inventory(records, internal)
        if any(item["tag"] != manifest["version"] for item in records):
            raise ValueError(f"Unexpected image tag in {tag}")
        targets.extend(records)
        runtime = manifest["thirdPartyRuntimeImages"]
        validate_runtime_inventory(runtime, external, historical=True)
        targets.extend(runtime)
    return targets + external_images()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--images", type=Path)
    source.add_argument("--development", action="store_true")
    source.add_argument("--published", action="store_true")
    parser.add_argument("--reports", type=Path, required=True)
    parser.add_argument("--verify-only", action="store_true", help="Rescan existing release archives without replacing SBOMs")
    args = parser.parse_args()
    if args.verify_only and not args.images:
        parser.error("--verify-only requires --images")
    policy = load_policy()
    scope = "development" if args.development else "published" if args.published else (
        "release-verification" if args.verify_only else "release")
    reports = args.reports.resolve()
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "scan-run.json").write_text(json.dumps({
        "startedAt": datetime.now(timezone.utc).isoformat(),
        "scanner": TRIVY,
        "platform": PLATFORM,
        "scope": "development" if args.development else "release",
        "policy": policy,
    }, indent=2) + "\n", encoding="utf-8")
    cache = reports.parent / "trivy-cache"
    cache.mkdir(exist_ok=True)
    docker = ["docker", "run", "--rm", "--platform", PLATFORM, "-e", "HOME=/tmp"]
    if hasattr(os, "getuid"):
        docker.extend(["--user", f"{os.getuid()}:{os.getgid()}"])
    docker.extend(["-v", f"{reports}:/reports", "-v", f"{cache}:/cache"])
    manifest_path = None
    sources = {}
    if args.images:
        directory = args.images.resolve()
        docker.extend(["-v", f"{directory}:/images"])
        manifest_path = directory / "release-manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        internal, external = inventory()
        validate_image_inventory(manifest["images"], internal)
        validate_runtime_inventory(manifest["thirdPartyRuntimeImages"], external)
        if any(image["sbom"] != sbom_filename(image["service"]) for image in manifest["images"]):
            raise ValueError("Artifact has an unexpected SBOM inventory")
        targets = manifest["images"] + manifest["thirdPartyRuntimeImages"]
        if manifest["platform"] != PLATFORM:
            raise ValueError("Artifact platform does not match the scanner platform")
        for image in manifest["images"]:
            sources[image["digest"]] = image
    elif args.development:
        targets = [
            {"service": service, "reference": ref, "repository": repository(ref), "digest": ref.rpartition("@")[2]}
            for service, ref in development_inventory().items()
        ]
    else:
        targets = published_targets()
    docker.extend([TRIVY, "--cache-dir", "/cache", "image"])
    run(*docker, "--download-db-only")
    grouped = {}
    for target in targets:
        if not DIGEST.fullmatch(target["digest"]):
            raise ValueError(f"Invalid digest for {target['repository']}")
        grouped.setdefault(target["digest"], []).append(target)
    if not grouped:
        raise ValueError("No images to scan")

    failed = []
    statuses = []
    for identity, entries in grouped.items():
        local = sources.get(identity)
        reference = f"{entries[0]['repository']}@{identity}"
        basename = identity.replace(":", "-")
        status = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "scanner": TRIVY, "digest": identity, "images": entries,
            "category": (
                "development-infrastructure" if args.development else
                "first-party-release" if "service" in entries[0] else "third-party-runtime"
            ),
        }
        try:
            # Scan all severities, including unknown and unfixed vulnerabilities.
            command = [*docker, "--skip-db-update", "--platform", PLATFORM, "--timeout", "15m", "--scanners", "vuln"]
            with TemporaryDirectory(dir=directory if local else None, prefix=".scan-") as work:
                subject = ["--image-src", "remote", reference]
                if local:
                    # Trivy accepts an OCI layout directory, not an OCI tar.
                    layout = Path(work)
                    extract_layout(directory / f"{local['service']}.tar", layout, identity)
                    subject = ["--input", f"/images/{layout.name}"]
                # A distinct exit code separates findings from Trivy's own errors.
                result = subprocess.run(
                    [*command, "--exit-code", str(TRIVY_FINDINGS_EXIT), "--format", "json", "--output",
                     f"/reports/{basename}.json", *subject],
                    check=False,
                )
                status["exitCode"] = result.returncode
                if result.returncode not in (0, TRIVY_FINDINGS_EXIT):
                    raise RuntimeError(f"Trivy exited with {result.returncode}")
                report = json.loads((reports / f"{basename}.json").read_text(encoding="utf-8"))
                counts = trivy_counts(trivy_findings(report, result.returncode))
                if local and manifest_path and not args.verify_only:
                    run(*command, "--format", "cyclonedx", "--output", f"/images/{local['sbom']}", *subject)
                    validate_sbom(directory / local["sbom"])
                    local["sbomDigest"] = digest((directory / local["sbom"]).read_bytes())
                elif not local and (args.development or (manifest_path and not args.verify_only)):
                    sbom = f"{basename}.cdx.json"
                    run(*command, "--format", "cyclonedx", "--output", f"/reports/{sbom}", *subject)
                    validate_sbom(reports / sbom)
                    status["sbom"] = sbom
                    status["sbomDigest"] = digest((reports / sbom).read_bytes())
                status.update(vulnerabilities=counts["total"], severity=counts["severity"], unfixed=counts["unfixed"])
        except (OSError, ValueError, RuntimeError, tarfile.TarError, subprocess.CalledProcessError) as error:
            status["failure"] = str(error)
            failed.append(f"{reference}: {error}")
        statuses.append(status)
        (reports / f"{basename}.scan.json").write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")

    if manifest_path and not args.verify_only:
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    blocking = trivy_summary(reports, policy, scope, statuses, failed)
    if blocking:
        raise SystemExit("\n".join(blocking))


if __name__ == "__main__":
    main()
