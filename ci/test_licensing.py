"""Negative and positive tests for the Diagram Editor licensing gate."""

import base64
import bz2
import gzip
import contextlib
import hashlib
import importlib.util
import io
import json
import shutil
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import corresponding_source
import licenses
import runtime_inventory
import source_fixtures
import publish

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("assets", ROOT / "diagram-editor/licensing/assets.py")
assets = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(assets)

REVISION = "a" * 40
PNG = base64.b64encode(b"\x89PNG" + bytes(range(200))).decode()
BAD_PNG = base64.b64encode(b"\x89PNG" + bytes(range(200, 0, -1))).decode()
NOTICES = "# Notices\n<!-- notice:good -->\nGood library.\n"


def stencil_bundle(keys):
    lines = [f"f['{key}'] = '{base64.b64encode(key.encode() * 3).decode()}';" for key in keys]
    return "(function() {\nvar f = Object.create(null);\n" + "\n".join(lines) + "\n})();\n"


SIDEBAR = """(function() {
Sidebar.prototype.enabledLibraries = null;
})();
"""
GOOD_SIDEBAR = """(function() {
Sidebar.prototype.addGoodPalette = function() { this.addEntry('shape=mxgraph.good.box'); };
Sidebar.prototype.addVendorPalette = function() { this.addEntry('shape=mxgraph.bad.logo'); };
})();
"""
BAD_SIDEBAR = """(function() {
Sidebar.prototype.bad = ['A', 'B'];
Sidebar.prototype.addBadPalette = function() { var i = 'data:image/png;base64,%s'; };
})();
""" % BAD_PNG


def family(ident, files=(), stencils=(), keep=True, **extra):
    entry = {
        "id": ident, "name": ident, "assetType": "test", "publisher": "Test", "license": "MIT",
        "evidence": ["evidence/good.txt"] if keep else [], "conditions": ["notice:good"] if keep else [],
        "attribution": "Test", "trademark": "None", "modification": "None", "dependencies": [],
        "disposition": "KEEP" if keep else "REMOVE", "status": "APPROVED_WITH_CONDITIONS" if keep else "REJECTED",
        "reason": "Test", "compatibility": "Test", "match": {"files": list(files), "stencils": list(stencils)},
    }
    entry.update(extra)
    return entry


def policy():
    return {
        "schemaVersion": 1,
        "upstream": {"repository": "https://example.invalid/drawio", "version": "v1", "revision": REVISION},
        "decisions": {},
        "licenseTexts": [{"path": "img/LICENSE", "license": "Test", "evidence": "evidence/img-LICENSE",
                          "sha256": hashlib.sha256(b"library terms\n").hexdigest()},
                         {"path": "/LICENSE", "license": "Test", "evidence": "evidence/LICENSE",
                          "sha256": hashlib.sha256(b"LICENSE\n").hexdigest()}],
        "distribution": {
            "notices": "licenses/THIRD-PARTY-NOTICES.md",
            "requiredFiles": ["licenses/THIRD-PARTY-NOTICES.md", "img/LICENSE"],
            "generated": ["js/stencils.min.js", "js/diagramly/sidebar/Sidebar*.js", "js/app.min.js",
                          "templates/index.xml"],
            "local": ["licenses/*"],
        },
        "families": [
            family("good", files=["js/diagramly/sidebar/Sidebar-Good.js", "img/lib/good/*", "templates/basic/*"],
                   stencils=["good.xml"], sidebarIds=["good"], stub=["addVendorPalette"]),
            family("bad", files=["js/diagramly/sidebar/Sidebar-Bad.js", "img/lib/bad/*"], stencils=["bad.xml"],
                   keep=False),
            family("terms", files=["img/LICENSE", "/LICENSE", "/README.md"]),
            family("source", files=["/VERSION", "js/*", "templates/index.xml"]),
        ],
    }


class Fixture:
    def __init__(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.checkout = self.root / "drawio"
        self.web = self.checkout / "src/main/webapp"
        self.licensing = self.root / "licensing"
        files = {
            "js/stencils.min.js": stencil_bundle(["good.xml", "bad.xml"]),
            "js/diagramly/sidebar/Sidebar.js": SIDEBAR,
            "js/diagramly/sidebar/Sidebar-Good.js": GOOD_SIDEBAR,
            "js/diagramly/sidebar/Sidebar-Bad.js": BAD_SIDEBAR,
            "js/diagramly/Editor.js": "var x = 'data:image/png;base64,%s';\n" % PNG,
            "img/lib/good/box.svg": "<svg>good</svg>",
            "img/lib/bad/logo.svg": "<svg>vendor logo</svg>",
            "img/LICENSE": "library terms\n",
            "templates/index.xml": '<templates>\n<clibs name="x">\n<add>Uhttps://x/y.xml</add>\n</clibs>\n'
                                   '<template url="basic/a.xml" title="a"/>\n</templates>\n',
            "templates/basic/a.xml": '<mxfile><diagram><mxGraphModel><root><mxCell style="shape=mxgraph.good.box"/>'
                                     '</root></mxGraphModel></diagram></mxfile>',
        }
        for rel, text in files.items():
            path = self.web / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(text.encode())
        for name in ("LICENSE", "README.md", "VERSION"):
            (self.checkout / name).write_bytes(name.encode() + b"\n")
        (self.checkout / ".git").mkdir()
        (self.checkout / ".git/HEAD").write_text(REVISION + "\n")
        (self.licensing / "evidence").mkdir(parents=True)
        (self.licensing / "evidence/good.txt").write_text("MIT\n")
        (self.licensing / "evidence/img-LICENSE").write_bytes(b"library terms\n")
        (self.licensing / "evidence/LICENSE").write_bytes(b"LICENSE\n")
        (self.licensing / "THIRD-PARTY-NOTICES.md").write_text(NOTICES)
        self.policy_path = self.licensing / "asset-policy.json"
        self.inventory = self.licensing / "upstream-inventory.json"
        self.write_policy(policy())

    def write_policy(self, data):
        self.policy_path.write_text(json.dumps(data), encoding="utf-8")

    def run(self, *args):
        """Run the CLI against the fixture; return (exit code, stderr)."""
        stderr = io.StringIO()
        saved = (assets.HERE, assets.NOTICES)
        assets.HERE, assets.NOTICES = self.licensing, self.licensing / "THIRD-PARTY-NOTICES.md"
        try:
            with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(io.StringIO()):
                assets.main(["--policy", str(self.policy_path), "--inventory", str(self.inventory), *map(str, args)])
            code = 0
        except SystemExit as exit:
            code = exit.code or 0
        finally:
            assets.HERE, assets.NOTICES = saved
        return code, stderr.getvalue()

    def record_baseline(self, reviewed=True):
        code, err = self.run("inventory", self.checkout, "--write")
        assert code == 0, err
        data = json.loads(self.inventory.read_text(encoding="utf-8"))
        if reviewed:
            # Simulates the maintainer's review of the test baseline.
            for item in data["items"].values():
                item["reviewed"] = True
            self.inventory.write_text(json.dumps(data), encoding="utf-8")
        return data

    def build_dist(self):
        """Filter the checkout and assemble a web root as the Dockerfile does."""
        code, err = self.run("filter", self.checkout)
        assert code == 0, err
        dist = self.root / "dist"
        shutil.copytree(self.web, dist)
        (dist / "licenses").mkdir()
        (dist / "licenses/THIRD-PARTY-NOTICES.md").write_text(NOTICES)
        return dist


def source_tar(name, data, mode="w:gz"):
    result = io.BytesIO()
    with tarfile.open(fileobj=result, mode=mode) as archive:
        info = tarfile.TarInfo(name)
        info.size = len(data)
        archive.addfile(info, io.BytesIO(data))
    return result.getvalue()


def oci_archive(path, layers):
    """Write a single-image OCI archive whose layers hold the given files."""
    blobs = {}

    def add(data):
        digest = "sha256:" + hashlib.sha256(data).hexdigest()
        blobs[digest] = data
        return digest

    descriptors = []
    for files in layers:
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as layer:
            for name, data in files.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                layer.addfile(info, io.BytesIO(data))
        descriptors.append({"mediaType": "application/vnd.oci.image.layer.v1.tar",
                            "digest": add(buffer.getvalue()), "size": len(buffer.getvalue())})
    config = add(b'{"config":{"Env":[]}}')
    manifest = json.dumps({"schemaVersion": 2, "config": {"digest": config, "size": len(blobs[config])},
                           "layers": descriptors}).encode()
    index = {"schemaVersion": 2, "manifests": [{"digest": add(manifest), "size": len(manifest)}]}
    with tarfile.open(path, "w") as archive:
        for name, data in [("index.json", json.dumps(index).encode()), ("oci-layout", b'{"imageLayoutVersion":"1.0.0"}')] + [
                (f"blobs/sha256/{d.split(':')[1]}", b) for d, b in blobs.items()]:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))


def web_layer(dist):
    return {f"usr/share/nginx/html/{p.relative_to(dist).as_posix()}": p.read_bytes()
            for p in sorted(dist.rglob("*")) if p.is_file()}


class LicensingGateTests(unittest.TestCase):
    def setUp(self):
        self.fx = Fixture()
        self.addCleanup(self.fx.temp.cleanup)

    def assertBlocked(self, result, text):
        code, err = result
        self.assertNotEqual(code, 0, err)
        self.assertIn(text, err)

    def test_reviewed_upstream_passes(self):
        self.fx.record_baseline()
        self.assertEqual(self.fx.run("verify-upstream", self.fx.checkout)[0], 0)

    def test_family_binding_and_individual_exception(self):
        directory = ROOT / "diagram-editor/licensing"
        policy = assets.load_policy(directory / "asset-policy.json")
        with patch.object(assets, "INVENTORY", directory / "upstream-inventory.json"):
            verified = assets.verified_baseline(policy)
            self.assertTrue(all(i.get("familyVerified") or i.get("reviewed")
                                for i in verified["items"].values()))
            family = policy["families"][0]
            family["license"] += " changed"
            with self.assertRaises(assets.GateError):
                assets.verified_baseline(policy)
        data = self.fx.record_baseline(reviewed=False)
        item = next(iter(data["items"].values()))
        item.update(individualReviewRequired=True, familyVerified=True)
        self.fx.inventory.write_text(json.dumps(data))
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "Inventory unreviewed")
        self.fx.run("inventory", self.fx.checkout, "--write")
        updated = json.loads(self.fx.inventory.read_text())
        self.assertTrue(any(v.get("individualReviewRequired") for v in updated["items"].values()))

    def test_inventory_update_never_approves(self):
        data = self.fx.record_baseline(reviewed=False)
        self.assertFalse(any(item["reviewed"] for item in data["items"].values()))
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "Inventory unreviewed")
        self.fx.record_baseline()
        (self.fx.web / "img/lib/good/box.svg").write_text("<svg>changed</svg>")
        self.fx.run("inventory", self.fx.checkout, "--write")
        data = json.loads(self.fx.inventory.read_text())
        self.assertFalse(data["items"]["file:img/lib/good/box.svg"]["reviewed"])

    def test_unknown_asset_blocks(self):
        self.fx.record_baseline()
        (self.fx.web / "img/lib/new").mkdir()
        (self.fx.web / "img/lib/new/icon.svg").write_text("<svg/>")
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "Unknown upstream asset file:img/lib/new/icon.svg")

    def test_modified_approved_asset_blocks(self):
        self.fx.record_baseline()
        (self.fx.web / "img/lib/good/box.svg").write_text("<svg>changed</svg>")
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "Inventory changed: file:img/lib/good/box.svg")

    def test_renamed_asset_is_reported(self):
        self.fx.record_baseline()
        (self.fx.web / "img/lib/good/box.svg").rename(self.fx.web / "img/lib/good/square.svg")
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "renamed from file:img/lib/good/box.svg")

    def test_changed_license_file_blocks(self):
        self.fx.record_baseline()
        (self.fx.web / "img/LICENSE").write_bytes(b"new terms\n")
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "License text img/LICENSE changed")

    def test_new_license_file_blocks(self):
        policy_data = policy()
        policy_data["families"][0]["match"]["files"].append("img/lib/good/COPYING")
        self.fx.write_policy(policy_data)
        (self.fx.web / "img/lib/good/COPYING").write_text("other terms\n")
        self.fx.record_baseline()
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "Unreviewed license file img/lib/good/COPYING")

    def test_missing_evidence_blocks(self):
        self.fx.record_baseline()
        (self.fx.licensing / "evidence/good.txt").unlink()
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "missing evidence evidence/good.txt")

    def test_policy_without_evidence_is_invalid(self):
        data = policy()
        data["families"][0]["evidence"] = []
        self.fx.write_policy(data)
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "without licensing evidence")

    def test_pending_keep_is_not_distributed(self):
        data = policy()
        data["families"][0]["status"] = "PENDING"
        self.fx.write_policy(data)
        self.fx.record_baseline()
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout, "--require-final-dispositions"),
                           "pending maintainer decision for KEEP")
        dist = self.fx.build_dist()
        self.assertFalse((dist / "img/lib/good/box.svg").exists())

    def test_missing_attribution_blocks(self):
        self.fx.record_baseline()
        (self.fx.licensing / "THIRD-PARTY-NOTICES.md").write_text("# Notices\n")
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "notice:good is missing")
        dist = self.fx.build_dist()
        (dist / "licenses/THIRD-PARTY-NOTICES.md").write_text("# Notices\n")
        self.assertBlocked(self.fx.run("verify-dist", dist), "notice:good is missing")

    def test_dependency_on_excluded_content_blocks(self):
        data = policy()
        data["families"][0]["stub"] = []
        self.fx.write_policy(data)
        self.fx.record_baseline()
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "references excluded content")

    def test_reviewed_replacement_resolves_dependency_only_where_it_applies(self):
        data = policy()
        data["families"][0]["stub"] = []
        entry = "Sidebar.prototype.addVendorPalette = function() { this.addEntry('shape=mxgraph.bad.logo'); };\n"
        data["families"][0]["replace"] = [{"file": "js/diagramly/sidebar/Sidebar-Good.js", "old": entry, "new": ""}]
        self.fx.write_policy(data)
        self.fx.record_baseline()
        self.assertEqual(self.fx.run("verify-upstream", self.fx.checkout)[0], 0)
        dist = self.fx.build_dist()
        self.assertNotIn("mxgraph.bad.logo", (dist / "js/diagramly/sidebar/Sidebar-Good.js").read_text())
        data["families"][0]["replace"][0]["old"] = entry.replace("logo", "icon")
        self.fx.write_policy(data)
        self.assertBlocked(self.fx.run("verify-upstream", self.fx.checkout), "reviewed replacement for good does not apply")

    def test_filter_and_positive_distribution(self):
        self.fx.record_baseline()
        dist = self.fx.build_dist()
        self.assertFalse((dist / "img/lib/bad/logo.svg").exists())
        bundle = (dist / "js/stencils.min.js").read_text()
        self.assertIn("f['good.xml']", bundle)
        self.assertNotIn("f['bad.xml']", bundle)
        bad = (dist / "js/diagramly/sidebar/Sidebar-Bad.js").read_text()
        self.assertNotIn(BAD_PNG, bad)
        self.assertIn("Sidebar.prototype.addBadPalette = function() {}", bad)
        good = (dist / "js/diagramly/sidebar/Sidebar-Good.js").read_text()
        self.assertIn("addGoodPalette = function() { this.addEntry", good)
        self.assertNotIn("mxgraph.bad.logo", good)
        self.assertIn('enabledLibraries = ["good"]', (dist / "js/diagramly/sidebar/Sidebar.js").read_text())
        index = (dist / "templates/index.xml").read_text()
        self.assertNotIn("clibs", index)
        self.assertIn("basic/a.xml", index)
        code, err = self.fx.run("verify-dist", dist, "--report", self.fx.root / "reports/dist")
        self.assertEqual(code, 0, err)
        self.assertTrue(assets.validate_report(self.fx.root / "reports/dist.json")["passed"])

    def test_unapproved_stencil_family_in_dist_blocks(self):
        self.fx.record_baseline()
        dist = self.fx.build_dist()
        (dist / "js/app.min.js").write_text(stencil_bundle(["bad.xml"]))
        self.assertBlocked(self.fx.run("verify-dist", dist), "Excluded stencil family bad.xml in js/app.min.js")
        (dist / "js/app.min.js").write_text(stencil_bundle(["unknown.xml"]))
        self.assertBlocked(self.fx.run("verify-dist", dist), "Unknown stencil family unknown.xml")

    def test_excluded_embedded_image_in_generated_bundle_blocks(self):
        self.fx.record_baseline()
        dist = self.fx.build_dist()
        (dist / "js/app.min.js").write_text("var a=\"data:image/png;base64,%s\";" % BAD_PNG)
        self.assertBlocked(self.fx.run("verify-dist", dist), "Excluded embedded asset embedded:js/diagramly/sidebar/Sidebar-Bad.js")

    def test_unknown_embedded_image_blocks(self):
        self.fx.record_baseline()
        dist = self.fx.build_dist()
        other = base64.b64encode(bytes(range(255)) * 2).decode()
        (dist / "js/app.min.js").write_text("var a='data:image/png;base64,%s';" % other)
        self.assertBlocked(self.fx.run("verify-dist", dist), "Unknown embedded asset")

    def test_excluded_file_renamed_in_dist_blocks(self):
        self.fx.record_baseline()
        dist = self.fx.build_dist()
        shutil.copy(self.fx.web.parent / "webapp/img/lib/good/box.svg", dist / "img/lib/good/copy.svg")
        (dist / "img/lib/good/hidden.svg").write_text("<svg>vendor logo</svg>")
        self.assertBlocked(self.fx.run("verify-dist", dist), "Excluded content file:img/lib/bad/logo.svg distributed as img/lib/good/hidden.svg")

    def test_unknown_file_in_dist_blocks(self):
        self.fx.record_baseline()
        dist = self.fx.build_dist()
        (dist / "img/extra.png").write_bytes(b"new")
        self.assertBlocked(self.fx.run("verify-dist", dist), "Unknown distributed file img/extra.png")

    def test_oci_image_layers(self):
        self.fx.record_baseline()
        dist = self.fx.build_dist()
        clean = self.fx.root / "clean.tar"
        oci_archive(clean, [{"etc/os-release": b"test"}, web_layer(dist)])
        code, err = self.fx.run("verify-image", clean, "--report", self.fx.root / "reports/image")
        self.assertEqual(code, 0, err)
        # An excluded asset deleted by a later layer still ships in the lower layer.
        dirty = self.fx.root / "dirty.tar"
        lower = web_layer(dist)
        lower["usr/share/nginx/html/img/lib/bad/logo.svg"] = b"<svg>vendor logo</svg>"
        oci_archive(dirty, [lower, {"usr/share/nginx/html/img/lib/bad/.wh.logo.svg": b""}])
        self.assertBlocked(self.fx.run("verify-image", dirty), "Excluded asset distributed at img/lib/bad/logo.svg")
        outside = self.fx.root / "outside.tar"
        oci_archive(outside, [web_layer(dist), {"opt/copy.svg": b"<svg>vendor logo</svg>"}])
        self.assertBlocked(self.fx.run("verify-image", outside), "Excluded content file:img/lib/bad/logo.svg at /opt/copy.svg")

    def test_missing_or_corrupt_image_archive_blocks(self):
        self.fx.record_baseline()
        self.assertBlocked(self.fx.run("verify-image", self.fx.root / "missing.tar"), "is missing")
        (self.fx.root / "corrupt.tar").write_bytes(b"not a tar archive")
        self.assertBlocked(self.fx.run("verify-image", self.fx.root / "corrupt.tar"), "not a readable OCI archive")

    def test_invalid_reports_are_rejected(self):
        report = self.fx.root / "report.json"
        for content in ["", "{}", json.dumps({"passed": True, "findings": ["x"], "generatedAt": "t", "command": "c"})]:
            report.write_text(content)
            self.assertBlocked(self.fx.run("validate-report", report), "BLOCKED")
        self.assertBlocked(self.fx.run("validate-report", self.fx.root / "missing.json"), "Cannot read")


class ReleaseLicenseTests(unittest.TestCase):
    """ci/licenses.py: the license gate across the release images."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.enterContext(patch.object(licenses, "RELEASE_IMAGES", {"api", "web"}))
        self.images = self.root / "images"
        self.images.mkdir()
        self.policy = self.root / "policy.json"
        self.inventory = self.root / "inventory.json"
        self.policy.write_text(json.dumps({
            "licenses": {"MIT": {"category": "permissive"}, "GPL-2.0-only": {"category": "strong-copyleft"}},
            "bundledNotices": {"web": "usr/share/nginx/html/THIRD-PARTY-NOTICES.md"},
        }))
        self.components = [
            {"type": "library", "name": "left-pad", "version": "1.0.0", "purl": "pkg:npm/left-pad@1.0.0",
             "licenses": [{"license": {"id": "MIT"}}]},
            {"type": "library", "name": "busybox", "version": "1.37.0-r1",
             "purl": "pkg:apk/alpine/busybox@1.37.0-r1?arch=x86_64&distro=3.24.0",
             "properties": [{"name": "aquasecurity:trivy:SrcName", "value": "busybox"},
                            {"name": "aquasecurity:trivy:SrcVersion", "value": "1.37.0-r1"}],
             "licenses": [{"license": {"id": "GPL-2.0-only"}}]},
            {"type": "library", "name": "unlicensed", "version": "2.0.0", "purl": "pkg:npm/unlicensed@2.0.0"},
            {"type": "operating-system", "name": "alpine"},
        ]
        self.evidence = b"Fixture copyright and original license terms for these versions"
        (self.root / "license-evidence.txt").write_bytes(self.evidence)
        self.notices = "# Licenses\n\n## react - 19.0.0 (MIT)\n\nMIT License\n"
        self.write()

    def write(self):
        manifest = {"version": "1.0.0", "images": [{"service": "api", "sbom": "api.cdx.json"},
                                                   {"service": "web", "sbom": "web.cdx.json"}]}
        (self.images / "release-manifest.json").write_text(json.dumps(manifest))
        (self.images / "api.cdx.json").write_text(json.dumps({"bomFormat": "CycloneDX", "components": self.components}))
        system = {"type": "library", "name": "base", "version": "1-r0",
                  "purl": "pkg:apk/alpine/base@1-r0?arch=x86_64&distro=3.24.0",
                  "properties": [{"name": "aquasecurity:trivy:SrcName", "value": "base"},
                                 {"name": "aquasecurity:trivy:SrcVersion", "value": "1-r0"}],
                  "licenses": [{"license": {"id": "MIT"}}]}
        (self.images / "web.cdx.json").write_text(json.dumps({"bomFormat": "CycloneDX", "components": [system]}))
        oci_archive(self.images / "api.tar", [{licenses.APK_DATABASE:
            f"P:busybox\nV:1.37.0-r1\nA:x86_64\no:busybox\nc:{REVISION}\n".encode()}])
        layer = {"usr/share/nginx/html/THIRD-PARTY-NOTICES.md": self.notices.encode()} if self.notices else {
            "usr/share/nginx/html/index.html": b"x"}
        layer[licenses.APK_DATABASE] = b"P:base\nV:1-r0\nA:x86_64\no:base\n"
        oci_archive(self.images / "web.tar", [layer])

    def run_cli(self, *args):
        stderr = io.StringIO()
        try:
            with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(io.StringIO()):
                licenses.main(["--policy", str(self.policy), "--inventory", str(self.inventory), *map(str, args)])
            return 0, stderr.getvalue()
        except SystemExit as exit:
            return exit.code or 0, stderr.getvalue()

    def review(self):
        self.assertEqual(self.run_cli("inventory", "--images", self.images, "--write")[0], 0)
        data = json.loads(self.inventory.read_text())
        self.assertTrue(all(e["status"] == "PENDING" for c in data["images"].values() for e in c.values()))
        for entries in data["images"].values():
            for entry in entries.values():
                entry.update(status="APPROVED", licenses=entry["declared"] or ["MIT"],
                             obligations=["Retain the original notices"],
                             evidence=[{"path": "license-evidence.txt",
                                        "sha256": hashlib.sha256(self.evidence).hexdigest()}])
                if entry["component"] == "apk/alpine/busybox":
                    entry["source"] = "busybox-source"
        self.inventory.write_text(json.dumps(data))

    def check(self):
        return self.run_cli("check", "--images", self.images, "--reports", self.root / "reports")

    def test_reviewed_release_passes_and_lists_sources(self):
        self.review()
        self.assertEqual(self.check(), (0, ""))
        summary = json.loads((self.root / "reports/license-summary.json").read_text())
        self.assertTrue(summary["passed"])
        source = json.loads((self.root / "reports/corresponding-source.json").read_text())
        self.assertEqual([s["component"] for s in source], ["apk/alpine/busybox"])
        self.assertTrue(any(key.startswith("bundled/react@19.0.0#")
                            for key in json.loads(self.inventory.read_text())["images"]["web"]))

    def test_missing_image_or_os_component_blocks(self):
        manifest = self.images / "release-manifest.json"
        data = json.loads(manifest.read_text())
        data["images"].pop()
        manifest.write_text(json.dumps(data))
        self.assertIn("each release service", self.check()[1])
        self.components.pop(1)
        self.write()
        self.assertIn("installed OS package inventory differ", self.check()[1])

    def test_standard_package_needs_evidence_but_no_approval(self):
        record = {"component": "apk/alpine/base", "version": "1-r0", "declared": ["MIT"],
                  "origin": {"purl": "pkg:apk/alpine/base@1-r0?arch=x86_64&distro=3.24",
                             "sourceName": "base", "sourceVersion": "1-r0"}}
        db = licenses.apk_packages("P:base\nV:1-r0\nA:x86_64\nL:MIT\n")
        proof = licenses.distribution_evidence(record, {}, {}, db)
        self.assertIsNotNone(proof)
        images = {"web": {"key": record}}
        policy = licenses.load_policy()
        evidence = {"web": {"key": proof}}
        baseline = licenses.baseline(images, {})
        for inventory in ({}, baseline):
            self.assertEqual(licenses.evaluate(policy, inventory, images, evidence=evidence)[0], [])
        entry = baseline["images"]["web"]["key"]
        self.assertEqual(entry["status"], "PENDING")
        entry["status"] = "REJECTED"
        self.assertTrue(licenses.evaluate(policy, baseline, images, evidence=evidence)[0])
        entry.update(status="PENDING", individualReviewRequired=True)
        self.assertFalse(licenses.evaluate(policy, baseline, images, evidence=evidence)[0])
        record["declared"] = ["GPL-2.0-only"]
        self.assertIsNone(licenses.distribution_evidence(record, {}, {}, db))
        findings, _, _ = licenses.evaluate(policy, {}, images, evidence=evidence)
        self.assertTrue(any("corresponding source" in f for f in findings))

    def test_source_matching_requires_unique_exact_distribution_revision(self):
        record = {"component": "deb/debian/demo-bin", "version": "1-1+b1",
                  "origin": {"sourceName": "demo", "sourceVersion": "1-1"}}
        pkg = {"kind": "deb", "name": "demo", "version": "1-1", "revision": "1-1",
               "materials": [{"name": name, "role": role, "url": "https://example.org/" + name,
                              "sha256": "a" * 64}
                             for name, role in [("demo.dsc", "recipe"), ("demo.tar.xz", "source")]]}
        self.assertEqual(licenses.matching_source(record, "key", {"src": pkg}), "src")
        for packages in ({"src": dict(pkg, version="1-2")}, {"src": pkg, "other": pkg},
                         {"src": dict(pkg, materials=[])}):
            self.assertIsNone(licenses.matching_source(record, "key", packages))

    def diagnostics(self):
        self.check()
        return "\n".join(json.loads((self.root / "reports/license-summary.json").read_text())["informational"])

    def test_unreviewed_inventory_blocks_only_for_missing_source(self):
        self.run_cli("inventory", "--images", self.images, "--write")
        code, err = self.check()
        self.assertEqual(code, 1)
        self.assertIn("corresponding source", err)
        self.assertNotIn("awaits review", err)

    def test_new_permissive_component_is_informational(self):
        self.review()
        self.components.append({"type": "library", "name": "new", "version": "1", "purl": "pkg:npm/new@1",
                                "licenses": [{"license": {"id": "MIT"}}]})
        self.write()
        self.assertEqual(self.check(), (0, ""))
        self.assertIn("new component npm/new", self.diagnostics())

    def test_changed_license_blocks(self):
        self.review()
        self.components[0]["licenses"] = [{"license": {"id": "GPL-2.0-only"}}]
        self.write()
        self.assertIn("corresponding source", self.check()[1])
        self.assertIn("licenses or metadata of npm/left-pad changed", self.diagnostics())

    def test_unknown_license_blocks(self):
        self.review()
        self.components[0]["licenses"] = [{"license": {"name": "SSPL-1.0"}}]
        self.write()
        self.assertIn("unresolved redistribution terms SSPL-1.0", self.check()[1])

    def test_missing_scanner_declaration_is_informational(self):
        self.review()
        self.components.append({"type": "library", "name": "mystery", "version": "1", "purl": "pkg:npm/mystery@1"})
        self.write()
        self.assertIn("npm/mystery has no license information", self.diagnostics())

    def test_required_notice_is_distinct_from_internal_evidence(self):
        self.review()
        data = json.loads(self.inventory.read_text())
        entry = next(r for r in data["images"]["api"].values() if r["component"] == "npm/left-pad")
        entry["evidence"][0]["path"] = "ci/npm-notices/left-pad.txt"
        self.inventory.write_text(json.dumps(data))
        self.assertIn("required notice missing", self.check()[1])

    def test_missing_bundled_notices_block(self):
        self.review()
        self.notices = None
        self.write()
        self.assertIn("bundled notices", self.check()[1])
        (self.images / "web.tar").unlink()
        self.assertIn("web.tar is required", self.check()[1])

    def test_removed_component_requires_inventory_update(self):
        self.review()
        del self.components[0]
        self.write()
        self.assertIn("npm/left-pad was removed", self.diagnostics())

    def test_invalid_sbom_blocks(self):
        self.review()
        (self.images / "api.cdx.json").write_text("{")
        self.assertIn("Cannot read", self.check()[1])


    def test_new_version_with_same_license_never_inherits_approval(self):
        self.review()
        self.components.append({**self.components[0], "version": "1.0.1",
                                "purl": "pkg:npm/left-pad@1.0.1"})
        self.write()
        self.assertIn("new component npm/left-pad@1.0.1", self.diagnostics())
        self.assertEqual(self.run_cli("inventory", "--images", self.images, "--write")[0], 0)
        entries = json.loads(self.inventory.read_text())["images"]["api"]
        self.assertEqual(next(row["status"] for key, row in entries.items() if "left-pad@1.0.1" in key), "PENDING")

    def test_distribution_revision_requires_review(self):
        self.review()
        self.components[1]["purl"] = self.components[1]["purl"].replace("3.24.0", "3.24.1")
        self.write()
        self.assertIn("new component apk/alpine/busybox", self.diagnostics())

    def test_debian_epoch_and_source_revision_are_read_from_installed_metadata(self):
        source = ("Package: demo-bin\nVersion: 2:1.0.0-2+b1\nArchitecture: amd64\n"
                  "Status: install ok installed\nSource: demo (2:1.0.0-2)\n")
        component = {"version": "2:1.0.0-2+b1", "purl": "pkg:deb/debian/demo-bin@1.0.0-2%2Bb1"
                     "?arch=amd64&distro=debian-12.15&epoch=2",
                     "properties": [{"name": "aquasecurity:trivy:SrcName", "value": "demo"},
                                    {"name": "aquasecurity:trivy:SrcVersion", "value": "1.0.0"}]}
        record = licenses.component_record(component, {}, licenses.deb_packages(source))
        self.assertEqual(record["version"], "2:1.0.0-2+b1")
        self.assertEqual(record["origin"]["sourceVersion"], "2:1.0.0-2")
        component["purl"] = component["purl"].replace("epoch=2", "epoch=3")
        with self.assertRaisesRegex(licenses.LicenseError, "version and package URL disagree"):
            licenses.component_record(component, {}, licenses.deb_packages(source))

    def test_missing_internal_evidence_is_reported(self):
        self.review()
        (self.root / "license-evidence.txt").unlink()
        self.assertIn("missing or invalid component-specific licensing evidence", self.diagnostics())

    def test_ambiguous_names_require_exact_evidence(self):
        for identifier in ("license", "custom", "permissive", "other", "none", "probably-PD", "Monotype"):
            with self.subTest(identifier=identifier):
                self.components[0]["licenses"] = [{"expression": f"MIT OR ({identifier})"}]
                self.write()
                self.run_cli("inventory", "--images", self.images, "--write")
                self.assertIn(f"unknown or ambiguous license {identifier!r}", self.diagnostics())
        data = json.loads(self.policy.read_text())
        data["licenses"]["Monotype"] = {"category": "permissive"}
        self.policy.write_text(json.dumps(data))
        self.assertIn("Invalid license policy", self.check()[1])

    def test_group_only_covers_explicit_members(self):
        self.review()
        data = json.loads(self.inventory.read_text())
        entries = data["images"]["api"]
        key = next(key for key in entries if key.startswith("npm/left-pad"))
        data["groups"]["shared"] = {**entries[key], "members": [{"image": "api", "identity": key}]}
        entries[key]["group"] = "shared"
        self.inventory.write_text(json.dumps(data))
        self.assertEqual(self.check(), (0, ""))
        data["groups"]["shared"]["members"].clear()
        self.inventory.write_text(json.dumps(data))
        self.assertIn("awaits review", self.diagnostics())

    def test_legacy_review_flag_cannot_approve_exact_record(self):
        self.inventory.write_text(json.dumps({"schemaVersion": 1, "images": {"api": {
            "npm/left-pad": {"reviewed": True, "licenses": ["MIT"]}
        }}}))
        self.assertIn("new component npm/left-pad@1.0.0", self.diagnostics())
        self.assertEqual(self.run_cli("inventory", "--images", self.images, "--write")[0], 0)
        self.assertIn("awaits review", self.diagnostics())


class RuntimeInventoryTests(unittest.TestCase):
    def test_deleted_payload_still_blocks(self):
        for path in ("ms-playwright/chromium-1255/chrome-linux64/chrome",
                     "opt/libwidevinecdm.so", "ms-playwright/ffmpeg-1013/ffmpeg-linux",
                     "ms-playwright/unknown-9/tool"):
            with self.subTest(path=path), tempfile.TemporaryDirectory() as d:
                archive = Path(d) / "image.tar"
                parent, name = path.rsplit("/", 1)
                oci_archive(archive, [{path: b"binary"}, {parent + "/.wh." + name: b""}])
                self.assertEqual(licenses.archive_files(archive, {path}), {})
                with self.assertRaisesRegex(ValueError, "payload"):
                    licenses.archive_files(archive, set(), check_payloads=True)

    def test_missing_node_and_font_block(self):
        for service in ("diagram-backend", "frontend", "block-editor"):
            with self.subTest(service=service), self.assertRaisesRegex(ValueError, "missing"):
                list(runtime_inventory.components(service, {}, [], {}, {}))

    def test_browser_revision_and_hash(self):
        runtime = runtime_inventory
        path = "ms-playwright/chromium_headless_shell-123/chrome-headless-shell-linux64/chrome-headless-shell"
        files = {runtime.NODE: b"runtime", path: b"shell", runtime.BROWSERS: json.dumps({"browsers": [
            {"name": "chromium-headless-shell", "revision": "123", "browserVersion": "1.2.3.4"}]}).encode()}

        def discover():
            return list(runtime.components("diagram-export", files, ["NODE_VERSION=26.1.0"], {}, {}))

        node, shell = discover()
        self.assertEqual(node["version"], "26.1.0")
        self.assertEqual(shell["version"], "1.2.3.4")
        self.assertEqual(shell["origin"]["revision"], "123")
        files[path] = b"different"
        self.assertNotEqual(licenses.identity(shell), licenses.identity(discover()[1]))
        files[path.replace("123", "124")] = files.pop(path)
        with self.assertRaisesRegex(ValueError, "Unidentified"):
            discover()

    def test_unbound_go_blocks_and_dirty_build_is_reported(self):
        with self.assertRaisesRegex(ValueError, "Unbound"):
            list(runtime_inventory.esbuild_records({}, {}, {"components": []}))
        row = runtime_inventory.record("golang/demo", "v1+dirty", {}, "MIT")
        findings = []
        self.assertFalse(licenses.evaluate(licenses.load_policy(), {}, {"app": {"demo": row}}, informational=findings)[0])
        self.assertTrue(any("reproducible" in msg for msg in findings))

    def test_nested_compressed_data_is_scanned(self):
        for suffix, compress in (("gz", gzip.compress), ("bz2", bz2.compress)):
            name = "docs/sitemap.xml." + suffix
            source_fixtures.inspect_member(io.BytesIO(compress(b"<xml/>")), name, (), 0)
            for body in (b"-----BEGIN PRIVATE " + b"KEY-----", source_tar("unsafe", b"-----BEGIN PRIVATE " + b"KEY-----")):
                with self.assertRaises(licenses.LicenseError):
                    source_fixtures.inspect_member(io.BytesIO(compress(body)), name, (), 0)
            with self.assertRaises((EOFError, OSError)):
                source_fixtures.inspect_member(io.BytesIO(compress(b"data")[:-5]), name, (), 0)

    def test_unrecognized_secret_and_exact_binding(self):
        content = b"-----BEGIN PRIVATE " + b"KEY-----" + b"fixture"
        name = "tests/example.pem"
        identity = ("deb", "fixture", "1", "https://example.org/source.tgz", "a" * 64)
        fixture = (*identity, name, hashlib.sha256(content).hexdigest())
        with patch.object(source_fixtures, "PUBLIC_FIXTURES", {fixture}):
            source_fixtures.inspect_text(io.BytesIO(content), name, identity, 1)
            for i in range(len(identity)):
                altered = (*identity[:i], "different", *identity[i+1:])
                with self.subTest(i=i), self.assertRaises(licenses.LicenseError):
                    source_fixtures.inspect_text(io.BytesIO(content), name, altered, 1)
            for path, body, depth in [(name + "2", content, 1), (name, content + b"x", 1), (name, content, 2)]:
                with self.assertRaises(licenses.LicenseError):
                    source_fixtures.inspect_text(io.BytesIO(body), path, identity, depth)
        archive = source_tar("nested.tar.gz", source_tar(name, content))
        with self.assertRaises(licenses.LicenseError):
            source_fixtures.inspect_stream(io.BytesIO(archive), "outer.tar.gz", identity, 0)


class SourceEvidenceTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.output = self.root / "output"
        self.release = {"version": "1.2.3", "gitTag": "v1.2.3", "revision": REVISION,
                        "images": [{"service": "first"}, {"service": "second"}]}
        self.bytes = {}

    def material(self, name, role, content, parent=""):
        url = f"https://source.example/{parent}{name}"
        self.bytes[url] = content
        return {"name": name, "role": role, "url": url, "sha256": hashlib.sha256(content).hexdigest()}

    def npm(self, version="1.0.0"):
        content = io.BytesIO()
        data = json.dumps({"name": "demo", "version": version}).encode()
        with tarfile.open(fileobj=content, mode="w:gz") as archive:
            member = tarfile.TarInfo("package/package.json")
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
        return {"kind": "npm", "name": "demo", "version": "1.0.0", "revision": "npm@1.0.0",
                "materials": [self.material("demo.tgz", "npm-tarball", content.getvalue())]}

    def requirement(self, component="npm/demo", version="1.0.0", origin=None, service="first", source="demo"):
        return {"identity": f"{component}@{version}", "component": component, "version": version,
                "image": service, "source": source, "origin": origin or {"type": "npm"}}

    def plan(self, package, *requirements):
        return corresponding_source.plan(self.release, list(requirements),
                                         {"schemaVersion": 1, "packages": {"demo": package}})

    def collect(self, document, files, part_size=4096):
        def open_source(url, timeout):
            response = io.BytesIO(self.bytes[url])
            response.geturl = lambda: url
            return response

        with patch("corresponding_source.urlopen", side_effect=open_source) as download:
            corresponding_source.collect(self.output, document, files, part_size)
        return download.call_count

    def test_split_source_assets_are_deduplicated_and_verified(self):
        requirement = self.requirement()
        document, files = self.plan(self.npm(), requirement,
                                    self.requirement("bundled/demo", origin={"type": "vite"}, service="second"))
        self.assertEqual(len(document["packages"]), 1)
        self.assertEqual({item["image"] for item in document["packages"][0]["components"]}, {"first", "second"})
        self.assertEqual(self.collect(document, files), 1)
        assets = corresponding_source.verify(self.output, document, files)
        self.assertGreater(len(assets), 3)
        asset = assets[-1]
        asset.write_bytes(b"corrupt")
        with self.assertRaisesRegex(licenses.LicenseError, "checksum or size"):
            corresponding_source.verify(self.output, document, files)
        asset.unlink()
        with self.assertRaisesRegex(licenses.LicenseError, "Missing or invalid"):
            corresponding_source.verify(self.output, document, files)

    def test_public_inputs_are_opaque_but_local_credentials_block(self):
        filename = "node-v1.2.3.tar.xz"
        secret = b"-----BEGIN PRIVATE " + b"KEY-----"
        path = self.root / filename
        path.write_bytes(source_tar("test/fixture.pem", secret, "w:xz"))
        item = self.material(filename, "source", path.read_bytes())
        item.update(path=filename, url="https://nodejs.org/dist/v1.2.3/" + filename)
        package = {"kind": "reviewed", "name": "node", "version": "1.2.3", "materials": [item]}
        corresponding_source.validate_materials(package, {filename: path})
        item["url"] = item["url"].replace("nodejs.org", "nodejs.org.example")
        with self.assertRaisesRegex(licenses.LicenseError, "secret"):
            corresponding_source.validate_materials(package, {filename: path})
        manifest = self.root / "release-manifest.json"
        manifest.write_bytes(b"{}")
        with self.assertRaisesRegex(licenses.LicenseError, "secret"):
            publish.check_publication_files(self.root, {"images": []}, [], path)
        manifest.write_bytes(secret)
        path.write_bytes(source_tar("file", b"clean", "w:xz"))
        with self.assertRaisesRegex(licenses.LicenseError, "secret"):
            publish.check_publication_files(self.root, {"images": []}, [], path)

    def test_missing_source_recipe_blocks(self):
        with self.assertRaisesRegex(licenses.LicenseError, "missing corresponding-source package"):
            self.plan(self.npm(), self.requirement(source="other"))

    def test_first_party_source_is_bound_to_the_exact_kw3_archive(self):
        with self.assertRaisesRegex(licenses.LicenseError, "covers first-party code only"):
            self.plan(self.npm(), self.requirement(source="kw3"))
        requirement = self.requirement(origin={"type": "kw3"}, source="kw3")
        document, files = self.plan(self.npm(), requirement)
        archive = self.root / document["firstParty"]["archive"]
        archive.write_bytes(b"fixture exact Git archive")
        corresponding_source.record_kw3_archive(document, archive)
        self.assertEqual(document["firstParty"]["components"][0]["identity"], requirement["identity"])
        self.assertFalse(files)
        self.collect(document, files)
        corresponding_source.verify(self.output, document, files)
        archive.write_bytes(b"different archive")
        corresponding_source.record_kw3_archive(document, archive)
        with self.assertRaisesRegex(licenses.LicenseError, "Source manifest does not match"):
            corresponding_source.verify(self.output, document, files)

    def test_wrong_version_and_checksum_block(self):
        with self.assertRaisesRegex(licenses.LicenseError, "incorrect corresponding-source name or version"):
            self.plan(self.npm(), self.requirement(version="1.0.1"))
        document, files = self.plan(self.npm(version="1.0.1"), self.requirement())
        with self.assertRaisesRegex(licenses.LicenseError, "wrong package name or version"):
            self.collect(document, files)
        package = self.npm()
        package["materials"][0]["sha256"] = "0" * 64
        document, files = self.plan(package, self.requirement())
        with self.assertRaisesRegex(licenses.LicenseError, "Incorrect source checksum"):
            self.collect(document, files)

    def test_npm_tarball_must_match_lockfile_integrity(self):
        package = self.npm()
        material = package["materials"][0]
        origin = {"type": "vite", "npmLock": [{"url": material["url"],
                  "integrity": "sha512-" + base64.b64encode(bytes(64)).decode("ascii")}]}
        document, files = self.plan(package, self.requirement("bundled/demo", origin=origin))
        with self.assertRaisesRegex(licenses.LicenseError, "does not match lockfile integrity"):
            self.collect(document, files)
        digest = hashlib.sha512(self.bytes[material["url"]]).digest()
        origin["npmLock"][0]["integrity"] = "sha512-" + base64.b64encode(digest).decode("ascii")
        document, files = self.plan(package, self.requirement("bundled/demo", origin=origin))
        self.collect(document, files)
        corresponding_source.verify(self.output, document, files)

    def test_musl_source_name_is_not_a_general_path_exception(self):
        name = "__stack_chk_fail_local.c"
        req = self.requirement("apk/alpine/musl", "1.2.6-r3",
                               {"sourceName": "musl", "sourceVersion": "1.2.6-r3", "sourceCommit": REVISION})
        package = {"kind": "apk", "name": "musl", "version": "1.2.6-r3", "revision": REVISION,
                   "materials": [self.material("APKBUILD", "recipe", b"recipe"),
                                 self.material("musl.tar.gz", "source", b"source"),
                                 self.material(name, "build", b"code")]}
        self.plan(package, req)
        for invalid in ("../" + name, "/" + name, "a/" + name, "..\\" + name, "_other", ".", ".."):
            package["materials"][-1]["name"] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(licenses.LicenseError):
                self.plan(package, req)
        package["materials"][-1]["name"] = name
        package["name"] = req["origin"]["sourceName"] = "other"
        with self.assertRaises(licenses.LicenseError):
            self.plan(package, req)

    def test_alpine_recipe_requires_patches_from_the_same_revision(self):
        tarball, patch_bytes = source_tar("src", b"source"), b"patch"
        checksums = "\n".join(f"{hashlib.sha512(data).hexdigest()}  {name}" for name, data in
                              (("demo.tgz", tarball), ("fix.patch", patch_bytes)))
        recipe = f'pkgname=demo\npkgver=1.0.0\npkgrel=2\nsha512sums="\n{checksums}\n"\n'.encode()
        package = {"kind": "apk", "name": "demo", "version": "1.0.0-r2", "revision": REVISION,
                   "materials": [self.material("APKBUILD", "recipe", recipe, REVISION + "/"),
                                 self.material("demo.tgz", "source", tarball)]}
        requirement = self.requirement("apk/alpine/demo-tools", "1.0.0-r2",
                                       {"sourceName": "demo", "sourceVersion": "1.0.0-r2", "sourceCommit": REVISION})
        document, files = self.plan(package, requirement)
        with self.assertRaisesRegex(licenses.LicenseError, "missing or incorrect APKBUILD input fix.patch"):
            self.collect(document, files)
        package["materials"].append(self.material("fix.patch", "patch", patch_bytes))
        document, files = self.plan(package, requirement)
        self.collect(document, files)
        corresponding_source.verify(self.output, document, files)

    def test_debian_binary_revision_maps_to_dsc_and_distribution_patch(self):
        content = {"demo.orig.tar.xz": source_tar("src", b"upstream", "w:xz"),
                   "demo.debian.tar.xz": source_tar("debian/rules", b"Debian packaging", "w:xz")}
        checksums = "".join(f" {hashlib.sha256(data).hexdigest()} {len(data)} {name}\n"
                            for name, data in content.items())
        dsc = f"Source: demo\nVersion: 1.0.0-2\nChecksums-Sha256:\n{checksums}".encode()
        package = {"kind": "deb", "name": "demo", "version": "1.0.0-2", "revision": "1.0.0-2",
                   "materials": [self.material("demo.dsc", "recipe", dsc),
                                 self.material("demo.orig.tar.xz", "source", content["demo.orig.tar.xz"])]}
        requirement = self.requirement("deb/debian/demo-bin", "1.0.0-2+b1",
                                       {"sourceName": "demo", "sourceVersion": "1.0.0-2"})
        document, files = self.plan(package, requirement)
        with self.assertRaisesRegex(licenses.LicenseError, "missing or incorrect Debian source file"):
            self.collect(document, files)
        package["materials"].append(self.material("demo.debian.tar.xz", "patch", content["demo.debian.tar.xz"]))
        document, files = self.plan(package, requirement)
        self.collect(document, files)
        corresponding_source.verify(self.output, document, files)

    def test_drawio_bundle_requires_exact_binary_binding_and_build_materials(self):
        requirement = self.requirement("bundled/drawio/engine", REVISION, {"type": "drawio", "sha256": "b" * 64})
        package = {"kind": "browser", "name": "engine", "version": "1.0.0", "revision": "engine-v1.0.0",
                   "materials": [self.material("engine.tgz", "source", source_tar("src", b"source"))]}
        with self.assertRaisesRegex(licenses.LicenseError, "does not match the shipped browser bundle"):
            self.plan(package, requirement)
        package["bundles"] = [{"revision": REVISION, "sha256": "b" * 64}]
        with self.assertRaisesRegex(licenses.LicenseError, "missing required source material roles"):
            self.plan(package, requirement)
        package["materials"].append(self.material("build.sh", "build", b"build script"))
        document, files = self.plan(package, requirement)
        self.collect(document, files)
        corresponding_source.verify(self.output, document, files)

    def test_checksummed_search_pages_do_not_satisfy_source_requirements(self):
        requirement = self.requirement("bundled/demo", origin={"type": "vite"})
        package = {"kind": "browser", "name": "demo", "version": "1.0.0", "revision": "v1.0.0",
                   "materials": [self.material("index.html", "source", b"<!DOCTYPE html><html>Search</html>"),
                                 self.material("build.sh", "build", b"build script")]}
        document, files = self.plan(package, requirement)
        with self.assertRaisesRegex(licenses.LicenseError, "found an HTML page"):
            self.collect(document, files)

    def test_publication_attempt_with_incomplete_licensing_evidence_has_no_external_effects(self):
        (self.root / "ci").mkdir()
        (self.root / "ci/publication-policy.json").write_text(json.dumps({"publicReleaseApproved": True}))
        (self.root / "release-manifest.json").write_text(json.dumps(self.release))
        argv = ["publish.py", "--tag", self.release["gitTag"], "--revision", REVISION,
                "--images", str(self.root), "--license-reports", str(self.root),
                "--source-archive", str(self.root / "kw3-v1.2.3-source.tar.gz"),
                "--source-materials", str(self.output)]
        with patch.object(sys, "argv", argv), patch.object(publish, "ROOT", self.root), \
                patch("publish.validate_artifact"), patch("publish.run") as remote:
            with self.assertRaisesRegex(ValueError, "Licensing evidence is missing"):
                publish.main()
            remote.assert_not_called()

    def test_passed_reports_without_source_assets_cannot_publish(self):
        archive = self.root / "diagram-editor.tar"
        archive.write_bytes(b"fixture OCI archive")
        (self.root / "license-summary.json").write_text(json.dumps({
            **self.release, "passed": True, "findings": [], "correspondingSource": [],
        }))
        (self.root / "diagram-editor-image.json").write_text(json.dumps({
            "command": "verify-image", "passed": True, "findings": [],
            "image": {"sha256": corresponding_source.file_digest(archive)},
        }))
        (self.root / "corresponding-source.json").write_text("[]")
        for name in ("license-summary.md", "diagram-editor-image.md"):
            (self.root / name).write_text("Passed")
        kw3 = self.root / "kw3-v1.2.3-source.tar.gz"
        kw3.write_bytes(b"fixture exact Git archive")
        with patch("licenses.read_images", return_value=(self.release, {})), \
                patch("licenses.evaluate", return_value=([], [], {})):
            with self.assertRaisesRegex(licenses.LicenseError, "Cannot read .*source-manifest.json"):
                publish.license_evidence(self.root, self.release, self.root, self.output, kw3)


if __name__ == "__main__":
    unittest.main()
