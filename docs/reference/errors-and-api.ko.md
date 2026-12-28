# 오류 코드 및 API 레퍼런스

[English](errors-and-api.md) | **한국어** · [문서 목차](../guide.ko.md)

코어 도메인 오류 코드, 호스트 브리지·OAuth 오류 코드, Extenra 스코프 액션 및 단독 루프백 HTTP 참조 어댑터 엔드포인트의 정본 명세입니다.

## 코어 도메인 오류 코드 (`ERROR_CODES`)

| 코드 | 단독 HTTP 상태 | 재시도 가능 | 의미 |
| --- | :---: | :---: | --- |
| `VALIDATION_ERROR` | `400` | 아니오 | 서버 명세, URL, 헤더, 환경 변수 키 또는 JSON 구조가 검증을 통과하지 못함 |
| `MALFORMED_JSON` | `400` | 아니오 | 디스크의 `mcp_config.json`이 유효한 JSON이 아니며, 복구 전까지 구조화 편집이 차단됨 |
| `WRITE_JAIL_VIOLATION` | `403` | 아니오 | 대상 경로·상위 디렉터리·백업 경로가 정본 쓰기 경계를 벗어나거나 읽기 전용 스코프임 |
| `NOT_FOUND` | `404` | 아니오 | 요청한 서버 항목 또는 백업 파일이 존재하지 않음 |
| `CONFLICT` | `409` | 예(재조회 후) | 전달한 `expectedSha256`이 현재 디스크의 SHA-256 해시와 불일치함 |
| `COLLISION` | `400` | 아니오 | 기존 서버 이름과 대소문자 구분 없이 충돌함 |
| `LOCK_BUSY` | `423` | 예 | 다른 쓰기 작업이 파일 잠금을 보유 중임 |
| `CONFIRMATION_REQUIRED` | `428` | 예(확인 후) | 로컬 Stdio 서버 변경에 미리보기 검토 및 명시적 확인이 필요함 |
| `IO_ERROR` | `500` | 예 | 파일시스템 또는 호스트 브리지 입출력 작업 실패 |
| `ERR_CONFIG_CORRUPT_DESKTOP_RECOVERY_REQUIRED` | `409` | 아니오 | 손상된 `mcp_config.json`이 감지되어 구조화 쓰기 전 데스크톱 수동 복구 또는 백업 복원이 필요함 |
| `ERR_REMOTE_HOST_NOT_CONNECTED` | `503` | 예 | Remote Web Host Bridge가 미연결·오프라인·읽기 전용이거나 전송 불가 상태임 |

## 호스트 브리지·갱신·OAuth 오류 코드

| 코드 | 분류 | 의미 |
| --- | --- | --- |
| `ERR_REMOTE_HOST_NOT_CONNECTED` | 원격 브리지 | Remote Web Host Bridge가 미연결·오프라인·읽기 전용이거나 전송 불가 상태임 |
| `ERR_HOST_REFRESH_UNSUPPORTED` | 호스트 갱신 | Extenra 호스트가 `configBridge.refresh`를 지원하지 않음(`v3.3.11` 미만) |
| `ERR_HOST_REFRESH_REQUEST_FAILED` | 호스트 갱신 | 호스트 MCP 서버 목록 또는 단일 서버 메타데이터 갱신 요청이 실패함 |
| `ERR_INVALID_SERVER_NAME` | 입력 검증 | 대상 `serverName`이 비어 있거나 길이·제어문자·금지 키 제약에 위배됨(`VALIDATION_ERROR`로 매핑) |
| `ERR_CONFIG_ACTION_NOT_SUPPORTED` | 호스트 브리지 | 연결된 호스트가 요청한 스코프 액션을 지원하지 않음(`refresh-server` 호출 시 `configBridge.refresh`로 자동 폴백) |
| `ERR_OAUTH_UNSUPPORTED` | OAuth | Extenra 호스트가 스코프 액션(`invokeAction`, `v3.3.12` 미만)을 지원하지 않거나 오프라인 초안 모드임 |
| `ERR_OAUTH_INVALID_URL` | OAuth | 반환된 인증 URL이 엄격한 정규화 HTTPS 검증을 통과하지 못함 |
| `ERR_OAUTH_START_FAILED` | OAuth | 호스트가 대상 서버의 OAuth 인증 시작에 실패함 |
| `ERR_OAUTH_COMPLETE_FAILED` | OAuth | 호스트가 제출된 코드로 OAuth 인증 완료 처리에 실패함 |
| `ERR_OAUTH_DISCONNECT_FAILED` | OAuth | 호스트가 대상 서버의 OAuth 로그아웃/세션 해제에 실패함 |
| `ERR_MISSING_ADDON_CONTEXT_V3` | 런타임 | 유효한 `AddonContextV3` 객체 없이 애드온이 초기화됨 |
| `ERR_UNSUPPORTED_ADDON_API_VERSION:<v>` | 런타임 | 호스트가 지원하지 않는 `apiVersion`을 전달함(기대값 `3`) |
| `ERR_UNSUPPORTED_NODE_VERSION` | 런타임 / CLI | 로컬 Node.js 빌드·테스트 스크립트 또는 단독 서버가 Node.js `24.0.0` 미만에서 실행됨 |

## Extenra `configBridge` 스코프 액션 (`antigravity:mcp-config`)

Extenra `v6.1.0+`에서 `ctx.configBridge.invokeAction('antigravity:mcp-config', action, payload)`로 호출하는 액션입니다:

| 액션 | 페이로드 | 용도 |
| --- | --- | --- |
| `get-states` | `{}` | 비밀값이 마스킹된 서버별 실시간 런타임·인증 상태 조회 |
| `start-oauth` | `{ serverName }` | OAuth 인증 시작 및 검증된 정규화 HTTPS `authUrl`과 리다이렉트/코드 입력 메타데이터 반환 |
| `complete-oauth` | `{ serverName, authorizationCode }` | 붙여넣은 인증 코드를 제출해 OAuth 로그인 완료 |
| `disconnect-oauth` | `{ serverName }` | 대상 서버의 OAuth 로그아웃 및 인증 세션 해제 |
| `refresh-server` | `{ serverName }` | 단일 MCP 서버의 도구·스키마·인증 메타데이터를 비-얕은(full) 방식으로 재조회 (Extenra `v3.10.0+`; 구버전 호스트는 `configBridge.refresh`로 자동 폴백) |

## 단독 루프백 HTTP 참조 어댑터 (`src/adapters/sidecar/http-app.mjs`)

주 Extenra `AddonManifest.v4` 플러그인과 별도로, 로컬 검증용 무의존성 Node 루프백 참조 서버(`127.0.0.1:0`)를 유지합니다.

- **메서드 및 인증 정책**: 모든 `/api/*` 경로는 `POST`만 허용하며(`GET`은 `405`), 세션별 무작위 베어러 토큰(상수 시간 비교, 실패 시 `401`), 루프백 `Host`/`Origin`/`Sec-Fetch-Site` 검증(`403`), 1 MiB 본문 크기 제한(`413`)을 적용합니다.
- **응답 헤더**: `Content-Security-Policy`(`frame-ancestors 'none'` 포함), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`를 강제합니다.

| 경로 | 메서드 | 요청 본문 필드 | 용도 |
| --- | :---: | --- | --- |
| `/api/snapshot` | `POST` | `{ workspaceUris?, includeRawText? }` | 마스킹된 전역 서버, 플러그인 목록, 레거시 미리보기, 런타임 상태 및 `sha256` 반환 |
| `/api/preview-paste` | `POST` | `{ rawInput }` | 저장 없이 스마트 붙여넣기 입력을 선언형 미리보기로 파싱 |
| `/api/upsert` | `POST` | `{ name, spec, expectedSha256, confirmStdio?, originalName? }` | CAS 및 Stdio 게이트를 적용해 전역 MCP 서버 생성·수정 |
| `/api/toggle-disabled` | `POST` | `{ name, disabled, expectedSha256 }` | 전역 MCP 서버 활성/비활성 전환 |
| `/api/delete` | `POST` | `{ name, expectedSha256 }` | 전역 MCP 서버 삭제 |
| `/api/clone-plugin` | `POST` | `{ pluginId?, pluginDir?, serverName, targetName?, workspaceUris?, expectedSha256, confirmStdio? }` | 비밀값을 보존하며 읽기 전용 플러그인 서버를 전역 설정으로 복제 |
| `/api/import-legacy` | `POST` | `{ serverName, targetName?, expectedSha256, confirmStdio? }` | 읽기 전용 레거시 설정에서 항목 가져오기 |
| `/api/save-raw` | `POST` | `{ rawText, expectedSha256, confirmStdio? }` | CAS 및 Stdio 확인 미리보기를 적용해 원본 JSON 검증·저장 |
| `/api/restore-backup` | `POST` | `{ expectedSha256 }` | CAS를 적용해 직전 정상 백업 복원 |
