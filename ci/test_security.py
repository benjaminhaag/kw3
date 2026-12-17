"""Regression tests for the internal beta vulnerability reporting policy."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import publish
import scan
import security_report
from images import ROOT
from security_report import SEVERITIES, load_policy, npm_findings, npm_summary, trivy_findings

DEVELOPMENT = {
    "keycloak": "quay.io/keycloak/keycloak:26.8.2@sha256:" + "a" * 64,
    "proxy": "docker.io/library/nginx:1.31-alpine@sha256:" + "b" * 64,
}
POLICY = load_policy()


def vulnerability(severity, fixed=True, index=0):
    issue = {"VulnerabilityID": f"CVE-2026-{severity}-{index}", "PkgName": "pkg", "Severity": severity}
    if fixed:
        issue["FixedVersion"] = "1.0.1"
    return issue


def trivy_report(issues):
    return {"ArtifactName": "image", "Results": [{"Target": "os", "Vulnerabilities": issues}]}


EVERY_SEVERITY = [vulnerability(severity, index=i) for i, severity in enumerate(SEVERITIES)] + [
    vulnerability("CRITICAL", fixed=False, index=9),
]


def output_path(args, root):
    path = args[args.index("--output") + 1]
    return root / path.removeprefix("/reports/")


class ScanRun:
    """Run scan.main in development mode with Trivy and Docker replaced by fakes."""

    def __init__(self, work, *, report=None, exit_code=42, sbom=True, db=True, policy=None, inventory=DEVELOPMENT):
        self.root = Path(work)
        self.inventory = inventory
        self.reports = self.root / "reports"
        self.report = trivy_report(EVERY_SEVERITY) if report is None else report
        self.exit_code, self.sbom, self.db = exit_code, sbom, db
        self.policy = self.root / "policy.json"
        self.policy.write_text(json.dumps(policy or POLICY), encoding="utf-8")
        self.summary = self.root / "step-summary.md"
        self.scans = []

    def run(self, *args, **_):
        if "--download-db-only" in args:
            if not self.db:
                raise subprocess.CalledProcessError(1, args)
            return b""
        if "cyclonedx" in args and self.sbom:
            output_path(args, self.reports).write_text('{"bomFormat":"CycloneDX"}', encoding="utf-8")
        return b""

    def trivy(self, args, **_):
        self.scans.append(args)
        if self.report is not ...:
            output_path(args, self.reports).write_text(json.dumps(self.report), encoding="utf-8")
        return subprocess.CompletedProcess(args, self.exit_code)

    def __call__(self):
        argv = ["scan.py", "--development", "--reports", str(self.reports)]
        with (
            patch.object(sys, "argv", argv),
            patch("security_report.POLICY", self.policy),
            patch("scan.development_inventory", return_value=self.inventory),
            patch("scan.run", side_effect=self.run),
            patch("scan.subprocess.run", side_effect=self.trivy),
            patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(self.summary), "GITHUB_ACTIONS": "true"}),
        ):
            scan.main()

    def statuses(self):
        return [json.loads(path.read_text(encoding="utf-8")) for path in sorted(self.reports.glob("*.scan.json"))]


class TrivyPolicyTests(unittest.TestCase):
    def test_successful_scan_with_findings_reports_every_severity_without_blocking(self):
        with TemporaryDirectory() as work:
            harness = ScanRun(work)
            harness()
            summary = json.loads((harness.reports / "security-summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["findings"], 12)
            self.assertEqual(summary["failures"], [])
            category = summary["categories"]["development-infrastructure"]
            self.assertEqual(category["severity"], {"CRITICAL": 4, "HIGH": 2, "MEDIUM": 2, "LOW": 2, "UNKNOWN": 2})
            self.assertEqual(category["unfixed"], 2)
            for status in harness.statuses():
                self.assertNotIn("failure", status)
                self.assertEqual((status["exitCode"], status["vulnerabilities"], status["unfixed"]), (42, 6, 1))
                self.assertTrue((harness.reports / status["sbom"]).is_file())
                self.assertTrue(status["sbomDigest"].startswith("sha256:"))
            markdown = harness.summary.read_text(encoding="utf-8")
            for column in ("Critical", "High", "Medium", "Low", "Unknown", "Unfixed", "do not block"):
                self.assertIn(column, markdown)

    def test_scans_keep_full_coverage(self):
        with TemporaryDirectory() as work:
            harness = ScanRun(work, report=trivy_report([]), exit_code=0)
            harness()
            self.assertEqual(len(harness.scans), 2)
            for args in harness.scans:
                self.assertEqual(args[args.index("--exit-code") + 1], "42")
                self.assertEqual(args[args.index("--scanners") + 1], "vuln")
                for option in ("--severity", "--ignore-unfixed", "--ignorefile", "--ignore-policy", "--skip-files"):
                    self.assertNotIn(option, args)

    def test_technical_failures_block(self):
        cases = {
            "scanner error": ({"exit_code": 1}, "Trivy exited with 1"),
            "missing report": ({"report": ...}, "No such file"),
            "empty report": ({"report": {"ArtifactName": "image", "Results": []}}, "no package results"),
            "malformed finding": ({"report": trivy_report([{"VulnerabilityID": "CVE-1", "PkgName": "p",
                                                            "Severity": "SEVERE"}])}, "malformed vulnerability"),
            "findings exit without findings": ({"report": trivy_report([])}, "contradicts"),
            "findings without findings exit": ({"exit_code": 0}, "contradicts"),
            "missing SBOM": ({"sbom": False}, "CycloneDX SBOM"),
        }
        for name, (options, message) in cases.items():
            with self.subTest(name), TemporaryDirectory() as work:
                harness = ScanRun(work, **options)
                with self.assertRaises(SystemExit) as stopped:
                    harness()
                self.assertIn(message, str(stopped.exception))
                summary = json.loads((harness.reports / "security-summary.json").read_text(encoding="utf-8"))
                self.assertEqual(len(summary["failures"]), 2)
                self.assertTrue(all("failure" in status for status in harness.statuses()))

    def test_unavailable_vulnerability_database_blocks(self):
        with TemporaryDirectory() as work, self.assertRaises(subprocess.CalledProcessError):
            ScanRun(work, db=False)()

    def test_no_scan_targets_blocks(self):
        with TemporaryDirectory() as work, self.assertRaisesRegex(ValueError, "No images"):
            ScanRun(work, inventory={})()

    def test_blocking_policy_still_rejects_findings(self):
        with TemporaryDirectory() as work:
            with self.assertRaisesRegex(SystemExit, "blocks 12 detected vulnerabilities"):
                ScanRun(work, policy={**POLICY, "vulnerabilityFindings": "block"})()

    def test_report_parser_rejects_unknown_exit_codes(self):
        with self.assertRaisesRegex(RuntimeError, "exited with 2"):
            trivy_findings(trivy_report([]), 2)
        self.assertEqual(len(trivy_findings(trivy_report(EVERY_SEVERITY), 42)), 6)


def npm_report(counts, fix=True):
    severities = {key: counts.get(key, 0) for key in security_report.NPM_SEVERITIES}
    total = sum(severities.values())
    packages = {f"pkg-{i}": {"severity": "low", "fixAvailable": fix} for i in range(total)}
    return {"auditReportVersion": 2, "vulnerabilities": packages,
            "metadata": {"vulnerabilities": {**severities, "total": total}}}


class NpmPolicyTests(unittest.TestCase):
    def write(self, root, project, report, exit_code):
        if report is not None:
            (root / f"{project}.audit.json").write_text(json.dumps(report), encoding="utf-8")
        (root / f"{project}.audit-meta.json").write_text(json.dumps(
            {"project": project, "scanner": "npm audit", "auditExitCode": exit_code}), encoding="utf-8")

    def test_findings_are_reported_without_blocking(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            self.write(root, "clean", npm_report({}), 0)
            self.write(root, "vulnerable", npm_report({"critical": 1, "moderate": 2}, fix=False), 1)
            self.write(root, "informational", npm_report({"info": 1}), 0)
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": ""}):
                self.assertEqual(npm_summary(root, ["clean", "vulnerable", "informational"], POLICY), [])
            summary = json.loads((root / "security-summary.json").read_text(encoding="utf-8"))
            self.assertEqual(summary["findings"], 4)
            self.assertEqual(summary["projects"]["vulnerable"]["unfixed"], 3)
            self.assertEqual(npm_summary(root, ["vulnerable"], {**POLICY, "vulnerabilityFindings": "block"}),
                             ["Security policy blocks 3 detected vulnerabilities"])

    def test_invalid_or_missing_reports_block(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            self.write(root, "missing", None, 0)
            self.write(root, "error", {"error": {"code": "ENOTFOUND", "summary": "registry unreachable"}}, 1)
            self.write(root, "truncated", {"vulnerabilities": {}}, 0)
            self.write(root, "contradiction", npm_report({}), 1)
            projects = ["missing", "error", "truncated", "contradiction", "no-meta"]
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": ""}):
                reasons = npm_summary(root, projects, POLICY)
            self.assertEqual([reason.split(":")[0] for reason in reasons], projects)
        with self.assertRaisesRegex(ValueError, "totals are inconsistent"):
            report = npm_report({"high": 1})
            report["vulnerabilities"] = {}
            npm_findings(report, {"project": "p", "auditExitCode": 1}, "p")


class PolicyTests(unittest.TestCase):
    def test_checked_in_policy_reports_findings_for_the_internal_beta(self):
        self.assertEqual((POLICY["phase"], POLICY["vulnerabilityFindings"], POLICY["reassessBefore"]),
                         ("internal-beta", "report", "public-beta"))

    def test_policy_rejects_ignore_lists_and_unknown_modes(self):
        with TemporaryDirectory() as work:
            path = Path(work) / "policy.json"
            for policy in ({**POLICY, "ignore": ["CVE-2025-68121"]}, {**POLICY, "severities": ["CRITICAL"]},
                           {**POLICY, "vulnerabilityFindings": "ignore"}, {**POLICY, "reason": ""}):
                with self.subTest(policy=policy):
                    path.write_text(json.dumps(policy), encoding="utf-8")
                    with self.assertRaises(ValueError):
                        load_policy(path)

    def test_repository_has_no_vulnerability_ignore_files(self):
        names = {".trivyignore", ".trivyignore.yaml", "trivy.yaml", ".nsprc", ".auditignore"}
        found = [path for path in ROOT.rglob("*") if path.name in names and "node_modules" not in path.parts]
        self.assertEqual(found, [])

    def test_workflows_retain_blocking_evidence_and_approval(self):
        workflows = {path.name: path.read_text(encoding="utf-8") for path in (ROOT / ".github/workflows").glob("*.yml")}
        for name, text in workflows.items():
            with self.subTest(name):
                self.assertNotIn("continue-on-error", text)
                self.assertNotIn("|| true", text)
                self.assertNotIn("if-no-files-found: warn", text)
        release = workflows["release.yml"]
        self.assertIn("environment: dockerhub-release", release)
        self.assertIn("if: ${{ needs.prepare.outputs.public == 'true' }}", release)
        self.assertIn("needs: [prepare, validate]", release)
        self.assertIn("test \"$RESULT\" = success && test \"$FIXTURE_SECURITY\" = success", workflows["ci.yml"])
        self.assertIn("ci/scan.py --published", workflows["security.yml"])
        self.assertIn("cron:", workflows["security.yml"])

    def test_publication_still_requires_maintainer_approval(self):
        policy = {
            "publicReleaseApproved": False,
            "reason": "Public release requires explicit maintainer authorization.",
        }
        argv = ["publish.py", "--tag", "v1.0.0", "--revision", "a" * 40, "--images", "missing",
                "--license-reports", "missing", "--source-materials", "missing", "--source-archive", "missing.tar.gz"]
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "ci").mkdir()
            (root / "ci/publication-policy.json").write_text(
                json.dumps(policy), encoding="utf-8"
            )
            with patch.object(publish, "ROOT", root), patch.object(sys, "argv", argv), patch("publish.run") as command:
                with self.assertRaises(SystemExit) as stopped:
                    publish.main()
                command.assert_not_called()
            self.assertEqual(str(stopped.exception), policy["reason"])


@unittest.skipUnless(os.name == "posix" and shutil.which("bash"), "Shell check runs on the Linux CI runner")
class ProjectCheckTests(unittest.TestCase):
    """Run ci/project-checks.sh against a stub container runtime."""

    STUB = r"""#!/usr/bin/env bash
reports=; project=
while (($#)); do
    case $1 in
        -v) [[ $2 == *:/reports ]] && reports=${2%:/reports}; shift ;;
        -e) [[ $2 == KW3_CHECK_PROJECT=* ]] && project=${2#*=}; shift ;;
    esac
    shift
done
scenario=$(cat "$STUB_SCENARIOS/$project")
meta() { printf '{"project":"%s","scanner":"npm audit","auditExitCode":%s}' "$project" "$1" > "$reports/$project.audit-meta.json"; }
case $scenario in
    clean) printf '%s' "$CLEAN" > "$reports/$project.audit.json"; meta 0 ;;
    findings) printf '%s' "$FINDINGS" > "$reports/$project.audit.json"; meta 1 ;;
    functional) printf '%s' "$CLEAN" > "$reports/$project.audit.json"; meta 0; exit 1 ;;
    audit-error) printf '{"error":{"code":"EAI_AGAIN"}}' > "$reports/$project.audit.json"; meta 1 ;;
    missing) ;;
esac
"""

    def check(self, **scenarios):
        with TemporaryDirectory() as work:
            root = Path(work)
            (root / "ci").mkdir()
            for name in ("security_report.py", "security-policy.json"):
                shutil.copy(ROOT / "ci" / name, root / "ci" / name)
            (root / "bin").mkdir()
            (root / "bin/docker").write_text(self.STUB, encoding="utf-8")
            (root / "bin/docker").chmod(0o755)
            (root / "scenarios").mkdir()
            for project, scenario in scenarios.items():
                (root / project).mkdir()
                (root / project / "package-lock.json").write_text("{}", encoding="utf-8")
                (root / "scenarios" / project).write_text(scenario, encoding="utf-8")
            env = {**os.environ, "PATH": f"{root / 'bin'}:{os.environ['PATH']}", "STUB_SCENARIOS": str(root / "scenarios"),
                   "CLEAN": json.dumps(npm_report({})), "FINDINGS": json.dumps(npm_report({"critical": 1, "low": 1})),
                   "GITHUB_STEP_SUMMARY": str(root / "summary.md")}
            result = subprocess.run(["bash", str(ROOT / "ci/project-checks.sh"), "audit", str(root / "reports")],
                                    cwd=root, env=env, capture_output=True, text=True)
            return result.returncode, (root / "summary.md").read_text(encoding="utf-8") if (root / "summary.md").exists() else ""

    def test_findings_pass_and_failures_block(self):
        status, summary = self.check(a="clean", b="findings")
        self.assertEqual(status, 0)
        self.assertIn("| b | 2 | 1 | 0 | 0 | 1 | 0 | 0 |", summary)
        for failure in ("functional", "audit-error", "missing"):
            with self.subTest(failure):
                self.assertNotEqual(self.check(a="findings", b=failure)[0], 0)


if __name__ == "__main__":
    unittest.main()
