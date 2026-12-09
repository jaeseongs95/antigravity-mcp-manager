# 문서 목차

[English](guide.md) | **한국어** · [README](../README.ko.md)

Antigravity MCP Manager의 기술 문서를 Diátaxis 4분면 기준에 따라 목적별로 정리한 허브입니다.

## 튜토리얼 (따라 하며 배우기)

- [시작하기](tutorials/getting-started.ko.md) — 설치, 신뢰 승인, 첫 MCP 서버 추가 및 실시간 동기화 확인까지 단계별 실습.

## 실전 가이드 (특정 과업 해결)

- [설치 및 업그레이드 가이드](guides/installation.ko.md) — Desktop·Remote Web 설치, Host Bridge 페어링 및 버전 업그레이드 절차.
- [OAuth 및 실시간 동기화 가이드](guides/oauth-and-sync.ko.md) — OAuth MCP 서버 인증/로그아웃 및 저장 직후 호스트 목록 갱신 활용법.
- [운영 및 복구 가이드](guides/operations.ko.md) — 백업 복원, CAS 충돌 해결, 손상된 JSON 복구, 플러그인 복제, 레거시 가져오기 및 문제 해결.

## 레퍼런스 (정확한 기술 명세)

- [설정 레퍼런스](reference/configuration.ko.md) — 매니페스트 권한, `configBridge` 스코프, UI 표면 및 명령, 전송 스키마, 환경 변수 안전 규칙, 빌드 CLI 옵션.
- [오류 코드 및 API 레퍼런스](reference/errors-and-api.ko.md) — 코어·호스트 브리지 오류 코드, 스코프 액션 계약 및 단독 루프백 HTTP 엔드포인트.

## 개념 및 아키텍처 (설계 배경 이해)

- [아키텍처 및 신뢰 경계](architecture/overview.ko.md) — 클린/헥사고널 계층 구조, 3-Tier API-First UI, 보안 경계 및 설계 트레이드오프.
- [아키텍처 결정 기록(ADR)](architecture/decisions/README.ko.md) — 주요 설계 결정 이력.

## 기타 프로젝트 문서

- [보안 정책](../SECURITY.ko.md) — 지원 버전 및 비공개 취약점 제보 절차.
- [변경 이력](../CHANGELOG.ko.md) — Keep a Changelog 기준 릴리즈 이력.
- [테스트 케이스 명세](TEST_CASES.md) — 기여자용 자동화 검증 목록(영문).
