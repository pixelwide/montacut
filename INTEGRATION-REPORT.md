# 몬타컷 완료 모듈 통합 배치 AT 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-at` (맥2 독립)
- 기준 배치: AS 통합 (`cb/integrate-20261219-as`, HEAD `cc09b8a`, 통합 커밋 `56b20b0`, 테스트 580/580)
- 통합 브랜치: `cb/integrate-20261219-at`
- 통합 커밋(모듈·테스트·인덱스·문서): `831b5525895b32223e4238f3920df7e4f4880391`
- 본체 main 수정·병합·push 없음 (AS 로컬 저장소 클론 기반 독립 작업, push 없음)
- 신규 모듈 소스·보존 문서는 `~/cb-work/` 원본과 바이트 동일. 테스트는 저장소 구조에 맞춘 경로 2건과 교차 검사 1건만 조정했다.
- 개인 계정명·호스트명·개인 절대 경로 없음(테스트 픽스처의 일반 예시 경로 `/Users/me`는 기존 통합 테스트 관례와 동일).

## 1. 통합 모듈 목록 (신규 3개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 위치 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-design-icon-toolbar-ui-prep | 아이콘 중심 상단 툴바·좌측 메뉴 위계(주요 7동작/보조 더보기, 짧은 라벨·aria·툴팁, 아이콘 26종 규격, 레거시 메뉴 매핑, AI/API 레시피, 맥 플랫폼 경계) | `src/modules/icon-toolbar/` (8파일) | 10/10 | 로그 `EXIT:0`(08:16), 재실행 통과 | 신규 채택 | 대상 |
| monta-design-panel-density-ui-prep | 속성·설정 패널 밀도·텍스트 과다 정리(간격/라벨폭/행높이/정렬 토큰, 핵심·고급 섹션, 툴팁·도움말 분리, 접기 상태 저장·복원, 맥 플랫폼 경계) | `src/modules/panel-density/` (6파일) | 12/12 | 로그 `EXIT:0`(08:21), 재실행 통과 | 신규 채택 | 대상 |
| monta-empty-project-import-cta-ui-prep | 빈 프로젝트 첫 화면 가져오기 CTA(드롭존·파일 선택 `⌘O`, 중첩 드래그 강조, 드롭 대상 판정·재생 오인 방지, 지원 형식 분류·중복 제거, 타임라인 전환 상태·직렬화, 맥 플랫폼 경계) | `src/modules/empty-project-import-cta/` (6파일) | 28/28 | 로그 `EXIT:0`(08:27), 재실행 통과 | 신규 채택 | 대상 |

- 원본 `INTEGRATION.md` 3개를 `docs/modules/icon-toolbar.md`, `docs/modules/panel-density.md`, `docs/modules/empty-project-import-cta.md`에 보존했다(원본과 바이트 동일).
- 원본 소스 디렉토리 3개(총 20파일)는 원본과 바이트 동일하다.
- 원본 로그 3개 전원 `EXIT:0`, 맥2에서 개별 `node --test` 재실행 전원 통과.

## 2. 지시서 명시 대상 및 실행 시점 신규 모듈 처리

- 지시서에 명시된 5개 모듈(자막 스타일 일괄 적용, 오디오 페이드 곡선, 자동백업 복구 지점, 클립 볼륨 키프레임, AI 레시피 패치 부분 적용)은 이미 AS 통합 커밋 `56b20b0`에 포함되어 있으므로 중복 통합하지 않았다.
  - `monta-subtitle-style-batch-ui-prep` — AS 통합 완료
  - `monta-audio-fade-curve-ui-prep` — AS 통합 완료
  - `monta-autobackup-restore-point-ui-prep` — AS 통합 완료
  - `monta-clip-volume-keyframe-ui-prep` — AS 통합 완료
  - `monta-ai-recipe-patch-apply-ui-prep` — AS 통합 완료
- 지시서에 명시된 나머지 3개 모듈을 신규 통합했다.
  - 아이콘 중심 툴바·메뉴 위계 → `monta-design-icon-toolbar-ui-prep`
  - 패널 밀도·텍스트 과다 정리 → `monta-design-panel-density-ui-prep`
  - 빈 프로젝트 가져오기 CTA → `monta-empty-project-import-cta-ui-prep`
- 실행 시점(2026-12-19 08:27 KST)까지 AS 이후 완료 확인된 추가 신규 모듈은 위 3개가 전부다. `~/cb-work/logs/`에서 AS 보고(07:44) 이후 생성된 모듈 완료 로그 3개가 이에 해당하며, AS `src/modules/`의 기존 60개 모듈과 파일명·기능이 겹치지 않는다.

## 3. 통합 구조

- `src/modules/` — 기존 AS 60개 단일 `.mjs` 모듈 + AT 신규 3개 디렉토리 모듈(내부 20파일)
- `src/index.mjs` — 기존 60개 + AT 신규 3개 네임스페이스 export (총 63개)
- `tests/` — 기존 모듈 테스트 60개 + AT 신규 3개 + index 스모크 테스트 1개 (총 64파일)
- `docs/modules/` — 기존 60개 + AT 신규 3개 (총 63개)
- `package.json` — `name: monta-integrate-batch-at`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 테스트 조정

- 파일명: 신규 디렉토리 `icon-toolbar`, `panel-density`, `empty-project-import-cta` 및 테스트 파일명 모두 기존 AS 모듈·테스트·문서와 충돌 없음.
- export 이름 충돌: 신규 3개는 모듈별 네임스페이스로 분리해 기존 60개와 충돌하지 않는다.
  - `iconToolbar` — `monta-design-icon-toolbar-ui-prep` (`src/modules/icon-toolbar/index.js`)
  - `panelDensity` — `monta-design-panel-density-ui-prep` (`src/modules/panel-density/index.js`)
  - `emptyProjectImportCta` — `monta-empty-project-import-cta-ui-prep` (`src/modules/empty-project-import-cta/index.mjs`)
- `tests/index.test.mjs`에서 네임스페이스 구성(63개)과 신규 3개 API 호출을 검증한다.
- 신규 테스트 조정 내역:
  - `tests/icon-toolbar.test.js`: 보존 문서 경로를 `docs/modules/icon-toolbar.md`로 변경, 개인 경로 검사 마커를 `['', 'Users', ''].join('/')`로 바꿔 같은 `tests/` 디렉토리의 `panel-density` 교차 검사에서 오탐하지 않게 함.
  - `tests/panel-density.test.js`: 보존 문서 경로를 `docs/modules/panel-density.md`로 변경.
  - `tests/empty-project-import-cta.test.mjs`: 원본 그대로(상대 import 경로가 통합 저장소와 동일).
- 기존 AS 60개 모듈·테스트·문서는 변경하지 않았다.

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 개별 모듈 실행 후 전체 실행

- 총 테스트: 633
- 통과: 633
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-at-test.log`
- 내역: AS 누적 580 + AT 신규 모듈 50 (10+12+28) + index 스모크 신규 3 = 633
- 모듈 단위 실행 결과(신규 3개):
  - `tests/icon-toolbar.test.js`: 10 tests / 10 pass / 0 fail, EXIT:0
  - `tests/panel-density.test.js`: 12 tests / 12 pass / 0 fail, EXIT:0
  - `tests/empty-project-import-cta.test.mjs`: 28 tests / 28 pass / 0 fail, EXIT:0
  - `tests/index.test.mjs`: 64 tests / 64 pass / 0 fail, EXIT:0

## 6. 제외 사유

- 미완료로 제외한 대상 없음.
- 지시서 명시 8개 중 AS에 이미 통합된 5개는 중복 통합하지 않았다(제외 사유: A~AS 기통합).
- 실행 시점까지 완료된 신규 모듈 3개를 모두 통합했다.
- `monta-review-batch-as`는 검수 보고서 산출물(모듈 아님)이므로 통합 대상에서 제외했다.
- 기존 A~AS 통합분(AS 기준 60개)은 중복 통합하지 않았다.
- 신규 3개는 원본 로그 전원 `EXIT:0`이며 failed 표시 단위 없음. 모두 맥2 재실행 전원 통과 증거를 확보했다.

## 7. 플랫폼 원칙 확인 (맥 기준)

- 신규 3개 모두 DOM·Node FS·OS 분기 의존 없는 순수 ESM.
- `icon-toolbar/platform.js`: 단축키 표기(`⌘`), 가속키, 네이티브 메뉴 role을 한곳에 모으고 `darwin` 기본·`MAC_ONLY_FEATURES` 목록화, `win32`/`linux`는 미검증 예외 스텁.
- `panel-density/platform.js`: 경로 구분자·단축키 표기·툴팁 지연·오버레이 스크롤바를 한곳에 모으고 `darwin` 기본·`MAC_ONLY_FEATURES` 목록화, 다른 플랫폼은 미검증 예외.
- `empty-project-import-cta/platform.mjs`: 경로 NFC 정규화·대소문자 무시·`⌘O` 표기·파일 선택 라벨을 `PLATFORM_RULES.darwin` 한곳에 모으고 `MAC_ONLY_FEATURES` 목록화, 다른 플랫폼은 미검증 예외.
- Windows·Linux 빌드·테스트는 수행하지 않았다.

## 8. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**: 아래 3개 모듈의 소스·테스트·보존 문서, `src/index.mjs` AT 3개 export, `tests/index.test.mjs` AT 네임스페이스·스모크 3건, `INTEGRATION-REPORT.md` 수치 주장.
  - `monta-design-icon-toolbar-ui-prep` (`src/modules/icon-toolbar/`, `docs/modules/icon-toolbar.md`) — 대상 (신규)
  - `monta-design-panel-density-ui-prep` (`src/modules/panel-density/`, `docs/modules/panel-density.md`) — 대상 (신규)
  - `monta-empty-project-import-cta-ui-prep` (`src/modules/empty-project-import-cta/`, `docs/modules/empty-project-import-cta.md`) — 대상 (신규)
- **본 보고서(`INTEGRATION-REPORT.md`)**: GLM 사후 검수 대상.
