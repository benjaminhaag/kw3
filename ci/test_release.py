import json
import io
import os
from pathlib import Path
import subprocess
import tarfile
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from images import DEVELOPMENT_IMAGES, RELEASE_IMAGES, ROOT, development_inventory, pin_dockerfile
from publish import announce, alias_versions, check_exact, promote_aliases, publish_images, validate_artifact
from registry import digest, version_key
from scan import extract_layout, published_targets


def release_inventory():
    return {
        service: (f"docker.io/zyberbase/kw3-{suffix}", {})
        for service, suffix in RELEASE_IMAGES.items()
    }


class VersionTests(unittest.TestCase):
    def test_strict_stable_semver(self):
        self.assertEqual(version_key("0.12.3"), (0, 12, 3))
        for invalid in ("v1.2.3", "1.2", "1.2.3-alpha", "1.2.3.4", "01.2.3", "1.02.3", "1.2.03"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                version_key(invalid)

    def test_aliases_keep_higher_release_lines_and_compare_numeric_components(self):
        aliases = alias_versions({"0.12.0", "0.9.9", "1.2.3", "1.2.4", "1.3.0", "1.10.0"})
        self.assertEqual(aliases, {
            "0": "0.12.0", "0.9": "0.9.9", "0.12": "0.12.0",
            "1": "1.10.0", "1.2": "1.2.4", "1.3": "1.3.0", "1.10": "1.10.0",
            "latest": "1.10.0",
        })

    @unittest.skipUnless(os.name == "posix", "Shell check runs on the Linux CI runner")
    def test_annotated_and_lightweight_tags_must_match_main_and_event_commit(self):
        with TemporaryDirectory() as path:
            repository = Path(path)

            def git(*args):
                return subprocess.check_output(["git", "-C", path, *args], text=True, stderr=subprocess.PIPE).strip()

            git("init", "--initial-branch=main")
            git("config", "user.name", "CI fixture")
            git("config", "user.email", "fixture@example.invalid")
            git("commit", "--allow-empty", "-m", "main")
            main = git("rev-parse", "HEAD")
            git("tag", "v1.2.3")
            git("tag", "-a", "-m", "annotated", "v1.2.4")
            annotated = git("rev-parse", "v1.2.4")
            git("switch", "-c", "feature")
            git("commit", "--allow-empty", "-m", "feature")
            feature = git("rev-parse", "HEAD")
            git("tag", "v1.2.5")
            git("remote", "add", "origin", path)
            (repository / "ci").symlink_to(ROOT / "ci", target_is_directory=True)

            def validate(tag, revision):
                return subprocess.run(
                    ["bash", str(ROOT / "ci/validate-tag.sh"), tag, revision], cwd=path, capture_output=True,
                )

            self.assertNotEqual(validate("v1.2.5", feature).returncode, 0)
            git("switch", "main")
            self.assertEqual(validate("v1.2.3", main).returncode, 0)
            self.assertEqual(validate("v1.2.4", annotated).returncode, 0)
            self.assertNotEqual(validate("v1.2.3", feature).returncode, 0)


class PublicationTests(unittest.TestCase):
    def test_development_infrastructure_requires_official_digest_pinned_images(self):
        config = {"services": {
            "keycloak": {"image": "quay.io/keycloak/keycloak:26.8.2@sha256:" + "a" * 64},
            "proxy": {"image": "docker.io/library/nginx:1.31-alpine@sha256:" + "b" * 64},
        }}
        with patch("images.run") as command:
            command.return_value = json.dumps(config).encode()
            self.assertEqual(set(development_inventory()), {"keycloak", "proxy"})
            config["services"]["proxy"]["build"] = {"context": "./proxy"}
            command.return_value = json.dumps(config).encode()
            with self.assertRaisesRegex(ValueError, "must use a pinned upstream image"):
                development_inventory()
            config["services"]["proxy"] = {"image": "docker.io/library/nginx:1.31-alpine"}
            command.return_value = json.dumps(config).encode()
            with self.assertRaisesRegex(ValueError, "must use a pinned upstream image"):
                development_inventory()

    def test_release_draft_precedes_registry_writes_and_retry(self):
        manifest = {"gitTag": "v1.2.3", "version": "1.2.3", "revision": "a" * 40,
                    "builtAt": "2026-01-01T00:00:00Z", "images": []}
        events = []
        def gh(*args, **kwargs):
            events.append(args[2])
        def interrupted():
            events.append("registry")
            raise RuntimeError("interrupted")
        with patch("publish.stable_releases", return_value=[]), patch("publish.run", side_effect=gh), \
                patch("publish.subprocess.run") as view:
            view.return_value = subprocess.CompletedProcess([], 1, "", "release not found")
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                announce(manifest, Path("."), [Path("source-manifest.json")], interrupted)
            self.assertEqual(events, ["create", "upload", "registry"])
            events.clear()
            view.return_value = subprocess.CompletedProcess([], 0, "true", "")
            announce(manifest, Path("."), [Path("source-manifest.json")], lambda: events.append("registry"))
            self.assertEqual(events, ["upload", "registry", "edit"])

    def test_conflict_prevents_first_write(self):
        records = [
            ({"repository": "a", "tag": "1.0.0", "digest": "a-digest"}, "archive-a"),
            ({"repository": "b", "tag": "1.0.0", "digest": "b-digest"}, "archive-b"),
        ]
        with patch("publish.registry_digest", side_effect=[None, "occupied"]), patch("publish.verified_copy") as copy:
            with self.assertRaisesRegex(ValueError, "Immutable tag conflict"):
                publish_images(records)
            copy.assert_not_called()
        check_exact("a-digest", "a-digest", "a:1.0.0")

    def test_partial_retry_copies_only_missing_archives(self):
        records = [
            ({"repository": "a", "tag": "1.0.0", "digest": "a-digest"}, "archive-a"),
            ({"repository": "b", "tag": "1.0.0", "digest": "b-digest"}, "archive-b"),
        ]
        with patch("publish.registry_digest", side_effect=["a-digest", None, None, "a-digest", "b-digest"]):
            with patch("publish.verified_copy") as copy:
                publish_images(records)
                copy.assert_called_once_with("archive-b", "b:1.0.0", "b-digest")

    def test_manifest_binds_tag_revision_archives_and_sboms(self):
        raw = b"oci-manifest"
        sbom = b'{"bomFormat":"CycloneDX"}'
        image = {
            "service": "frontend", "repository": "docker.io/zyberbase/kw3-frontend", "tag": "1.0.0",
            "digest": digest(raw), "sbom": "frontend.cdx.json", "sbomDigest": digest(sbom),
        }
        manifest = {"gitTag": "v1.0.0", "version": "1.0.0", "revision": "a"*40, "platform": "linux/amd64",
                    "images": [image], "thirdPartyRuntimeImages": []}
        with TemporaryDirectory() as work:
            directory = Path(work)
            (directory / image["sbom"]).write_bytes(sbom)
            with patch("publish.inventory", return_value=({"frontend": (image["repository"], {})}, {})):
                with patch("publish.inspect_raw", return_value=raw):
                    validate_artifact(manifest, directory, "v1.0.0", manifest["revision"])
                    with self.assertRaisesRegex(ValueError, "does not match"):
                        validate_artifact(manifest, directory, "v1.0.0", "b"*40)
                    (directory / image["sbom"]).write_text(json.dumps({}), encoding="utf-8")
                    with self.assertRaisesRegex(ValueError, "CycloneDX"):
                        validate_artifact(manifest, directory, "v1.0.0", manifest["revision"])

    def test_release_and_aliases_exclude_development_services(self):
        release = release_inventory()
        self.assertEqual(len(release), 10)
        self.assertTrue(set(release).isdisjoint(DEVELOPMENT_IMAGES))
        names = [name for name, _ in release.values()]
        with (
            patch("publish.tags", return_value={"1.0.0"}),
            patch("publish.registry_digest", side_effect=lambda ref, missing=False: None if missing else ref),
            patch("publish.verified_copy") as copy,
        ):
            promote_aliases(names, "1.0.0")
            self.assertEqual({call.args[1] for call in copy.call_args_list},
                             {f"{name}:{tag}" for name in names for tag in ("1.0", "1", "latest")})

        archive_records = [{"service": service, "repository": name} for service, (name, _) in release.items()]
        manifest = {"gitTag": "v1.0.0", "version": "1.0.0", "revision": "a"*40, "platform": "linux/amd64",
                    "images": archive_records, "thirdPartyRuntimeImages": []}
        with patch("publish.inventory", return_value=(release, {})), patch("publish.inspect_raw") as inspect:
            for service in DEVELOPMENT_IMAGES:
                excluded = {"service": service, "repository": f"docker.io/zyberbase/kw3-{service}"}
                with self.subTest(service=service):
                    for records in (archive_records + [excluded], archive_records[:-1] + [excluded]):
                        with self.assertRaisesRegex(ValueError, "unexpected image inventory"):
                            validate_artifact({**manifest, "images": records}, Path("."), "v1.0.0", manifest["revision"])
                    with self.assertRaisesRegex(ValueError, "third-party runtime image inventory"):
                        validate_artifact({**manifest, "thirdPartyRuntimeImages": [
                            {**excluded, "reference": excluded["repository"] + ":1.0.0"}
                        ]}, Path("."), "v1.0.0", manifest["revision"])
            inspect.assert_not_called()

    def test_scheduled_scan_omits_legacy_local_images_and_checks_release_completeness(self):
        release = release_inventory()
        records = [{"service": service, "repository": name, "tag": "1.0.0"}
                   for service, (name, _) in release.items()]
        legacy = [{"service": service, "repository": f"docker.io/zyberbase/kw3-{service}", "tag": "1.0.0"}
                  for service in DEVELOPMENT_IMAGES]
        postgres = {"reference": "postgres:18-alpine", "repository": "docker.io/library/postgres"}
        manifest = {"gitTag": "v1.0.0", "version": "1.0.0", "platform": "linux/amd64",
                    "images": records + legacy, "thirdPartyRuntimeImages": [postgres]}
        with (
            patch("scan.inventory", return_value=(release, {"file-api-db": "postgres:18-alpine"})),
            patch("scan.external_images", return_value=[postgres]),
            patch("scan.run") as command,
        ):
            command.side_effect = [b"v1.0.0\n", json.dumps(manifest).encode()]
            self.assertEqual(published_targets(), records + [postgres, postgres])
            manifest["images"] = records[:-1] + legacy
            command.side_effect = [b"v1.0.0\n", json.dumps(manifest).encode()]
            with self.assertRaisesRegex(ValueError, "unexpected image inventory"):
                published_targets()

    def test_production_dockerfile_pins_upstream_but_not_internal_stages(self):
        with TemporaryDirectory() as path:
            source = Path(path) / "Dockerfile"
            source.write_text("FROM node:26-alpine AS base\nFROM base AS runtime\n", encoding="utf-8")
            content, bases = pin_dockerfile(source, lambda _: "sha256:" + "a"*64)
        self.assertIn("FROM docker.io/library/node@sha256:", content)
        self.assertIn("FROM base AS runtime", content)
        self.assertEqual(set(bases), {"node:26-alpine"})

    def test_scanner_extracts_the_recorded_oci_manifest(self):
        manifest = b'{"schemaVersion":2}'
        identity = digest(manifest)
        with TemporaryDirectory() as work:
            root = Path(work)
            archive = root / "image.tar"
            with tarfile.open(archive, "w") as tar:
                for name, data in {
                    "index.json": json.dumps({"manifests": [{"digest": identity}]}).encode(),
                    f"blobs/{identity.replace(':', '/')}": manifest,
                }.items():
                    entry = tarfile.TarInfo(name)
                    entry.size = len(data)
                    tar.addfile(entry, io.BytesIO(data))
            extract_layout(archive, root / "layout", identity)
            with self.assertRaisesRegex(ValueError, "recorded manifest digest"):
                extract_layout(archive, root / "wrong", digest(b"another manifest"))


if __name__ == "__main__":
    unittest.main()
