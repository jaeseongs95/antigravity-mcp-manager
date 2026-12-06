# Security Policy

**English** | [한국어](SECURITY.ko.md)

## Supported Versions

Security updates are provided for the versions listed below. Users on unsupported versions are advised to upgrade to the latest release.

| Version | Supported |
| --- | :---: |
| `4.11.x` | Yes |
| `< 4.11.0` | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

Instead, please use GitHub **Private Vulnerability Reporting**:

1. Open the repository's **Security** tab → **Advisories** → **Report a vulnerability** (`https://github.com/jaeseongs95/antigravity-mcp-manager/security/advisories/new`).
2. Provide as much relevant context as possible:
   - Affected version(s) and environment (OS, Node.js version, Extenra host version, Desktop vs. Remote Web)
   - High-level description of the vulnerability class and potential impact
   - Minimal steps to reproduce and any suggested mitigation

## Coordinated Disclosure Process

1. **Acknowledgement**: Maintainers aim to acknowledge receipt within 5 business days.
2. **Investigation & Fix**: We validate the report privately, develop and test a fix, and prepare a patched release.
3. **Release & Advisory**: Once the patched version is published, we issue high-level release notes recommending upgrade and, when applicable, publish a GitHub Security Advisory (GHSA) crediting the reporter (unless anonymity is requested).

## Scope Notes

- Vulnerabilities caused strictly by user-modified code, unsupported versions, or third-party hosts outside this repository's control may be triaged as out of scope, though we still appreciate notifications that help improve defensive documentation.
