"""Build release OCI archives and smoke-test them with upstream fixtures."""

import argparse
import json
from pathlib import Path
import re
import subprocess
import tarfile

from registry import DIGEST, NAMESPACE, PLATFORM, digest, inspect_raw, repository, resolve, run, version_key

ROOT = Path(__file__).resolve().parents[1]
FROM = re.compile(r"^(FROM\s+(?:--platform=\S+\s+)?)(\S+)(.*)$", re.M | re.I)
COMPOSE = (
    "docker", "compose", "--env-file", str(ROOT / "env.example"),
    "-f", str(ROOT / "docker-compose.base.yml"),
)
LOCAL_COMPOSE = (*COMPOSE, "-f", str(ROOT / "docker-compose.full.yml"))
RELEASE_IMAGES = {
    "block-editor": "block-editor",
    "block-editor-backend": "block-editor-backend",
    "diagram-editor": "diagram-editor",
    "diagram-adapter": "diagram-adapter",
    "diagram-backend": "diagram-backend",
    "diagram-export": "diagram-export",
    "explorer": "explorer",
    "file-api": "file-api",
    "frontend": "frontend",
    "source-editor": "source-editor",
}
DEVELOPMENT_IMAGES = ("keycloak", "proxy")


def sbom_filename(service):
    return f"{RELEASE_IMAGES[service]}.cdx.json"


def drawio_revision(tag):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,63}", tag):
        raise ValueError(f"Invalid draw.io tag: {tag}")
    ref = f"refs/tags/{tag}"
    output = run("git", "ls-remote", "--exit-code", "https://github.com/jgraph/drawio.git",
                 ref, ref + "^{}", capture=True)
    refs = {name: commit for commit, name in (line.split() for line in output.decode().splitlines())}
    commit = refs.get(ref + "^{}", refs.get(ref, ""))
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError(f"Could not resolve upstream tag {tag}")
    return commit


def inventory():
    config = json.loads(run(*COMPOSE, "config", "--format", "json", capture=True))
    services = config["services"]
    expected = {service: f"{NAMESPACE}/kw3-{suffix}" for service, suffix in RELEASE_IMAGES.items()}
    if set(services) != set(expected) | {"file-api-db"}:
        raise ValueError("The base Compose file must contain the release services and file-api-db")
    internal = compose_builds(services, expected)
    external = {"file-api-db": services["file-api-db"]["image"]}
    if "build" in services["file-api-db"] or repository(external["file-api-db"]) != "docker.io/library/postgres":
        raise ValueError("file-api-db must be an upstream runtime image")
    return internal, external


def development_inventory():
    config = json.loads(run(*LOCAL_COMPOSE, "config", "--format", "json", capture=True))
    expected = {"keycloak": "quay.io/keycloak/keycloak", "proxy": "docker.io/library/nginx"}
    for service, name in expected.items():
        spec = config["services"][service]
        reference = spec["image"]
        if "build" in spec or repository(reference) != name or not DIGEST.fullmatch(reference.rpartition("@")[2]):
            raise ValueError(f"{service} must use a pinned upstream image from {name}")
    return {service: config["services"][service]["image"] for service in DEVELOPMENT_IMAGES}


def compose_builds(services, expected):
    images = {}
    for service, name in expected.items():
        spec = services.get(service, {})
        if "build" not in spec or repository(spec["image"]) != name:
            raise ValueError(f"Invalid Compose build for {service}, expected {name}")
        if Path(spec["build"]["context"]) != ROOT / service:
            raise ValueError(f"Invalid Compose build context for {service}")
        images[service] = (name, spec["build"])
    return images


def validate_image_inventory(records, builds):
    expected = {service: name for service, (name, _) in builds.items()}
    if len(records) != len(expected) or {item["service"]: item["repository"] for item in records} != expected:
        raise ValueError("Artifact has an incomplete or unexpected image inventory")


def validate_runtime_inventory(records, external, *, historical=False):
    expected = {repository(ref) if historical else ref for ref in external.values()}
    key = "repository" if historical else "reference"
    if {item[key] for item in records} != expected or len(records) != len(expected):
        raise ValueError("Artifact has an incomplete or unexpected third-party runtime image inventory")
    if any(repository(item["reference"]) != item["repository"] for item in records):
        raise ValueError("Runtime image reference and repository differ")


def pin_dockerfile(path, lookup):
    aliases = set()
    bases = {}

    def replace(match):
        prefix, source, suffix = match.groups()
        base = source
        if source.lower() not in aliases | {"scratch"}:
            version = lookup(source)
            bases[source] = version
            base = f"{repository(source)}@{version}"
        alias = re.match(r"\s+AS\s+(\S+)", suffix, re.I)
        if alias:
            aliases.add(alias[1].lower())
        return prefix + base + suffix

    return FROM.sub(replace, path.read_text(encoding="utf-8")), bases


def external_images():
    _, external = inventory()
    resolved = {ref: resolve(ref) for ref in sorted(set(external.values()))}
    return [
        {"reference": ref, "repository": repository(ref), "digest": resolved[ref]}
        for ref in sorted(resolved)
    ]


def build(args):
    if args.tag and args.tag != f"v{args.version}":
        raise ValueError("The tag and release version differ")
    if args.tag:
        version_key(args.version)
    internal, _ = inventory()
    third_party = external_images()
    upstream = {item["reference"]: item["digest"] for item in third_party}
    args.output.mkdir(parents=True, exist_ok=True)
    records = []

    def lookup(source):
        if source not in upstream:
            upstream[source] = resolve(source)
        return upstream[source]

    for service, (name, spec) in internal.items():
        context = Path(spec["context"])
        dockerfile, bases = pin_dockerfile(context / spec.get("dockerfile", "Dockerfile"), lookup)
        archive = args.output / f"{service}.tar"
        build_args = {
            **spec.get("args", {}), "KW3_VERSION": args.version,
            "KW3_REVISION": args.revision, "KW3_BUILT_AT": args.created,
        }
        if "UPSTREAM_DRAWIO_VERSION" in build_args:
            build_args["UPSTREAM_DRAWIO_REVISION"] = drawio_revision(build_args["UPSTREAM_DRAWIO_VERSION"])
        command = [
            "docker", "buildx", "build", "--builder", args.builder,
            "--platform", PLATFORM, "--provenance=false", "--sbom=false",
            "--tag", f"{name}:{args.version}", "--output", f"type=oci,dest={archive}",
            "--file", "-",
        ]
        if args.tag:
            source_url = f"https://github.com/benjaminhaag/kw3/releases/tag/{args.tag}"
            command.extend(["--label", f"io.zyberbase.kw3.corresponding-source={source_url}"])
        if target := spec.get("target"):
            command.extend(["--target", target])
        for key, value in spec.get("additional_contexts", {}).items():
            command.extend(["--build-context", f"{key}={value}"])
        for key, value in build_args.items():
            command.extend(["--build-arg", f"{key}={value or ''}"])
        run(*command, str(context), data=dockerfile.encode())
        transport = f"oci-archive:{archive}"
        raw = inspect_raw(transport)
        config = json.loads(run("skopeo", "inspect", "--config", transport, capture=True))
        if f"{config['os']}/{config['architecture']}" != PLATFORM:
            raise ValueError(f"Invalid architecture for {service}")
        labels = config["config"]["Labels"]
        if args.tag and labels.get("io.zyberbase.kw3.corresponding-source") != source_url:
            raise ValueError(f"Missing release source access URL for {service}")
        for key in ("title", "description", "source", "licenses"):
            if not labels.get(f"org.opencontainers.image.{key}"):
                raise ValueError(f"Missing OCI {key} for {service}")
        for key, value in (("revision", args.revision), ("version", args.version), ("created", args.created)):
            if labels[f"org.opencontainers.image.{key}"] != value:
                raise ValueError(f"Invalid OCI {key} for {service}")
        record = {
            "service": service, "repository": name, "tag": args.version,
            "digest": digest(raw), "configDigest": json.loads(raw)["config"]["digest"],
            "bases": bases,
            "inputs": {key: value for key, value in build_args.items() if key.startswith("UPSTREAM_DRAWIO_")},
            "sbom": sbom_filename(service),
        }
        records.append(record)
    manifest = {
        "version": args.version, "gitTag": args.tag, "revision": args.revision,
        "builtAt": args.created, "platform": PLATFORM, "images": records,
        "thirdPartyRuntimeImages": third_party,
    }
    (args.output / "release-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def check_loaded_image(archive, config_digest, reference):
    with tarfile.open(archive, "r") as oci:
        entry = oci.extractfile(f"blobs/{config_digest.replace(':', '/')}")
        if entry is None:
            raise ValueError(f"No config in the OCI archive for {reference}")
        config_raw = entry.read()
    if digest(config_raw) != config_digest:
        raise ValueError(f"Image configuration digest mismatch for {reference}")
    expected = json.loads(config_raw)
    loaded, = json.loads(run("docker", "image", "inspect", reference, capture=True))
    # Docker's OCI-to-Docker import can assign a different image identifier.
    # Uncompressed layer digests and execution configuration must still match.
    if (loaded["Os"], loaded["Architecture"], loaded["RootFS"]["Layers"]) != (
        expected["os"], expected["architecture"], expected["rootfs"]["diff_ids"],
    ) or any(loaded["Config"].get(key) != value for key, value in expected["config"].items()):
        raise ValueError(f"Smoke-test image differs from the built image: {reference}")


def smoke(args):
    manifest = json.loads((args.output / "release-manifest.json").read_text(encoding="utf-8"))
    internal, external = inventory()
    validate_image_inventory(manifest["images"], internal)
    validate_runtime_inventory(manifest["thirdPartyRuntimeImages"], external)
    config = json.loads(run(*LOCAL_COMPOSE, "config", "--format", "json", capture=True))
    development_inventory()
    for spec in config["services"].values():
        spec.pop("build", None)
        spec.pop("ports", None)
    # Compose's resolved resource names include the original project name.
    # Let the smoke project's name scope its temporary network and volumes.
    for kind in ("networks", "volumes"):
        for resource in config.get(kind, {}).values():
            resource.pop("name", None)
    local_images = []
    try:
        smoke_stack(args, manifest, config, local_images, external)
    finally:
        for image in local_images:
            run("docker", "image", "rm", image)


def smoke_stack(args, manifest, config, local_images, external):
    # Keep smoke-test tags outside the publishing namespace.
    for image in manifest["images"]:
        service = image["service"]
        local = f"kw3/{service}:{args.project}"
        existing = subprocess.run(["docker", "image", "inspect", local], capture_output=True)
        if existing.returncode == 0:
            raise ValueError(f"Use a fresh smoke-test project name: {local} already exists")
        archive = args.output / f"{service}.tar"
        run("skopeo", "copy", f"oci-archive:{archive}", f"docker-daemon:{local}")
        local_images.append(local)
        check_loaded_image(archive, image["configDigest"], local)
        config["services"][service]["image"] = local
    third_party = {item["reference"]: item for item in manifest["thirdPartyRuntimeImages"]}
    for service, reference in external.items():
        item = third_party[reference]
        config["services"][service]["image"] = f"{item['repository']}@{item['digest']}"
    # The disposable identity database uses the same pinned PostgreSQL image.
    config["services"]["keycloak-db"]["image"] = config["services"]["file-api-db"]["image"]
    config_path = args.output / "smoke.compose.json"
    # Escape dollars from the resolved configuration before Compose parses it again.
    config_path.write_text(json.dumps(config).replace("$", "$$"), encoding="utf-8")
    compose = ("docker", "compose", "-p", args.project, "-f", str(config_path))
    try:
        run(*compose, "up", "-d", "--no-build", "--wait", "--wait-timeout", "300")
        run(*compose, "exec", "-T", "proxy", "wget", "-qO-", "http://127.0.0.1/health")
        for path, product in (
            ("", "workspace"),
            ("services/diagram-editor/", "diagram-editor"),
            ("services/diagram-adapter/", "diagram-editor"),
        ):
            base_url = f"http://127.0.0.1/{path}"
            page = run(*compose, "exec", "-T", "proxy", "wget", "-qO-", base_url, capture=True)
            if f"kw3-{product}-light.svg".encode() not in page:
                raise ValueError(f"Missing production favicon reference at {path or '/'}")
            for suffix in ("", "-light"):
                for extension in (".svg", ".ico", "-32.png", "-192.png", "-512.png"):
                    asset = f"branding/kw3-{product}{suffix}{extension}"
                    data = run(*compose, "exec", "-T", "proxy", "wget", "-qO-", base_url + asset, capture=True)
                    if data != (ROOT / "kw3-branding" / Path(asset).name).read_bytes():
                        raise ValueError(f"Incorrect branding asset at {path}{asset}")
        run(*compose, "exec", "-T", "diagram-export", "node", "--input-type=module",
            data=(ROOT / "frontend/browser-tests/diagram-branding.mjs").read_bytes())
    finally:
        try:
            run(*compose, "ps")
        finally:
            run(*compose, "down", "-v", "--remove-orphans")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build_parser = commands.add_parser("build")
    build_parser.add_argument("--builder", required=True)
    build_parser.add_argument("--tag")
    for key in ("version", "revision", "created"):
        build_parser.add_argument(f"--{key}", required=True)
    smoke_parser = commands.add_parser("smoke")
    smoke_parser.add_argument("--project", required=True)
    for command in (build_parser, smoke_parser):
        command.add_argument("--output", type=Path, required=True)
    commands.add_parser("inventory")
    args = parser.parse_args()
    if args.command == "inventory":
        internal, external = inventory()
        development = development_inventory()
        if {path.parent.name for path in ROOT.glob("*/Dockerfile")} != set(internal):
            raise ValueError("Only release components have Dockerfiles")
        print(json.dumps({"internal": {key: name for key, (name, _) in internal.items()}, "external": external,
                          "developmentOnly": development}, indent=2))
    else:
        {"build": build, "smoke": smoke}[args.command](args)


if __name__ == "__main__":
    main()
