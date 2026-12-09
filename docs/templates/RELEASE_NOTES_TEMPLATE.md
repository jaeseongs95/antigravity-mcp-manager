# v<MAJOR.MINOR.PATCH> (<YYYY-MM-DD>)

<!--
Release Notes Authoring Rules:
1. Publish both English (above `---`) and Korean (below `---`) inline in one release body with 1:1 section parity.
2. Follow Keep a Changelog 1.1.0 categories (Security / Added / Changed / Fixed / Upgrading & Breaking Changes).
3. Never disclose vulnerability exploitation details, attack paths, internal file paths/line numbers,
   internal audit/issue IDs, or static-analysis rule IDs in public release notes.
-->

<One-to-two sentence user-facing summary of the release and upgrade recommendation when security improvements are included.>

## Highlights
- <Key user-facing highlights.>

## Upgrading & Breaking Changes
- <Required host or configuration actions.>

## Security
- <High-level hardening statement describing what protection was strengthened, without exploit details or internal paths.>

## Added
- <New user-facing capability.>

## Changed
- <Behavioral improvement or compatibility update.>

## Fixed
- <User-observable bug fix.>

## Compatibility & Artifacts
- **Extenra Host**: `v5.0.0+` (Node.js `>= 24.0.0`; required for isolated plugin updates, `AddonManifest.v3.update`, self-scoped `ctx.updates`, trusted update approval governance, per-server `refresh-server`, mobile-first Remote Web, conversation-view DOM isolation, backup restore, live host MCP refresh, and interactive OAuth)
- **Source Builds / CLI**: Node.js `>= 24.0.0` (Active LTS)
- **Release Assets**: `antigravity-mcp-manager-v<MAJOR.MINOR.PATCH>.tar.gz`, `SHA256SUMS.txt`, `addon-renderer.js`, `antigravity-mcp-manager.user.js`, `antigravity-mcp-manager.meta.js`

**Full Changelog**: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v<PREV>...v<MAJOR.MINOR.PATCH>

---

# v<MAJOR.MINOR.PATCH> (<YYYY-MM-DD>)

<이번 릴리즈의 핵심 변경 사항과 보안 개선 시 업그레이드 권장 안내를 1~2문장으로 요약합니다.>

## 주요 변경 요약
- <사용자가 체감하는 핵심 변경 사항.>

## 업그레이드 및 호환성 변경
- <필수 호스트 버전 또는 설정 조치 사항.>

## 보안 강화
- <취약점 악용 경로나 내부 경로를 노출하지 않고 강화된 보호 범위를 사용자 관점으로 요약합니다.>

## 신규 기능
- <새롭게 추가된 사용자 기능.>

## 개선 및 변경
- <동작 개선 또는 호환성 변경 사항.>

## 버그 수정
- <사용자 관점에서 해결된 버그.>

## 호환성 및 배포 자산
- **Extenra 호스트**: `v5.0.0+` (Node.js `>= 24.0.0`; 격리된 플러그인 업데이트·`AddonManifest.v3.update`·`ctx.updates` 업데이트·신뢰 애드온 승인 정책·서버별 `refresh-server`·모바일 우선 Remote Web·대화 뷰 DOM 격리·백업 복원·즉시 MCP 목록 갱신·대화형 OAuth 지원)
- **소스 빌드 / CLI**: Node.js `>= 24.0.0` (Active LTS)
- **릴리즈 자산**: `antigravity-mcp-manager-v<MAJOR.MINOR.PATCH>.tar.gz`, `SHA256SUMS.txt`, `addon-renderer.js`, `antigravity-mcp-manager.user.js`, `antigravity-mcp-manager.meta.js`

**전체 변경 이력**: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v<PREV>...v<MAJOR.MINOR.PATCH>
