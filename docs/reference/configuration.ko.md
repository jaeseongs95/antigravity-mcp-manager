# 설정 레퍼런스

[English](configuration.md) | **한국어** · [문서 목차](../guide.ko.md)

매니페스트 계약, 선언 권한, `configBridge` 스코프, UI 표면 및 명령 ID, MCP 서버 스키마 검증 규칙, 환경 변수 제한 목록, Userscript 빌드 CLI 옵션의 정본 명세입니다.

## 애드온 매니페스트 계약 (`addon-manifest.json`)

| 필드 | 값 / 제약 | 설명 |
| --- | --- | --- |
| `$schema` | `https://github.com/jaeseongs95/extenra/schemas/addon-manifest.v4.schema.json` | Extenra `AddonManifest.v4` 스키마 |
| `schemaVersion` | `4` | 매니페스트 스키마 버전 |
| `apiVersion` | `3` | 필수 `AddonContextV3` 런타임 API 버전 |
| `pluginId` | `antigravity-mcp-manager` | 고유 애드온 식별자 |
| `trustLevel` | `trusted` | Desktop에서 Merkle SHA-256 신뢰 핀 승인 필요 |
| `compatibility.surfaces` | `["desktop", "remote-web"]` | 지원 호스트 표면 |
| `compatibility.hostProfiles` | `["antigravity-desktop", "antigravity-remote-web"]` | 지원 Extenra 호스트 프로파일 |
| `compatibility.minHostVersion` | `"6.0.1"` | 최소 Extenra 호스트 버전 |
| `update` | `{ github: "jaeseongs95/antigravity-mcp-manager", checksumAsset: "SHA256SUMS.txt", channel: "stable" }` | 신뢰 소스 GitHub 릴리즈 업데이트 메타데이터 (`ctx.updates`) |
| `entry.rendererBundle` | `{ rootDir: "bundle/renderer", entryFile: "index.js", format: "cjs" }` | 다중 파일 모듈형 CommonJS + JSON 렌더러 번들 |
| `integrity.rendererBundleSha256` | `<64-hex>` | `bundle/renderer/**` 도메인 분리 Merkle SHA-256 |
| `loadOrder` | `60` | 호스트 로드 우선순위 |

## 선언 권한 (`permissions`)

| 권한 그룹 | 선언 값 | 비고 |
| --- | --- | --- |
| `permissions.ui` | `toasts`, `dialogs`, `overlays`, `commands`, `statusItems`, `sectionActions`, `settingsPages`, `canvas` | 호스트 관리 3-Tier UI 표면 전용 |
| `permissions.storage` | `namespace: "antigravity-mcp-manager"`, `maxBytes: 262144` | 언어 설정 및 원격 웹 오프라인 초안(`remote-draft:v1`) 저장 |
| `permissions.configBridge.scopes` | 아래 표 참조 | 명시적 이름 기반 설정 스코프 |
| 미선언 권한 | `net`, `dom`, `events`, `secrets`, `services`, `uiSlots` | 선언하지 않음(런타임 `undefined`; 원격 브리지 변경은 네이티브 `ctx.env.onRemoteBridgeChange` 사용) |

### Config Bridge 스코프

| 스코프 ID | 접근 권한 | 최대 크기(Bytes) | 정본 대상 |
| --- | :---: | :---: | --- |
| `antigravity:mcp-config` | `rw` | `262144` | `~/.gemini/config/mcp_config.json` (단일 쓰기 대상) |
| `antigravity:plugin-mcp-configs` | `ro` | `262144` | 전역 및 워크스페이스 플러그인 `mcp_config.json` 읽기 전용 목록 |
| `antigravity:mcp-config-legacy` | `ro` | `262144` | `~/.gemini/antigravity/mcp_config.json` (1회 읽기 전용 가져오기 원본) |

## 호스트 UI 표면 및 명령 ID

| 유형 | ID / 대상 | 적용 표면 | 동작 |
| --- | --- | --- | --- |
| 섹션 액션 | `id: "mcp-manager"`, `target: "customizations.mcp-servers.header"` | Desktop 및 Remote Web | **맞춤 설정 → MCP 서버** 헤더에서 전체 편집기 모달 열기 |
| 설정 페이지 | `id: "mcp-manager"` | Desktop 및 Remote Web | Desktop 인라인 설정 페이지 / Remote Web 설정 페이지 |
| 상태바 항목 | `id: "mcp-manager"` | Remote Web 전용 | 우측 하단 진입점(활성 서버 수 또는 미연결 `!` 표시) |
| 명령 | `open-mcp-manager` (`Alt+Shift+M`) | Desktop 및 Remote Web | 전체 편집기 모달 열기 |
| 명령 | `open-mcp-panel` | Desktop 및 Remote Web | Tier-2 빠른 패널 드로어 열기(`<= 640px` 모바일 바텀시트) |
| 명령 | `open-mcp-settings` | Desktop 및 Remote Web | 설정 페이지 열기 |

## MCP 서버 전송 스키마 및 검증 규칙

`~/.gemini/config/mcp_config.json`의 `mcpServers` 하위 각 항목은 **Stdio** 또는 **Streamable HTTP** 중 하나만 사용해야 합니다(`command`와 `url`/`serverUrl` 동시 지정 불가).

| 전송 방식 | 필수 필드 | 선택 필드 | 제약 사항 |
| --- | --- | --- | --- |
| `stdio` | `command` (비어 있지 않은 문자열) | `args` (`string[]`), `env` (`Record<string, string>`), `disabled` (`boolean`), `disabledTools` (`string[]`) | `command`·`args` 내 제어문자 차단, 저장 전 명시적 Stdio 확인 게이트 필수 |
| `streamable_http` | `url` 또는 `serverUrl` (유효한 `http:`/`https:` URL) | `headers` (`Record<string, string>`), `disabled` (`boolean`), `disabledTools` (`string[]`) | URL 및 헤더 값 내 제어문자·비표준 공백 차단, 비루프백 평문 `http://` 자격증명·민감 쿼리 차단 |
| `legacy_sse` | URL 경로가 `/sse`로 끝나는 경우 감지 | — | 스마트 붙여넣기에서 경고를 표시하고 정규화 URL 기반의 편집 가능한 `mcp-remote` Stdio 미리보기 제공 |

- **프로토타입 오염 차단**: 서버 이름, 루트 객체, `env`, `headers`에서 `__proto__`, `constructor`, `prototype` 키를 거부합니다.
- **미지 키 무손실 보존**: 구조화 편집 시 알 수 없는 최상위 키와 서버별 필드를 원본 그대로 유지합니다.

## 차단 및 주의 환경 변수

### 차단 환경 변수 (`DANGEROUS_ENV_KEYS`)

아래 환경 변수 키가 포함된 설정은 `VALIDATION_ERROR`로 거부됩니다:

- **동적 링커 / 로더**: `LD_PRELOAD`, `LD_LIBRARY_PATH`, `LD_AUDIT`, `LD_DEBUG`, `LD_DEBUG_OUTPUT`, `GCONV_PATH`, `HOSTALIASES`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`
- **Node.js / Electron / Java**: `NODE_OPTIONS`, `NODE_PATH`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `ELECTRON_RUN_AS_NODE`, `JAVA_TOOL_OPTIONS`, `_JAVA_OPTIONS`, `JDK_JAVA_OPTIONS`
- **TLS / CA 번들**: `SSL_CERT_FILE`, `SSL_CERT_DIR`, `REQUESTS_CA_BUNDLE`, `CURL_CA_BUNDLE`
- **Git / 에디터**: `GIT_SSH_COMMAND`, `GIT_EXEC_PATH`, `GIT_EXTERNAL_DIFF`, `EDITOR`, `VISUAL`
- **Python / Ruby / Perl**: `PYTHONPATH`, `PYTHONSTARTUP`, `PYTHONHOME`, `PYTHONUSERBASE`, `RUBYOPT`, `RUBYLIB`, `PERL5OPT`, `PERL5LIB`
- **셸 / Windows 실행**: `BASH_ENV`, `ZDOTDIR`, `CDPATH`, `ENV`, `IFS`, `COMSPEC`, `PATHEXT`, `PROMPT_COMMAND`

### 주의 환경 변수 (`CAUTION_ENV_KEYS`)

- `PATH`는 명시적으로 필요한 경우 허용되지만 모든 Stdio 확인 대화상자에 주의 경고가 표시됩니다.

## NPM 스크립트 및 Userscript 빌드 CLI 옵션

### NPM 스크립트 (`package.json`)

| 스크립트 | 명령 | 용도 |
| --- | --- | --- |
| `build:renderer` | `node scripts/build-renderer.mjs` | `src/core/*.mjs` 및 `src/adapters/antigravity/renderer/*.{mjs,json}`을 모듈형 `bundle/renderer/**`로 컴파일 |
| `check:renderer` | `node scripts/build-renderer.mjs --check` | `bundle/renderer/**` 정합성 및 `addon-manifest.json` `integrity.rendererBundleSha256` 검증 |
| `build:userscript` | `node scripts/build-userscript.mjs` | 결정적 `AddonManifest.v4` `antigravity-mcp-manager.user.js`, `.meta.js`, `build-manifest.json` 생성 |
| `check:userscript` | `node scripts/build-userscript.mjs --check` | 모듈형 번들 동기화, 구문 검사, 금지 싱크 검사 및 바이트 단위 결정성 검증 |
| `build:release` | `node scripts/build-release-archive.mjs` | `bundle/renderer/**`가 포함된 결정적 릴리즈 아카이브(`antigravity-mcp-manager-v<version>.tar.gz`), 유저스크립트 및 `SHA256SUMS.txt` 생성 |
| `check:release` | `node scripts/build-release-archive.mjs --check` | 격리 임시 디렉터리에서 릴리즈 아카이브 및 `SHA256SUMS.txt`의 바이트 단위 결정성 검증 |
| `test` | `node scripts/run-tests.mjs` | Node.js `>= 24.0.0` 환경에서 전체 자동화 테스트 실행 |

### Userscript 빌드 CLI 옵션

`scripts/build-userscript.mjs`에서 지원하는 옵션입니다:

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `--check` | `false` | `dist/`에 쓰지 않고 이중 임시 빌드 결정성·구문·안전성 검증 수행 |
| `--out-dir <dir>` | `dist/userscript` | 생성된 유저스크립트 산출물 출력 디렉터리 |
| `--host-lib-url <https-url>` | `#sha256=` SRI가 포함된 고정 Extenra 릴리즈 URL | `@require` 호스트 런타임 라이브러리 HTTPS URL(`#sha256=<64-hex>` 포함 또는 `--host-lib-sha256`/`--host-lib-file` 병행 필수) |
| `--host-lib-sha256 <64-hex>` | 내장 고정 SHA-256 | `#sha256=` SRI로 부착할 64자 16진수 SHA-256 해시 |
| `--host-lib-file <path>` | — | 로컬 `antigravity-remote-host.lib.js` 파일에서 SHA-256 직접 계산 |
| `--update-base-url <https-url>` | `https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest/download` | `@updateURL` 및 `@downloadURL` 메타데이터 기본 HTTPS URL |
