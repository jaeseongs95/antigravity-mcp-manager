# ADR-0002: Lossless CAS Persistence & SRI-Pinned Remote Userscript Distribution

- **Status**: Accepted
- **Date**: 2026-11-30

## Context

`~/.gemini/config/mcp_config.json` may contain host-specific keys, masked secrets, or concurrent edits from external editors. In addition, Remote Web userscripts run inside a privileged userscript manager context (`GM_getValue` / `GM_setValue`) where loading an unpinned floating `@require` script introduces supply-chain risk.

## Considered Options

1. **Mandatory SHA-256 CAS + Lossless Unknown-Key Preservation + Fail-Closed Malformed JSON + Pinned SRI Userscript Builds** — Require `expectedSha256` on every write, preserve unknown keys and untouched secrets verbatim, block structured writes when JSON is malformed, and pin `@require` to a versioned release URL with `#sha256=` SRI by default.
2. **Last-Write-Wins Overwrite + Floating `/releases/latest/` `@require`** — Overwrite `mcp_config.json` directly from UI state and auto-track the latest upstream host library without integrity hashes.

## Decision Outcome

Chosen option: **Option 1**, because preventing silent configuration loss, credential corruption, and upstream script tampering is essential for a tool that manages MCP server credentials and local command definitions.

## Consequences

- **Positive**:
  - Concurrent external edits never get silently clobbered (`CONFLICT` forces an explicit reload).
  - Unrecognized future host fields and masked secrets survive structured edits intact.
  - Remote Web userscript builds are byte-for-byte deterministic and fail closed if an SRI hash is missing or mismatched.
- **Negative / Trade-offs**:
  - Updating the bundled Remote Web Extenra runtime target requires updating the pinned release tag and SHA-256 checksum in `scripts/build-userscript.mjs` (or passing explicit CLI flags).
  - Users must explicitly reload after external file edits or repair malformed JSON in Raw JSON / backup restore mode.
