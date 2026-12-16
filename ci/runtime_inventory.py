"""Release artifacts not reliably identified by Trivy or Vite."""
import hashlib
import json
import re
from pathlib import PurePosixPath

NODE_SERVICES = {"diagram-export", "block-editor-backend", "diagram-backend", "file-api"}
GEIST_SERVICES = {"block-editor", "frontend", "explorer"}
WEB = "usr/share/nginx/html/"
NODE = "usr/local/bin/node"
BROWSERS = "app/node_modules/playwright-core/browsers.json"
ESBUILD = "@esbuild/linux-x64"
# Matched against the integrity-checked npm tarballs in file-api/package-lock.json.
ESBUILD_HASHES = {
    "0.25.12": "bab29b2ca7a9e89b67cf720b77b2d743f9f31f5cf0d5bd74ee8c8de30ced7014",
    "0.28.2": "e1698a3d5c6c0798fee4fd3b5cc816651f460c63d390a7a26ea4beb0b1884100",
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def excluded(path):
    return re.search(r"(^|/)(chromium-\d+|chrome|chrome-linux\w*|widevine[^/]*|libwidevine[^/]*|ffmpeg[^/]*)($|/)",
                     path, re.I) is not None


def select(path):
    return (path in {NODE, BROWSERS, "kw3/build-info.json"} or path.endswith(("/bin/esbuild", "/@esbuild/linux-x64/package.json"))
            or path.startswith("ms-playwright/") and PurePosixPath(path).name in {
                "chrome", "chrome-headless-shell", "headless_shell", "ffmpeg-linux", "manifest.json", "libwidevinecdm.so"}
            or path.startswith(WEB) and path.endswith((".woff", ".woff2", "LICENSE.txt")))


def record(component, version, origin, license_id=None):
    if not version:
        raise ValueError(f"{component}: missing runtime version")
    return {"component": component, "version": version, "origin": origin,
            "declared": [license_id] if license_id else []}


def components(service, files, env, lock, upstream):
    def required(path):
        if not files.get(path):
            raise ValueError(f"{service}: missing {path}")
        return files[path]

    if service in NODE_SERVICES or NODE in files:
        versions = [v.split("=", 1)[1] for v in env if v.startswith("NODE_VERSION=")]
        if len(versions) != 1 or not re.fullmatch(r"\d+\.\d+\.\d+", versions[0]):
            raise ValueError(f"{service}: missing or conflicting Node version")
        yield record("binary/node", versions[0], {"type": "oci-env", "path": NODE, "sha256": sha(required(NODE))})

    if service == "diagram-export" or BROWSERS in files or any(p.startswith("ms-playwright/") for p in files):
        browsers = json.loads(required(BROWSERS))["browsers"]
        expected = set()
        for b in browsers:
            name = b["name"]
            if name not in ("chromium-headless-shell", "chromium", "ffmpeg"):
                continue
            rev = b["revision"]
            if not re.fullmatch(r"[0-9]+", rev) or (name != "ffmpeg" and not b.get("browserVersion")):
                raise ValueError(f"{name}: unidentified browser version")
            prefix = "ms-playwright/" + name.replace("-", "_") + "-" + rev + "/"
            names = {"chromium": {"chrome"}, "chromium-headless-shell": {"chrome-headless-shell", "headless_shell"},
                     "ffmpeg": {"ffmpeg-linux"}}
            paths = [p for p in files if p.startswith(prefix) and PurePosixPath(p).name in names[name]]
            for p in paths:
                expected.add(p)
                yield record("binary/" + name, b.get("browserVersion") or rev,
                             {"type": "playwright", "path": p, "sha256": sha(required(p)), "revision": rev})
        for p in files:
            if p.endswith("/libwidevinecdm.so"):
                manifest = p.split("/_platform_specific/")[0] + "/manifest.json"
                yield record("binary/WidevineCdm", json.loads(required(manifest))["version"],
                             {"type": "playwright", "path": p, "sha256": sha(required(p))})
            if p.startswith("ms-playwright/") and p.endswith(("/chrome", "/chrome-headless-shell", "/headless_shell",
                                                              "/ffmpeg-linux")) and p not in expected:
                raise ValueError(f"Unidentified browser artifact {p}")
        if service == "diagram-export" and sum(p.endswith("/chrome-headless-shell") for p in expected) != 1:
            raise ValueError("Missing Chromium headless shell")

    for font, services in (("geist", GEIST_SERVICES), ("inter", {"block-editor"})):
        assets = {p: sha(b) for p, b in files.items() if p.startswith(WEB + "assets/" + font + "-")}
        if service not in services and not assets:
            continue
        required(WEB + font.upper() + "-LICENSE.txt")
        if not assets:
            raise ValueError(f"{service}: missing {font} fonts")
        if font == "geist":
            package = lock["node_modules/@fontsource-variable/geist"]
            yield record("bundled/@fontsource-variable/geist", package["version"],
                         {"type": "font", "url": package["resolved"], "integrity": package["integrity"],
                          "files": assets}, package.get("license"))
        else:
            # Bind the documented version to the 18 measured WP12.3.2 WOFF/WOFF2 files.
            fingerprint = sha("".join(sorted(assets.values())).encode())
            if fingerprint != "8103050c0d1b12c1e1822ee8e19692ab7461b746ae15d9954b59b4b5291ff07f":
                raise ValueError("Unidentified Inter font payload")
            yield record("font/Inter", "3.019", {"type": "ci/LICENSING.md", "revision": "0a5106e0b",
                                               "files": assets})
    if service == "diagram-editor":
        if json.loads(required("kw3/build-info.json"))["upstream"]["drawio"] != upstream["version"]:
            raise ValueError("Diagram Editor build metadata does not match the pinned upstream")
        yield record("upstream/drawio", upstream["version"], upstream, "Apache-2.0")


def esbuild_records(files, lock, sbom):
    """Trivy collapses multiple Go main modules to one unversioned package URL."""
    owners = {c["bom-ref"]: c["name"] for c in sbom["components"] if c.get("type") == "application"}
    paths = {owners.get(d["ref"]) for d in sbom.get("dependencies", [])
             if "pkg:golang/github.com/evanw/esbuild" in d.get("dependsOn", [])}
    binaries = {p for p in files if p.endswith("/bin/esbuild")}
    if not paths or not paths <= binaries:
        raise ValueError("Unbound esbuild Go module")
    for path in sorted(binaries):
        directory = path.removesuffix("/bin/esbuild")
        manifest = json.loads(files[directory + "/package.json"])
        package = lock[directory.removeprefix("app/")]
        version = manifest["version"]
        digest = sha(files[path])
        if (manifest["name"] != ESBUILD or package["version"] != version
                or ESBUILD_HASHES.get(version) != digest):
            raise ValueError(f"Unidentified esbuild binary {path}")
        yield record("golang/github.com/evanw/esbuild", "v" + version,
                     {"purl": "pkg:golang/github.com/evanw/esbuild@v" + version, "path": path,
                      "sha256": digest, "npmLock": [{"url": package["resolved"], "integrity": package["integrity"]}]})


# Also catch renamed copies of the original WP12.3.2 Linux payloads.
EXCLUDED_PAYLOADS = {
    311672136: "045558b2f167db04624e36d952496705418a85d87ff9b5fb55a8c40cc59201ae",
    21965296: "cd250e8177183add7029ccc3057217b978779f9c7af800c45083f3cc0139020e",
    5270472: "e829f7f8c497178109f4a388247b778a86637bf075d7bba5834c797a9d61a269",
}


def check_layer_member(member, layer, digest):
    """Check before whiteouts. Deleting a payload in a later layer cannot hide it."""
    path = str(PurePosixPath(member.name)).lstrip("/")
    if excluded(path) or excluded(member.linkname) or ".." in PurePosixPath(path).parts:
        raise ValueError(f"{digest}: excluded exporter payload {path}")
    if path.startswith("ms-playwright/") and not re.match(
            r"ms-playwright/(?:chromium_headless_shell-\d+|\.links)(?:/|$)", path):
        raise ValueError(f"{digest}: unknown Playwright payload {path}")
    if member.isfile() and member.size in EXCLUDED_PAYLOADS:
        if hashlib.file_digest(layer.extractfile(member), "sha256").hexdigest() == EXCLUDED_PAYLOADS[member.size]:
            raise ValueError(f"{digest}: renamed excluded exporter payload {path}")
