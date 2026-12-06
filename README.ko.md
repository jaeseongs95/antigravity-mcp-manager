# Antigravity MCP Manager

[English](README.md) | **한국어**

> Extenra `AddonManifest.v3` API-First 프레임워크 위에서 Antigravity Desktop과 Remote Web의 전역 MCP 서버를 안전하게 관리하는 벤더 독립형 시각적 관리자입니다.

[![CI](https://img.shields.io/github/actions/workflow/status/jaeseongs95/antigravity-mcp-manager/ci.yml?branch=main&style=flat-square)](https://github.com/jaeseongs95/antigravity-mcp-manager/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/jaeseongs95/antigravity-mcp-manager?style=flat-square)](https://github.com/jaeseongs95/antigravity-mcp-manager/releases)
[![License](https://img.shields.io/github/license/jaeseongs95/antigravity-mcp-manager?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen?style=flat-square)](package.json)

```mermaid
flowchart LR
  Desktop["Antigravity Desktop"] --> Host["Extenra AddonContextV3<br/>(3-Tier UI · Config Bridge)"]
  Remote["Antigravity Remote Web"] --> Host
  Host --> Core["벤더 독립 코어<br/>(CAS · 검증 · 마스킹)"]
  Core --> GlobalCfg["~/.gemini/config/mcp_config.json<br/>(단일 읽기/쓰기 범위)"]
  Core --> ReadOnly["플러그인 · 레거시 설정<br/>(읽기 전용 범위)"]
  Core --> Draft["원격 브라우저 초안<br/>(ctx.storage 폴백)"]
```

## 주요 기능

- **무손실 전역 CRUD 및 낙관적 동시성 제어(CAS)**: `~/.gemini/config/mcp_config.json`의 서버 추가·편집·활성/비활성·삭제·원본 JSON 복구를 SHA-256 CAS와 알 수 없는 키 보존, 자동 백업 복원 기능으로 안전하게 처리합니다.
- **실시간 인증 상태 배지 및 대화형 OAuth**: 서버별 런타임·인증 상태(`인증됨`, `인증 필요`, `준비됨`, `연결 중`, `오류`, `비활성화됨`)를 확인하고 전체 편집기 또는 빠른 패널에서 **인증하기**·**로그아웃**을 바로 수행합니다(Extenra `v3.3.12+` 필요).
- **즉시 호스트 MCP 동기화 및 서버별 메타데이터 갱신**: 설정 저장 직후 호스트 MCP 서버 목록을 자동 갱신하며, 전체 편집기와 빠른 패널의 각 활성 서버 **갱신** 버튼으로 도구·스키마·인증 메타데이터를 온디맨드로 다시 불러옵니다(Extenra `v3.10.0+` `refresh-server` 연동, `v3.9.3+` 구버전 자동 폴백).
- **선언형 스마트 붙여넣기 및 플러그인 복제**: JSON 조각이나 Streamable HTTP URL을 붙여넣어 입력 폼을 자동 채우고, 읽기 전용 플러그인 MCP 목록을 조회해 비밀값을 유지한 채 전역 설정으로 복제하거나 원본 변경 없이 레거시 설정을 가져옵니다.
- **Desktop 및 Remote Web 동등 경험**: Desktop(**맞춤 설정 → MCP 서버** 헤더 버튼 및 인라인 **설정** 페이지)과 Remote Web(헤더 버튼, 우측 하단 상태바, 통합 원격 호스트 브리지, 오프라인 `ctx.storage` 초안 및 JSON 가져오기/복사/다운로드)을 모두 지원합니다.
- **외부 런타임 의존성 0개**: 순수 ESM 코어와 모듈형 Extenra 렌더러 번들로 구성되며 최소 권한 매니페스트와 호스트 언어 전환기 연동 한·영 UI를 기본 제공합니다.

## 사전 요구사항

- **운영체제**: Windows, macOS 또는 Linux
- **Antigravity Desktop 호스트**: [Extenra](https://github.com/jaeseongs95/extenra) `v3.9.3+`
  - `v3.3.5+` ~ `v3.5.0+`: 기본 3-Tier UI, Config Bridge CRUD, 저장 직후 호스트 갱신, 실시간 OAuth 인증/로그아웃, 백업 복원, 호스트 클립보드·파일 I/O 및 확장 빠른 패널 목록
  - `v3.7.0+` ~ `v3.9.3+`: `AddonManifest.v3.update` 메타데이터, 신뢰 릴리즈 아카이브(`.tar.gz` + `SHA256SUMS.txt`) 기반 설치, 앱 내 **업데이트 확인**(`ctx.updates`) 및 호스트 승인·신뢰 대기·호스트 재시작 안내, 1클릭 토스트 액션, 가시성 기반 OAuth 폴링 최적화, 원자적 `ctx.storage.compareAndSet` 및 실시간 저장소 용량·영속성 배지, 백업 이력 조회·선택 복원, 삭제·복원 위험 확인(`codeBlock`) 다이얼로그, 계층형 `Esc` 처리(`pushEscapeHandler`), `Alt+Shift+M` 단축키, `createDisposableStore` 수명 정리, 모바일 우선 Remote Web·워크스페이스 iframe(`antigravity.static.usercontent.goog`) 지원, 호스트 브리지 자동 업데이트 유저스크립트 배포, 대화 뷰 DOM 옵저버 격리 및 Extenra `v3.9.3` 런타임 최소 권한 격리 호환
  - `v3.10.0+`: 서버별 MCP 메타데이터 전체 재조회(`antigravity:mcp-config` `refresh-server` 스코프 액션; `v3.9.3+` 구버전 호스트에서는 전체 스코프 `configBridge.refresh`로 자동 폴백)
- **Antigravity Remote Web**: Violentmonkey / Tampermonkey(데스크톱) 또는 Userscripts(iOS/iPadOS Safari), 또는 Extenra 호스트 브리지 자동 업데이트 URL
- **소스 빌드 및 개발**: Node.js `>= 22.0.0`

## 설치

### Antigravity Desktop (Extenra 경유)

1. Extenra를 `v3.9.3+`로 업그레이드합니다:

```bash
extenra --upgrade
```

2. Extenra로 GitHub 릴리즈 아카이브와 `SHA256SUMS.txt`를 검증해 바로 설치하거나, 이 저장소를 `~/.gemini/config/plugins/antigravity-mcp-manager/` 경로에 배치합니다(`.git`, `node_modules` 제외):

```bash
extenra --install-github https://github.com/jaeseongs95/antigravity-mcp-manager
```

3. Extenra 설정 화면(**네이티브 호스트 애드온 목록**) 또는 CLI로 SHA-256 신뢰 승인을 확정하고 호스트 상태를 점검합니다:

```bash
extenra trust approve antigravity-mcp-manager
extenra --doctor
```

### Antigravity Remote Web (Userscript)

1. 유저스크립트 관리자(Violentmonkey, Tampermonkey 또는 Safari Userscripts)를 설치합니다.
2. [최신 GitHub 릴리즈](https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest)에서 `antigravity-mcp-manager.user.js`를 설치하거나 로컬에서 `npm run build:userscript`로 빌드합니다.
3. `https://antigravity.google.com/`을 열고 **Addons → Host Bridge**에서 한 번만 페어링하면 데스크톱 `mcp_config.json`을 실시간으로 관리할 수 있습니다(미연결 시 오프라인 브라우저 초안 편집 및 JSON 내보내기 지원).

OS별 미러링 명령과 업그레이드 절차는 [설치 가이드](docs/guides/installation.ko.md)를 참조하세요.

## 빠른 시작

1. 애드온 등록·신뢰 승인 및 호스트 상태를 확인합니다:

```bash
extenra --doctor
```

정상 상태에서는 `antigravity-mcp-manager`가 활성·승인 목록에 포함되고 `healthy: true`이며 미승인 신뢰 애드온이 비어 있습니다.

2. Antigravity Desktop을 실행한 뒤 아래 진입점 중 하나로 MCP 매니저를 엽니다:
   - **맞춤 설정 → MCP 서버** 헤더의 **MCP 매니저** 버튼
   - **설정 → MCP 매니저** 인라인 페이지
3. **스마트 붙여넣기** 또는 **서버 추가**를 선택하고 MCP 서버 URL이나 JSON 객체를 입력해 미리보기를 확인한 뒤 저장합니다.
4. Extenra `v3.3.12+` 환경에서 OAuth가 필요한 서버는 서버 카드의 **인증하기** 버튼으로 바로 인증을 완료합니다.

처음부터 끝까지 따라 하는 실습은 [시작하기 튜토리얼](docs/tutorials/getting-started.ko.md)을 참조하세요.

## 주요 설정

플러그인은 [`addon-manifest.json`](addon-manifest.json)의 최소 권한 계약을 사용하며 별도의 수동 설정 파일이 필요하지 않습니다. 유저스크립트 빌드 옵션(`--host-lib-url`, `--host-lib-sha256` SRI 고정 등), 권한 범위, UI 명령 ID 및 환경 변수 안전 규칙의 전체 명세는 [설정 레퍼런스](docs/reference/configuration.ko.md)를 참조하세요.

## 보안 모델

- **최소 권한 매니페스트**: `ui`, 네임스페이스 격리 `storage`, 명시적 `configBridge.scopes`만 선언합니다. 호스트 `net`, `dom`, `events`, `secrets`, `services`, `uiSlots` 권한은 부여하지 않습니다.
- **단일 정본 쓰기 경계**: `~/.gemini/config/mcp_config.json`(`antigravity:mcp-config`)만 쓰기가 허용되며, 플러그인 및 레거시 설정 범위는 읽기 전용으로 격리됩니다.
- **민감 정보 보호**: 환경 변수, HTTP 헤더, URL 자격증명 및 OAuth 파라미터는 UI 미리보기, 오류 배너, 진단 로그 전반에서 마스킹되며 다른 필드를 편집해도 원본 비밀값이 손실되지 않습니다.
- **로컬 실행 명시적 확인 게이트**: 로컬 Stdio 서버를 추가하거나 가져올 때는 실행 명령, 인자, 환경 변수 키 및 주의 경고를 표시하는 확인 대화상자를 통과해야 저장됩니다.
- **안전한 렌더링 및 무결성 검증 배포**: 모든 UI는 안전하지 않은 HTML 삽입이나 동적 코드 평가 없이 DOM API로 구성되며, 원격 웹 유저스크립트 빌드는 릴리즈 고정 무결성 검증(SRI)을 강제합니다.

전체 아키텍처와 신뢰 경계는 [아키텍처 및 신뢰 경계](docs/architecture/overview.ko.md)를 참조하세요. 보안 취약점 비공개 제보 절차는 [보안 정책](SECURITY.ko.md)에서 확인할 수 있습니다.

## 문서 안내

| 문서 | 설명 |
| --- | --- |
| [문서 목차](docs/guide.ko.md) | 튜토리얼·실전 가이드·레퍼런스·아키텍처 전체 안내 |
| [시작하기](docs/tutorials/getting-started.ko.md) | 설치부터 첫 MCP 서버 관리까지 단계별 실습 |
| [설치 가이드](docs/guides/installation.ko.md) | Desktop, Remote Web, Host Bridge 페어링 및 업그레이드 절차 |
| [OAuth 및 실시간 동기화 가이드](docs/guides/oauth-and-sync.ko.md) | 대화형 OAuth 인증/로그아웃 및 저장 직후 호스트 갱신 |
| [운영 및 복구 가이드](docs/guides/operations.ko.md) | 백업 복원, CAS 충돌, 손상 JSON 복구, 플러그인 복제 및 문제 해결 |
| [설정 레퍼런스](docs/reference/configuration.ko.md) | 매니페스트 권한, 스코프, 전송 스키마, 명령 ID 및 빌드 옵션 |
| [오류 코드 및 API 레퍼런스](docs/reference/errors-and-api.ko.md) | 코어·호스트 브리지 오류 코드, 스코프 액션 및 단독 루프백 HTTP API |
| [아키텍처 및 신뢰 경계](docs/architecture/overview.ko.md) | 계층 구조, 3-Tier UI 설계 및 보안 불변식 |
| [보안 정책](SECURITY.ko.md) | 지원 버전 및 비공개 취약점 제보 절차(CVD) |
| [변경 이력](CHANGELOG.ko.md) · [릴리즈 노트](https://github.com/jaeseongs95/antigravity-mcp-manager/releases) | 버전별 변경 사항 및 배포 자산 |

## 개발 및 테스트

```bash
git clone https://github.com/jaeseongs95/antigravity-mcp-manager.git
cd antigravity-mcp-manager
npm run build:renderer
npm run check:userscript
npm test
```

## 라이선스

MIT 라이선스를 따릅니다. 자세한 내용은 [LICENSE](LICENSE)를 확인하세요.
