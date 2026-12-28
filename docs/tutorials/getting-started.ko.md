# Antigravity MCP Manager 시작하기

[English](getting-started.md) | **한국어** · [문서 목차](../guide.ko.md)

이 튜토리얼에서는 Antigravity Desktop에 Antigravity MCP Manager를 설치하고, Extenra 신뢰 승인을 완료한 뒤, 스마트 붙여넣기로 첫 MCP 서버를 추가하고 저장 상태를 확인합니다.

## 사전 요구사항

- Windows, macOS 또는 Linux에 설치된 Antigravity Desktop
- [Extenra](https://github.com/jaeseongs95/extenra) `v6.1.0+` (Node.js `>= 24.0.0` 필요; `AddonManifest.v4` 모듈형 번들·`AnalyzerPolicyV1` 정적 검증·closed Shadow DOM 오버레이 격리·`ctx.files.exportText`·격리된 플러그인 업데이트·신뢰 업데이트·서버별 갱신·모바일 우선 Remote Web·백업 복원·OAuth 및 즉시 갱신 지원)
- 저장소를 복제할 Git

## 1단계: 애드온 배치

Antigravity Desktop을 종료한 뒤 Extenra 플러그인 디렉터리에 저장소를 복제합니다:

```bash
git clone https://github.com/jaeseongs95/antigravity-mcp-manager.git ~/.gemini/config/plugins/antigravity-mcp-manager
```

## 2단계: 검증, 등록 및 신뢰 승인

Extenra CLI 명령을 순서대로 실행합니다:

```bash
extenra --validate ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
extenra --register ~/.gemini/config/plugins/antigravity-mcp-manager/addon-manifest.json
extenra trust approve antigravity-mcp-manager
```

## 3단계: 호스트 상태 확인

Extenra 진단 명령을 실행합니다:

```bash
extenra --doctor
```

정상 결과:
- 활성 애드온 목록에 `antigravity-mcp-manager`가 표시됩니다.
- `approvedCount`에 반영되며 `unapprovedTrustedAddons`가 비어 있습니다.
- `healthy`가 `true`입니다.

## 4단계: Antigravity Desktop에서 MCP 매니저 열기

1. Antigravity Desktop을 실행합니다.
2. **맞춤 설정 → MCP 서버** 헤더의 **MCP 매니저** 버튼을 클릭하거나 **설정 → MCP 매니저** 페이지를 엽니다.
3. 필요하면 호스트 헤더의 `[ 한국어 | EN ]` 스위치로 표시 언어를 전환합니다.

## 5단계: 첫 Streamable HTTP MCP 서버 추가

1. **스마트 붙여넣기**를 클릭합니다.
2. HTTPS MCP 서버 주소(예: `https://mcp.example.invalid/mcp`)를 붙여넣고 **분석**을 클릭합니다.
3. 자동 채워진 서버 이름과 URL을 확인한 뒤 **저장**을 클릭합니다.

## 6단계: 저장 및 동기화 확인

1. **전역 서버** 목록에 새 서버 카드가 활성 상태로 표시되는지 확인합니다.
2. 동기화 배너에 호스트 MCP 목록 갱신 완료 메시지가 표시되는지 확인합니다.
3. 서버 토글 스위치를 한 번 꺼서 비활성화한 뒤 다시 켜 실시간 반영을 확인합니다.

## 다음 단계

- 원격 웹 설치와 페어링은 [설치 및 업그레이드 가이드](../guides/installation.ko.md)를 확인합니다.
- OAuth 서버 인증은 [OAuth 및 실시간 동기화 가이드](../guides/oauth-and-sync.ko.md)를 확인합니다.
- 매니페스트 스코프, 전송 규칙, 빌드 옵션 전체 명세는 [설정 레퍼런스](../reference/configuration.ko.md)를 확인합니다.
