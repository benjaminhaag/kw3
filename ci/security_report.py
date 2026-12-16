"""Validate security scanner results and report vulnerability findings.

The checked-in security policy decides whether vulnerability findings block.
Scanner errors, unusable reports and missing evidence always block.
"""

import argparse
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
POLICY = ROOT / "ci/security-policy.json"
POLICY_KEYS = {"phase", "vulnerabilityFindings", "reassessBefore", "reason"}
FINDING_MODES = ("report", "block")
SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN")
NPM_SEVERITIES = ("critical", "high", "moderate", "low", "info")
# scan.py passes this to Trivy, so the scanner's own errors (exit 1) stay distinct.
TRIVY_FINDINGS_EXIT = 42
CATEGORIES = ("first-party-release", "third-party-runtime", "development-infrastructure")


def load_policy(path=None):
    policy = json.loads(Path(path or POLICY).read_text(encoding="utf-8"))
    # A closed schema keeps ignore lists and severity filters out of the policy.
    if not isinstance(policy, dict) or set(policy) != POLICY_KEYS:
        raise ValueError(f"Security policy must contain exactly {sorted(POLICY_KEYS)}")
    if policy["vulnerabilityFindings"] not in FINDING_MODES:
        raise ValueError(f"vulnerabilityFindings must be one of {FINDING_MODES}")
    if not all(isinstance(policy[key], str) and policy[key] for key in POLICY_KEYS):
        raise ValueError("Security policy values must be non-empty strings")
    return policy


def trivy_findings(report, exit_code):
    """Return every vulnerability in a Trivy JSON report or reject the scan."""
    if exit_code not in (0, TRIVY_FINDINGS_EXIT):
        raise RuntimeError(f"Trivy exited with {exit_code}")
    if not isinstance(report, dict) or not report.get("ArtifactName") or not report.get("Results"):
        raise ValueError("Trivy returned no package results")
    if not isinstance(report["Results"], list):
        raise ValueError("Trivy results are not a list")
    findings = []
    for section in report["Results"]:
        if not isinstance(section, dict) or not isinstance(section.get("Vulnerabilities") or [], list):
            raise ValueError("Trivy returned a malformed result section")
        for issue in section.get("Vulnerabilities") or []:
            if (not isinstance(issue, dict) or not issue.get("VulnerabilityID") or not issue.get("PkgName")
                    or issue.get("Severity") not in SEVERITIES):
                raise ValueError("Trivy returned a malformed vulnerability entry")
            findings.append(issue)
    if (exit_code == TRIVY_FINDINGS_EXIT) != bool(findings):
        raise ValueError(f"Trivy exit code {exit_code} contradicts {len(findings)} reported vulnerabilities")
    return findings


def trivy_counts(findings):
    severity = dict.fromkeys(SEVERITIES, 0)
    for issue in findings:
        severity[issue["Severity"]] += 1
    return {
        "total": len(findings),
        "severity": severity,
        "unfixed": sum(1 for issue in findings if not issue.get("FixedVersion")),
    }


def validate_sbom(path):
    try:
        document = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ValueError(f"Missing or unreadable CycloneDX SBOM {Path(path).name}: {error}") from error
    if not isinstance(document, dict) or document.get("bomFormat") != "CycloneDX":
        raise ValueError(f"Invalid CycloneDX SBOM {Path(path).name}")


def npm_findings(report, meta, project):
    """Validate one npm audit JSON report and return its counts."""
    if not isinstance(meta, dict) or meta.get("project") != project or not isinstance(meta.get("auditExitCode"), int):
        raise ValueError("Missing or invalid npm audit metadata")
    if not isinstance(report, dict):
        raise ValueError("npm audit returned no JSON object")
    if report.get("error"):
        raise ValueError(f"npm audit failed: {report.get('message') or report['error']}")
    counts = (report.get("metadata") or {}).get("vulnerabilities")
    packages = report.get("vulnerabilities")
    if (not isinstance(counts, dict) or not isinstance(packages, dict)
            or not all(isinstance(counts.get(key), int) and counts[key] >= 0 for key in (*NPM_SEVERITIES, "total"))):
        raise ValueError("npm audit returned no vulnerability metadata")
    if counts["total"] != sum(counts[key] for key in NPM_SEVERITIES) or counts["total"] != len(packages):
        raise ValueError("npm audit vulnerability totals are inconsistent")
    # --audit-level=low makes npm exit nonzero exactly when a low or higher finding exists.
    if (meta["auditExitCode"] != 0) != (counts["total"] > counts["info"]):
        raise ValueError(f"npm audit exit code {meta['auditExitCode']} contradicts its report")
    return {
        "total": counts["total"],
        "severity": {key: counts[key] for key in NPM_SEVERITIES},
        "unfixed": sum(1 for item in packages.values() if not item.get("fixAvailable")),
    }


def blocking_reasons(policy, failures, findings):
    reasons = list(failures)
    if findings and policy["vulnerabilityFindings"] == "block":
        reasons.append(f"Security policy blocks {findings} detected vulnerabilities")
    return reasons


def policy_line(policy):
    if policy["vulnerabilityFindings"] == "report":
        return (f"Policy `{policy['phase']}`: vulnerability findings are reported and do not block. "
                f"Scanner, database, report and evidence failures block. Reassess before `{policy['reassessBefore']}`.")
    return f"Policy `{policy['phase']}`: any detected vulnerability blocks."


def table(header, rows):
    lines = ["| " + " | ".join(header) + " |", "|" + " --- |" * len(header)]
    lines.extend("| " + " | ".join(map(str, row)) + " |" for row in rows)
    return lines


def publish(reports, title, data, markdown):
    """Write the summary next to the raw reports and into the CI job summary."""
    reports = Path(reports)
    (reports / "security-summary.json").write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    text = "\n".join(markdown) + "\n"
    (reports / "security-summary.md").write_text(text, encoding="utf-8")
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(text + "\n")
    if os.environ.get("GITHUB_ACTIONS") == "true":
        if data["findings"]:
            print(f"::warning title={title}::{data['findings']} vulnerability findings reported; see the job summary")
        for failure in data["failures"]:
            print(f"::error title={title}::{failure.splitlines()[0]}")


def trivy_summary(reports, policy, scope, statuses, failures):
    """Summarize per-digest Trivy status records, publish them and return blocking reasons."""
    totals = {}
    image_rows = []
    for status in statuses:
        if "failure" in status:
            continue
        counts = {"total": status["vulnerabilities"], "severity": status["severity"], "unfixed": status["unfixed"]}
        category = totals.setdefault(status["category"], {
            "images": 0, "total": 0, "unfixed": 0, "severity": dict.fromkeys(SEVERITIES, 0),
        })
        category["images"] += 1
        category["total"] += counts["total"]
        category["unfixed"] += counts["unfixed"]
        for key in SEVERITIES:
            category["severity"][key] += counts["severity"][key]
        names = ", ".join(sorted({item.get("service") or item["repository"] for item in status["images"]}))
        image_rows.append((status["category"], names, status["digest"][:19], counts["total"],
                           *(counts["severity"][key] for key in SEVERITIES), counts["unfixed"]))
    findings = sum(item["total"] for item in totals.values())
    data = {
        "scanner": "trivy", "scope": scope, "policy": policy, "findings": findings,
        "categories": totals, "failures": failures,
        "scanned": sum(item["images"] for item in totals.values()), "targets": len(statuses),
    }
    header = ("Category", "Images", "Findings", *(key.title() for key in SEVERITIES), "Unfixed")
    order = sorted(totals, key=lambda name: CATEGORIES.index(name) if name in CATEGORIES else len(CATEGORIES))
    rows = [(name, totals[name]["images"], totals[name]["total"],
             *(totals[name]["severity"][key] for key in SEVERITIES), totals[name]["unfixed"]) for name in order]
    rows.append(("**Total**", data["scanned"], findings,
                 *(sum(item["severity"][key] for item in totals.values()) for key in SEVERITIES),
                 sum(item["unfixed"] for item in totals.values())))
    markdown = [f"## Trivy image vulnerabilities ({scope})", "", policy_line(policy), "", *table(header, rows)]
    markdown += ["", "<details><summary>Per image</summary>", "",
                 *table(("Category", "Image", "Digest", "Findings", *(key.title() for key in SEVERITIES), "Unfixed"),
                        sorted(image_rows)), "", "</details>"]
    if failures:
        markdown += ["", f"### Blocking scan failures ({len(failures)})", "", *(f"- {item}" for item in failures)]
    publish(reports, "Trivy", data, markdown)
    return blocking_reasons(policy, failures, findings)


def npm_summary(reports, projects, policy):
    reports = Path(reports)
    results, failures = {}, []
    for project in projects:
        try:
            report = json.loads((reports / f"{project}.audit.json").read_text(encoding="utf-8"))
            meta = json.loads((reports / f"{project}.audit-meta.json").read_text(encoding="utf-8"))
            results[project] = npm_findings(report, meta, project)
        except (OSError, ValueError) as error:
            failures.append(f"{project}: {error}")
    findings = sum(item["total"] for item in results.values())
    data = {"scanner": "npm audit", "policy": policy, "findings": findings,
            "projects": results, "failures": failures}
    header = ("Project", "Vulnerable packages", *(key.title() for key in NPM_SEVERITIES), "No fix available")
    rows = [(name, item["total"], *(item["severity"][key] for key in NPM_SEVERITIES), item["unfixed"])
            for name, item in sorted(results.items())]
    rows.append(("**Total**", findings,
                 *(sum(item["severity"][key] for item in results.values()) for key in NPM_SEVERITIES),
                 sum(item["unfixed"] for item in results.values())))
    markdown = ["## npm audit (production and development dependencies)", "", policy_line(policy), "",
                *table(header, rows)]
    if failures:
        markdown += ["", f"### Blocking audit failures ({len(failures)})", "", *(f"- {item}" for item in failures)]
    publish(reports, "npm audit", data, markdown)
    return blocking_reasons(policy, failures, findings)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    npm = commands.add_parser("npm", help="Validate and summarize npm audit reports")
    npm.add_argument("reports", type=Path)
    npm.add_argument("projects", nargs="+")
    commands.add_parser("policy", help="Validate the security policy")
    args = parser.parse_args()
    policy = load_policy()
    if args.command == "policy":
        print(policy_line(policy))
        return
    reasons = npm_summary(args.reports, args.projects, policy)
    if reasons:
        raise SystemExit("\n".join(reasons))


if __name__ == "__main__":
    main()
