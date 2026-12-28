# 변경 이력 (Changelog)

**Antigravity MCP Manager**의 주요 변경 사항을 기록합니다.
이 문서는 [Keep a Changelog 1.1.0](https://keepachangelog.com/ko/1.1.0/) 및 [유의적 버전(Semantic Versioning)](https://semver.org/lang/ko/) 기준을 따릅니다.
영문 변경 이력은 [CHANGELOG.md](./CHANGELOG.md)를 참조하세요.

## [Unreleased]

## [7.1.0] - 2026-12-28

### 보안 강화 (Security)
- 코어 도메인 모델, 재귀적 JSON 파싱·검증, 시크릿 마스킹 전반에서 공유 환경 내장 객체 보호와 중첩 깊이 상한을 강화하고, 비평면·과다 중첩 값에 대해 Fail-Closed 처리를 적용했습니다.
- AST 기반 유저스크립트 안전성 검증과 메타데이터 헤더 검증을 확장해 허용 `@grant` 목록, 고정 HTTPS `@require` 무결성, 동적 코드 실행 및 위험 DOM 싱크 차단을 강화했습니다.
- 파일시스템 쓰기 격리 경계 검증, `O_CREAT | O_EXCL` 원자적 임시 파일 생성, 번들·릴리즈 아카이브 검사 시 구조화된 오류 코드 보존을 강화했습니다.
- OAuth 외부 링크에 엄격한 정규화 HTTPS 검증을 강제하고, 임베디드 UI 경계 전반의 출처(Origin) 검증을 일관화했습니다.

### 개선 및 변경 (Changed)
- 호스트 호환 기준을 **Extenra `v6.1.0`**(`compatibility.minHostVersion: "6.1.0"`, 패키지·플러그인·매니페스트 버전 `7.1.0`)으로 상향하고, GitHub Actions CI(`ag-addon check --policy 1 --format json`) 및 원격 웹 유저스크립트 `@require` SRI 고정을 Extenra `v6.1.0` 기준으로 갱신했습니다.
- 네이티브 Tier-3 패널을 단일 책임 원칙에 따라 모듈화(`native-panel-i18n.mjs`, `native-panel-dom.mjs`, `native-panel-views.mjs`, `native-mcp-panel.mjs` — 총 20개 번들 파일)하고 `Map`/`Object.fromEntries` 데이터 흐름을 적용해 Extenra `v6.1.0` `AnalyzerPolicyV1` 정적 검증(`0`건 진단)을 충족합니다.
- 원격 웹 JSON 초안 다운로드의 원시 `Blob` 객체 URL 폴백을 제거하고 Extenra 호스트 중재 `ctx.files.exportText` API로 일원화했습니다.
- 모든 `@extenra/sdk` 패리티 테스트 및 Chromium CDP E2E 테스트를 Extenra `v6.1.0` 공개 `TestHarnessV1`(`@extenra/sdk/test-host` 및 `test-harness-browser.js`) 계약으로 이전해 closed Shadow DOM 오버레이 격리 환경에서 내부 DOM·커널 직접 접근 없이 검증합니다.
- 선택적 테스트 리포팅 어댑터를 `optionalDependencies`로 전환하고 패키지 `files` 화이트리스트를 명시해 공개 클론 및 외부 포크 PR에서도 별도 사설 레지스트리 없이 `npm ci --ignore-scripts`, `npm run check:userscript`, `npm test`가 정상 실행되도록 개선했습니다.
- [ADR-0004](docs/architecture/decisions/0004-extenra-v610-interface-contracts.md)를 추가하고 영문/한글 문서 및 보안 정책(`7.1.x`)을 동기화했습니다.

### 버그 수정 (Fixed)
- 원본 JSON 초안의 CAS 기준 해시 추적(`rawDraftBaseSha256`)을 보완하고 명시적 다시 불러오기·백업 복원·JSON 가져오기 경로에서 편집 상태(`rawDraftDirty`)를 일관되게 동기화했습니다.
- OAuth 흐름, 빠른 패널 토글·갱신, JSON 내보내기·복사 작업의 비동기 동시성 및 연결 해제 에포크 가드를 보강해 스냅샷 조회 실패 시 거짓 성공 토스트나 빈 JSON 내보내기가 발생하지 않도록 수정했습니다.
- WCAG 2.2 AA 고대비 포커스 링, 라이트·다크 배너 명도 대비, 360px/200% 확대 반응형 레이아웃, KV 행 추가 및 `Escape` 닫기 후 키보드 초점 복구, 따옴표 포함 서버명의 안전한 선택자 처리를 개선했습니다.
- Windows 드라이브 문자 정규화를 유지하면서 POSIX 대소문자 구분 플러그인 경로 매칭을 정확히 동작하도록 수정했습니다.

## [7.0.0] - 2026-12-16

### 주요 호환성 변경 (Breaking Changes)
- `addon-manifest.json`을 기존 `AddonManifest.v3`(`schemaVersion: 3`, 단일 파일 `entry.rendererScript`)에서 **Extenra `v6.0.1` `AddonManifest.v4`**(`schemaVersion: 4`, `compatibility.minHostVersion: "6.0.1"`, `bundle/renderer/` 다중 파일 CommonJS + JSON `entry.rendererBundle`, 도메인 분리 Merkle SHA-256 `integrity.rendererBundleSha256`)로 전환했습니다.
- 원격 웹 모듈형 유저스크립트 빌더(`scripts/build-userscript.mjs`)를 Extenra `v6.0.1` `AddonManifest.v4` `registerModules(__defineJs, __defineJson)` 디스크립터(`rendererBundleSha256`, `entryKey`, `GM_*` 어휘적 섀도잉, 표준 래퍼 검증, Extenra `v6.0.1` `@require` SHA-256 SRI 고정) 규격으로 업그레이드했습니다.
- 결정적 릴리즈 아카이브 빌더(`scripts/build-release-archive.mjs`)가 `bundle/renderer/**`를 `antigravity-mcp-manager-v7.0.0.tar.gz`에 포함하고, 제거된 단일 `addon-renderer.js` 자산을 `SHA256SUMS.txt`에서 제외하도록 변경했습니다.

### 보안 강화 (Security)
- 코어 마스킹·호스트 설정 브리지·서비스 전 경계에 폐쇄형 공식 진단 코드 허용 목록을 적용해 미등록 오류 식별자가 UI나 API 응답에 반사되지 않도록 강화했습니다.
- 추가적인 URL 권한부, 인코딩, CLI 인자 표기 형식까지 선형 시간 `O(N)`으로 일관되게 마스킹하도록 정제 처리를 강화했습니다.
- 네이티브 패널의 DOM 요소 생성·속성 할당·외부 링크 처리를 폐쇄형 리터럴 허용 목록 및 호스트 API 전용 경로로 전환해 Extenra `v6.0.1` 교차 모듈 정적 분석을 0건 위반으로 충족합니다.

### 신규 기능 (Added)
- 결정적 CommonJS 모듈과 동결된 JSON 다국어 모듈(`bundle/renderer/renderer/native-panel-i18n.json`)을 생성하고 Extenra `v6.0.1` Merkle SHA-256 정합성을 검증하는 다중 파일 렌더러 번들 빌더·검증기(`npm run build:renderer`, `npm run check:renderer`)를 추가했습니다.
- Extenra `v6.0.1` `liveRendererBundleSha256` 자가 업데이트 전파와 `createTestHost().mountPluginDir()` 패리티 회귀 테스트(`NMCP-TC-083`, `NMCP-TC-084`)를 추가했습니다.
- `AddonManifest.v4` 다중 파일 번들 전환 결정을 기록한 [ADR-0003](docs/architecture/decisions/0003-extenra-v6-modular-renderer-bundle.md)을 추가했습니다.

### 개선 및 변경 (Changed)
- 패키지·락파일·플러그인·애드온 매니페스트 버전을 `7.0.0`으로 상향하고 `compatibility.minHostVersion`을 `6.0.1`로 설정했으며, GitHub Actions CI 및 원격 웹 유저스크립트 `@require` 고정을 Extenra `v6.0.1` 기준으로 갱신했습니다.
- 영문/한글 문서, 보안 정책(`7.0.x`), 테스트 카탈로그를 Extenra `v6.0.1` 및 `AddonManifest.v4` 기준으로 동기화했습니다.

## [6.0.0] - 2026-12-10

### 보안 강화 (Security)
- 코어·호스트·사이드카 전 경계에 Fail-Closed Zero-Raw-Echo 진단 마스킹을 적용해 원시 오류 문자열이 UI나 API 응답으로 반사되지 않도록 강화했습니다.
- URL·헤더·실행 인자·중첩 설정 마스킹의 제한적 디코딩과 렌더링된 링크 및 폼 요소의 엄격한 속성 허용 목록 검증을 강화했습니다.
- 경로 기반 설정 읽기를 파일 디스크립터 기반 정규 파일 읽기(`O_NOFOLLOW`)로 전환하고 파일 저장소 및 정적 자산 서버의 이벤트 루프 블로킹 대기를 제거했습니다.

### 신규 기능 (Added)
- Extenra v5.0.0 호스트 호환성(`minHostVersion: "5.0.0"`)을 지원하며, 구조화된 호스트 진단 정보 활용 및 손상된 설정 파일의 Desktop 복구 안내(`ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED`)를 추가했습니다.
- 코어 계약 열거형 상수(`MCP_SERVER_STATUS`, `CONFIG_STORE_MODES`, `OAUTH_SIGN_IN_MODES`, `ADDON_SURFACES`, `QUICK_PANEL_ACTIONS`)를 동결하고 원격 호스트 미연결 상태(`ERR_REMOTE_HOST_NOT_CONNECTED`) 처리를 추가했습니다.

### 개선 및 변경 (Changed)
- 패키지·플러그인·애드온 매니페스트 버전과 Userscript/CI의 Extenra 고정 참조를 `6.0.0` / Extenra `v5.0.0` 기준으로 갱신했습니다.
- 사이드카 UI 서버 삭제 전 확인 대화상자, 네이티브 패널의 접근성 `<label for>` 연결 및 좁은 뷰포트 반응형 레이아웃을 추가했습니다.

### 버그 수정 (Fixed)
- 가시성 인식 폴러의 종료·재시작 경계 조건, 호스트 새로고침 재시도 후 상태 동기화, Desktop 브리지 서버의 HTTP 400/500 오류 분류를 바로잡았습니다.

### 문서 (Documentation)
- 기존 `v4.10.4`~`v5.0.1` 변경 이력과 릴리즈 업그레이드 안내가 Fail-Closed 무에코(Zero-Raw-Echo) 진단 정제 및 Extenra `v5.0.0` 호환성이 반영된 `v6.0.0` 업그레이드를 권장하도록 갱신했습니다.

## [5.0.1] - 2026-12-07

### 보안 강화
- 단일 패스 선형 시간 오류·JSON 파싱 진단·URL 마스킹을 보강해 구분자가 뒤따르는 인용 문자열 내부 자격증명, 키-값 세그먼트보다 앞선 URL 권한부 자격증명, 다중 챌린지·혼합 파라미터 인증 헤더, 등호 구분 쿠키 쌍, 퍼센트 인코딩 URL 파라미터 및 경로 세그먼트 키-값, 이스케이프된 구문 오류 발췌문, 비대칭 따옴표 문맥, 장문·중첩 대괄호 민감 키까지 선형 시간으로 일관되게 마스킹하도록 강화했습니다. *(v5.0.1 알려진 문제: 자유 텍스트 오류 정제 및 일부 중첩 자격증명·쿼리 파라미터 형식은 v6.0.0의 Fail-Closed 무에코 강화로 대체되었으므로 v6.0.0 이상으로 업그레이드하는 것을 권장합니다.)*
- 렌더러 UI 요소 속성 할당에 명시적 안전 속성 허용 목록을 적용해 동적 속성 루프에서 이벤트 핸들러나 안전하지 않은 HTML 속성이 설정되지 않도록 차단했습니다.

### 버그 수정
- 공용 가시성 인식 폴링 스케줄러에서 진행 중(in-flight) 상태를 세대(generation)별로 격리해, 이전 갱신 폴링 요청이 아직 진행 중인 상태에서 새 폴링 대상으로 전환하더라도 새 대상 폴링이 중단되거나 이전 세대 완료가 현재 폴링에 간섭하지 않도록 수정했습니다.

### 문서
- 기존 `v4.10.4`, `v4.10.5`, `v4.11.2`, `v4.11.3`, `v5.0.0` 변경 이력과 GitHub 릴리스 노트가 각 판본의 실제 마스킹·폴링 동작 범위와 일치하도록 정정하고 알려진 문제의 업그레이드 안내 판본을 `v5.0.1`로 갱신했습니다.

## [5.0.0] - 2026-12-07

### 주요 호환성 변경 (Breaking Changes)
- `addon-manifest.json`의 최소 지원 Extenra 호스트 버전(`compatibility.minHostVersion`)을 **`4.0.0`**으로 상향하여, Extenra `v4.0.0`의 Node.js 24 런타임 기준·격리된 인플레이스 플러그인 업데이트 스테이징·서버별 `refresh-server` 스코프 액션 및 최소 권한 런타임 경계와 정렬했습니다.
- 로컬 빌드·테스트 CLI 스크립트 및 단독 루프백 참조 서버의 최소 지원 Node.js 런타임을 **Node.js `>= 24.0.0` (Active LTS)**(`engines.node: ">=24.0.0"`)으로 상향했습니다. Node.js `24` 미만 환경에서 실행하면 명확한 `ERR_UNSUPPORTED_NODE_VERSION` 진단과 함께 즉시 중단(fail-fast)됩니다.

### 신규 기능
- 무의존성 Node.js 최소 버전 가드(`src/adapters/node-version-guard.mjs`: `MIN_NODE_MAJOR`, `MIN_NODE_RANGE`, `parseNodeMajor`, `checkNodeVersion`, `assertSupportedNodeVersion`)를 추가해 렌더러·유저스크립트·릴리즈 아카이브·테스트 러너·단독 루프백 서버 진입점 전반에 적용했습니다.
- 코어·어댑터·렌더러·단독 UI·빌드/테스트 스크립트 전 모듈에 구조화된 JSDoc(`@typedef`, `@param`, `@returns`) 타입 계약을 추가해 추가 빌드·런타임 의존성 없이 IDE 자동완성과 계약 명확성을 높였습니다.
- Node `< 24` fail-fast 가드, Node 24 네이티브 API 동등성(`URL.parse`, `crypto.hash`, `AbortSignal.timeout`/`AbortSignal.any`, `Object.hasOwn`, `Array.prototype.toSorted`), Extenra `v4.0.0` 매니페스트·SRI·CI 고정 및 `src/`·`scripts/` 전 모듈 JSDoc 계약을 검증하는 자동화 회귀 테스트(`NMCP-TC-076`)를 추가했습니다.

### 변경
- 원격 웹 모듈형 유저스크립트 기본 `@require` 호스트 라이브러리 핀을 **Extenra `v4.0.0`**(`antigravity-remote-host.lib.js` SHA-256 SRI 검증 고정)으로 갱신하고, 3-OS GitHub Actions CI를 Node.js `24`, 40자리 커밋 SHA로 고정된 `actions/checkout`·`actions/setup-node` `v7`, Extenra `v4.0.0` `@extenra/sdk` 정적 검사 및 0-skip 패리티 테스트 기준으로 업데이트했습니다.
- `src/core/`의 브라우저·런타임 무의존 순수성을 그대로 유지하면서 코어·어댑터·렌더러·빌드/테스트 모듈 전반을 Node.js 24 및 ES2023+ 표준 API(원샷 `crypto.hash('sha256', ..., 'hex')`, 비예외 `URL.parse(...)`, 표준 `AbortSignal.timeout(...)` / `AbortSignal.any(...)` 결합 및 덕-타이핑 모의 시그널 호환, `Object.hasOwn(...)`, 비변이 `Array.prototype.toSorted(...)`)로 현대화했습니다. *(v5.0.0 알려진 문제: 일부 복합 인용 문자열, 인증 헤더, 쿠키, 퍼센트 인코딩 URL, 대괄호 키 표기 변형에서 마스킹이 완전하지 않을 수 있으며, 이전 갱신 폴링 요청이 진행 중일 때 폴링 대상을 전환하면 새 대상 폴링이 중단될 수 있으므로 v6.0.0 이상으로 업그레이드하는 것을 권장합니다.)*

### 문서
- 영문·한글 `README`, `SECURITY`(`5.0.x` 지원 라인), 설치·시작하기·OAuth/동기화·설정·오류/API·아키텍처 개요·테스트 케이스 명세 및 릴리즈 노트 템플릿을 Extenra `v4.0.0+` 및 Node.js `>= 24.0.0` 기준으로 동기화했습니다.

## [4.11.3] - 2026-12-07

### 보안 강화
- 오류 메시지 및 URL 마스킹을 다중 패스 패턴 매칭에서 단일 패스 선형 시간 구조 스캐너로 개편해, 일반 중첩 문자열 리터럴·다중 이스케이프 페이로드·인증 및 API 키 헤더·퍼센트 인코딩 URL 자격증명·중첩 인코딩 쿼리 파라미터·네임스페이스 및 대괄호 민감 키 마스킹을 역추적 없이 일관되게 개선했습니다. *(v4.11.3 알려진 문제: 일부 복합 인용 문자열, 인증 헤더, 쿠키, 퍼센트 인코딩 URL, 이스케이프된 구문 오류 발췌문, 대괄호 키 표기 변형에서는 마스킹이 완전하지 않을 수 있으므로 v6.0.0 이상으로 업그레이드하는 것을 권장합니다.)*

### 버그 수정
- 빠른 패널(Quick Panel)의 서버별 갱신 폴링에 가시성 인식 일시 중지·즉시 재개 및 리스너 정리 기능을 추가해, 호스트 문서가 숨겨진 동안 백그라운드 갱신 타이머가 중지되고 다시 보일 때 즉시 재개되도록 수정했습니다. *(v4.11.3 알려진 문제: 이전 갱신 폴링 요청이 진행 중일 때 폴링 대상을 전환하면 새 대상의 후속 폴링이 중단될 수 있으므로 v6.0.0 이상으로 업그레이드하는 것을 권장합니다.)*
- 애드온 셸 스냅샷 갱신·빠른 패널 액션·네이티브 패널 OAuth/서버별 갱신/변경 처리기 전반에 단절 세대(epoch) 펜싱을 적용해, 원격 호스트 브리지 단절 이후 뒤늦게 완료된 이전 비동기 응답이 미연결 UI 상태를 되돌리거나 좀비 폴링 타이머를 재시작하지 않도록 수정했습니다.
- Extenra SDK 패리티 테스트의 고정 시간 대기를 조건 기반 대기로 교체해 병렬 테스트 부하에서도 결정론적으로 통과하도록 개선했습니다.

### 문서
- 기존 `v4.10.4`, `v4.10.5`, `v4.11.0`, `v4.11.2` 변경 이력과 GitHub 릴리스 노트가 각 판본의 실제 동작 범위와 일치하도록 정정했습니다(마스킹 알려진 문제 업그레이드 안내 판본을 `v5.0.1`로 갱신).

## [4.11.2] - 2026-12-06

### 보안 강화
- 다중 필드 페이로드의 문자열 경계를 격리하고 인덱스·구분자가 포함된 중첩 키 세그먼트를 정규화하며, 인증 스킴명을 유지한 채 내부 구분자를 포함한 자격증명과 대체 URL 파라미터 구분자를 선형 시간으로 일관되게 마스킹하도록 오류·URL 마스킹을 보강했습니다. *(v4.11.2 알려진 문제: 일부 중첩 인용 문자열, 구분자 및 이스케이프 깊이 변형, 복합 인증 헤더, 중첩 인코딩 URL 파라미터에서는 마스킹이 완전하지 않거나 경계를 넘어 소비할 수 있으므로 v6.0.0 이상으로 업그레이드하는 것을 권장합니다.)*

### 버그 수정
- 원격 호스트 브리지 단절 전환을 애드온 셸과 열려 있는 전체 모달·인라인 설정 패널 간에 양방향으로 동기화해, 어느 화면에서 단절이 감지되더라도 열린 모든 패널이 즉시 미연결 안내 상태로 전환되고 활성 폴링 타이머 중지 및 임시 초안 소거가 함께 수행되도록 수정했습니다. *(v4.11.2 알려진 문제: 단절 전환 시점에 이미 진행 중이던 스냅샷·OAuth·서버별 갱신 요청이 단절 이후 완료되면 미연결 UI 상태가 되돌려지거나 폴링 타이머가 다시 예약될 수 있으므로 v4.11.3 이상으로 업그레이드하는 것을 권장합니다.)*

### 문서
- 기존 `v4.10.4` 및 `v4.10.5` 변경 이력과 GitHub 릴리스 노트가 각 판본의 실제 마스킹·단절 전파 동작 범위와 일치하도록 정정했습니다(마스킹 알려진 문제 업그레이드 안내 판본을 `v5.0.1`로 갱신).

## [4.11.1] - 2026-12-06

### 버그 수정
- 결정적 `.tar.gz` 릴리즈 아카이브에 `plugin.json`이 선언한 플러그인 로고 자산(`assets/logo.svg`)을 포함하고, 릴리즈 아카이브 검증 및 Extenra GitHub 애드온 설치·업데이트 시 `plugin.json` 로고 자산 정합성을 함께 검증하도록 수정했습니다.

## [4.11.0] - 2026-12-06

### 신규 기능
- 전체 편집기·인라인 설정 페이지의 각 활성 전역 MCP 서버 행과 빠른 패널(Quick Panel)에 서버별 **갱신**(`Refresh`) 버튼을 추가해, `mcp_config.json`을 수정하지 않고도 개별 MCP 서버의 도구 목록·스키마·런타임·인증 상태를 온디맨드로 새로 불러올 수 있게 했습니다.
- Extenra `v3.10.0`의 `antigravity:mcp-config` `refresh-server` 스코프 액션(`ctx.configBridge.invokeAction('antigravity:mcp-config', 'refresh-server', { serverName })`)을 연동해 단일 서버 메타데이터를 비-얕은(full) 방식으로 재조회하며, Extenra `v3.9.3`~`v3.9.8` 데스크톱 및 페어링된 원격 웹 호스트에서는 전체 스코프 `ctx.configBridge.refresh`로 자동 폴백해 `minHostVersion: "3.9.3"` 호환성을 유지합니다.
- 갱신 직후 최신 상태(`get-states`)를 즉시 재조회하고, 런타임 메타데이터가 아직 로딩 중(`isLoading` / `MCP_SERVER_STATUS_PENDING`)이면 가시성 인식·상한 있는 짧은 폴링으로 완료 상태를 반영하며, 중복 클릭 방지·오류/인증 필요 상태 정직 안내·실패 시 1클릭 재시도·브리지 단절 및 패널 종료 시 타이머 즉시 정리를 지원합니다. *(빠른 패널 서버별 갱신 폴링의 가시성 인식 일시 중지·재개는 v4.11.3에서 추가되었고, 세대별 대상 전환 격리는 v5.0.1에서 완성되었습니다.)*

### 변경
- 원격 웹 모듈형 유저스크립트 `@require` 핀과 3-OS CI 패리티 체크아웃을 Extenra `v3.10.0`(`antigravity-remote-host.lib.js` SHA-256 SRI 고정)으로 갱신했습니다.
- 빠른 패널의 전체 **설정 다시 읽기**(`refresh`)에서도 호스트 갱신 성공 직후 런타임 상태를 다시 읽어 최신 도구 개수가 반영되도록 개선했습니다.

### 문서
- 영문·한글 README, 오류 코드 및 API 레퍼런스, 테스트 케이스 명세에 `refresh-server` 스코프 액션 계약, 구버전 폴백 동작 및 Extenra `v3.10.0` 패리티 테스트를 반영했습니다.

## [4.10.5] - 2026-12-06

### 보안 강화
- 이스케이프 인용 인증 자격증명, 공백이 포함된 다중 파라미터 인증 헤더, 사용자 지정 인증 스킴 키-값 표기, 기본 대괄호 중첩 민감 키(URL·일반 키-값·인용 키-값 문맥)에 대한 오류 메시지 마스킹을 확장했습니다. *(v4.10.5 알려진 문제: 일부 다중 필드 페이로드, 중첩 및 구분자 포함 키, 내부 구분자 포함 자격증명, 이스케이프 페이로드, 중첩 또는 대체 URL 파라미터 형식에서는 마스킹 또는 선형 시간 처리가 완전하지 않을 수 있으므로 v6.0.0 이상으로 업그레이드하는 것을 권장합니다.)*

### 버그 수정
- 전체 패널의 호스트 갱신 직후 설정 재조회 단계에서 단절 오류가 발생해도 즉시 단절 상태로 전환하고 활성 OAuth 폴링 타이머 중지·민감 초안 정리·오탐 성공 알림 억제가 일관되게 동작하도록 수정했습니다.
- 전체 모달 및 인라인 설정 캔버스에서 감지된 원격 호스트 브리지 단절 상태를 애드온 셸로 즉시 전파해, 연결이 복구될 때까지 상태바 배지가 `!`로 갱신되고 빠른 패널에도 미연결 안내가 동기화되도록 수정했습니다. *(양방향 역전파 및 진행 중 요청의 단절 세대 펜싱은 v4.11.3에서 완성되었습니다.)*

### 문서
- 기존 `v4.10.3` 및 `v4.10.4` 변경 이력과 GitHub 릴리스 노트에 실제 판본 동작 범위와 후속 버전 업그레이드 안내를 반영하고, 셸-패널 단절 상태 전파 회귀 테스트 항목을 문서에 추가했습니다.

## [4.10.4] - 2026-12-03

### 보안 강화
- 인증 헤더 및 쿼리 파라미터 마스킹을 확장해 기본 따옴표 자격증명, 기본 다중 파라미터 인증 헤더, 대괄호 중첩 쿼리 파라미터(리터럴 및 퍼센트 인코딩)를 선형 시간으로 마스킹하도록 개선했습니다. *(v4.10.4 알려진 문제: 오류 메시지의 일부 인증 헤더·중첩 키·이스케이프 페이로드·인코딩 URL 표기 형식에서는 마스킹이 완전하지 않을 수 있으므로 v6.0.0 이상으로 업그레이드하는 것을 권장합니다.)*
- 네이티브 패널 및 독립 UI 전반의 민감 상태 정리 로직을 보강해 편집기 닫기, Smart Paste 숨기기, 패널 종료 시 미리보기 캐시·입력 초안·스냅샷 캐시가 메모리에서 일관되게 정리되도록 했습니다.

### 버그 수정
- 빠른 패널의 호스트 갱신 경로와 전체 패널의 직접적인 호스트 갱신 실패 시 원격 호스트 브리지 단절을 감지해 단절 상태로 전환하고 활성 OAuth 폴링 타이머를 중지하도록 개선했습니다. *(v4.10.4 알려진 문제: 전체 패널에서 호스트 갱신 직후 설정을 다시 읽는 단계에 단절 오류가 발생하면 즉시 단절 상태로 전환되지 않고 활성 OAuth 폴링이 이어지거나 성공 안내가 표시될 수 있으므로 v4.10.5 이상으로 업그레이드하는 것을 권장합니다.)*
- Windows·Linux·macOS 전 환경에서 심볼릭 링크/NTFS 정션 기반 임시 디렉터리 별칭 정규화를 실측 검증하도록 테스트를 보강했습니다.

## [4.10.3] - 2026-12-03

### 보안 강화
- URL 파라미터 이름이 퍼센트 인코딩된 경우(단일·다중 인코딩 및 중첩 URL 포함)와 다중 이스케이프된 JSON 오류 메시지에서도 민감 값을 선형 시간으로 마스킹하도록 확장했습니다.
- 네이티브 패널에서 `Esc`로 서버 편집기를 닫거나 Smart Paste를 닫을 때, 그리고 원격 호스트 브리지 단절 상태로 전환될 때 일시적인 민감 초안을 정리하고 활성 OAuth 폴링 타이머를 중지하도록 보강했습니다. *(v4.10.3 알려진 문제: 전체 패널의 호스트 갱신 알림 중 발생한 단절에서는 즉시 단절 전환 및 OAuth 폴링 중지가 이루어지지 않을 수 있고, 독립 UI에서 Smart Paste를 숨길 때 입력 초안이 메모리에 남을 수 있으므로 v4.10.5 이상으로 업그레이드하는 것을 권장합니다.)*

### 버그 수정
- 전역 MCP 서버 삭제 확인 대화상자가 중첩 서버 명세에서 Stdio 명령·인자 및 HTTP 엔드포인트 URL을 정확히 읽어 마스킹된 미리보기를 표시하도록 수정했습니다.
- macOS 등 심볼릭 링크 기반 시스템 임시 디렉터리 환경에서 임시 디렉터리 루트 경로 자체를 직접 지정할 때도 정규화가 정상 동작하도록 수정했습니다.

### 문서
- 설치 가이드의 원격 호스트 브리지 페어링 안내를 `ctx.env.onRemoteBridgeChange` 기준으로 동기화하고, 영문·한글 CHANGELOG 하단의 누락된 버전 비교 링크를 보완했으며, 테스트 케이스 식별자를 1:1 고유하게 분리했습니다.

## [4.10.2] - 2026-12-03

### 변경
- 언어 변경 시 Extenra 중앙 로캘 API(`ctx.i18n.setLocale(lang, { persist: true })`)를 함께 동기화해 호스트 전역 오버레이와 다른 플러그인의 언어가 일관되게 유지되도록 개선했습니다.
- 애드온 셸의 `AbortSignal` 구독을 수동 `addEventListener`에서 Extenra 관리형 `ctx.lifecycle.addManagedListener()`(구형 호스트용 `EventTarget` 폴백 포함)로 교체했습니다.
- 네이티브 `ctx.env.onRemoteBridgeChange()` 전환으로 불필요해진 레거시 `permissions.events` 선언을 `addon-manifest.json`에서 제거해 선언 권한을 `ui`·`storage`·`configBridge` 최소 세트로 축소했습니다.
- `minHostVersion: "3.9.3"` 하위 호환성은 유지하면서 Remote Web 유저스크립트 기본 `@require` 호스트 라이브러리 SRI 핀과 CI 검증 대상을 **Extenra `v3.9.5`**로 업그레이드했습니다.

## [4.10.1] - 2026-12-02

### 보안 강화
- 로컬 설정 저장소, 플러그인 탐색 및 빌드 스크립트 전반의 경로·링크 검증을 강화해 임의 깊이의 상위 디렉터리 심볼릭 링크/정션, 워크스페이스 플러그인 경계 이탈, 드라이브 상대 CLI 경로, 후행 공백 및 Windows 예약 장치명을 일관되게 차단합니다.
- 중첩 인용 오류 메시지, 리터럴·퍼센트 인코딩 혼합 URL 파라미터 및 자격증명, 크로스 엔진 JSON 파싱 오류(V8·Safari/JavaScriptCore·SpiderMonkey) 전반의 민감 정보 마스킹을 강화했습니다.
- 책임 있는 취약점 공개 정책([SECURITY.md](./SECURITY.md) / [SECURITY.ko.md](./SECURITY.ko.md))을 추가하고 공개 저장소 설정 파일에서 내부 스캐너 호스트 메타데이터를 제거했습니다.

### 버그 수정
- Remote Web Host Bridge가 단절된 상태에서 설정 변경 또는 백업 목록 조회가 미연결 응답을 반환할 때 패널이 즉시 미연결 안내 상태로 전환되도록 수정했습니다.

### 문서
- 영문·한글 오류/API 레퍼런스 계약, NPM 스크립트 표, 테스트 케이스 명세 및 보안 정책 링크를 실제 구현과 1:1 동기화했습니다.

## [4.10.0] - 2026-12-02

### 신규 기능
- 전체 모달·설정 오버레이에 `OverlayHandle.pushEscapeHandler()`를 연결해 `Esc` 키를 누르면 모달 전체가 닫히기 전에 열린 내부 패널(Stdio 확인·OAuth 흐름·서버 편집기·백업 목록·스마트 붙여넣기)부터 계층적으로 닫히도록 개선했습니다.
- **백업 목록** 패널(`ctx.configBridge.listBackups`)을 추가해 정상 상태에서도 백업 이력(파일명·수정 시각·크기)을 조회하고 원하는 스냅샷을 선택 복원(`restoreBackup({ backupFileName })`)할 수 있습니다.
- 전역 MCP 서버 삭제(마스킹된 명령/URL `codeBlock` 미리보기 포함)와 백업 복원에 위험 확인 다이얼로그(`ctx.ui.confirm({ variant: 'danger', destructive: true, codeBlock })`)를 적용했습니다.
- Remote Web 원격 초안 바에 저장소 영속성 배지(`ctx.storage.getPersistenceMode()`)를 추가해 임시 메모리(`memory`) 환경일 때 새로고침 유실 경고를 표시합니다.
- Desktop 패널에 `ctx.updates`의 `pendingTrustApproval` 지속 안내 배너를 추가해 패널을 다시 열었을 때도 신뢰 승인 대기 상태를 바로 확인할 수 있도록 했습니다.
- `Alt+Shift+M` 전역 단축키(`ctx.ui.registerCommand(..., { shortcut })`)로 MCP 매니저를 즉시 열 수 있도록 등록했습니다.

## [4.9.0] - 2026-12-02

### 신규 기능
- Remote Web 오프라인 초안 저장에 호스트 네이티브 원자적 `ctx.storage.compareAndSet`를 도입해 다중 탭 동시 쓰기 덮어쓰기를 방지하고, 원격 초안 바에 실시간 저장소 사용량 배지(`ctx.storage.getQuota`, 85% 이상 경고 표시)를 추가했습니다.
- 백그라운드 새 업데이트 알림 토스트(**열기**)와 호스트 MCP 자동 갱신 실패 토스트(**호스트 갱신 재시도**)에 1클릭 액션 버튼(`ctx.ui.showToast({ action })`)을 추가했습니다.
- Desktop 패널에 Extenra 호스트 업데이트 및 재시작 대기 상태 배너(`ctx.updates` `host.updateAvailable` / `host.restartRequired`)를 추가해 애드온 업데이트와 함께 호스트 적용 상태를 바로 확인할 수 있도록 했습니다.
- 탭 가시성 기반 OAuth 폴링(`ctx.lifecycle.onVisibilityChange` / `isVisible`)을 도입해 백그라운드에서는 불필요한 폴링을 일시중지하고, 사용자가 인증 후 창으로 복귀하면 즉시 OAuth 완료 상태를 재조회합니다.

### 개선 및 변경
- 애드온 셸의 리소스·리스너 정리를 Extenra 표준 `ctx.lifecycle.createDisposableStore()`(구형 호스트 LIFO 폴백 포함)로 일원화했습니다.
- macOS 헤드리스 브라우저 테스트에서 모달 초기 페인트 직전 언어 전환 클릭 타이밍 안정성을 보강했습니다.

## [4.8.2] - 2026-12-02

### 개선 및 변경
- **Extenra `v3.9.3`** 호스트 호환성으로 업그레이드하여 `compatibility.minHostVersion`을 `3.9.3`으로 상향하고, 원격 유저스크립트 호스트 라이브러리 URL·SHA-256 SRI 해시(`v3.9.3` 설정 UI·섹션 액션·원격 웹 크롬 옵저버의 대화 뷰 DOM 격리 포함)와 3-OS CI 검증(`@extenra/sdk` `v3.9.3` 정적 안전성 검사 및 매니페스트·런타임 패리티)을 최신 기준으로 갱신했습니다.
- Desktop과 Remote Web 전반에서 `v3.9.3` 최소 호스트 버전 기준을 적용하면서도 기존 최소 권한 매니페스트 경계(`permissions.net` 미선언, 런타임 `ctx.net` 미노출)를 그대로 유지했습니다.

### 문서
- `README`, 설치 가이드, 설정 레퍼런스, 튜토리얼, 아키텍처 문서 및 릴리즈 노트 템플릿을 Extenra `v3.9.3+` 기준으로 동기화했습니다.

## [4.8.1] - 2026-12-02

### 개선 및 변경
- **Extenra `v3.9.2`** 호스트 호환성으로 업그레이드하여 `compatibility.minHostVersion`을 `3.9.2`로 상향하고, 원격 유저스크립트 호스트 라이브러리 URL·SHA-256 SRI 해시(`v3.9.1+` 유저스크립트 자동 업데이트 CORS/프리플라이트 및 `v3.9.2` 격리 월드·브리지 보안 강화 포함)와 3-OS CI 검증(`@extenra/sdk` `v3.9.2` 정적 안전성 검사 및 매니페스트·런타임 패리티)을 최신 기준으로 갱신했습니다.
- 패키지 록 파일 버전을 릴리즈 버전과 동기화하고, Extenra `v3.9.2` 기준으로 최소 호스트 버전 검증과 기존 최소 권한 매니페스트 경계(`permissions.net` 미선언, 런타임 `ctx.net` 미노출)를 검증했습니다.

### 문서
- `README`, 설치 가이드, 설정 레퍼런스, 튜토리얼, 아키텍처 문서 및 릴리즈 노트 템플릿을 Extenra `v3.9.2+` 기준으로 동기화했습니다.

## [4.8.0] - 2026-12-02

### 개선 및 변경
- **Extenra `v3.9.0`** 호스트 호환성으로 업그레이드하여 `compatibility.minHostVersion`을 `3.9.0`으로 상향하고, 원격 유저스크립트 호스트 라이브러리 URL·SHA-256 SRI 해시 및 3-OS CI 검증(`@extenra/sdk` `v3.9.0` 정적 안전성 검사 및 매니페스트·런타임 패리티)을 최신 기준으로 갱신했습니다.
- Extenra `v3.9.0` 데스크톱 및 원격 웹 호스트 전반의 호환성을 검증하면서 기존 최소 권한 매니페스트 경계(`permissions.net` 미선언, 런타임 `ctx.net` 미노출)를 그대로 유지했습니다.

### 문서
- `README`, 설치 가이드, 설정 레퍼런스, 튜토리얼, 아키텍처 문서 및 릴리즈 노트 템플릿을 Extenra `v3.9.0+` 기준으로 동기화했습니다.

## [4.7.0] - 2026-12-02

### 보안 강화
- 손상된 JSON 오류 진단, 구조화된 키-값 메시지 및 중첩 인코딩 URL 전반의 민감 정보 마스킹을 강화하고 선형 시간 처리를 보장하여 민감 조각이 노출되지 않도록 개선했습니다.
- 릴리즈 아카이브 및 원격 유저스크립트 빌드 파이프라인의 입출력 경로, 패키지 식별자 및 유저스크립트 메타데이터 검증을 강화해 허용 범위 밖 파일 접근과 비정상 헤더 생성을 차단했습니다. `v4.7.0` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

### 신규 기능
- Extenra `v3.8.2+`/`v3.8.3`의 신뢰 애드온 업데이트 승인 정책(`requiresHostApproval`, `expandedPermissions`, 사용자 제스처 요구)을 앱 내 업데이트 흐름에 연동하여, **Extenra 설정 → 애드온 관리**에서 안전하게 승인·적용할 수 있도록 한·영 안내 배너와 알림을 제공합니다.
- Extenra `v3.8.0+`의 위임 워크스페이스 iframe 지원을 위해 Remote Web 유저스크립트 `@match` 프로필에 `https://antigravity.static.usercontent.goog/*`을 추가했습니다.

### 개선 및 변경
- `addon-manifest.json`의 `compatibility.minHostVersion`을 `3.8.3`으로 상향하고, 원격 유저스크립트 호스트 라이브러리 URL·SRI 해시 및 3-OS CI 검증(`@extenra/sdk` 정적 안전성 검사 포함)을 Extenra `v3.8.3` 기준으로 갱신했습니다.

### 문서
- `README`, 설치 가이드, 설정 레퍼런스, 아키텍처 문서 및 릴리즈 노트 템플릿을 Extenra `v3.8.3+` 및 `SHA256SUMS.txt` 기준에 맞게 동기화했습니다.
- 최근 변경 이력 및 공개 릴리즈 노트를 사용자 관점의 보안 비노출 표준에 맞게 정비했습니다.

## [4.6.4] - 2026-12-01

### 수정
- 런타임 기본 버전 메타데이터를 매니페스트 버전과 동기화하고 버전 드리프트를 방지하는 자동 매니페스트 정합 검사를 추가했습니다.
- 로컬 환경에서 호스트 저장소 경로가 설정되지 않은 경우 선택적 호스트 패리티 검증이 건너뜀 상태로 명확히 보고되도록 개선했습니다.

### 문서
- 설치·설정·튜토리얼·아키텍처·릴리즈 템플릿 영문/한글 문서 전반의 Extenra 최소 호스트 버전(`v3.7.0+`)과 `AddonManifest.v3.update` 메타데이터 명세를 최신 상태로 동기화했습니다.

## [4.6.3] - 2026-12-01

### 보안 강화
- 릴리즈 패키징 워크플로의 입출력 경로 검증을 강화하여 의도하지 않은 외부 또는 허용 범위 밖 파일시스템 접근을 방지하도록 개선했습니다. `v4.6.3` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

## [4.6.2] - 2026-12-01

### 수정
- 길거나 반복적인 오류 문자열에서도 예측 가능한 선형 시간으로 동작하도록 민감 정보 마스킹 패턴 처리를 단순화했습니다.
- 상위 보안 미들웨어가 요청 본문 크기 제한을 일관되게 적용함에 따라 독립 데스크톱 HTTP 서버의 중복 본문 크기 검사 코드를 정리했습니다.

## [4.6.1] - 2026-12-01

### 보안 강화
- 설정, 백업 및 플러그인 탐색 경계 전반의 로컬 파일시스템 및 워크스페이스 경로 검증을 강화해 안전한 로컬 경로만 허용하도록 개선했습니다.
- 설정, 스마트 붙여넣기 및 백업 JSON 구문 오류 진단에서 원문 발췌와 민감 정보가 API 응답이나 UI 배너로 노출되지 않도록 마스킹을 강화했습니다.
- 오류 메시지, URL 및 구조화된 진단 출력 전반의 민감 정보 마스킹 범위를 확대했습니다. `v4.6.1` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

### 문서
- `CHANGELOG.md` 및 `CHANGELOG.ko.md` 하단에 누락된 버전 비교 링크(`[4.6.1]` ~ `[4.4.3]`)를 보완했습니다.

## [4.6.0] - 2026-12-01

### 신규 기능
- Antigravity Desktop 환경에서 Extenra `v3.7.0`의 자기 자신 전용 `ctx.updates` API(`getStatus`, `check`, `requestUpdate`, `onStatusChange`)를 연동했습니다: 헤더 **업데이트 확인** 버튼, 새 버전 감지 배너(HTTPS 릴리즈 노트 링크 및 확인 대화상자 기반 **지금 업데이트** 버튼), 업데이트 후 신뢰 승인 안내 및 버전별 1회 토스트 알림을 제공합니다(원격 웹에서는 자동 숨김).
- Extenra 신뢰 소스 기반 GitHub 설치 및 자동 업데이트 확인을 위해 `addon-manifest.json`에 최상위 `update` 메타데이터(`github: "jaeseongs95/antigravity-mcp-manager"`, `checksumAsset: "SHA256SUMS.txt"`, `channel: "stable"`)를 추가했습니다.
- Extenra `v3.7.0` 신뢰 자산 검증과 호환되는 `antigravity-mcp-manager-v<version>.tar.gz` 및 `SHA256SUMS.txt`를 생성·검증하는 무의존성 결정적 릴리즈 패키징 스크립트(`npm run build:release`, `npm run check:release`)를 추가했습니다.

### 개선 및 변경
- `AddonManifest.v3.update` 스키마 및 `ctx.updates` API 지원에 맞춰 `addon-manifest.json`의 `compatibility.minHostVersion`을 `3.7.0`으로 상향했습니다.
- 원격 유저스크립트 호스트 라이브러리 URL·SRI 해시 및 CI 패리티 테스트 기준을 Extenra `v3.7.0`으로 갱신했습니다.

## [4.5.0] - 2026-12-01

### 신규 기능
- Extenra `v3.5.0+`(Desktop 및 Remote Web) 환경에서 호스트 브리지 기반 설정 백업 목록 조회 및 원클릭 마지막 정상 백업 복원 기능을 활성화했습니다(구버전 호스트에서는 안전하게 폴백).
- Remote Bridge 미연결 카드·배너에 Extenra `v3.5.0+`의 **호스트 브리지 연결** 대화상자를 바로 여는 버튼을 추가했습니다.
- Extenra `v3.5.0` 신규 호스트 API를 자동 폴백과 함께 연동했습니다: 플러그인 표시 이름·버전 메타데이터(`item.meta`), 실시간 원격 브리지 상태 구독, HTTPS OAuth 외부 열기(`openExternal`), 호스트 클립보드·파일 가져오기/내보내기, 빠른 패널 목록의 부제목·배지·다중 액션·버튼 툴팁, 동적 커맨드 라벨, `hasSectionTarget` 사전 확인, 라이프사이클 관리 타이머, `whenDomReady` 지연 시작 및 호스트 시크릿 마스킹 체이닝.

### 개선 및 변경
- 원격 유저스크립트 호스트 라이브러리 URL·SRI 해시 및 CI 패리티 테스트 기준을 Extenra `v3.5.0`으로 갱신했습니다.
- OAuth 로그아웃 확인창을 위험 강조(`danger`) 스타일과 상세 안내 문구로 개선하고, 인라인 설정 감지를 공식 `surfaceMode` 기준으로 전환했습니다.

## [4.4.4] - 2026-12-01

### 개선 및 변경
- CAS 설정 읽기·쓰기 처리, 스마트 붙여넣기 미리보기 조립, 단독 루프백 서버의 읽기 라우트 응답 처리, 영문/한국어 UI 번역 사전을 공통 구조로 통합해 내부 코드 중복을 제거하고 유지관리성을 개선했습니다(기존 동작 및 호환성 동일).
- `v4.4.4` 매니페스트 메타데이터에 맞춰 결정적 렌더러 번들과 유저스크립트 산출물을 재빌드했습니다.

## [4.4.3] - 2026-12-01

### 보안 강화
- 오류 메시지, URL, HTTP 헤더, JSON 본문, 따옴표 바인딩, 원시 JWT 토큰 및 중첩·퍼센트 인코딩 URL 전반의 민감 정보 마스킹 범위를 확대했습니다.
- 호스트 브리지, OAuth, 백업 복원 및 호스트 갱신 실패 시 오류 코드를 안전하게 정규화하고 모든 오류 문구를 UI 전달 전에 마스킹하도록 강화했습니다.
- 서버 URL, OAuth URL, HTTP 헤더 및 로컬 Stdio 검증에서 비가시 서식 문자와 양방향(Bidi) 유니코드 제어문자를 차단하도록 강화했습니다.
- 단독 루프백 참조 서버의 읽기 전용 정적 라우트에서 본문 버퍼링을 비활성화하고 모든 요청 메서드에 스트리밍 크기 상한을 강제했습니다. `v4.4.3` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

### 문서
- `README.md` 및 `README.ko.md`를 전면 개편하고 `docs/` 하위에 영문·한글 Diátaxis 문서 체계를 추가했습니다.

## [4.4.2] - 2026-11-30

### 보안 강화
- 인증 오류 메시지, 상태 배너, 알림 토스트 및 URL 진단 표시 전반의 민감 정보 마스킹 범위를 확대해 OAuth 및 자격증명 파라미터가 일관되게 보호되도록 강화했습니다.
- 호스트 브리지, 코어 서비스, UI 경계 전반에서 OAuth 인증 URL을 엄격히 검증하고 정규화된 주소만 사용하도록 강화했습니다.
- 서버 URL, HTTP 헤더, 로컬 Stdio 설정 검증에서 비출력 제어문자 및 비표준 공백 문자를 차단하도록 강화했습니다.
- Stdio 서버 생성, 플러그인 복제, 레거시 가져오기, 원본 JSON 저장 등 모든 확인 대화상자에서 환경 변수 주의 경고가 일관되게 표시되도록 보강했습니다. `v4.4.2` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

## [4.4.1] - 2026-11-30

### 보안 강화
- 서버 URL 및 Stdio 실행 인자 검증을 강화하고 Smart Paste 템플릿이 정규화된 주소만 사용하도록 개선했습니다.
- 원격 유저스크립트 빌드 파이프라인에 고정 릴리스 무결성 검증(SRI)과 엄격한 경로·식별자 검증을 적용했습니다.
- 호스트 확인 대화상자 처리 중 오류가 발생하면 안전하게 취소되도록 기본 동작을 강화했습니다.
- 단독 루프백 서버의 요청 URL 파싱과 브라우저 주소의 세션 토큰 처리를 강화했습니다.
- 위험 환경 변수 차단 목록을 확대하고 모든 전송 방식에서 환경 변수·헤더 검증을 일관 적용했으며, 원본 JSON·파일 가져오기 시 Stdio 확인 미리보기 정보를 보강했습니다.
- CI 워크플로 최소 권한 설정과 외부 액션·의존성 버전 고정을 강화했습니다. `v4.4.1` 미만 버전을 사용 중인 경우 업그레이드를 권장합니다.

## [4.4.0] - 2026-11-30

### 신규 기능
- 각 MCP 서버의 실시간 인증 및 런타임 상태 배지(`인증됨`, `인증 필요`, `준비됨`, `연결 중`, `오류`, `관리자 비활성화`, `비활성화됨`, 구 호스트 하위 호환 `설정됨`)를 추가했습니다.
- Extenra `v3.3.12+` 환경의 전체 MCP 매니저 패널 및 빠른 패널에서 **인증하기** / **로그아웃** OAuth 흐름(데스크톱 브라우저 자동 열기·완료 폴링, 원격 웹/코드 입력 모드 지원)을 추가했습니다.

### 버그 수정
- 단독 실행 런타임 검사기의 서버 이름 매칭을 수정해 실시간 인증 상태가 설정된 MCP 서버에 정확히 연결되도록 개선했습니다.

## [4.3.5] - 2026-11-30

### 신규 기능
- Extenra `v3.3.11+` 환경에서 설정 저장 직후 호스트 MCP 서버 목록을 즉시 갱신하도록 연동해 Antigravity를 재시작하지 않아도 변경 사항이 바로 반영됩니다.
- 동기화 상태 배지·알림 토스트 및 호스트 갱신 실패 시 바로 재시도할 수 있는 **호스트 갱신 재시도** 버튼을 추가했습니다.

### 개선 및 변경
- 수동 **설정 다시 읽기** 동작이 지원 호스트에서 MCP 서버 갱신까지 함께 요청하도록 개선했습니다(Extenra `v3.3.5`–`v3.3.10` 하위 호환 유지).

## [4.3.4] - 2026-11-30

### 버그 수정
- 빠른 패널 새로고침 오류와 이전 로드 성공 후 실패 시 잘못된 성공 토스트가 표시되던 문제를 수정했습니다.
- 세션 도중 원격 호스트 브리지 연결 해제 시 상태 전환과 초기 언어 설정 저장 동작을 수정했습니다.

### 개선 및 변경
- 렌더러 번들러와 테스트 실행기의 격리성을 개선해 검증 중 추적 파일이 변경되지 않도록 정리했습니다.
- 스크립트와 렌더러 모듈 전반의 정적 분석 품질 및 빌드 안정성을 강화했습니다.

## [4.3.3] - 2026-11-30

### 개선 및 변경
- Customizations 헤더 액션 안정화를 위해 최소 호스트 호환 버전을 Extenra `v3.3.5`로 상향했습니다.
- 저장소 문서와 유저스크립트 빌드 검증 범위를 명확하게 정리했습니다.

### 버그 수정
- 다중 구분자가 포함된 워크스페이스 플러그인 식별자 파싱을 수정해 플러그인 이름과 표시 경로가 정확히 렌더링되도록 개선했습니다.

## [4.3.2] - 2026-11-27

### 개선 및 변경
- Extenra `v3.3.3+` 통합 호스트 헤더 언어 전환기 및 동적 제목 동기화를 설정 페이지, 전체 모달, 빠른 패널에 적용했습니다.
- 호스트 헤더의 단일 언어 전환기를 사용하도록 플러그인 내부의 중복 언어 전환 버튼을 제거했습니다.

## [4.3.1] - 2026-11-26

### 개선 및 변경
- 최소 호스트 호환 버전을 Extenra `v3.3.1`로 상향하고 빠른 패널에 선언형 `segmented` 컨트롤을 적용했습니다.

### 버그 수정
- 호스트 전역 언어를 변경할 때 모든 MCP 매니저 화면이 즉시 동기화되도록 수정했습니다.

## [4.3.0] - 2026-11-26

### 신규 기능
- Extenra `v3.3.0+` 섹션 액션을 통해 데스크톱과 원격 웹의 Customizations → MCP 서버 헤더에 호스트 관리형 **MCP 매니저** 버튼을 추가했습니다.
- 호스트 전역 언어 변경 시 실시간 UI 동기화를 추가했습니다.

## [4.2.0] - 2026-11-26

### 개선 및 변경
- 매니페스트 스키마, 유저스크립트 기본 패키징, Tier-3 UI 디자인 토큰과 스크롤바 스타일을 Extenra `v3.2.1`에 맞춰 정렬했습니다.

## [4.1.0] - 2026-11-26

### 신규 기능
- Extenra `v3.1.1+` 통합 원격 호스트 브리지를 연동해 원격 웹에서도 데스크톱 MCP 서버를 실시간 관리하고, 브리지 연결/해제 시 자동 갱신 및 안내 메시지를 제공하도록 추가했습니다.

## [4.0.1] - 2026-11-26

### 개선 및 변경
- Extenra `v3.0.3+` 인라인 데스크톱 설정 화면 레이아웃과 호스트 로캘 기반 기본 언어 설정을 정렬했습니다.
- 우측 하단 상태 표시 항목을 원격 웹 전용으로 제한해 데스크톱 설정 화면과 중복되지 않도록 정리했습니다.

## [4.0.0] - 2026-11-26

### 개선 및 변경
- **호환성 변경**: 최소 권한(`ui`, `storage`, 범위 지정 `configBridge`) 기반의 `AddonManifest.v3` 및 `AddonContextV3` 3-Tier API-First 아키텍처로 전환했습니다.
- 브리지가 없는 환경을 위한 브라우저 임시 초안 저장소 폴백을 추가했습니다.

### 제거
- 구 v2 수동 DOM 마운트 및 호스트별 배치 코드를 제거했습니다.

## [3.0.1] - 2026-11-24

### 버그 수정
- 다양한 화면 폭에서의 Customizations 모달 중앙 정렬을 개선하고 중복 클릭 경쟁 조건에 대한 변이 직렬화 보호를 강화했습니다.
- 워크스페이스 플러그인 표시 경로 형식을 수정했습니다.

## [3.0.0] - 2026-11-24

### 개선 및 변경
- **호환성 변경**: 외부 런타임 의존성 없이 신뢰형 Named-Scope Config Bridge 기반 네이티브 Shadow DOM MCP 매니저 UI로 전환했습니다.

### 제거
- 구 `AUX_PANE` 사이드카 패키징 및 `app.asar` 훅을 제거했습니다.

## [2.1.0] - 2026-11-19

### 신규 기능
- 단독 루프백 HTTP 서버 모드, 설정 좌측 사이드바 통합 및 내장 영문/한국어(`EN | 한국어`) 전환 기능을 추가했습니다.

## [2.0.0] - 2026-11-19

### 신규 기능
- 호스트 독립형 설정 검증, 시크릿 마스킹, Smart Paste 파싱, 안전 실패형 CAS JSON 편집 및 쓰기 격리 파일 저장소 기반 플러그인 아키텍처를 도입했습니다.

### 제거
- 구 v1.x 바이너리 패치 및 DOM 스크래핑 코드를 제거했습니다.

[Unreleased]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v7.1.0...HEAD
[7.1.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v7.0.0...v7.1.0
[7.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v6.0.0...v7.0.0
[6.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v5.0.1...v6.0.0
[5.0.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v5.0.0...v5.0.1
[5.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.3...v5.0.0
[4.11.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.2...v4.11.3
[4.11.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.1...v4.11.2
[4.11.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.11.0...v4.11.1
[4.11.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.5...v4.11.0
[4.10.5]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.4...v4.10.5
[4.10.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.3...v4.10.4
[4.10.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.2...v4.10.3
[4.10.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.1...v4.10.2
[4.10.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.10.0...v4.10.1
[4.10.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.9.0...v4.10.0
[4.9.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.8.2...v4.9.0
[4.8.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.8.1...v4.8.2
[4.8.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.8.0...v4.8.1
[4.8.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.7.0...v4.8.0
[4.7.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.4...v4.7.0
[4.6.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.3...v4.6.4
[4.6.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.2...v4.6.3
[4.6.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.1...v4.6.2
[4.6.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.6.0...v4.6.1
[4.6.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.5.0...v4.6.0
[4.5.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.4...v4.5.0
[4.4.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.3...v4.4.4
[4.4.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.2...v4.4.3
[4.4.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.1...v4.4.2
[4.4.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.4.0...v4.4.1
[4.4.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.5...v4.4.0
[4.3.5]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.4...v4.3.5
[4.3.4]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.3...v4.3.4
[4.3.3]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.2...v4.3.3
[4.3.2]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.1...v4.3.2
[4.3.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.3.0...v4.3.1
[4.3.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.1.0...v4.2.0
[4.1.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.0.1...v4.1.0
[4.0.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v4.0.0...v4.0.1
[4.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v3.0.1...v4.0.0
[3.0.1]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v2.1.0...v3.0.0
[2.1.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/jaeseongs95/antigravity-mcp-manager/releases/tag/v2.0.0
