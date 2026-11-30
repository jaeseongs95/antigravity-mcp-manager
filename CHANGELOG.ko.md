# 변경 이력 (Changelog)

**Antigravity MCP Manager**의 주요 변경 사항을 기록합니다.
이 문서는 [Keep a Changelog 1.1.0](https://keepachangelog.com/ko/1.1.0/) 및 [유의적 버전(Semantic Versioning)](https://semver.org/lang/ko/) 기준을 따릅니다.
영문 변경 이력은 [CHANGELOG.md](./CHANGELOG.md)를 참조하세요.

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
