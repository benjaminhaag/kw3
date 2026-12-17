#!/usr/bin/env python3
"""Licensing inventory, filtering and distribution checks for the kw3 Diagram Editor.

The checked-in policy decides which upstream draw.io content may be distributed.
Every command fails closed: unknown, changed or unreviewed content stops the
build, and no command grants a redistribution approval.

Commands
  inventory      Compare an upstream checkout with the reviewed baseline. With
                 --write, record the differences as unreviewed baseline entries.
  verify-upstream  Fail unless the checkout matches the reviewed baseline and policy.
  filter         Remove or neutralise excluded content in an upstream checkout.
  verify-dist    Check a built web root before it is copied into an image.
  verify-image   Check every layer of an OCI image archive.
"""

import argparse
import base64
import binascii
from datetime import datetime, timezone
import fnmatch
import hashlib
import io
import json
import re
import sys
import tarfile
import urllib.parse
import zlib
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
POLICY = HERE / "asset-policy.json"
INVENTORY = HERE / "upstream-inventory.json"
NOTICES = HERE / "THIRD-PARTY-NOTICES.md"
WEBAPP = "src/main/webapp"
WEB_ROOT = "usr/share/nginx/html"

STATUSES = {"PENDING", "APPROVED", "APPROVED_WITH_CONDITIONS", "REJECTED"}
DISPOSITIONS = {"KEEP", "REMOVE", "REPLACE", "PARTIAL_KEEP"}
DISTRIBUTABLE = {"APPROVED", "APPROVED_WITH_CONDITIONS"}
KEEPING = {"KEEP", "PARTIAL_KEEP"}
FAMILY_FIELDS = {
    "id", "name", "assetType", "publisher", "license", "evidence", "conditions", "attribution",
    "trademark", "modification", "dependencies", "disposition", "status", "reason", "compatibility",
    "decision", "match", "sidebarIds", "stub", "replace", "cut", "markers", "kind",
}
REQUIRED_FIELDS = FAMILY_FIELDS - {"decision", "sidebarIds", "stub", "replace", "cut", "markers", "kind"}
TEXT_SUFFIXES = {".js", ".xml", ".html", ".css", ".svg", ".json", ".txt", ".md", ".map"}
STENCIL_LINE = re.compile(r"^f\['([^']+)'\] = '([A-Za-z0-9+/=]*)';$", re.M)
STENCIL_KEY = re.compile(r"\bf\[\s*['\"]([A-Za-z0-9_./-]+\.xml)['\"]\s*\]\s*=")
DATA_URI = re.compile(
    r"data:image/([a-zA-Z0-9.+-]+)((?:;[a-zA-Z0-9.+=-]+)*?)(;base64)?,"
    r"([A-Za-z0-9+/=%._~!$&*:@?#\[\]-]+)"
)
SHAPE_REF = re.compile(r"shape=(mxgraph\.[A-Za-z0-9_.\-]+)")
IMAGE_REF = re.compile(r"image=((?:img|images|stencils)/[A-Za-z0-9_./\-]+)")
REMOTE_REF = re.compile(r"(?:image|fontSource)=(?:https?:|https?%3A)|extFonts=\"[^\"]*https?:", re.I)
REGISTER = re.compile(r"registerShape\(\s*(?:['\"]([^'\"]+)['\"]|([A-Za-z0-9_$.]+))")
SHAPE_NAME = re.compile(r"([A-Za-z0-9_$]+)\.prototype\.cst\.([A-Z0-9_]+)\s*=\s*['\"]([^'\"]+)['\"]")
LIBRARY = re.compile(r"mxStencilRegistry\.libraries\['([^']+)'\]\s*=\s*\[([^\]]*)\]")
LIBRARY_PATH = re.compile(r"(SHAPES_PATH|STENCIL_PATH)\s*\+\s*'/([^']+)'")
MIN_EMBEDDED = 64


class GateError(Exception):
    """A blocking licensing finding."""


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def load_json(path):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise GateError(f"Cannot read {path}: {error}") from error


# Policy -------------------------------------------------------------------

def load_policy(path=POLICY):
    policy = load_json(path)
    problems = []
    if policy.get("schemaVersion") != 1:
        problems.append("Unsupported policy schemaVersion")
    upstream = policy.get("upstream") or {}
    if not re.fullmatch(r"[0-9a-f]{40}", upstream.get("revision", "")):
        problems.append("Policy does not pin a full upstream revision")
    families = policy.get("families")
    if not isinstance(families, list) or not families:
        problems.append("Policy has no families")
        families = []
    seen = set()
    for family in families:
        ident = family.get("id", "?")
        missing = REQUIRED_FIELDS - family.keys()
        unknown = family.keys() - FAMILY_FIELDS
        if missing:
            problems.append(f"{ident}: missing {', '.join(sorted(missing))}")
        if unknown:
            problems.append(f"{ident}: unknown fields {', '.join(sorted(unknown))}")
        if ident in seen:
            problems.append(f"{ident}: duplicate family id")
        seen.add(ident)
        if family.get("status") not in STATUSES:
            problems.append(f"{ident}: invalid status {family.get('status')!r}")
        if family.get("disposition") not in DISPOSITIONS:
            problems.append(f"{ident}: invalid disposition {family.get('disposition')!r}")
        if family.get("status") in DISTRIBUTABLE and not family.get("evidence"):
            problems.append(f"{ident}: distributable family without licensing evidence")
        if family.get("status") == "APPROVED_WITH_CONDITIONS" and not family.get("conditions"):
            problems.append(f"{ident}: conditional approval without conditions")
        if family.get("decision") and family["decision"] not in (policy.get("decisions") or {}):
            problems.append(f"{ident}: unknown decision {family['decision']}")
        match = family.get("match") or {}
        if not any(match.get(key) for key in ("files", "stencils")):
            problems.append(f"{ident}: no members")
    for family in families:
        for dependency in family.get("dependencies") or []:
            if dependency not in seen:
                problems.append(f"{family.get('id')}: unknown dependency {dependency}")
    if problems:
        raise GateError("Invalid asset policy:\n  " + "\n  ".join(problems))
    return policy


def distributable(family):
    return family["status"] in DISTRIBUTABLE and family["disposition"] in KEEPING


def evidence_problems(policy, base=None):
    base = base or HERE
    problems = []
    for family in policy["families"]:
        if not distributable(family):
            continue
        for item in family["evidence"]:
            if not item.startswith(("http://", "https://")) and not (base / item).is_file():
                problems.append(f"{family['id']}: missing evidence {item}")
    for text in policy.get("licenseTexts", []):
        if not (base / text["evidence"]).is_file():
            problems.append(f"license text {text['path']}: missing evidence {text['evidence']}")
        elif sha256((base / text["evidence"]).read_bytes()) != text["sha256"]:
            problems.append(f"license text {text['path']}: evidence copy differs from the reviewed text")
    return problems


def condition_problems(policy, notices_text):
    problems = []
    for family in policy["families"]:
        if not distributable(family):
            continue
        for condition in family.get("conditions") or []:
            kind, _, value = condition.partition(":")
            if kind == "notice":
                if f"<!-- notice:{value} -->" not in notices_text:
                    problems.append(f"{family['id']}: required attribution notice:{value} is missing")
            elif kind == "decision":
                decision = (policy.get("decisions") or {}).get(value, {})
                if decision.get("status") not in DISTRIBUTABLE:
                    problems.append(f"{family['id']}: condition requires an approved decision for {value}")
            elif kind == "license-text":
                if value not in {text["path"] for text in policy.get("licenseTexts", [])}:
                    problems.append(f"{family['id']}: condition refers to unreviewed license text {value}")
            else:
                problems.append(f"{family['id']}: unknown condition {condition}")
    return problems


def classify(policy, kind, name):
    """Return the first family whose pattern matches an item."""
    key = "stencils" if kind == "stencil" else "files"
    for family in policy["families"]:
        for pattern in (family.get("match") or {}).get(key, []):
            if fnmatch.fnmatchcase(name, pattern):
                return family
    return None


# Upstream content ----------------------------------------------------------

def unescape_js(text):
    return re.sub(r"\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)", lambda m: (
        chr(int(m.group(1)[1:], 16)) if m.group(1)[0] in "ux" and len(m.group(1)) > 1 else m.group(1)
    ), text)


def embedded_assets(text):
    """Yield (sha256, length) for each substantial embedded image."""
    found = {}
    for match in DATA_URI.finditer(text):
        payload = match.group(4)
        if match.group(3):
            payload = re.sub(r"[^A-Za-z0-9+/=]", "", payload)
            if len(payload) < MIN_EMBEDDED:
                continue
            try:
                data = base64.b64decode(payload + "=" * (-len(payload) % 4), validate=False)
            except (binascii.Error, ValueError):
                data = payload.encode()
        else:
            if len(payload) < MIN_EMBEDDED:
                continue
            data = urllib.parse.unquote_to_bytes(payload)
        digest = sha256(data)
        found[digest] = len(data)
    return found


def decode_diagram(text):
    """Return the readable XML of a draw.io file, inflating compressed pages."""
    pieces = [text]
    for match in re.finditer(r"<diagram\b[^>]*>([^<]+)</diagram>", text):
        content = match.group(1).strip()
        try:
            raw = zlib.decompress(base64.b64decode(content), -15)
            pieces.append(urllib.parse.unquote(raw.decode("utf-8", "replace")))
        except (binascii.Error, ValueError, zlib.error):
            continue
    return "\n".join(pieces)


def stencil_entries(text):
    text = text.replace("\r\n", "\n")
    return {key: sha256(payload.encode()) for key, payload in STENCIL_LINE.findall(text)}


def iter_tree(root):
    for path in sorted(root.rglob("*")):
        if path.is_file():
            yield path.relative_to(root).as_posix(), path


def scan_checkout(checkout):
    """Inventory items of an upstream checkout, keyed by item id."""
    checkout = Path(checkout)
    webapp = checkout / WEBAPP
    if not webapp.is_dir():
        raise GateError(f"{checkout} is not a draw.io checkout")
    items = {}
    for name in ("LICENSE", "README.md", "VERSION"):
        data = (checkout / name).read_bytes()
        items[f"file:/{name}"] = {"kind": "file", "path": f"/{name}", "sha256": sha256(data), "size": len(data)}
    for rel, path in iter_tree(webapp):
        data = path.read_bytes()
        items[f"file:{rel}"] = {"kind": "file", "path": rel, "sha256": sha256(data), "size": len(data)}
        if path.suffix.lower() in TEXT_SUFFIXES:
            text = data.decode("utf-8", "replace")
            if rel == "js/stencils.min.js":
                for key, digest in stencil_entries(text).items():
                    items[f"stencil:{key}"] = {"kind": "stencil", "path": key, "container": rel, "sha256": digest}
                continue
            if rel.startswith("templates/") and rel.endswith(".xml"):
                text = decode_diagram(text)
            for digest, size in embedded_assets(text).items():
                items[f"embedded:{rel}#{digest[:16]}"] = {
                    "kind": "embedded", "path": rel, "container": rel, "sha256": digest, "size": size,
                }
    return items


def assign(policy, items):
    unknown = []
    for ident, item in items.items():
        name = item["container"] if item["kind"] == "embedded" else item["path"]
        family = classify(policy, "stencil" if item["kind"] == "stencil" else "file", name)
        item["family"] = family["id"] if family else None
        if family is None:
            unknown.append(ident)
    return unknown


# Dependency analysis --------------------------------------------------------

class Providers:
    """Resolves shape and image references to the upstream items providing them."""

    def __init__(self, webapp, stencils):
        self.stencils = set(stencils)
        self.registered = {}
        self.libraries = {}
        constants = {}
        for rel, path in iter_tree(webapp):
            if path.suffix != ".js" or rel.endswith(".min.js") or "/sidebar/" in rel:
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
            for owner, constant, value in SHAPE_NAME.findall(text):
                constants[f"{owner}.prototype.cst.{constant}"] = value
            for literal, symbol in REGISTER.findall(text):
                name = literal or constants.get(symbol)
                if name:
                    self.registered.setdefault(name.lower(), rel)
            if rel == "js/diagramly/Editor.js":
                for basename, body in LIBRARY.findall(text):
                    self.libraries[basename] = [
                        ("shapes/" if root == "SHAPES_PATH" else "stencil:") + target
                        for root, target in LIBRARY_PATH.findall(body)
                    ]

    def resolve(self, shape):
        """Return the item ids that provide a shape, or None if nothing does."""
        name = shape.lower()
        if name in self.registered:
            return [f"file:{self.registered[name]}"]
        parts = shape.split(".")
        if len(parts) >= 3:
            basename = "/".join(parts[1:-1])
            if f"{basename}.xml" in self.stencils:
                return [f"stencil:{basename}.xml"]
            if basename in self.libraries:
                return [
                    f"stencil:{target[len('stencil:'):]}" if target.startswith("stencil:") else f"file:{target}"
                    for target in self.libraries[basename]
                ]
        return None


def references(text):
    shapes = set(SHAPE_REF.findall(text))
    images = {ref for ref in IMAGE_REF.findall(text)}
    return shapes, images


def dependency_report(policy, checkout, items):
    """Find kept content that depends on content the policy excludes."""
    webapp = Path(checkout) / WEBAPP
    families = {family["id"]: family for family in policy["families"]}
    kept = lambda ident: ident in items and families.get(items[ident]["family"]) and distributable(
        families[items[ident]["family"]])
    providers = Providers(webapp, [i["path"] for i in items.values() if i["kind"] == "stencil"])
    problems = []
    templates = {}
    for ident, item in sorted(items.items()):
        if item["kind"] != "file" or not kept(ident):
            continue
        rel = item["path"]
        is_template = rel.startswith("templates/") and rel.endswith(".xml") and rel != "templates/index.xml"
        if not (rel.startswith("js/diagramly/sidebar/Sidebar-") or is_template):
            continue
        text = (webapp / rel).read_text(encoding="utf-8", errors="replace")
        if is_template:
            text = decode_diagram(text)
        stubs = families[item["family"]].get("stub")
        if stubs:
            # Members the filter neutralises do not count as dependencies.
            text = stub_members(text, set(stubs))[0]
        for change in families[item["family"]].get("replace") or []:
            # Reviewed replacements the filter applies to this file, e.g. removed palette entries.
            if change["file"] != rel:
                continue
            if text.count(change["old"]) != 1:
                problems.append(f"{rel}: reviewed replacement for {item['family']} does not apply")
                continue
            text = text.replace(change["old"], change["new"])
        shapes, images = references(text)
        missing = set()
        for shape in shapes:
            provided = providers.resolve(shape)
            if provided and not any(kept(p) for p in provided):
                missing.add(f"shape {shape}")
        for image in images:
            if f"file:{image}" in items and not kept(f"file:{image}"):
                missing.add(f"image {image}")
        if is_template:
            if embedded_assets(text):
                missing.add("unreviewed embedded images")
            if REMOTE_REF.search(text):
                missing.add("remote images or fonts")
            templates[rel] = sorted(missing)
        if missing:
            problems.append(f"{rel} references excluded content: {', '.join(sorted(missing)[:8])}")
    return problems, templates, providers


# Inventory baseline -------------------------------------------------------

def family_digest(policy, family, members):
    evidence = {path: sha256((HERE / path).read_bytes()) for path in family["evidence"]
                if not path.startswith(("https://", "http://"))}
    if distributable(family) and (not evidence or not family["publisher"] or not family["license"]):
        raise GateError(f"{family['id']}: incomplete family evidence")
    return sha256(json.dumps([policy["upstream"], family, evidence, members],
                             sort_keys=True).encode())


def verified_baseline(policy):
    baseline = load_json(INVENTORY)
    for item in baseline["items"].values():
        item.pop("familyVerified", None)
    reviews = HERE / "family-review.json"
    if not reviews.exists():
        return baseline
    decisions = load_json(reviews)
    for family in policy["families"]:
        key = family["id"]
        members = {k: v for k, v in baseline["items"].items()
                   if v.get("family") == key and not v.get("individualReviewRequired")}
        if key not in decisions or not members:
            continue
        if not (distributable(family) or
                (family["status"] == "REJECTED" and family["disposition"] == "REMOVE")):
            raise GateError(f"{key}: unresolved family decision")
        if decisions[key] != family_digest(policy, family, members):
            raise GateError(f"{key}: family evidence or membership changed")
        for item in members.values():
            item["familyVerified"] = True
    return baseline


def compare(baseline, items):
    old = baseline.get("items", {})
    added = sorted(set(items) - set(old))
    removed = sorted(set(old) - set(items))
    changed = sorted(k for k in set(items) & set(old) if items[k]["sha256"] != old[k]["sha256"])
    reassigned = sorted(
        k for k in set(items) & set(old) if k not in changed and items[k].get("family") != old[k].get("family"))
    unreviewed = sorted(k for k, v in old.items() if k in items and not (v.get("reviewed") or v.get("familyVerified")))
    return {"added": added, "removed": removed, "changed": changed, "reassigned": reassigned, "unreviewed": unreviewed}


def renamed(diff, baseline, items):
    old = {baseline["items"][k]["sha256"]: k for k in diff["removed"]}
    return {k: old[items[k]["sha256"]] for k in diff["added"] if items[k]["sha256"] in old}


def upstream_problems(policy, checkout, items, baseline):
    problems = []
    revision = (Path(checkout) / ".git").exists() and _git_head(checkout)
    if revision and revision != policy["upstream"]["revision"]:
        problems.append(f"Upstream revision {revision} differs from the reviewed {policy['upstream']['revision']}")
    if baseline.get("revision") != policy["upstream"]["revision"]:
        problems.append("Inventory baseline was recorded for a different upstream revision")
    for text in policy.get("licenseTexts", []):
        ident = f"file:{text['path']}"
        if ident not in items:
            problems.append(f"License text {text['path']} is missing upstream")
        elif items[ident]["sha256"] != text["sha256"]:
            problems.append(f"License text {text['path']} changed and needs review")
    license_like = re.compile(r"(^|/)(LICEN[CS]E|COPYING|NOTICE)[^/]*$", re.I)
    reviewed_texts = {f"file:{t['path']}" for t in policy.get("licenseTexts", [])}
    for ident, item in items.items():
        if item["kind"] == "file" and license_like.search(item["path"]) and ident not in reviewed_texts:
            problems.append(f"Unreviewed license file {item['path']}")
    unknown = [k for k, v in items.items() if v.get("family") is None]
    problems += [f"Unknown upstream asset {k}" for k in unknown[:50]]
    if len(unknown) > 50:
        problems.append(f"... {len(unknown) - 50} more unknown assets")
    diff = compare(baseline, items)
    moves = renamed(diff, baseline, items)
    for label in ("added", "removed", "changed", "reassigned", "unreviewed"):
        entries = diff[label]
        for ident in entries[:30]:
            note = f" (renamed from {moves[ident]})" if ident in moves else ""
            problems.append(f"Inventory {label}: {ident}{note}")
        if len(entries) > 30:
            problems.append(f"... {len(entries) - 30} more {label} entries")
    return problems, diff


def _git_head(checkout):
    head = (Path(checkout) / ".git" / "HEAD").read_text().strip()
    if head.startswith("ref: "):
        ref = Path(checkout) / ".git" / head[5:]
        if ref.exists():
            return ref.read_text().strip()
        packed = Path(checkout) / ".git" / "packed-refs"
        for line in packed.read_text().splitlines() if packed.exists() else []:
            if line.endswith(head[5:]):
                return line.split()[0]
        return None
    return head


def baseline_document(policy, items, previous=None):
    previous = (previous or {}).get("items", {})
    entries = {}
    for ident, item in sorted(items.items()):
        entry = {k: item[k] for k in ("kind", "path", "container", "sha256", "size", "family") if k in item}
        old = previous.get(ident)
        # A reviewer sets reviewed=true in the diff; changes never inherit it.
        entry["reviewed"] = bool(old and old.get("reviewed") and old["sha256"] == item["sha256"]
                                 and old.get("family") == item["family"])
        if old and old.get("individualReviewRequired"):
            entry["individualReviewRequired"] = True
        entries[ident] = entry
    return {
        "schemaVersion": 1,
        "repository": policy["upstream"]["repository"],
        "version": policy["upstream"]["version"],
        "revision": policy["upstream"]["revision"],
        "items": entries,
    }


# Filtering -----------------------------------------------------------------

def find_block(text, start):
    """Return the index after the brace block opening at or after start."""
    index = text.index("{", start)
    depth = 0
    quote = None
    i = index
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif text.startswith("//", i):
            i = text.index("\n", i)
            continue
        elif text.startswith("/*", i):
            i = text.index("*/", i) + 2
            continue
        elif ch in "'\"`":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return index, i + 1
        i += 1
    raise GateError("Unbalanced block while filtering")


def stub_members(text, names=None):
    """Replace Sidebar prototype members with empty implementations."""
    pattern = re.compile(r"Sidebar\.prototype\.([A-Za-z0-9_$]+)\s*=\s*")
    out, position, stubbed = [], 0, []
    for match in pattern.finditer(text):
        if match.start() < position:
            continue
        name = match.group(1)
        if names is not None and name not in names:
            continue
        value = match.end()
        if text.startswith("function", value):
            begin, end = find_block(text, value)
            out.append(text[position:begin] + "{}")
        elif text[value] == "[":
            end = _matching(text, value, "[", "]")
            out.append(text[position:value] + "[]")
        else:
            continue
        position = end
        stubbed.append(name)
    out.append(text[position:])
    return "".join(out), stubbed


def _matching(text, start, opening, closing):
    depth, quote, i = 0, None, start
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = None
        elif ch in "'\"":
            quote = ch
        elif ch == opening:
            depth += 1
        elif ch == closing:
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise GateError("Unbalanced array while filtering")


def plan(policy, items):
    families = {family["id"]: family for family in policy["families"]}
    excluded = {k: v for k, v in items.items() if not distributable(families[v["family"]])}
    return families, excluded


def filter_checkout(policy, checkout, items):
    """Apply the policy to an upstream checkout in place and return a record."""
    webapp = Path(checkout) / WEBAPP
    families, excluded = plan(policy, items)
    record = {"removedFiles": [], "removedStencils": [], "stubbedSidebars": {}, "replacements": [],
              "enabledLibraries": []}
    sidebars = []
    for ident, item in sorted(excluded.items()):
        if item["kind"] != "file" or item["path"].startswith("/"):
            continue
        if item["path"].startswith("js/diagramly/sidebar/Sidebar-"):
            sidebars.append(item["path"])
            continue
        (webapp / item["path"]).unlink()
        record["removedFiles"].append(item["path"])
    for rel in sidebars:
        path = webapp / rel
        text, stubbed = stub_members(path.read_text(encoding="utf-8"))
        if not stubbed:
            raise GateError(f"No Sidebar members found to neutralise in {rel}")
        path.write_text(f"// kw3: content excluded by diagram-editor/licensing/asset-policy.json\n{text}",
                        encoding="utf-8")
        record["stubbedSidebars"][rel] = stubbed
    for family in policy["families"]:
        if not distributable(family) or not family.get("stub"):
            continue
        for pattern in family["match"]["files"]:
            for rel in fnmatch.filter([i["path"] for i in items.values() if i["kind"] == "file"], pattern):
                if not rel.startswith("js/diagramly/sidebar/Sidebar-"):
                    continue
                path = webapp / rel
                text, stubbed = stub_members(path.read_text(encoding="utf-8"), set(family["stub"]))
                if set(stubbed) != set(family["stub"]):
                    raise GateError(f"{rel}: could not neutralise {sorted(set(family['stub']) - set(stubbed))}")
                path.write_text(text, encoding="utf-8")
                record["stubbedSidebars"][rel] = stubbed
    for family in policy["families"]:
        if distributable(family):
            continue
        # Inline registrations of an excluded family inside shared upstream code.
        for cut in family.get("cut") or []:
            path = webapp / cut["file"]
            text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
            if text.count(cut["start"]) != 1:
                raise GateError(f"{cut['file']}: reviewed cut for {family['id']} does not apply")
            start = text.index(cut["start"])
            end = text.find(cut["end"], start)
            if end < 0:
                raise GateError(f"{cut['file']}: end of reviewed cut for {family['id']} not found")
            path.write_text(text[:start] + text[end:], encoding="utf-8")
            record["replacements"].append(f"{family['id']}: cut from {cut['file']}")
    for family in policy["families"]:
        if not distributable(family):
            continue
        for change in family.get("replace") or []:
            path = webapp / change["file"]
            text = path.read_text(encoding="utf-8")
            if text.count(change["old"]) != 1:
                raise GateError(f"{change['file']}: reviewed replacement for {family['id']} does not apply")
            path.write_text(text.replace(change["old"], change["new"]), encoding="utf-8")
            record["replacements"].append(f"{family['id']}: {change['file']}")
    stencils = webapp / "js/stencils.min.js"
    text = stencils.read_text(encoding="utf-8").replace("\r\n", "\n")
    for ident, item in sorted(excluded.items()):
        if item["kind"] != "stencil":
            continue
        line = re.compile(r"^f\['" + re.escape(item["path"]) + r"'\] = '[A-Za-z0-9+/=]*';\n", re.M)
        text, count = line.subn("", text)
        if count != 1:
            raise GateError(f"Cannot remove stencil {item['path']}")
        record["removedStencils"].append(item["path"])
    stencils.write_text(text, encoding="utf-8")
    # The catalog lists only distributed templates and no remote library sets.
    index_path = webapp / "templates/index.xml"
    index = index_path.read_text(encoding="utf-8")
    index, clibs = re.subn(r"<clibs name=\"[^\"]*\">.*?</clibs>\n?", "", index, flags=re.S)
    record["removedRemoteLibraryLists"] = clibs
    withdrawn = []
    def keep_template(match):
        if (webapp / "templates" / match.group(1)).exists():
            return match.group(0)
        withdrawn.append(match.group(1))
        return ""
    index = re.sub(r"<template url=\"([^\"]+)\"[^>]*/>\n?", keep_template, index)
    record["withdrawnTemplates"] = withdrawn
    index = re.sub(r" clibs=\"[^\"]*\"", "", index)
    index_path.write_text(index, encoding="utf-8")
    # Show only libraries whose content is distributed.
    enabled = sorted({sid for f in policy["families"] if distributable(f) for sid in f.get("sidebarIds", [])})
    sidebar = webapp / "js/diagramly/sidebar/Sidebar.js"
    source = sidebar.read_text(encoding="utf-8")
    source, count = re.subn(r"Sidebar\.prototype\.enabledLibraries = null;",
                            "Sidebar.prototype.enabledLibraries = " + json.dumps(enabled) + ";", source)
    if count != 1:
        raise GateError("Cannot restrict Sidebar.prototype.enabledLibraries")
    sidebar.write_text(source, encoding="utf-8")
    record["enabledLibraries"] = enabled
    return record


# Distribution checks --------------------------------------------------------

def exclusion_index(policy, baseline):
    families = {family["id"]: family for family in policy["families"]}
    blocked = {"paths": set(), "hashes": {}, "stencils": set(), "embedded": {}}
    allowed = {"hashes": set(), "embedded": set(), "stencils": set()}
    for ident, item in baseline["items"].items():
        family = families.get(item.get("family"))
        ok = family is not None and distributable(family) and (item.get("reviewed") or item.get("familyVerified"))
        if item["kind"] == "file":
            (allowed["hashes"].add(item["sha256"]) if ok else
             blocked["hashes"].setdefault(item["sha256"], ident))
            if not ok:
                blocked["paths"].add(item["path"])
        elif item["kind"] == "stencil":
            (allowed["stencils"] if ok else blocked["stencils"]).add(item["path"])
        else:
            if ok:
                allowed["embedded"].add(item["sha256"])
            else:
                blocked["embedded"].setdefault(item["sha256"], ident)
    # Content shared by an allowed and an excluded item stays allowed, e.g. an
    # identical generic image used by two libraries.
    for digest in list(blocked["hashes"]):
        if digest in allowed["hashes"]:
            del blocked["hashes"][digest]
    for digest in list(blocked["embedded"]):
        if digest in allowed["embedded"]:
            del blocked["embedded"][digest]
    return blocked, allowed


def check_files(policy, baseline, files, generated, local, local_hashes=frozenset()):
    """Check (path, bytes) pairs of a distribution. Returns findings.

    Embedded content identical to a distributed kw3 file (local_hashes), such as
    the kw3 logo inlined into the editor, counts as kw3 content.
    """
    blocked, allowed = exclusion_index(policy, baseline)
    markers = [(marker, family["id"]) for family in policy["families"] if not distributable(family)
               for marker in family.get("markers") or []]
    findings = []
    for rel, data in files:
        digest = sha256(data)
        if markers and PurePosixPath(rel).suffix.lower() in TEXT_SUFFIXES:
            body = data.decode("utf-8", "replace")
            findings += [f"Reference to excluded family {ident} ({marker!r}) in {rel}"
                         for marker, ident in markers if marker in body]
        if rel in blocked["paths"] and not _generated(rel, generated) and digest not in allowed["hashes"]:
            findings.append(f"Excluded asset distributed at {rel}")
        if digest in blocked["hashes"]:
            findings.append(f"Excluded content {blocked['hashes'][digest]} distributed as {rel}")
        known = digest in allowed["hashes"] or _generated(rel, generated) or _local(rel, local)
        if not known:
            findings.append(f"Unknown distributed file {rel}")
        if PurePosixPath(rel).suffix.lower() in TEXT_SUFFIXES:
            text = data.decode("utf-8", "replace")
            for key in set(STENCIL_KEY.findall(text)):
                if key in blocked["stencils"]:
                    findings.append(f"Excluded stencil family {key} in {rel}")
                elif key not in allowed["stencils"]:
                    findings.append(f"Unknown stencil family {key} in {rel}")
            if known and digest in allowed["hashes"] and not _generated(rel, generated):
                continue
            if rel.startswith("templates/"):
                text = decode_diagram(text)
            for embedded in embedded_assets(unescape_js(text)) | embedded_assets(text):
                if embedded in blocked["embedded"]:
                    findings.append(f"Excluded embedded asset {blocked['embedded'][embedded]} in {rel}")
                elif embedded not in allowed["embedded"] and embedded not in local_hashes and not _local(rel, local):
                    findings.append(f"Unknown embedded asset {embedded[:16]} in {rel}")
    return findings


def _generated(rel, generated):
    return any(fnmatch.fnmatchcase(rel, pattern) for pattern in generated)


def _local(rel, local):
    return any(fnmatch.fnmatchcase(rel, pattern) for pattern in local)


def notice_findings(policy, files):
    names = dict(files)
    findings = []
    distribution = policy["distribution"]
    notices = names.get(distribution["notices"])
    if notices is None:
        findings.append(f"Missing {distribution['notices']}")
    else:
        findings += condition_problems(policy, notices.decode("utf-8", "replace"))
    required_files = list(distribution["requiredFiles"])
    conditional_files = distribution.get("requiredFilesWhenDistributed", {})
    for family in policy["families"]:
        if distributable(family):
            required_files.extend(conditional_files.get(family["id"], []))
    for required in required_files:
        if required not in names:
            findings.append(f"Missing required notice file {required}")
    return findings


def dist_files(root):
    root = Path(root)
    return [(rel, path.read_bytes()) for rel, path in iter_tree(root)]


def oci_layers(archive):
    """Yield (layer digest, tarfile) for each layer of a single-image OCI archive."""
    if not Path(archive).is_file():
        raise GateError(f"Image archive {archive} is missing; the image build did not produce it")
    try:
        oci = tarfile.open(archive)
    except tarfile.TarError as error:
        raise GateError(f"Image archive {archive} is not a readable OCI archive: {error}") from error
    with oci:
        def blob(digest):
            algorithm, value = digest.split(":", 1)
            return oci.extractfile(f"blobs/{algorithm}/{value}").read()
        manifest = json.loads(oci.extractfile("index.json").read())
        # Follow nested indexes to the single image manifest, skipping attestations.
        while "manifests" in manifest:
            images = [d for d in manifest["manifests"] if (d.get("annotations") or {}).get(
                "vnd.docker.reference.type") != "attestation-manifest"]
            if len(images) != 1:
                raise GateError(f"{archive} must contain exactly one image manifest")
            manifest = json.loads(blob(images[0]["digest"]))
        for layer in manifest["layers"]:
            data = blob(layer["digest"])
            if layer["mediaType"].endswith("+zstd"):
                raise GateError(f"Unsupported zstd layer {layer['digest']}")
            yield layer["digest"], tarfile.open(fileobj=io.BytesIO(data))


def image_files(archive):
    """Every regular file of every layer, including files a later layer deletes."""
    for digest, layer in oci_layers(archive):
        with layer:
            for member in layer:
                if not member.isfile():
                    continue
                name = member.name.lstrip("./")
                yield digest, name, layer.extractfile(member).read()


# Reports -------------------------------------------------------------------

def write_report(path, title, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.with_suffix(".json").write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    lines = [f"# {title}", "", f"Result: **{'passed' if data['passed'] else 'blocked'}**", ""]
    for key in ("upstream", "image", "summary"):
        if key in data:
            lines += [f"- {key}: `{json.dumps(data[key], sort_keys=True)}`"]
    if data.get("findings"):
        lines += ["", "## Blocking findings", ""] + [f"- {item}" for item in data["findings"]]
    lines.append("")
    path.with_suffix(".md").write_text("\n".join(lines), encoding="utf-8")


def summary(policy, items):
    families = {family["id"]: family for family in policy["families"]}
    counts = {}
    for item in items.values():
        family = families.get(item.get("family"))
        state = "distributed" if family and distributable(family) else "excluded"
        bucket = counts.setdefault(item["kind"], {"distributed": 0, "excluded": 0})
        bucket[state] += 1
    return counts


def validate_report(path):
    """Reject missing or malformed compliance reports."""
    data = load_json(path)
    if not isinstance(data, dict) or not {"passed", "findings", "generatedAt", "command"} <= data.keys():
        raise GateError(f"Invalid compliance report {path}")
    if not isinstance(data["findings"], list) or data["passed"] != (not data["findings"]):
        raise GateError(f"Inconsistent compliance report {path}")
    return data


# Commands -------------------------------------------------------------------

def finish(args, command, findings, extra=None):
    data = {"command": command, "generatedAt": datetime.now(timezone.utc).isoformat(),
            "passed": not findings, "findings": findings, **(extra or {})}
    if args.report:
        write_report(args.report, f"Diagram Editor licensing: {command}", data)
    for finding in findings:
        print(f"BLOCKED: {finding}", file=sys.stderr)
    if findings:
        raise SystemExit(1)
    print(f"{command}: passed")


def command_inventory(args, policy):
    items = scan_checkout(args.checkout)
    assign(policy, items)
    baseline = load_json(INVENTORY) if INVENTORY.exists() else {"items": {}}
    diff = compare(baseline, items)
    moves = renamed(diff, baseline, items)
    document = baseline_document(policy, items, baseline)
    for label, entries in diff.items():
        for ident in entries:
            note = f" (renamed from {moves[ident]})" if ident in moves else ""
            print(f"{label}: {ident} -> {items.get(ident, baseline['items'].get(ident, {})).get('family')}{note}")
    if args.write:
        INVENTORY.write_text(json.dumps(document, indent=1, sort_keys=True) + "\n", encoding="utf-8")
        pending = sum(1 for item in document["items"].values() if not item["reviewed"])
        print(f"Wrote {INVENTORY.name}: {len(document['items'])} items, {pending} awaiting review")
    print(json.dumps(summary(policy, items)))


def command_verify_upstream(args, policy):
    items = scan_checkout(args.checkout)
    assign(policy, items)
    baseline = verified_baseline(policy)
    findings, diff = upstream_problems(policy, args.checkout, items, baseline)
    findings += evidence_problems(policy)
    if args.require_final_dispositions:
        findings += [f"{family['id']}: pending maintainer decision for {family['disposition']}"
                     for family in policy["families"]
                     if family["status"] == "PENDING" and family["disposition"] in KEEPING]
    findings += condition_problems(policy, NOTICES.read_text(encoding="utf-8") if NOTICES.exists() else "")
    deps, templates, _ = dependency_report(policy, args.checkout, items)
    findings += deps
    finish(args, "verify-upstream", findings, {"upstream": policy["upstream"], "summary": summary(policy, items)})


def command_filter(args, policy):
    items = scan_checkout(args.checkout)
    if assign(policy, items):
        raise GateError("Run verify-upstream first: unknown upstream assets")
    record = filter_checkout(policy, args.checkout, items)
    record["policy"] = sha256(POLICY.read_bytes())
    if args.record:
        Path(args.record).write_text(json.dumps(record, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print(f"filter: removed {len(record['removedFiles'])} files, {len(record['removedStencils'])} stencil "
          f"families and {len(record['withdrawnTemplates'])} catalog entries; neutralised "
          f"{len(record['stubbedSidebars'])} sidebar files")


def command_verify_dist(args, policy):
    baseline = verified_baseline(policy)
    files = dist_files(args.root)
    dist = policy["distribution"]
    own = {sha256(data) for rel, data in files if _local(rel, dist["local"])}
    findings = check_files(policy, baseline, files, dist["generated"], dist["local"], own)
    findings += notice_findings(policy, files)
    finish(args, "verify-dist", findings, {"summary": {"files": len(files)}})


def command_verify_image(args, policy):
    baseline = verified_baseline(policy)
    dist = dict(policy["distribution"])
    # Files of the Nginx base image in its default web root, e.g. 50x.html.
    dist["local"] = dist["local"] + dist.get("baseImage", [])
    findings, files, layers = [], {}, set()
    prefix = WEB_ROOT + "/"
    own = {sha256(data) for _, name, data in image_files(args.archive)
           if name.startswith(prefix) and _local(name[len(prefix):], dist["local"])}
    for digest, name, data in image_files(args.archive):
        layers.add(digest)
        if name.startswith(prefix):
            rel = name[len(prefix):]
            findings += [f"{finding} (layer {digest[:19]})" for finding in
                         check_files(policy, baseline, [(rel, data)], dist["generated"], dist["local"], own)]
            files[rel] = data
        else:
            # Content outside the web root must not carry excluded upstream assets.
            blocked, _ = exclusion_index(policy, baseline)
            if sha256(data) in blocked["hashes"]:
                findings.append(f"Excluded content {blocked['hashes'][sha256(data)]} at /{name} (layer {digest[:19]})")
    if not files:
        findings.append("The image has no Diagram Editor web root")
    findings += notice_findings(policy, files.items())
    with Path(args.archive).open("rb") as stream:
        archive_sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    finish(args, "verify-image", sorted(set(findings)), {
        "image": {"archive": Path(args.archive).name, "layers": len(layers), "webRootFiles": len(files),
                  "sha256": archive_sha256},
    })


def command_validate_report(args, policy):
    for path in args.reports:
        validate_report(path)
    print("reports: valid")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--policy", type=Path, default=POLICY)
    parser.add_argument("--inventory", type=Path, default=INVENTORY,
                        help="Reviewed baseline (default: upstream-inventory.json beside this script)")
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("inventory", "verify-upstream", "filter"):
        command = sub.add_parser(name)
        command.add_argument("checkout", type=Path)
        command.add_argument("--report", type=Path)
        if name == "inventory":
            command.add_argument("--write", action="store_true")
        if name == "verify-upstream":
            command.add_argument("--require-final-dispositions", action="store_true")
        if name == "filter":
            command.add_argument("--record", type=Path)
    command = sub.add_parser("verify-dist")
    command.add_argument("root", type=Path)
    command.add_argument("--report", type=Path)
    command = sub.add_parser("verify-image")
    command.add_argument("archive", type=Path)
    command.add_argument("--report", type=Path)
    command = sub.add_parser("validate-report")
    command.add_argument("reports", nargs="+", type=Path)
    args = parser.parse_args(argv)
    globals()["INVENTORY"] = args.inventory
    try:
        policy = load_policy(args.policy)
        {
            "inventory": command_inventory, "verify-upstream": command_verify_upstream,
            "filter": command_filter, "verify-dist": command_verify_dist,
            "verify-image": command_verify_image, "validate-report": command_validate_report,
        }[args.command](args, policy)
    except GateError as error:
        print(f"BLOCKED: {error}", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
