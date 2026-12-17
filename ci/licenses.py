"""License inventory gate for the ten release images.

Reads the CycloneDX SBOMs that ci/scan.py writes beside the OCI archives and
compares every component's declared licenses with the reviewed baseline in
ci/license-inventory.json. Internal review gaps and scanner labels are advisory.
Concrete restrictions, missing required notices and outstanding source
obligations block the release. The inventory command records differences for review and
never marks them reviewed.

  python3 ci/licenses.py check --images DIR --reports DIR
  python3 ci/licenses.py inventory --images DIR [--write]
"""

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sys
import tarfile
import urllib.parse

import runtime_inventory as runtime
from images import RELEASE_IMAGES

ROOT = Path(__file__).resolve().parent
POLICY = ROOT / "license-policy.json"
INVENTORY = ROOT / "license-inventory.json"
PROJECT_REPOSITORY = "https://github.com/benjaminhaag/kw3"
APP_MANIFEST = "app/package.json"
SOURCE_CATEGORIES = {"weak-copyleft", "strong-copyleft", "network-copyleft"}
CATEGORIES = SOURCE_CATEGORIES | {"permissive", "public-domain", "documentation", "font", "verbatim-only"}
AMBIGUOUS = {"license", "custom", "permissive", "other", "none", "probably-pd", "monotype",
             "unknown", "public", "domain", "pd", "public-domain", "noderivs", "freesoftware", "2-clause"}
NOTICE_HEADING = re.compile(r"^## (?P<name>\S+) - (?P<version>\S+) \((?P<license>.*)\)\s*$", re.M)


class LicenseError(Exception):
    pass


def load(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise LicenseError(f"Cannot read {path}: {error}") from error


def load_policy(path=POLICY):
    policy = load(path)
    problems = []
    for name, entry in policy.get("licenses", {}).items():
        if name.casefold() in AMBIGUOUS or entry.get("category") not in CATEGORIES:
            problems.append(f"License {name!r} has an invalid category")
    if problems:
        raise LicenseError("Invalid license policy:\n  " + "\n  ".join(problems))
    return policy


def component_key(component):
    purl = component.get("purl", "")
    if purl.startswith("pkg:"):
        kind, _, rest = purl[4:].partition("/")
        path = rest.split("?", 1)[0].split("#", 1)[0]
        if "@" in path.rsplit("/", 1)[-1]:
            path = path.rsplit("@", 1)[0]
        name = urllib.parse.unquote(path)
        return f"{kind}/{name}"
    return f"{component.get('type', 'unknown')}/{component.get('name')}"


def declared(component):
    names = []
    for entry in component.get("licenses") or []:
        if "license" in entry:
            names.append(entry["license"].get("id") or entry["license"].get("name"))
        elif "expression" in entry:
            names.append(entry["expression"])
    return sorted({name for name in names if name})


def archive_files(archive, wanted, *, runtime_env=None, check_payloads=False):
    """Read selected OCI files using layer order and directory whiteouts."""
    found = {}
    with tarfile.open(archive) as oci:
        def blob(digest):
            return oci.extractfile("blobs/sha256/" + digest.split(":", 1)[1])

        manifest = json.load(oci.extractfile("index.json"))
        while "manifests" in manifest:
            images = [d for d in manifest["manifests"] if (d.get("annotations") or {}).get(
                "vnd.docker.reference.type") != "attestation-manifest"]
            if len(images) != 1:
                raise LicenseError(f"{archive} must contain exactly one image manifest")
            manifest = json.load(blob(images[0]["digest"]))
        if runtime_env is not None:
            runtime_env.extend(json.load(blob(manifest["config"]["digest"]))["config"]["Env"])
        for descriptor in manifest["layers"]:
            if "zstd" in descriptor.get("mediaType", ""):
                raise LicenseError(f"{archive}: zstd layers are not supported")
            additions, removed, opaque = {}, [], []
            with tarfile.open(fileobj=blob(descriptor["digest"]), mode="r|*") as layer:
                for member in layer:
                    name = member.name.removeprefix("./").lstrip("/")
                    path = PurePosixPath(name)
                    if check_payloads:
                        runtime.check_layer_member(member, layer, descriptor["digest"])
                    if path.name == ".wh..wh..opq":
                        opaque.append(path.parent)
                    elif path.name.startswith(".wh."):
                        removed.append(path.with_name(path.name.removeprefix(".wh.")))
                    elif name in wanted or (runtime_env is not None and runtime.select(name)):
                        additions[name] = layer.extractfile(member).read() if member.isfile() else None
            for name in list(found):
                parents = PurePosixPath(name).parents
                if PurePosixPath(name) in removed or any(parent in parents for parent in removed + opaque):
                    del found[name]
            for name, content in additions.items():
                if content is None:
                    found.pop(name, None)
                else:
                    found[name] = content
    return found


def archive_file(archive, wanted):
    content = archive_files(archive, {wanted}).get(wanted)
    return content.decode("utf-8") if content is not None else None


def component_record(component, apk, deb):
    purl = component.get("purl", "")
    version = component.get("version") or ""
    key = component_key(component)
    properties = {p["name"]: p["value"] for p in component.get("properties", [])}
    kind = key.partition("/")[0]
    origin = {"purl": purl} if purl else {"type": kind}
    qualifiers = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(purl).query))
    if kind in {"apk", "deb"}:
        binary = (key.rsplit("/", 1)[-1], version, qualifiers.get("arch"))
    if kind == "apk":
        installed = apk.get(binary, {})
        if not installed or installed["o"] != properties.get("aquasecurity:trivy:SrcName"):
            raise LicenseError(f"{key}: APK origin does not match the installed database")
        origin["sourceName"] = installed["o"]
        origin["sourceVersion"] = properties.get("aquasecurity:trivy:SrcVersion", "")
        origin["sourceCommit"] = installed.get("c", "")
    elif kind == "deb":
        source = deb.get(binary)
        if source is None or source[0] != properties.get("aquasecurity:trivy:SrcName"):
            raise LicenseError(f"{key}: Debian source package does not match the installed database")
        origin["sourceName"], origin["sourceVersion"] = source
    if component.get("hashes"):
        origin["hashes"] = sorted(component["hashes"], key=lambda h: (h["alg"], h["content"]))
    if purl:
        purl_path = purl.partition("?")[0].partition("#")[0]
        purl_version = urllib.parse.unquote(purl_path.rpartition("@")[2])
        if kind == "deb" and (epoch := qualifiers.get("epoch")):
            purl_version = f"{epoch}:{purl_version}"
        if "@" in purl_path.rsplit("/", 1)[-1] and purl_version != version:
            raise LicenseError(f"{key}: SBOM version and package URL disagree")
    return {"component": key, "version": version, "origin": origin, "declared": declared(component)}


APK_DATABASE = "lib/apk/db/installed"
DEB_DATABASE = "var/lib/dpkg/status"


def apk_packages(text):
    result = {}
    for paragraph in text.split("\n\n"):
        fields = dict(line.split(":", 1) for line in paragraph.splitlines() if ":" in line)
        if all(key in fields for key in ("P", "V", "A")):
            fields.setdefault("o", fields["P"])
            result[fields["P"], fields["V"], fields["A"]] = fields
    return result


def deb_packages(text):
    result = {}
    for paragraph in text.split("\n\n"):
        fields = dict(re.findall(r"^([A-Za-z-]+): (.*)$", paragraph, re.M))
        if fields.get("Status") != "install ok installed":
            continue
        name, version, arch = (fields[field] for field in ("Package", "Version", "Architecture"))
        match = re.fullmatch(r"(\S+)(?: \((\S+)\))?", fields.get("Source", name))
        if match is None:
            raise LicenseError(f"{name}: malformed source package metadata in the Debian database")
        result[name, version, arch] = (match[1], match[2] or version)
    return result


def identity(record):
    data = {field: record[field] for field in ("version", "origin")}
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    return f"{record['component']}@{record['version']}#{fingerprint}"


def npm_lock_origins(path):
    if not path.is_file():
        return {}
    origins = {}
    for location, package in load(path).get("packages", {}).items():
        if not location or not package.get("version") or not package.get("resolved"):
            continue
        name = package.get("name") or location.rsplit("node_modules/", 1)[-1]
        origins.setdefault((name, package["version"]), set()).add((
            package["resolved"], package.get("integrity", ""),
        ))
    return {key: [{"url": url, "integrity": integrity} for url, integrity in sorted(values)]
            for key, values in origins.items()}


def bundled_components(text):
    matches = list(NOTICE_HEADING.finditer(text))
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
        notice = text[match.start():end].strip()
        yield {"component": f"bundled/{match['name']}", "version": match["version"],
               "origin": {"type": "vite", "noticeSha256": hashlib.sha256(notice.encode()).hexdigest(),
                          "name": match["name"]},
               "declared": [match["license"].strip()] if match["license"].strip() else []}


def diagram_components(directory, image):
    licensing = ROOT.parent / "diagram-editor/licensing"
    asset_policy = load(licensing / "asset-policy.json")
    revision = image.get("inputs", {}).get("UPSTREAM_DRAWIO_REVISION")
    if (revision != asset_policy["upstream"]["revision"] or
            image["inputs"].get("UPSTREAM_DRAWIO_VERSION") != asset_policy["upstream"]["version"]):
        raise LicenseError("Diagram Editor archive lacks the pinned bundle revision")
    families = {f["id"]: f for f in asset_policy["families"] if f["assetType"] == "third-party-software"}
    paths = {}
    for item in load(licensing / "upstream-inventory.json")["items"].values():
        if item["family"] in families and item["kind"] == "file" and item["path"].endswith((".js", ".wasm")):
            paths["usr/share/nginx/html/" + item["path"]] = item["family"]
    for path, content in archive_files(directory / "diagram-editor.tar", paths).items():
        family = paths[path]
        yield {"component": f"bundled/drawio/{family}", "version": revision,
               "origin": {"type": "drawio", "path": path, "sha256": hashlib.sha256(content).hexdigest(),
                          "repository": asset_policy["upstream"]["repository"]},
               "declared": [families[family]["license"]]}


def distribution_evidence(record, component, metadata, apk):
    """Use installed files only. A scanner string alone is not distribution evidence."""
    name = record["component"]
    declared_terms = record["declared"]
    if not declared_terms:
        return None
    if name.startswith("apk/alpine/"):
        arch = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(record["origin"]["purl"]).query)).get("arch")
        fields = apk.get((name.split("/")[-1], record["version"], arch), {})
        expression = fields.get("L", "")
        if (fields.get("V") == record["origin"]["sourceVersion"] and expression
                and sorted(set(license_atoms(expression))) == declared_terms):
            return {"path": APK_DATABASE, "license": expression, "package": fields["P"]}
    if name.startswith("deb/debian/"):
        path = "usr/share/doc/" + name.split("/")[-1] + "/copyright"
        body = metadata.get(path, b"")
        if b"copyright" in body.lower() and b"license" in body.lower():
            return {"path": path, "sha256": hashlib.sha256(body).hexdigest()}
    if name.startswith("npm/"):
        path = trivy_file(component)
        if path and path.endswith("/package.json") and path in metadata:
            package = json.loads(metadata[path])
            if (package.get("name") == name[4:] and package.get("version") == record["version"]
                    and [package.get("license")] == declared_terms):
                for candidate in package_notices(path):
                    text = metadata.get(candidate, b"")
                    if (name, record["version"]) == ("npm/@npmcli/redact", "4.0.0") and text:
                        if text != (ROOT / "distribution-notices/npmcli-redact-4.0.0.txt").read_bytes():
                            raise LicenseError("npm/@npmcli/redact: license differs from the upstream MIT grant")
                        return {"path": candidate, "sha256": hashlib.sha256(text).hexdigest(),
                                "manifest": path, "effectiveLicense": "MIT"}
                    normalized = b" ".join(text.lower().split())
                    signatures = {"MIT": b"permission is hereby granted",
                                  "ISC": b"permission to use, copy, modify",
                                  "Apache-2.0": b"apache license version 2.0",
                                  "BSD-2-Clause": b"redistribution and use",
                                  "BSD-3-Clause": b"neither the name",
                                  "MPL-2.0": b"mozilla public license version 2.0"}
                    signature = signatures.get(package["license"])
                    if signature and signature in normalized and len(normalized) > 100:
                        return {"path": candidate, "sha256": hashlib.sha256(text).hexdigest(),
                                "manifest": path}
    return None


def package_notices(path):
    return [str(PurePosixPath(path).with_name(filename)) for filename in
            ("LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "license", "license.md")]


def matching_source(record, key, packages):
    """Resolve missing mapping records using the collector's exact input checks."""
    import corresponding_source as source
    origin = record["origin"]
    name = origin.get("sourceName") or record["component"].partition("/")[2]
    version = origin.get("sourceVersion") or record["version"]
    matches = []
    for ref, package in packages.items():
        if (package["name"], package["version"]) != (name, version):
            continue
        try:
            source.validate_package(package, dict(record, identity=key))
        except source.LicenseError:
            continue
        matches.append(ref)
    return matches[0] if len(matches) == 1 else None


def read_images(directory, policy=None, evidence=None):
    directory = Path(directory)
    manifest = load(directory / "release-manifest.json")
    notices = (policy or {}).get("bundledNotices", {})
    images = {}
    services = [item["service"] for item in manifest.get("images", [])]
    if sorted(services) != sorted(RELEASE_IMAGES):
        raise LicenseError("Expected exactly one archive for each release service")
    for image in manifest["images"]:
        service = image["service"]
        sbom = load(directory / image["sbom"])
        if sbom.get("bomFormat") != "CycloneDX":
            raise LicenseError(f"{image['sbom']} is not a CycloneDX SBOM")
        components = {}

        def add(record):
            key = identity(record)
            if key in components and components[key] != record:
                raise LicenseError(f"{service}: conflicting license declarations for {key}")
            components[key] = record

        scanned = sbom.get("components", [])
        path = notices.get(service)
        wanted = {path} if path else set()
        project_path = ROOT.parent / service / "package.json"
        project = load(project_path) if project_path.is_file() else {}
        locked_origins = npm_lock_origins(project_path.with_name("package-lock.json"))
        project_purl = f"pkg:npm/{project.get('name')}@{project.get('version')}"
        if project.get("license") == "AGPL-3.0-only" and any(
                c.get("purl") == project_purl and trivy_file(c) == APP_MANIFEST for c in scanned):
            wanted.add(APP_MANIFEST)
        archive = directory / f"{service}.tar"
        if not archive.is_file():
            raise LicenseError(f"{archive.name} is required to check package provenance and bundled notices")
        if evidence is not None:
            evidence[service] = {}
            for entry in scanned:
                name = component_key(entry)
                if name.startswith("deb/debian/"):
                    wanted.add("usr/share/doc/" + name.split("/")[-1] + "/copyright")
                package_path = trivy_file(entry)
                if name.startswith("npm/") and package_path and package_path.endswith("/package.json"):
                    wanted.update([package_path, *package_notices(package_path)])
        nginx_notice = "usr/share/licenses/nginx/COPYRIGHT"
        if any(component_key(c) == "apk/alpine/nginx" for c in scanned):
            wanted.add(nginx_notice)
        runtime_env = []
        archive_metadata = archive_files(archive, wanted | {APK_DATABASE, DEB_DATABASE},
                                         runtime_env=runtime_env, check_payloads=True)
        if nginx_notice in wanted and not archive_metadata.get(nginx_notice):
            raise LicenseError(f"{service}: missing NGINX copyright")
        lock_path = project_path.with_name("package-lock.json")
        lock = load(lock_path)["packages"] if lock_path.exists() else {}
        upstream = load(ROOT.parent / "diagram-editor/licensing/asset-policy.json")["upstream"]
        for observation in runtime.components(service, archive_metadata, runtime_env, lock, upstream):
            if observation["component"] == "binary/chromium-headless-shell":
                notice = PurePosixPath(observation["origin"]["path"]).with_name("LICENSE.headless_shell")
                if not archive_metadata.get(str(notice)):
                    raise LicenseError(f"{service}: missing Chromium notices")
            add(observation)
        apk = apk_packages(archive_metadata.get(APK_DATABASE, b"").decode("utf-8"))
        deb = deb_packages(archive_metadata.get(DEB_DATABASE, b"").decode("utf-8"))
        os_packages = set()
        esbuild_seen = False
        for component in scanned:
            if component.get("purl") == "pkg:golang/github.com/evanw/esbuild" and not component.get("version"):
                for observation in runtime.esbuild_records(archive_metadata, lock, sbom):
                    add(observation)
                esbuild_seen = True
                continue
            if component.get("type") == "operating-system":
                continue
            if component.get("type") == "application" and not component.get("purl"):
                # Trivy emits these as path containers for the packages they contain.
                continue
            record = component_record(component, apk, deb)
            if record["component"].startswith(("apk/", "deb/")):
                query = urllib.parse.urlsplit(record["origin"]["purl"]).query
                os_packages.add((record["component"].rsplit("/", 1)[1], record["version"],
                                 dict(urllib.parse.parse_qsl(query)).get("arch")))
            if record["component"].startswith("npm/"):
                name = record["component"].removeprefix("npm/")
                if inputs := locked_origins.get((name, record["version"])):
                    record["origin"]["npmLock"] = inputs
            if APP_MANIFEST in wanted and component.get("purl") == project_purl and trivy_file(component) == APP_MANIFEST:
                body = archive_metadata.get(APP_MANIFEST)
                if body is None or json.loads(body) != project or record["declared"] != ["AGPL-3.0-only"]:
                    raise LicenseError(f"{service}: first-party package manifest does not match the release checkout")
                record["origin"].update(type="kw3", repository=PROJECT_REPOSITORY, path=f"{service}/package.json",
                                        manifestSha256=hashlib.sha256(body).hexdigest())
            add(record)
            if evidence is not None:
                proof = distribution_evidence(record, component, archive_metadata, apk)
                if proof:
                    evidence[service][identity(record)] = proof
        if not os_packages or os_packages != set(apk) | set(deb):
            raise LicenseError(f"{service}: SBOM and installed OS package inventory differ")
        if not esbuild_seen and (service == "file-api" or any(p.endswith("/bin/esbuild") for p in archive_metadata)):
            raise LicenseError(f"{service}: missing esbuild binary mapping")
        if path:
            bundled = list(bundled_components(archive_metadata.get(path, b"").decode("utf-8")))
            if not bundled:
                raise LicenseError(f"{service}: bundled notices {path} are missing or empty")
            for component in bundled:
                if inputs := locked_origins.get((component["origin"]["name"], component["version"])):
                    component["origin"]["npmLock"] = inputs
                add(component)
        if service == (policy or {}).get("diagramAssets"):
            for component in diagram_components(directory, image):
                add(component)
        images[service] = components
    if not images:
        raise LicenseError("The release manifest lists no images")
    return manifest, images


def trivy_file(component):
    return next((entry["value"] for entry in component.get("properties", [])
                 if entry["name"] == "aquasecurity:trivy:FilePath"), None)


def license_atoms(expression):
    return [part.strip(" ()") for part in re.split(r"\s+(?:OR|AND)\s+|,", expression)]


def evidence_valid(refs, base):
    if not isinstance(refs, list) or not refs:
        return False
    for reference in refs:
        if not isinstance(reference, dict) or not reference.get("path"):
            return False
        path = (base / reference.get("path", "")).resolve()
        if not path.is_relative_to(base.resolve()) or not path.is_file() or path.stat().st_size == 0:
            return False
        if hashlib.sha256(path.read_bytes()).hexdigest() != reference.get("sha256"):
            return False
    return True


def resolve_review(inventory, recorded, service, key):
    if "group" not in recorded:
        return recorded
    group = inventory.get("groups", {}).get(recorded["group"], {})
    if {"image": service, "identity": key} in group.get("members", []):
        return group
    return {}


def review_issues(review, base):
    if not evidence_valid(review.get("evidence"), base):
        return "missing or invalid component-specific licensing evidence"
    obligations = review.get("obligations")
    if not isinstance(obligations, list) or not obligations or not all(isinstance(item, str) and item.strip()
                                                                        for item in obligations):
        return "missing applicable obligations"
    return None


def observation_matches(recorded, actual):
    return all(recorded.get(field) == value for field, value in actual.items())


def evaluate(policy, inventory, images, evidence_base=ROOT.parent, *, evidence=None, packages=None, informational=None):
    notes = informational if informational is not None else []
    findings, source, counts = [], [], {}
    known = inventory.get("images", {}) if inventory.get("schemaVersion") == 2 else {}
    for service, components in sorted(images.items()):
        entries = known.get(service, {})
        tally = counts.setdefault(service, {})
        for key, actual in sorted(components.items()):
            label = f"{service}: {actual['component']}@{actual['version']}"
            recorded = entries.get(key)
            review = resolve_review(inventory, recorded or {}, service, key)
            approved = False
            proof = (evidence or {}).get(service, {}).get(key)
            for ref in review.get("evidence", []):
                path = ref.get("path", "")
                if path == "LICENSE" or path.startswith(("ci/npm-notices/", "ci/deb-evidence/",
                                                       "block-editor/public/INTER-LICENSE.txt")):
                    if not evidence_valid([ref], evidence_base):
                        findings.append(f"{label}: required notice missing or altered: {path}")
            if proof:
                proof["basis"] = "installed distribution metadata"
            if review.get("status") == "REJECTED" or (recorded or {}).get("status") == "REJECTED":
                findings.append(f"{label}: redistribution rejected")
            if (recorded or {}).get("individualReviewRequired"):
                notes.append(f"{label}: individual review requested")
            if recorded is None:
                notes.append(f"{service}: new component {actual['component']}@{actual['version']}")
            elif not observation_matches(recorded, actual):
                notes.append(f"{service}: licenses or metadata of {actual['component']} changed")
            elif review.get("status") not in {"APPROVED", "APPROVED_WITH_CONDITIONS"}:
                if not proof:
                    notes.append(f"{label} awaits review ({review.get('status', 'invalid group')})")
            elif issue := review_issues(review, evidence_base):
                notes.append(f"{label}: {issue}")
            elif review.get("declared") != actual["declared"]:
                notes.append(f"{label}: approval does not cover the declared license expression")
            else:
                approved = True

            if actual["version"].endswith("+dirty"):
                notes.append(f"{label} lacks reproducible source provenance")
            if not actual["version"]:
                findings.append(f"{label} is missing the exact version")
            origin = actual["origin"]
            if actual["component"].startswith(("apk/", "deb/")):
                qualifiers = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(origin["purl"]).query))
                if not all((qualifiers.get("distro"), qualifiers.get("arch"), origin["sourceName"],
                            origin["sourceVersion"])):
                    findings.append(f"{label} is missing distribution or source package revision metadata")

            expressions = review.get("licenses") if approved else actual["declared"]
            component = actual["component"]
            runtime_source = component in {"binary/node", "binary/chromium-headless-shell"}
            notice = {"binary/node": "node", "binary/chromium-headless-shell": "chromium",
                      "golang/github.com/evanw/esbuild": "esbuild", "npm/@esbuild/linux-x64": "esbuild",
                      "apk/alpine/nginx": "nginx", "npm/@npmcli/redact": "npmcli-redact"}.get(component)
            if notice:
                version = actual["version"].removeprefix("v").split("-r")[0]
                path = ROOT / "distribution-notices" / f"{notice}-{version}.txt"
                if not path.is_file() or not path.read_bytes().strip():
                    findings.append(f"{label}: missing distribution notice {path.name}")
            if (component, actual["version"]) == ("npm/@npmcli/redact", "4.0.0"):
                if not proof or proof.get("effectiveLicense") != "MIT":
                    findings.append(f"{label}: missing packaged MIT grant")
                else:
                    notes.append(f"{label}: ISC metadata, upstream LICENSE grants MIT")
                    expressions = ["MIT"]
            categories = set()
            if not expressions:
                notes.append(f"{service}: {actual['component']} has no license information")
            for expression in expressions or []:
                for name in license_atoms(expression):
                    if name.casefold() in {"sspl-1.0", "proprietary", "unlicensed", "non-commercial", "non-redistributable"}:
                        findings.append(f"{label}: unresolved redistribution terms {name}")
                    entry = policy["licenses"].get(name)
                    if entry is None or name.casefold() in AMBIGUOUS:
                        notes.append(f"{label} declares unknown or ambiguous license {name!r}")
                    else:
                        categories.add(entry["category"])
            for category in categories:
                tally[category] = tally.get(category, 0) + 1
            source_ref = review.get("source") if approved else None
            if origin.get("type") == "kw3":
                source_ref = "kw3"
                if expressions != ["AGPL-3.0-only"]:
                    findings.append(f"{label}: kw3 code requires its first-party AGPL-3.0-only terms")
            elif isinstance(source_ref, dict):
                source_ref = source_ref.get(f"{service}:{key}")
            if categories & SOURCE_CATEGORIES or source_ref or runtime_source:
                if not source_ref:
                    notes.append(f"{label}: no internal source reference, checking distribution packages")
                if source_ref != "kw3" and packages and source_ref not in packages:
                    source_ref = matching_source(actual, key, packages) or source_ref
                if not source_ref:
                    findings.append(f"{label}: corresponding source unavailable for this revision")
                source.append({"image": service, "identity": key, **actual, "licenses": expressions,
                               "source": source_ref})
        for key in sorted(set(entries) - set(components)):
            notes.append(f"{service}: {entries[key]['component']} was removed or changed version; update the inventory")
    for service in sorted(set(known) - set(images)):
        notes.append(f"Image {service} is in the inventory but not in the release")
    return findings, source, counts


def baseline(images, previous):
    old = previous.get("images", {}) if previous.get("schemaVersion") == 2 else {}
    result = {}
    for service, components in sorted(images.items()):
        entries = result.setdefault(service, {})
        for key, data in sorted(components.items()):
            prior = old.get(service, {}).get(key, {})
            if observation_matches(prior, data):
                entries[key] = prior
            else:
                entries[key] = {**data, "licenses": data["declared"], "evidence": [], "obligations": [],
                                "status": "PENDING"}
    document = {"schemaVersion": 2, "images": result}
    if "legacyPending" in previous:
        document["legacyPending"] = previous["legacyPending"]
    document["groups"] = previous.get("groups", {})
    return document


def write_reports(directory, data):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "license-summary.json").write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    (directory / "corresponding-source.json").write_text(json.dumps(data["correspondingSource"], indent=2) + "\n",
                                                         encoding="utf-8")
    lines = ["# Release image license check", "", f"Result: **{'passed' if data['passed'] else 'blocked'}**", "",
             "| Image | " + " | ".join(sorted(CATEGORIES)) + " |", "| --- |" + " --- |" * len(CATEGORIES)]
    for service, tally in sorted(data["counts"].items()):
        lines.append(f"| {service} | " + " | ".join(str(tally.get(c, 0)) for c in sorted(CATEGORIES)) + " |")
    lines += ["", f"Components with source obligations: {len(data['correspondingSource'])} "
              "(see corresponding-source.json)."]
    lines.append(f"Informational observations: {len(data['informational'])} (see license-summary.json).")
    if data["findings"]:
        shown = data["findings"][:200]
        lines += ["", "## Blocking findings", ""] + [f"- {item}" for item in shown]
        if len(data["findings"]) > len(shown):
            lines.append(f"- ... {len(data['findings']) - len(shown)} more in license-summary.json")
    (directory / "license-summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--policy", type=Path, default=POLICY)
    parser.add_argument("--inventory", type=Path, default=INVENTORY)
    sub = parser.add_subparsers(dest="command", required=True)
    check = sub.add_parser("check")
    check.add_argument("--images", type=Path, required=True)
    check.add_argument("--reports", type=Path, required=True)
    update = sub.add_parser("inventory")
    update.add_argument("--images", type=Path, required=True)
    update.add_argument("--write", action="store_true")
    args = parser.parse_args(argv)
    try:
        policy = load_policy(args.policy)
        evidence = {}
        manifest, images = read_images(args.images, policy, evidence)
        inventory = load(args.inventory) if args.inventory.exists() else {"images": {}}
        evidence_base = ROOT.parent if args.inventory.resolve() == INVENTORY else args.inventory.parent
        notes = []
        findings, source, counts = evaluate(policy, inventory, images, evidence_base,
                                            informational=notes, evidence=evidence, packages=load(ROOT / "source-packages.json")["packages"])
        if args.command == "inventory":
            for finding in notes + findings:
                print(finding)
            if args.write:
                document = baseline(images, inventory)
                args.inventory.write_text(json.dumps(document, indent=1, sort_keys=True) + "\n", encoding="utf-8")
                pending = sum(1 for c in document["images"].values() for e in c.values() if e.get("status") == "PENDING")
                print(f"Wrote {args.inventory.name}; {pending} entries await review")
            return
        data = {"informational": notes, "distributionEvidence": evidence, "generatedAt": datetime.now(timezone.utc).isoformat(), "version": manifest.get("version"),
                "revision": manifest.get("revision"), "gitTag": manifest.get("gitTag"),
                "images": manifest["images"], "passed": not findings, "findings": findings, "counts": counts, "correspondingSource": source}
        summary = write_reports(args.reports, data)
        if os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as handle:
                handle.write(summary + "\n")
    except (LicenseError, OSError, ValueError, KeyError, TypeError, tarfile.TarError) as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        raise SystemExit(1)
    for finding in findings[:100]:
        print(f"BLOCKED: {finding}", file=sys.stderr)
    if findings:
        raise SystemExit(1)
    print("license check: passed")


if __name__ == "__main__":
    main()
