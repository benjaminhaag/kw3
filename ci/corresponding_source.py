"""Collect and verify third-party source assets using reviewed, pinned materials."""

import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import sys
import tarfile
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from urllib.request import urlopen

from licenses import LicenseError, PROJECT_REPOSITORY, load
from source_fixtures import inspect_material

LOCK = Path(__file__).with_name("source-packages.json")
MANIFEST = "source-manifest.json"
INSTRUCTIONS = "SOURCE-ACCESS.md"
PART_LIMIT = 1024**3
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+~-]*")
SHA256 = re.compile(r"[0-9a-f]{64}")
ROLES = {"source", "recipe", "patch", "build", "source-and-build", "npm-tarball"}


def file_digest(path, algorithm="sha256"):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, algorithm).hexdigest()


def release_identity(release):
    return {key: release.get(key) for key in ("version", "gitTag", "revision")} | {
        "images": release["images"]
    }


def plan(release, requirements, lock):
    packages = {}
    files = {}
    first_party = []
    if lock.get("schemaVersion") != 1:
        raise LicenseError("Unsupported source package manifest schema")
    for requirement in requirements:
        reference = requirement["source"]
        if reference == "kw3":
            if requirement["origin"].get("type") != "kw3":
                raise LicenseError(f"{requirement['identity']}: the kw3 archive covers first-party code only")
            first_party.append({key: value for key, value in requirement.items() if key != "source"})
            continue
        package = lock["packages"].get(reference)
        if not package:
            raise LicenseError(f"{requirement['identity']}: missing corresponding-source package {reference!r}")
        validate_package(package, requirement)
        # Identical sets of source materials are packed once, even across source records.
        members = []
        for material in sorted(package["materials"], key=lambda item: item["name"]):
            checksum = material["sha256"]
            name = material["name"]
            path = f"materials/{checksum}/{name}"
            files.setdefault(path, material)
            members.append({**material, "path": path})
        package_key = (package["kind"], package["name"], package["version"], package["revision"],
                       tuple(member["path"] for member in members))
        entry = packages.setdefault(package_key, {
            **package, "materials": members, "components": []
        })
        if entry["materials"] != members:
            raise LicenseError(f"{reference}: inconsistent origins or roles for identical source packages")
        entry["components"].append({key: value for key, value in requirement.items() if key != "source"})
    tag = release["gitTag"] or release["version"]
    return {"schemaVersion": 1, **release_identity(release), "packages": list(packages.values()),
            "firstParty": {"repository": PROJECT_REPOSITORY, "archive": f"kw3-{tag}-source.tar.gz",
                           "components": first_party}}, files


def record_kw3_archive(document, archive):
    entry = document["firstParty"]
    if archive.name != entry["archive"] or not archive.is_file() or archive.stat().st_size == 0:
        raise LicenseError(f"Missing corresponding kw3 source archive {entry['archive']}")
    entry["sha256"] = file_digest(archive)


def validate_package(package, requirement):
    kind, _, _ = requirement["component"].partition("/")
    expected_kinds = {"bundled": {"npm", "browser"}, "npm": {"npm"}, "deb": {"deb"}, "apk": {"apk"}}
    if package["kind"] not in expected_kinds.get(kind, {"reviewed"}):
        raise LicenseError(f"{requirement['identity']}: incorrect source package kind")
    origin = requirement["origin"]
    component_name = requirement["component"].split("/", 1)[1]
    expected = (component_name, requirement["version"])
    if kind in {"apk", "deb"}:
        expected = (origin["sourceName"], origin["sourceVersion"])
    if kind == "bundled" and origin["type"] == "drawio":
        # Match the exact packed bytes and draw.io pin even when the upstream
        # library's own source version differs from the draw.io build revision.
        if {"revision": requirement["version"], "sha256": origin["sha256"]} not in package.get("bundles", []):
            raise LicenseError(f"{requirement['identity']}: source package does not match the shipped browser bundle")
        expected = (package["name"], package["version"])
    if not all(expected) or (package["name"], package["version"]) != expected:
        raise LicenseError(f"{requirement['identity']}: incorrect corresponding-source name or version")
    if not package["revision"]:
        raise LicenseError(f"{requirement['identity']}: source revision is required")
    if kind == "apk":
        commit = origin.get("sourceCommit")
        # Vendor APKs may omit the aports commit from the installed database.
        # Their review must bind the recipe revision to the exact binary hash.
        binary = {"alg": "SHA-1", "content": package.get("binarySha1", "")}
        if (not re.fullmatch(r"[a-f0-9]{40}", package["revision"])
                or (commit and package["revision"] != commit)
                or (not commit and binary not in origin.get("hashes", []))):
            raise LicenseError(f"{requirement['identity']}: source revision does not match the installed APK")

    names = set()
    roles = set()
    for material in package["materials"]:
        name, role = material["name"], material["role"]
        url = urlsplit(material["url"])
        musl_input = (kind == "apk" and package["name"] == "musl" and name == "__stack_chk_fail_local.c"
                      and role in {"source", "build"})
        if ((not NAME.fullmatch(name) and not musl_input) or name in names or role not in ROLES
                or not SHA256.fullmatch(material["sha256"]) or url.scheme != "https"
                or not url.hostname or url.username or url.password or url.fragment):
            raise LicenseError(f"Invalid source material for {package['name']}: {name}")
        names.add(name)
        roles.add(role)
    required = {"source", "recipe"} if kind in {"apk", "deb"} else {"source"}
    if package["kind"] == "npm":
        required = {"npm-tarball"}
    if package["kind"] == "browser":
        required = {"source-and-build"} if "source-and-build" in roles else {"source", "build"}
    if not required <= roles:
        raise LicenseError(f"{package['name']}: missing required source material roles {sorted(required - roles)}")


def distribution_input(package, material):
    """Treat locked public distribution packages as opaque, never unpack them."""
    url = urlsplit(material["url"])
    if url.scheme != "https" or url.query or url.fragment:
        return False
    name = material["name"]
    kind = package["kind"]
    if kind == "deb":
        return (url.netloc == "deb.debian.org" and url.path.endswith("/" + name)
                and url.path.startswith(("/debian/pool/", "/debian-security/pool/")))
    if kind == "apk":
        return ((url.netloc == "distfiles.alpinelinux.org" and
                 re.fullmatch(r"/distfiles/v[0-9]+[.][0-9]+/" + re.escape(name), url.path))
                or (url.netloc == "raw.githubusercontent.com" and
                    url.path == f"/alpinelinux/aports/{package['revision']}/main/{package['name']}/{name}"))
    if kind == "reviewed":
        version = package["version"]
        official = {
            "node": f"https://nodejs.org/dist/v{version}/node-v{version}.tar.xz",
            "chromium-headless-shell": ("https://commondatastorage.googleapis.com/"
                                        f"chromium-browser-official/chromium-{version}.tar.xz"),
        }
        return material["url"] == official.get(package["name"]) and url.path.endswith("/" + name)
    return False


def validate_materials(package, paths):
    materials = {m["name"]: m for m in package["materials"]}
    for material in materials.values():
        path = paths[material["path"]]
        if file_digest(path) != material["sha256"]:
            raise LicenseError("Incorrect source checksum")
        # Public inputs are authenticated by the release lock and distro checksums.
        # Locally supplied materials retain the full credential and path checks.
        if not distribution_input(package, material):
            inspect_material(package, material, path)
        with paths[material["path"]].open("rb") as stream:
            prefix = stream.read(4096).lstrip().lower()
        if prefix.startswith((b"<!doctype html", b"<html")):
            raise LicenseError(f"{package['name']}: expected source material for {material['name']}, found an HTML page")
    if package["kind"] == "deb":
        recipes = [name for name, material in materials.items() if material["role"] == "recipe"]
        if len(recipes) != 1 or not recipes[0].endswith(".dsc"):
            raise LicenseError(f"{package['name']}: expected a single Debian .dsc")
        text = paths[materials[recipes[0]]["path"]].read_text(encoding="utf-8")
        for field in ("Source", "Version"):
            key = "name" if field == "Source" else "version"
            if re.findall(rf"^{field}: (\S+)\s*$", text, re.M) != [package[key]]:
                raise LicenseError(f"{package['name']}: incorrect Debian .dsc {field}")
        block = re.search(r"^Checksums-Sha256:\s*\n((?: [^\n]+\n?)+)", text, re.M)
        if not block:
            raise LicenseError(f"{package['name']}: Debian .dsc lacks source checksums")
        expected = {recipes[0]}
        for row in block[1].splitlines():
            checksum, size, name = row.split()
            expected.add(name)
            material = materials.get(name)
            if not material or material["sha256"] != checksum or paths[material["path"]].stat().st_size != int(size):
                raise LicenseError(f"{package['name']}: missing or incorrect Debian source file {name}")
        if set(materials) != expected:
            raise LicenseError("Unlisted material outside Debian source descriptor")
    elif package["kind"] == "apk":
        recipe = materials.get("APKBUILD")
        if not recipe or recipe["role"] != "recipe" or package["revision"] not in urlsplit(recipe["url"]).path.split("/"):
            raise LicenseError(f"{package['name']}: expected APKBUILD at the installed aports commit")
        text = paths[recipe["path"]].read_text(encoding="utf-8")
        values = {}
        for field in ("pkgname", "pkgver", "pkgrel"):
            match = re.search(rf"^{field}=[\x22\x27]?([A-Za-z0-9_.+~-]+)[\x22\x27]?[ \t]*$", text, re.M)
            values[field] = match[1] if match else ""
        if (values["pkgname"], f"{values['pkgver']}-r{values['pkgrel']}") != (package["name"], package["version"]):
            raise LicenseError(f"{package['name']}: APKBUILD version does not match the installed source package")
        sums = re.search(r'^sha512sums="([^"]+)"', text, re.M)
        if not sums or not sums[1].strip():
            raise LicenseError(f"{package['name']}: APKBUILD source checksums are missing")
        expected = {"APKBUILD"}
        for row in sums[1].strip().splitlines():
            checksum, name = row.split()
            expected.add(name)
            material = materials.get(name)
            if not material or file_digest(paths[material["path"]], "sha512") != checksum:
                raise LicenseError(f"{package['name']}: missing or incorrect APKBUILD input {name}")
        if set(materials) != expected:
            raise LicenseError("Unlisted material outside Alpine source recipe")
    elif package["kind"] == "npm":
        tarballs = [m for m in materials.values() if m["role"] == "npm-tarball"]
        if len(tarballs) != 1:
            raise LicenseError(f"{package['name']}: expected a single npm tarball")
        tarball = paths[tarballs[0]["path"]]
        for component in package["components"]:
            for entry in component["origin"].get("npmLock", []):
                if entry["integrity"] and not matches_npm_integrity(tarball, entry["integrity"]):
                    raise LicenseError(f"{component['identity']}: npm tarball does not match lockfile integrity")
        with tarfile.open(tarball) as archive:
            members = [member for member in archive.getmembers() if member.name.count("/") == 1
                       and member.name.endswith("/package.json") and member.isfile()]
            metadata = json.load(archive.extractfile(members[0])) if len(members) == 1 else {}
        if (metadata.get("name"), metadata.get("version")) != (package["name"], package["version"]):
            raise LicenseError(f"{package['name']}: npm tarball has the wrong package name or version")


def matches_npm_integrity(path, integrity):
    checksums = [token.partition("-") for token in integrity.split()]
    for algorithm in ("sha512", "sha384", "sha256", "sha1"):
        expected = [digest for name, _, digest in checksums if name == algorithm]
        if expected:
            actual = base64.b64encode(bytes.fromhex(file_digest(path, algorithm))).decode("ascii")
            return actual in expected
    return False


def instructions(document):
    tag = document["gitTag"] or document["version"]
    lines = ["# Corresponding source for kw3 " + tag, "",
             f"Use the release whose revision is `{document['revision']}`.",
             f"Download `{document['firstParty']['archive']}` for the exact kw3 revision, build scripts and patches.",
             "Use `source-manifest.json` to match third-party materials to the image and verify SHA-256 checksums."]
    if document["assets"]:
        names = " ".join(asset["name"] for asset in document["assets"])
        lines += ["", "Download all the listed parts into the same directory, then run:", "",
                  "```sh", f"cat {names} > third-party-source.tar", "tar -xf third-party-source.tar", "```"]
    return "\n".join(lines) + "\n"


def collect(directory, document, files, part_size):
    directory.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=directory) as temp:
        temp = Path(temp)
        paths = {}
        for path, material in files.items():
            checksum = material["sha256"]
            cached = temp / checksum
            if not cached.exists():
                with urlopen(material["url"], timeout=60) as response, cached.open("wb") as target:
                    if urlsplit(response.geturl()).scheme != "https":
                        raise LicenseError(f"Insecure source download for {path}")
                    shutil.copyfileobj(response, target)
                if cached.stat().st_size == 0 or file_digest(cached) != checksum:
                    raise LicenseError(f"Incorrect source checksum for {path}")
            paths[path] = cached
        for package in document["packages"]:
            validate_materials(package, paths)

        assets = []
        if files:
            tar = temp / "sources.tar"
            with tarfile.open(tar, "w") as archive:
                for path, cached in sorted(paths.items()):
                    info = tarfile.TarInfo(path)
                    info.size = cached.stat().st_size
                    with cached.open("rb") as stream:
                        archive.addfile(info, stream)
            # The tar now holds all inputs. Release the download cache before
            # creating upload parts, especially for multi-GiB browser sources.
            for cached in set(paths.values()):
                cached.unlink()
            with tar.open("rb") as stream:
                remaining = tar.stat().st_size
                while remaining:
                    name = f"third-party-source.tar.part-{len(assets) + 1:05d}"
                    part = temp / name
                    size = min(remaining, part_size)
                    with part.open("wb") as output:
                        for count in range(0, size, 1024**2):
                            output.write(stream.read(min(size - count, 1024**2)))
                    assets.append({"name": name, "size": size, "sha256": file_digest(part)})
                    remaining -= size
        result = {**document, "assets": assets}
        (temp / MANIFEST).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        (temp / INSTRUCTIONS).write_text(instructions(result), encoding="utf-8")
        for name in [*(item["name"] for item in assets), INSTRUCTIONS, MANIFEST]:
            (temp / name).replace(directory / name)


class JoinedParts(io.RawIOBase):
    def __init__(self, parts):
        self.parts = iter(parts)
        self.stream = None

    def readable(self):
        return True

    def readinto(self, buffer):
        while True:
            if self.stream is None:
                part = next(self.parts, None)
                if part is None:
                    return 0
                self.stream = part.open("rb")
            if count := self.stream.readinto(buffer):
                return count
            self.stream.close()
            self.stream = None

    def close(self):
        if self.stream is not None:
            self.stream.close()
        super().close()


def verify(directory, document, files):
    result = load(directory / MANIFEST)
    if {key: result.get(key) for key in document} != document:
        raise LicenseError("Source manifest does not match this release and its reviewed source requirements")
    assets = result["assets"]
    if bool(assets) != bool(files):
        raise LicenseError("Corresponding-source archive parts are missing or unexpected")
    parts = []
    for index, asset in enumerate(assets, 1):
        name = f"third-party-source.tar.part-{index:05d}"
        path = directory / name
        if asset["name"] != name or not path.is_file() or not 0 < asset["size"] <= PART_LIMIT:
            raise LicenseError(f"Missing or invalid source archive part {name}")
        if path.stat().st_size != asset["size"] or file_digest(path) != asset["sha256"]:
            raise LicenseError(f"Incorrect checksum or size for source archive part {name}")
        parts.append(path)

    if files:
        with TemporaryDirectory() as temp, io.BufferedReader(JoinedParts(parts)) as stream:
            paths = {}
            with tarfile.open(fileobj=stream, mode="r|") as archive:
                for member in archive:
                    material = files.get(member.name)
                    if material is None or member.name in paths or not member.isfile() or not member.size:
                        raise LicenseError(f"Unexpected entry in source archive: {member.name}")
                    path = Path(temp) / str(len(paths))
                    with archive.extractfile(member) as content, path.open("wb") as destination:
                        shutil.copyfileobj(content, destination)
                    if file_digest(path) != material["sha256"]:
                        raise LicenseError(f"Incorrect source checksum for {member.name}")
                    paths[member.name] = path
            if paths.keys() != files.keys():
                raise LicenseError("Source archive is missing required materials")
            for package in document["packages"]:
                validate_materials(package, paths)
    if (directory / INSTRUCTIONS).read_text(encoding="utf-8") != instructions(result):
        raise LicenseError("Source access instructions do not match the source manifest")
    return [directory / MANIFEST, directory / INSTRUCTIONS, *parts]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["collect", "verify"])
    parser.add_argument("--reports", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--lock", type=Path, default=LOCK)
    parser.add_argument("--part-size", type=int, default=PART_LIMIT)
    args = parser.parse_args()
    try:
        if not 0 < args.part_size <= PART_LIMIT:
            raise LicenseError("Source archive part size is out of range")
        summary = load(args.reports / "license-summary.json")
        if summary.get("passed") is not True or summary.get("findings") != []:
            raise LicenseError("A passed component license review is required")
        document, files = plan(summary, summary["correspondingSource"], load(args.lock))
        record_kw3_archive(document, args.output / document["firstParty"]["archive"])
        if args.command == "collect":
            collect(args.output, document, files, args.part_size)
        verify(args.output, document, files)
    except (LicenseError, OSError, ValueError, KeyError, TypeError, tarfile.TarError) as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
