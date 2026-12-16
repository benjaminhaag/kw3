# Security policy

Knowledge Workspace 3 is **beta software**. It is not production-ready. Do not
use it for confidential or critical data.

## Known limitations

The release images contain known, unremediated vulnerabilities in third-party
packages. Remediation is deferred until the public beta. The baseline
recorded for the internal beta was 1,025 findings, six of them critical.
These are in Alpine and Nginx packages, Node.js tooling, PostgreSQL and gosu,
the Diagram Exporter's operating system and browser, and Keycloak. CI reports
every finding without blocking a release. The daily security workflow rescans
the published images. See the [security reporting policy](ci/README.md#internal-beta-security-reporting-policy).

The development configuration contains intentionally public credentials for
localhost only. Never use it on a reachable host.

## Supported versions

Only the most recent beta release receives fixes.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub's private vulnerability
reporting: open the repository's **Security** tab and choose **Report a
vulnerability**. Do not open a public issue for a vulnerability.

Include the affected version or image digest, the steps to reproduce and the
impact. The project is maintained by one person on a best-effort basis and
cannot promise response times.

## Disclaimer

The software is provided without warranty, and to the extent permitted by
applicable law without liability, as set out in sections 15 and 16 of the
[GNU Affero General Public License v3.0](LICENSE).
