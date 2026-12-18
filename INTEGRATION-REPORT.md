# 몬타컷 완료 모듈 통합 배치 AR 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ar` (맥2 독립)
- 기준 배치: AQ 재시도 통합 (`cb/integrate-20261219-aq`, HEAD `296ffb5`, AQ 재시도 통합 커밋 `6cc4125`, 직전 AQ `460360f`)
- 통합 브랜치: `cb/integrate-20261219-ar`
- 통합 커밋(모듈·테스트·인덱스·문서): `d956589e540f33969f91cbefd69990742a0d26a8`
- 본체 main 수정·병합·push 없음 (로컬 독립 저장소, remote 없음)
- 모든 모듈·테스트는 `~/cb-work/` 원본에서 복사, 테스트 import만 `../src/modules/<모듈>.mjs`로 조정
- 개인 절대 경로 치환 대상 없음(신규 5개 모듈·테스트·문서에 개인 계정명·호스트명·`cb-work` 없음; 테스트 픽스처 `/Users//Me/...`는 일반 예시)

## 1. 통합 모듈 목록 (신규 5개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-render-fail-retry-ui-prep | 렌더 실패 지점 기록·재시도 구간·부분 결과 판정·재시도 상한·직렬화·레시피 | monta-render-fail-retry-ui-prep.mjs | 7/7 | 로그 `EXIT:0`(06:18), 재실행 통과 | 신규 채택 | 대상 |
| monta-sound-align-batch-undo-ui-prep | 사운드 위치 정렬 일괄 적용 취소·재실행·만료·직렬화 | monta-sound-align-batch-undo-ui-prep.mjs | 6/6 | 로그 `EXIT:0`(12-18 12:57), 재실행 통과 | 신규 채택 | 대상 |
| monta-sound-align-undo-ui-prep | 사운드 위치 정렬 클립별 적용·제외·전체/부분 되돌리기·재적용·겹침 경고 | monta-sound-align-undo-ui-prep.mjs | 9/9 | 로그 `EXIT:0`(06:25), 재실행 통과 | 신규 채택 | 대상 |
| monta-import-duplicate-ui-prep | 가져오기 중복 파일 감지(정규화 경로+크기+mtime)·skip/replace/keep-both·참조 유지 | monta-import-duplicate-ui-prep.mjs | 9/9 | 로그 `EXIT:0`(06:30), 재실행 통과 | 신규 채택 | 대상 |
| monta-sound-align-low-confidence-review-ui-prep | 사운드 정렬 저신뢰 검토 큐·수락/후보/원위치·일괄 수락·되돌리기·직렬화 | monta-sound-align-low-confidence-review-ui-prep.mjs | 7/7 | 로그 `EXIT:0`(06:32), 재실행 통과 | 신규 채택 | 대상 |

- 원본 `INTEGRATION.md` 5개를 `docs/modules/*.md`에 보존했다(원본과 바이트 동일).
- 모듈 소스 5개는 원본과 바이트 동일, 테스트는 import 경로 1줄만 변경했다.

## 2. 지시서 명시 대상 처리

- 클립 속도 피치 유지 → AQ 재시도 기통합분 재사용(`monta-clip-speed-pitch-keep-ui-prep`), 중복 통합 안 함.
- 자막 오프셋 조정 → AQ 재시도 기통합분 재사용(`monta-subtitle-import-offset-ui-prep`), 중복 통합 안 함.
- 프로젝트 메모 패널 → AQ 재시도 기통합분 재사용(`monta-project-notes-panel-ui-prep`), 중복 통합 안 함.
- 렌더 실패 구간 재시도 → 신규 통합(`monta-render-fail-retry-ui-prep`).
- 사운드 위치 정렬 일괄 되돌리기 → 신규 통합(`monta-sound-align-batch-undo-ui-prep`).
  - 누적 A~AQ 계보(AN→AQ)에는 없었고, 별도 배치 R 저장소에 접미사 없는 `monta-sound-align-batch-undo-ui.mjs`로만 존재했다. 지시서 명시 대상이므로 원본 파일명 `-ui-prep`로 채택해 파일명 충돌 없이 통합했다.
- 가져오기 중복 파일 감지 → 신규 통합(`monta-import-duplicate-ui-prep`).
- 실행 시점(2026-12-19 06:35 KST)까지 AQ 재시도 이후 완료 확인된 신규 모듈 4개(렌더 실패 재시도·사운드 정렬 되돌리기·가져오기 중복 감지·저신뢰 검토)를 모두 통합했다.

## 3. 통합 구조

- `src/modules/` — 기존 AQ 재시도 45개 + AR 신규 5개 (총 50개)
- `src/index.mjs` — 모듈별 네임스페이스 export 50개
- `tests/*.test.mjs` — 모듈 테스트 50개 + index 스모크 테스트 1개 (총 51파일)
- `docs/modules/*.md` — 기존 45개 + AR 신규 5개 (총 50개)
- `package.json` — `name: monta-integrate-batch-ar`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 해결

- 파일명: 신규 5개 모듈·테스트·문서 파일명 모두 기존 45개 및 상호 충돌 없음.
- export 이름 충돌: 공통 함수명(`recordFailure`, `undoBatch`, `serialize*`, `apply*` 등)이 기존 모듈과 겹치므로 `src/index.mjs`에서 모듈별 네임스페이스로 분리:
  - `renderFailRetry` — `monta-render-fail-retry-ui-prep.mjs`
  - `soundAlignBatchUndo` — `monta-sound-align-batch-undo-ui-prep.mjs`
  - `soundAlignUndo` — `monta-sound-align-undo-ui-prep.mjs`
  - `importDuplicate` — `monta-import-duplicate-ui-prep.mjs`
  - `soundAlignLowConfidenceReview` — `monta-sound-align-low-confidence-review-ui-prep.mjs`
- `tests/index.test.mjs`에서 네임스페이스 구성(50개)과 신규 5개 API 호출을 검증한다.

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 모듈 단위 분할 실행 후 전체 실행

- 총 테스트: 483
- 통과: 483
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-ar-test.log`
- 내역: AQ 재시도 누적 440 + AR 신규 모듈 38 (7+6+9+9+7) + index 스모크 5 (신규 5) = 483
- 모듈 단위 실행 결과(신규 5개):
  - `monta-render-fail-retry-ui-prep`: 7 tests / 7 pass / 0 fail, EXIT:0
  - `monta-sound-align-batch-undo-ui-prep`: 6 tests / 6 pass / 0 fail, EXIT:0
  - `monta-sound-align-undo-ui-prep`: 9 tests / 9 pass / 0 fail, EXIT:0
  - `monta-import-duplicate-ui-prep`: 9 tests / 9 pass / 0 fail, EXIT:0
  - `monta-sound-align-low-confidence-review-ui-prep`: 7 tests / 7 pass / 0 fail, EXIT:0
  - `tests/index.test.mjs`: 51 tests / 51 pass / 0 fail, EXIT:0

## 6. 제외 사유

- 미완료로 제외한 대상 없음.
- 지시서 명시 3개(클립 속도 피치 유지·자막 오프셋 조정·프로젝트 메모 패널)는 AQ 재시도에 이미 통합되어 재사용했고 중복 통합하지 않았다.
- `monta-sound-align-batch-undo-ui-prep`은 배치 R 독립 저장소에 접미사 없는 동일 내용 모듈이 있었으나 누적 A~AQ 계보에 없어 지시서 명시 대상으로 신규 통합했다.
- 배치 R의 나머지 2개(`monta-clip-speed-badge-ui-prep`, `monta-audio-volume-keyframe-ui-prep`) 등 A~AQ 배치 기통합·기처리 모듈은 중복 통합하지 않았다.
- 실행 시점까지 AQ 재시도 이후 완료 확인된 신규 모듈은 4개 전부 통합했으며, failed 표시 후 맥2 로그 `EXIT:0`·재실행 통과 증거로 완료 취급한 단위는 신규 5개 모두 해당한다(로그 전원 `EXIT:0`).

## 7. 플랫폼 원칙 확인 (맥 기준)

- 신규 5개 모두 DOM·Node FS·OS 분기 의존 없는 순수 ESM.
- `monta-import-duplicate-ui-prep.mjs`: 경로 정규화 규칙을 `PLATFORM_RULES` + `normalizePath(path, platform = 'darwin')` 한곳에 격리하고 `baseline: true`로 맥 기준 표시. 경로 인코딩·단축키는 호스트 어댑터 경계에 위임.
- `monta-sound-align-batch-undo-ui-prep.mjs` / `monta-sound-align-undo-ui-prep.mjs`: 현재 시각은 호스트 주입(`now`)을 받고 기본값만 `Date.now()` 사용(시각 소스는 모듈 밖 경계).
- `monta-render-fail-retry-ui-prep.mjs`: 경로·인코더·단축키는 `INTEGRATION.md`의 교체 어댑터 경계로 목록화, 모듈 자체는 플랫폼 무의존.
- `monta-sound-align-low-confidence-review-ui-prep.mjs`: 경로·인코더·단축키 의존 없음, 순수 계산.
- Windows·Linux 빌드·테스트는 수행하지 않음.

## 8. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**: 아래 5개 모듈의 소스·테스트·보존 문서, `src/index.mjs` AR 5개 export, `tests/index.test.mjs` AR 네임스페이스·스모크, `INTEGRATION-REPORT.md` 수치 주장.
  - `monta-render-fail-retry-ui-prep` — 대상 (신규)
  - `monta-sound-align-batch-undo-ui-prep` — 대상 (신규, 배치 R 접미사 없는 모듈과 내용 동일)
  - `monta-sound-align-undo-ui-prep` — 대상 (신규)
  - `monta-import-duplicate-ui-prep` — 대상 (신규)
  - `monta-sound-align-low-confidence-review-ui-prep` — 대상 (신규)
- **본 보고서(`INTEGRATION-REPORT.md`)**: GLM 사후 검수 대상.
