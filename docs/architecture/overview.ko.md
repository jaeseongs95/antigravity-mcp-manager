# 아키텍처 및 신뢰 경계

[English](overview.md) | **한국어** · [문서 목차](../guide.ko.md)

Antigravity MCP Manager가 벤더 독립형 코어, Extenra 3-Tier API-First UI 모델, 최소 권한 신뢰 경계를 중심으로 설계된 배경과 구조적 트레이드오프를 설명합니다.

## 설계 배경

MCP 서버 설정 관리는 API 키·OAuth 토큰·HTTP 헤더 같은 민감 자격증명과 로컬 프로세스 실행(`stdio` 명령)을 직접 다룹니다. 호스트 내부 DOM을 직접 조작하거나 임의 파일 경로에 쓰기를 허용하면 호스트 업데이트 시 UI가 자주 깨지고 공격 표면이 넓어집니다. Antigravity MCP Manager는 순수 도메인 규칙, 호스트 관리 UI/저장 어댑터, 단일 정본 쓰기 경계를 엄격히 분리합니다.

## 구성요소 개요

```mermaid
flowchart TB
  subgraph Host["Extenra 호스트 (Desktop · Remote Web)"]
    T1["Tier 1: 섹션 액션 · 설정 페이지 · 상태바 항목 · 명령"]
    T2["Tier 2: 선언형 빠른 패널 (드로어 / 모바일 시트)"]
    T3["Tier 3: 호스트 Shadow DOM 캔버스 (NativeMcpPanel)"]
    CB["명시적 스코프 Config Bridge 및 이벤트"]
    ST["네임스페이스 격리 ctx.storage"]
  end

  subgraph Renderer["렌더러 어댑터 (bundle/renderer/**)"]
    Shell["mcp-v3-shell.mjs"]
    Runtime["host-runtime.mjs"]
    Panel["native-mcp-panel.mjs · native-panel-{i18n,dom,views}.mjs"]
    HStore["host-config-store.mjs"]
    DStore["storage-draft-config-store.mjs"]
  end

  subgraph Core["벤더 독립 순수 ESM 코어 (src/core/**)"]
    Svc["McpManagerService"]
    Doc["document-engine.mjs (무손실 JSON · CAS)"]
    Val["validator.mjs (스키마 · URL · 환경변수 · OAuth URL)"]
    Red["secret-redactor.mjs (마스킹 · 민감정보 제거)"]
    Parse["input-parser.mjs (선언형 스마트 붙여넣기)"]
    Col["collision-detector.mjs"]
  end

  T1 & T2 & T3 <--> Shell
  Shell --> Runtime
  Shell --> Panel
  Panel --> Svc
  Runtime --> HStore & DStore
  HStore <--> CB
  DStore <--> ST
  Svc --> Doc & Val & Red & Parse & Col
```

## 계층 구조

1. **순수 도메인 코어 (`src/core/**`)**
   - Node.js, DOM, Electron, 브라우저 스토리지 또는 호스트 프레임워크 의존성이 전혀 없습니다.
   - 무손실 JSON 편집, SHA-256 낙관적 동시성 제어(CAS), 전송·환경 변수 검증, OAuth URL 정규화, 민감 정보 마스킹, 이름 충돌 감지, 선언형 스마트 붙여넣기 파싱 등 모든 핵심 불변식을 담당합니다.
   - 저장소·런타임 상태 조회·OAuth 동작은 추상 포트(`src/core/ports.mjs`)를 통해서만 상호작용합니다.
2. **Extenra `AddonContextV3` 렌더러 어댑터 (`src/adapters/antigravity/renderer/*.mjs`)**
   - 외부 런타임 의존성 없이 결정적으로 다중 파일 CommonJS + JSON `AddonManifest.v4` 번들(`bundle/renderer/` — `index.js` 진입점, `core/*.js`, `renderer/*.js`, 동결된 `renderer/native-panel-i18n.json`)로 컴파일되며 도메인 분리 Merkle SHA-256 무결성 검증을 제공합니다.
   - 호스트 기능 플래그(`ctx.env.capabilities.hasConfigBridge`, `ctx.env.surface`, `configBridge.refresh`, `configBridge.invokeAction`, `ctx.files.exportText`, `ctx.updates`)에 따라 분기하므로 단일 모듈형 번들로 Antigravity Desktop(`v6.1.0+`)과 Remote Web(페어링·오프라인 초안)을 모두 지원하며 Extenra `AnalyzerPolicyV1`(`ag-addon check --policy 1`) 정적 검증을 통과합니다.
3. **3-Tier 호스트 관리 UI**
   - **Tier 1 (Zero-DOM 호스트 표면)**: 섹션 액션(`customizations.mcp-servers.header`), 인라인 설정 페이지, Remote Web 전용 상태바 항목, 명령 팔레트, 호스트 관리 토스트·확인 대화상자.
   - **Tier 2 (선언형 패널)**: ID 기반 인플레이스 패치, 호스트 헤더 `[ 한국어 | EN ]` 언어 전환, `<= 640px` 모바일 바텀시트 자동 전환을 지원하는 빠른 패널.
   - **Tier 3 (호스트 Shadow DOM 캔버스)**: Extenra `--ag-*` 시맨틱 디자인 토큰과 안전한 DOM API만으로 호스트 Shadow DOM 내부에 마운트되는 `NativeMcpPanel`.
4. **단독 루프백 참조 어댑터 (`src/adapters/antigravity/desktop-server.mjs`, `src/adapters/sidecar/http-app.mjs`, `src/adapters/fs-config-store.mjs`, `src/ui/*`)**
   - 배포되는 Extenra 애드온 번들과 분리되어 있으며, 쓰기 감옥 기반 로컬 파일시스템 영속성과 보안 회귀 검증을 위한 무의존성 Node 루프백(`127.0.0.1:0`) 참조 구현으로 유지됩니다.

## 신뢰 경계

- **호스트 권한 경계**: `addon-manifest.json`에서 `net`, `dom`, `secrets`, `services`, `uiSlots`를 생략합니다. 애드온은 직접 네트워크 스택이나 원본 호스트 DOM 접근 권한을 갖지 않으며 선언된 `configBridge` 스코프 밖 파일에 접근할 수 없습니다.
- **단일 정본 쓰기 경계**: `antigravity:mcp-config`(`~/.gemini/config/mcp_config.json`)만 `rw` 권한을 가집니다. 플러그인·레거시 설정은 엄격히 `ro`이며, 복제·가져오기는 검증과 명시적 확인을 거친 뒤 전역 정본에만 기록됩니다.
- **자격증명 및 마스킹 경계**: 비밀값(`env`, `headers`, URL 자격증명, OAuth 토큰)은 UI 트리, 상태 배너, 토스트, 오류 진단에 전달되기 전에 마스킹됩니다. 구조화 편집 시 변경되지 않은 마스킹 필드는 서버 측에서 원본 비밀값을 복원해 유출과 덮어쓰기를 동시에 방지합니다.
- **로컬 프로세스 실행 경계**: 애드온 런타임 코드에는 `child_process` 호출이 존재하지 않습니다. 로컬 Stdio 서버 정의를 저장하거나 가져올 때는 명령, 인자, 환경 변수 키 및 주의 경고를 표시하는 명시적 확인 게이트를 통과해야 합니다.
- **배포 무결성 경계**: Desktop은 Extenra의 SHA-256 신뢰 핀(`extenra trust approve`)으로, Remote Web 유저스크립트는 `@require` 호스트 런타임에 대한 SRI 해시 고정으로 무결성을 검증합니다.

## 설계 트레이드오프

- **직접 DOM 주입 배제**: Extenra `AddonContextV3` 표면만 사용하므로 호스트 즉시 갱신·OAuth 같은 확장 기능은 호스트 최소 버전에 의존하지만, Antigravity UI 변경에도 깨지지 않는 안정성과 점진적 기능 저하를 확보합니다.
- **안전 실패(Fail-Closed) 동시성·파싱**: 오래된 SHA-256(`CONFLICT`)을 거부하고 `MALFORMED_JSON` 시 구조화 편집을 차단해 명시적 재조회·복구 단계가 필요하지만, 설정이 조용히 유실되거나 덮어씌워지는 사고를 원천 차단합니다.
- **관련 설계 결정 기록(ADR)**:
  - [ADR-0001: Extenra AddonManifest.v3 3-Tier API-First UI 및 최소 권한 경계](decisions/0001-api-first-3tier-and-least-privilege.md)
  - [ADR-0002: 무손실 CAS 영속성 및 SRI 고정 원격 Userscript 배포](decisions/0002-lossless-cas-and-sri-userscript.md)
  - [ADR-0003: Extenra v6.0.1 AddonManifest.v4 다중 파일 모듈형 렌더러 번들](decisions/0003-extenra-v6-modular-renderer-bundle.md)
  - [ADR-0004: Extenra v6.1.0 인터페이스 계약, AnalyzerPolicyV1 및 TestHarnessV1](decisions/0004-extenra-v610-interface-contracts.md)
