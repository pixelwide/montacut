# 몬타컷 완료 모듈 통합 배치 AW 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-aw` (맥2 독립)
- 기준 배치: AV 통합 (`cb/integrate-20261219-av`, HEAD `7e1bfda6c55449d9801d627b3e5222a45dd7159f`, 통합 `d927c85`, 테스트 825/825)
- 통합 브랜치: `cb/integrate-20261219-aw`
- 통합 커밋(모듈·테스트·인덱스·문서·`INTEGRATION.md`): `41af8fc1ce0145d495115b7113f0a8076e1b9c68`
- 본체 main 수정·병합·push 없음 (AV 로컬 저장소 클론 기반 독립 작업, push 없음)
- 신규 모듈 소스·보존 문서·테스트는 `~/cb-work/` 원본과 바이트 동일하다(테스트 2개는 import 경로 1행만 조정, §4 참조).
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 1. 통합 모듈 목록 (신규 3개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 위치 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-sound-align-ab-preview-ui-prep | 사운드 정렬 적용 전/후 토글 미리듣기 비교, 클립별 원래/정렬/이동량/유효 위치, 수락·거절(거절 시 원래 위치 복원), 확정 배치, 아이콘 중심 UI 모델, AI/API 명령·레시피, 직렬화 | `src/modules/monta-sound-align-ab-preview-ui-prep.mjs` | 12/12 | 로그 `EXIT:0`(09:43), 재실행 `EXIT:0` | 신규 채택 | 대상 |
| monta-recent-project-recovery-banner-ui-prep | 최근 프로젝트 목록(정렬·맥 기준 NFC/대소문자 무시 중복 제거·없는 파일 표시·최대 10개·다시 열기), 비정상 종료 자동복구 배너 판정·닫기·선택지 3개(복구/원본 열기/버리기), 아이콘 중심 뷰 모델, AI/API 레시피, 직렬화, 맥 기준 플랫폼 어댑터 | `src/modules/recent-project-recovery-banner/` (9파일, 배럴 `index.mjs`) | 31/31 | 로그 `EXIT:0`(09:49), 재실행 `EXIT:0` | 신규 채택 | 대상 |
| monta-integrate-pikdori-rename (`scripts/clip-rename`) | 픽돌이 타임라인 클립 이름 일괄 변경: 미리보기 계획(`planClipRenames`), 적용(`applyClipRenames`), 요약(`summarizePlan`), 파일시스템 안전 이름 정리(`sanitizeClipName`), 패턴 토큰·접두/접미·치환·정렬 번호·선택 클립·중복 방지 | `src/modules/clip-rename.mjs` | 12/12 | 원본 로그 `EXIT:143`(중단 표시)이나 산출물 완성, 맥2 재실행 12/12 `EXIT:0` | 신규 채택 | 대상 |

- 원본 `INTEGRATION.md` 3개를 `docs/modules/`에 보존했다(원본과 바이트 동일, 각 문서에 본체 연결 지점 포함).
- 루트 `INTEGRATION.md`에 3개 모듈의 본체 연결 지점을 요약했다.
- 원본 소스(단일 파일 2개 + 디렉토리 1개 9파일 = 11파일)와 테스트 3개는 원본과 바이트 동일하다(테스트 2개 import 경로 1행 제외).
- 원본 로그: sound-align-ab-preview `EXIT:0`(09:43), recent-project-recovery-banner `EXIT:0`(09:49). clip-rename은 `EXIT:143`(10:17)이지만 지시서의 "failed 표시됐으나 맥2 로그·테스트 통과 증거가 있는 단위는 완료로 취급" 규칙과 픽돌이 통합 지시서의 "Muse 독립 재실행 12/12 통과" 기록에 따라 완료로 취급하고, 맥2에서 직접 `node --test` 재실행 12/12 `EXIT:0`을 확인했다.

## 2. 지시서 명시 대상 및 실행 시점 신규 모듈 처리

- 지시서 명시 대상 4건 처리:
  1. 사운드 정렬 전후 미리듣기 비교 → `monta-sound-align-ab-preview-ui-prep` 신규 통합.
  2. 최근 프로젝트 열기/자동복구 배너 → `monta-recent-project-recovery-banner-ui-prep` 신규 통합.
  3. 타임라인 클립 드래그 이동 재등록 → `monta-timeline-clip-drag-move-ui-prep`은 배치 AV에 이미 통합됐고(로그 09:49 재검증), 원본 소스·문서·테스트가 AV 통합본과 동일(테스트는 import 경로 1행 차이)하므로 **중복 통합하지 않았다**. 기존 `src/modules/monta-timeline-clip-drag-move.mjs`, `timelineClipDragMove` 네임스페이스 유지.
  4. 픽돌이 클립 이름 일괄 변경 통합 → `monta-integrate-pikdori-rename/scripts/clip-rename`을 `clip-rename` 모듈로 신규 통합.
- 실행 시점(2026-12-19 10:18 KST)까지 AV(09:35) 이후 완료 확인된 신규 모듈은 위 3개가 전부다.
  - `~/cb-work/`에서 AV 이후 생성·갱신된 항목: 위 3개 모듈 + `monta-review-batch-av`(검수 보고서), `monta-integrate-batch-aw`(이 작업), `logs`, `prompts`.
- AV `src/modules/`의 기존 70개 엔트리와 디렉토리명·파일명·기능이 겹치지 않는다.

## 3. 통합 구조

- `src/modules/` — 기존 AV 70개 + AW 신규 3개(단일 `.mjs` 2개 + 디렉토리 1개 내부 9파일) = 73개
- `src/index.mjs` — 기존 70개 + AW 신규 3개 네임스페이스 export (총 73개, 중복 0)
- `tests/` — 기존 71개 + AW 신규 모듈 테스트 3개 + index 스모크 갱신 1개 (총 74파일)
- `docs/modules/` — 기존 70개 + AW 신규 3개 (총 73개)
- 루트 `INTEGRATION.md` — AW 3개 모듈 본체 연결 지점 요약(신규)
- `package.json` — `name: monta-integrate-batch-aw`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 테스트 조정

- 파일명: 신규 모듈 파일 `monta-sound-align-ab-preview-ui-prep.mjs`, `recent-project-recovery-banner/`, `clip-rename.mjs` 및 테스트 파일명 모두 기존 AV 모듈·테스트·문서와 충돌 없음.
- export 이름 충돌: 신규 3개는 모듈별 네임스페이스로 분리해 기존 70개와 충돌하지 않는다(네임스페이스 73개, 중복 0).
  - `soundAlignAbPreview` — `monta-sound-align-ab-preview-ui-prep`
  - `recentProjectRecoveryBanner` — `monta-recent-project-recovery-banner-ui-prep`
  - `clipRename` — `monta-integrate-pikdori-rename` (`scripts/clip-rename`)
  - 신규 3개 내부 공개 export 이름 중 기존 모듈과 겹침:
    - `soundAlignAbPreview` 26개 중 3개(`acceptClip`, `getClip`, `setPlayhead`)
    - `recentProjectRecoveryBanner` 37개 중 7개(`MAC_ONLY_FEATURES`, `MAX_RECENT_PROJECTS`, `PLATFORM_RULES`, `SUPPORTED_PLATFORMS`, `UnsupportedPlatformError`, `createPlatformAdapter`, `getPlatformAdapter`)
    - `clipRename` 5개 중 0개
    - 네임스페이스 분리로 top-level 충돌은 없다.
- 테스트 조정: `tests/`로 옮기면서 상대 import 경로가 필요했던 2개 테스트의 import 경로 1행만 조정했다.
  - `tests/monta-sound-align-ab-preview-ui-prep.test.mjs`: `'./monta-sound-align-ab-preview-ui-prep.mjs'` → `'../src/modules/monta-sound-align-ab-preview-ui-prep.mjs'`
  - `tests/clip-rename.test.mjs`: `'./clip-rename.mjs'` → `'../src/modules/clip-rename.mjs'`
  - `tests/recent-project-recovery-banner.test.mjs`는 조정 없이 통과(원본과 바이트 동일, `../src/modules/...` 경로 동일).
- `tests/index.test.mjs`에서 네임스페이스 구성(73개)과 신규 3개 API 호출을 검증한다.
- 기존 AV 70개 모듈·테스트·문서는 변경하지 않았다.

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 개별 모듈 실행 후 전체 실행

- 총 테스트: 883
- 통과: 883
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-aw-test.log`
- 내역: AV 누적 825 + AW 신규 모듈 55 (12+31+12) + index 스모크 신규 3 = 883
- 모듈 단위 실행 결과(신규 3개 + index):
  - `tests/monta-sound-align-ab-preview-ui-prep.test.mjs`: 12 tests / 12 pass / 0 fail, EXIT:0
  - `tests/recent-project-recovery-banner.test.mjs`: 31 tests / 31 pass / 0 fail, EXIT:0
  - `tests/clip-rename.test.mjs`: 12 tests / 12 pass / 0 fail, EXIT:0
  - `tests/index.test.mjs`: 74 tests / 74 pass / 0 fail, EXIT:0

## 6. 제외 사유

- 미완료로 제외한 신규 모듈 없음.
- `monta-timeline-clip-drag-move-ui-prep`(타임라인 클립 드래그 이동 재등록): 배치 AV에 이미 통합된 모듈과 원본이 동일해 중복 통합하지 않았다.
- `monta-review-batch-av`(검수 보고서), `monta-integrate-batch-av`(통합 저장소), `monta-integrate-pikdori-rename`의 래퍼 디렉토리 자체, `logs`, `prompts`는 모듈이 아니므로 제외.
- 기존 A~AV 70개 중복 통합 없음.

## 7. 플랫폼 원칙(맥 기준) 확인

- `monta-sound-align-ab-preview-ui-prep.mjs`: 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드 없음. 아이콘 매핑·오디오 시크·표시 포맷은 호스트 어댑터 경계로 문서화.
- `recent-project-recovery-banner/platform.mjs`: `PLATFORM_RULES.darwin`·`MAC_ONLY_FEATURES`에 맥 기준 경로 NFC·대소문자 무시 키·시각 표기·`⌘O`·Finder 보기를 모으고, 지원 플랫폼은 `darwin`뿐이며 타 플랫폼은 교체 가능한 어댑터 경계로만 둔다.
- `clip-rename.mjs`: 순수 함수, 플랫폼 의존 없음(한글 등 유니코드 유지).
- Windows·Linux 빌드·테스트는 수행하지 않았다(원칙 준수).

## 8. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**:
  - `monta-sound-align-ab-preview-ui-prep` — `src/modules/monta-sound-align-ab-preview-ui-prep.mjs`, `tests/monta-sound-align-ab-preview-ui-prep.test.mjs`, `docs/modules/monta-sound-align-ab-preview-ui-prep.md` (신규)
  - `monta-recent-project-recovery-banner-ui-prep` — `src/modules/recent-project-recovery-banner/` 9파일, `tests/recent-project-recovery-banner.test.mjs`, `docs/modules/monta-recent-project-recovery-banner-ui-prep.md` (신규)
  - `monta-integrate-pikdori-rename` (`scripts/clip-rename`) — `src/modules/clip-rename.mjs`, `tests/clip-rename.test.mjs`, `docs/modules/clip-rename.md` (신규)
  - `src/index.mjs` AW 3개 export, `tests/index.test.mjs` AW 네임스페이스·스모크 3건
  - 루트 `INTEGRATION.md` 본체 연결 지점, `INTEGRATION-REPORT.md` 수치·제외 사유·플랫폼 주장
- AV 기통합 70개 모듈은 AV 검수(`REVIEW-REPORT.md`)에서 확인된 기통합분이며 이번 AW 변경분은 없다.
