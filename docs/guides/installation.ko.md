# 설치 및 업그레이드 가이드

[English](installation.md) | **한국어** · [문서 목차](../guide.ko.md)

Antigravity Desktop과 Remote Web에 Antigravity MCP Manager를 설치하고, 통합 원격 호스트 브리지를 페어링하며, 새 버전으로 업그레이드하는 절차를 안내합니다.

## 사전 요구사항

- [Extenra](https://github.com/jaeseongs95/extenra) `v6.1.0+` (`extenra --upgrade`로 먼저 업그레이드; Node.js 24 런타임 정렬·`AddonManifest.v4` 다중 파일 모듈형 렌더러 번들·`AnalyzerPolicyV1` 정적 검증·closed Shadow DOM 오버레이 격리·`ctx.files.exportText`·격리된 인플레이스 업데이트 스테이징·신뢰 GitHub 설치/업데이트·모바일 우선 Remote Web 및 워크스페이스 iframe·백업 복원·서버별 `refresh-server` 및 실시간 갱신·OAuth 지원 필수)
- 소스 빌드 시: Node.js `>= 24.0.0`

## Antigravity Desktop 설치

1. Antigravity Desktop을 종료합니다.
2. 저장소 파일을 `~/.gemini/config/plugins/antigravity-mcp-manager/` 경로로 미러링합니다(`.git`, `node_modules`, `dist` 제외):

   **macOS / Linux (`rsync`)**:
   ```bash
   rsync -a --delete --exclude .git --exclude node_modules --exclude dist ./ ~/.gemini/config/plugins/antigravity-mcp-manager/
   ```

   **Windows (PowerShell `robocopy`)**:
   ```powershell
   robocopy . "$HOME\.gemini\config\plugins\antigravity-mcp-manager" /MIR /XD .git node_modules dist
   ```

3. 매니페스트 검증, 등록 및 SHA-256 신뢰 승인을 실행합니다:
   ```bash
   extenra --validate ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
   extenra --register ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
   extenra trust approve antigravity-mcp-manager
   ```

### 설치 검증 (Desktop)

```bash
extenra --doctor
```

`antigravity-mcp-manager`가 활성 및 승인 상태이고 `unapprovedTrustedAddons`가 비어 있으며 `healthy: true`인지 확인합니다.

## Antigravity Remote Web 설치

### 방법 A: GitHub 릴리즈 배포판 Userscript 사용

1. Violentmonkey 또는 Tampermonkey(데스크톱 브라우저)나 Userscripts(iOS/iPadOS Safari)를 설치합니다.
2. [최신 GitHub 릴리즈](https://github.com/jaeseongs95/antigravity-mcp-manager/releases/latest)에서 `antigravity-mcp-manager.user.js`를 내려받아 설치합니다.
3. 같은 릴리즈에 첨부된 `SHA256SUMS.txt`로 파일 체크섬을 대조합니다.
4. `https://antigravity.google.com/`에 접속합니다.

### 방법 B: 로컬에서 Userscript 직접 빌드

```bash
npm ci --ignore-scripts
npm run build:renderer
npm run build:userscript
npm run check:userscript
```

결정적 빌드 산출물이 `dist/userscript/antigravity-mcp-manager.user.js`와 `dist/userscript/antigravity-mcp-manager.meta.js`에 생성되며 기본값으로 SRI 무결성 검증이 적용됩니다. 사용자 지정 `--host-lib-url` 또는 `--host-lib-sha256` 옵션은 [설정 레퍼런스](../reference/configuration.ko.md#userscript-빌드-cli-옵션)를 참조하세요.

### 설치 검증 (Remote Web)

1. `https://antigravity.google.com/`에 접속합니다.
2. 우측 하단 `MCP` 상태바 버튼과 **맞춤 설정 → MCP 서버** 헤더의 **MCP 매니저** 버튼이 표시되는지 확인합니다.
3. **설정 → MCP 매니저**를 열어 콘솔 오류 없이 패널이 표시되는지 확인합니다.

## 통합 원격 호스트 브리지 페어링

원격 웹에서 데스크톱의 실제 `mcp_config.json`을 편집하려면 다음 순서로 연결합니다:

1. Extenra Host Bridge가 활성화된 Antigravity Desktop을 실행합니다.
2. `https://antigravity.google.com/`의 **Addons → Host Bridge** 탭에서 페어링 코드(`ag-bridge-v1:...`)를 입력해 연결합니다.
3. `ctx.env.onRemoteBridgeChange`를 통해 MCP 매니저가 자동 재조회되고 데스크톱 서버 목록이 표시되는지 확인합니다.

브리지 연결이 끊어져 있으면 브라우저 로컬 초안 모드(`ctx.storage`)로 전환되며 **JSON 가져오기**, **JSON 복사**, **`mcp_config.json` 다운로드** 기능을 사용할 수 있습니다.

## 새 버전 업그레이드

1. 호스트 기능이 추가된 릴리즈라면 Extenra를 먼저 업그레이드합니다:
   ```bash
   extenra --upgrade
   ```
2. Antigravity Desktop을 종료한 뒤 `~/.gemini/config/plugins/antigravity-mcp-manager/`에 새 릴리즈 파일을 반영합니다.
3. 갱신된 `bundle/renderer/` Merkle SHA-256 신뢰 핀을 재승인하고 상태를 확인합니다:
   ```bash
   extenra --validate ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
   extenra trust approve antigravity-mcp-manager
   extenra --doctor
   ```
4. Remote Web에서는 유저스크립트 관리자에서 `antigravity-mcp-manager.user.js`를 새 버전으로 업데이트합니다.

## 문제 해결

| 증상 | 원인 | 해결 방법 |
| --- | --- | --- |
| `unapprovedTrustedAddons`에 애드온이 표시됨 | 업데이트로 `bundle/renderer/` 번들 해시가 변경됨 | `extenra trust approve antigravity-mcp-manager` 실행 후 `extenra --doctor`로 재확인합니다. |
| Remote Web에서 `ERR_REMOTE_HOST_NOT_CONNECTED` 표시 | Host Bridge 미연결 또는 Desktop 오프라인 | **Addons → Host Bridge**에서 페어링하거나 오프라인 초안 편집 후 JSON으로 내보냅니다. |
| Userscript 빌드 시 SRI 오류 발생 | 사용자 지정 `--host-lib-url`에 `#sha256=` 누락 또는 해시 불일치 | `--host-lib-sha256 <64-hex>` 또는 `--host-lib-file <path>`를 지정합니다([설정 레퍼런스](../reference/configuration.ko.md#userscript-빌드-cli-옵션)). |
