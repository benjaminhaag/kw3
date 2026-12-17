"""Publish verified OCI archives, then promote aliases and finalize the GitHub release."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import corresponding_source
import licenses
import source_fixtures
from images import ROOT, inventory, sbom_filename, validate_image_inventory, validate_runtime_inventory
from registry import DIGEST, PLATFORM, digest, inspect_raw, run, version_key


def stable_versions(tags):
    result = set()
    for tag in tags:
        try:
            version_key(tag)
        except ValueError:
            continue
        result.add(tag)
    return result


def alias_versions(versions):
    aliases = {}
    for version in sorted(versions, key=version_key):
        major, minor, _ = version_key(version)
        aliases.update({str(major): version, f"{major}.{minor}": version, "latest": version})
    return aliases


def tags(repository):
    response = json.loads(run("skopeo", "list-tags", "docker://" + repository, capture=True))
    return stable_versions(response["Tags"] or [])


def registry_digest(reference, *, missing=False):
    raw = inspect_raw("docker://" + reference, missing=missing)
    return digest(raw) if raw is not None else None


def check_exact(existing, expected, reference):
    if existing is not None and existing != expected:
        raise ValueError(f"Immutable tag conflict for {reference}: expected {expected}, found {existing}")


def verified_copy(source, reference, expected):
    run("skopeo", "copy", "--preserve-digests", source, "docker://" + reference)
    if registry_digest(reference) != expected:
        raise RuntimeError(f"Registry verification failed for {reference}")


def validate_artifact(manifest, directory, tag, revision):
    version = tag.removeprefix("v")
    version_key(version)
    if tag != f"v{version}" or (manifest["gitTag"], manifest["version"], manifest["revision"], manifest["platform"]) != (
        tag, version, revision, PLATFORM,
    ):
        raise ValueError("Artifact metadata does not match the authorized Git tag and commit")
    internal, external = inventory()
    records = manifest["images"]
    validate_image_inventory(records, internal)
    validate_runtime_inventory(manifest["thirdPartyRuntimeImages"], external)
    for image in records:
        service = image["service"]
        if image["tag"] != version or image["sbom"] != sbom_filename(service):
            raise ValueError(f"Unexpected image artifact for {service}")
        source = f"oci-archive:{directory / (service + '.tar')}"
        if digest(inspect_raw(source)) != image["digest"] or not DIGEST.fullmatch(image["digest"]):
            raise ValueError(f"Archive digest mismatch for {service}")
        sbom = (directory / image["sbom"]).read_bytes()
        if digest(sbom) != image["sbomDigest"] or json.loads(sbom).get("bomFormat") != "CycloneDX":
            raise ValueError(f"Missing CycloneDX SBOM for {service}")


def publish_images(records):
    # Check every exact tag for conflicts before making the first registry write.
    missing = []
    for image, source in records:
        reference = f"{image['repository']}:{image['tag']}"
        prior = registry_digest(reference, missing=True)
        check_exact(prior, image["digest"], reference)
        if prior is None:
            missing.append((image, source, reference))

    for image, source, reference in missing:
        prior = registry_digest(reference, missing=True)
        check_exact(prior, image["digest"], reference)
        if prior is None:
            verified_copy(source, reference, image["digest"])

    for image, _ in records:
        reference = f"{image['repository']}:{image['tag']}"
        if registry_digest(reference) != image["digest"]:
            raise RuntimeError(f"Incomplete release: {reference}")


def promote_aliases(repositories, version):
    complete = set.intersection(*(tags(name) for name in repositories))
    # Exact tags have just been individually verified. A stale tag listing
    # cannot exclude this release from the calculation.
    complete.add(version)
    desired = alias_versions(complete)
    major, minor, _ = version_key(version)
    for alias in (f"{major}.{minor}", str(major), "latest"):
        winner = desired[alias]
        targets = {repo: registry_digest(f"{repo}:{winner}") for repo in repositories}
        for repo, expected in targets.items():
            ref = f"{repo}:{alias}"
            prior = registry_digest(ref, missing=True)
            if prior == expected:
                continue
            if prior is not None:
                config = json.loads(run("skopeo", "inspect", "--config", f"docker://{repo}@{prior}", capture=True))
                prior_version = config["config"]["Labels"]["org.opencontainers.image.version"]
                if version_key(prior_version) > version_key(winner):
                    raise ValueError(f"Refusing to move {ref} backwards from {prior_version} to {winner}")
            verified_copy(f"docker://{repo}@{expected}", ref, expected)


def stable_releases():
    response = run(
        "gh", "api", "--paginate", "repos/{owner}/{repo}/releases?per_page=100",
        "--jq", '.[] | select(.draft == false and .prerelease == false) | .tag_name',
        capture=True,
    ).decode().splitlines()
    return stable_versions(tag[1:] for tag in response if tag.startswith("v"))


def announce(manifest, directory, evidence, publish):
    tag = manifest["gitTag"]
    version = manifest["version"]
    versions = stable_releases()
    if version in versions:
        existing = run("gh", "release", "download", tag, "--pattern", "release-manifest.json", "--output", "-", capture=True)
        if json.loads(existing) != manifest:
            raise ValueError(f"Existing GitHub Release {tag} has a different manifest")
        assets = json.loads(run("gh", "release", "view", tag, "--json", "assets", capture=True))["assets"]
        if missing := {path.name for path in evidence} - {asset["name"] for asset in assets}:
            raise ValueError(f"Existing GitHub Release {tag} is missing licensing assets: {', '.join(sorted(missing))}")
        publish()
        return

    # A draft and any uploaded assets survive an interrupted GitHub operation.
    result = subprocess.run(
        ["gh", "release", "view", tag, "--json", "isDraft", "--jq", ".isDraft"],
        capture_output=True, text=True,
    )
    if result.returncode:
        if "release not found" not in result.stderr.lower():
            raise RuntimeError(result.stderr.strip())
        notes = [
            f"Commit `{manifest['revision']}` · built {manifest['builtAt']} · {PLATFORM}",
            "", f"Download `kw3-{tag}-source.tar.gz` for the exact kw3 revision.",
            "Download `SOURCE-ACCESS.md` and `source-manifest.json` for third-party source, checksums and extraction instructions.",
            "", "Images (the release manifest also records upstream digests and SBOMs):",
        ]
        notes.extend(
            f"- `{item['repository']}:{item['tag']}` → `{item['repository']}@{item['digest']}`"
            for item in manifest["images"]
        )
        run("gh", "release", "create", tag, "--verify-tag", "--draft", "--generate-notes",
            "--title", f"kw3 {version}", "--notes", "\n".join(notes))
    elif result.stdout.strip() != "true":
        raise ValueError(f"GitHub Release {tag} already exists in an unexpected state")

    assets = [directory / "release-manifest.json", *(directory / image["sbom"] for image in manifest["images"]),
              *evidence]
    run("gh", "release", "upload", tag, "--clobber", *map(str, assets))
    publish()
    latest = "true" if not versions or version_key(version) > max(map(version_key, versions)) else "false"
    run("gh", "release", "edit", tag, "--draft=false", f"--latest={latest}")


def license_evidence(directory, manifest, images, source_materials, kw3_archive):
    """Return the licensing reports to attach; refuse anything but a passed check of this release."""
    names = ["license-summary.json", "license-summary.md", "corresponding-source.json",
             "diagram-editor-image.json", "diagram-editor-image.md"]
    paths = [directory / name for name in names]
    missing = [path.name for path in paths if not path.is_file() or path.stat().st_size == 0]
    if missing:
        raise ValueError(f"Licensing evidence is missing: {', '.join(missing)}")
    summary = json.loads(paths[0].read_text(encoding="utf-8"))
    editor = json.loads(paths[3].read_text(encoding="utf-8"))
    if (summary.get("passed") is not True or summary.get("findings") != []
            or editor.get("passed") is not True or editor.get("findings") != [] or editor.get("command") != "verify-image"):
        raise ValueError("Licensing evidence does not record a passed check")
    if any(summary.get(key) != value for key, value in corresponding_source.release_identity(manifest).items()):
        raise ValueError("Licensing evidence belongs to a different release")
    if editor.get("image", {}).get("sha256") != corresponding_source.file_digest(images / "diagram-editor.tar"):
        raise ValueError("Diagram Editor licensing evidence belongs to a different OCI archive")
    policy = licenses.load_policy()
    evidence = {}
    _, components = licenses.read_images(images, policy, evidence)
    findings, requirements, _ = licenses.evaluate(
        policy, licenses.load(licenses.INVENTORY), components, evidence=evidence,
        packages=licenses.load(corresponding_source.LOCK)["packages"])
    if findings:
        raise ValueError(f"Component licensing verification failed: {findings[0]}")
    if requirements != summary.get("correspondingSource") or requirements != licenses.load(paths[2]):
        raise ValueError("Corresponding-source requirements do not match the validated images")
    document, files = corresponding_source.plan(manifest, requirements, licenses.load(corresponding_source.LOCK))
    corresponding_source.record_kw3_archive(document, kw3_archive)
    return paths + corresponding_source.verify(source_materials, document, files)


def verify_kw3_source(archive, tag, revision):
    name = f"kw3-{tag}-source.tar.gz"
    if archive.name != name or not archive.is_file():
        raise ValueError(f"Corresponding kw3 source archive {name} is missing")
    with subprocess.Popen(["git", "archive", "--format=tar.gz", f"--prefix=kw3-{tag}/", revision],
                          cwd=ROOT, stdout=subprocess.PIPE) as git:
        expected = hashlib.file_digest(git.stdout, "sha256").hexdigest()
        if git.wait() or expected != corresponding_source.file_digest(archive):
            raise ValueError("Corresponding kw3 source archive does not match the release revision")


def check_publication_files(images, manifest, evidence, archive):
    # Source parts contain opaque locked distributions already verified above.
    paths = [images / "release-manifest.json", *(images / item["sbom"] for item in manifest["images"]),
             *(path for path in evidence if not path.name.startswith("third-party-source.tar.part-"))]
    for path in paths:
        with path.open("rb") as stream:
            source_fixtures.inspect_text(stream, path.name, (), 0)
    with archive.open("rb") as stream:
        source_fixtures.inspect_stream(stream, archive.name, (), 0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--images", type=Path, required=True)
    parser.add_argument("--license-reports", type=Path, required=True,
                        help="Passed licensing reports, attached to the release")
    parser.add_argument("--source-archive", type=Path, required=True,
                        help="git archive of the release revision, attached as corresponding source")
    parser.add_argument("--source-materials", type=Path, required=True,
                        help="Verified third-party source manifest, instructions and archive parts")
    args = parser.parse_args()
    policy = json.loads((ROOT / "ci/publication-policy.json").read_text(encoding="utf-8"))
    if policy.get("publicReleaseApproved") is not True:
        raise SystemExit(policy["reason"])
    manifest = json.loads((args.images / "release-manifest.json").read_text(encoding="utf-8"))
    validate_artifact(manifest, args.images, args.tag, args.revision)
    evidence = license_evidence(args.license_reports, manifest, args.images, args.source_materials, args.source_archive)
    verify_kw3_source(args.source_archive, args.tag, args.revision)
    evidence.extend(sorted((ROOT / "ci/distribution-notices").glob("*.txt")))
    check_publication_files(args.images, manifest, evidence, args.source_archive)
    evidence.append(args.source_archive)
    if run("gh", "repo", "view", "--json", "visibility", "--jq", ".visibility", capture=True).strip() != b"PUBLIC":
        raise ValueError("The corresponding source and GitHub Release must be publicly accessible before image publication")
    username, token = os.environ.get("DOCKERHUB_USERNAME"), os.environ.get("DOCKERHUB_TOKEN")
    if not username or not token:
        raise ValueError("Configure DOCKERHUB_USERNAME and DOCKERHUB_TOKEN in the release environment")
    with TemporaryDirectory(prefix="kw3-registry-") as directory:
        os.environ["REGISTRY_AUTH_FILE"] = str(Path(directory) / "auth.json")
        run("skopeo", "login", "--username", username, "--password-stdin", "docker.io", data=token.encode())
        records = [
            (image, f"oci-archive:{args.images / (image['service'] + '.tar')}")
            for image in manifest["images"]
        ]
        def publish():
            publish_images(records)
            promote_aliases([image["repository"] for image, _ in records], manifest["version"])

        announce(manifest, args.images, evidence, publish)


if __name__ == "__main__":
    main()
