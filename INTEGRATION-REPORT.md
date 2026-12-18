# 몬타컷 완료 모듈 통합 배치 AS 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-as` (맥2 독립)
- 기준 배치: AR 통합 (`cb/integrate-20261219-ar`, HEAD `d2de15c`, 통합 커밋 `d956589`, 테스트 483/483)
- 통합 브랜치: `cb/integrate-20261219-as`
- 통합 커밋(모듈·테스트·인덱스·문서): `56b20b09382aee78cba9064777443ae8c04103e6`
- 본체 main 수정·병합·push 없음 (로컬 독립 저장소, remote 없음)
- 모든 모듈·테스트·보존 문서는 `~/cb-work/` 원본에서 복사, 테스트 import만 `../src/modules/<모듈>.mjs`로 조정
- 개인 절대 경로 치환 대상 없음(신규 10개 모듈·테스트·문서에 개인 계정명·호스트명·개인 `/Users/...` 경로 없음)

## 1. 통합 모듈 목록 (신규 10개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-timeline-split-at-playhead-batch-ui-prep | 재생헤드 분할 일괄 적용(선택/전체 모드·잠금/범위/경계/최소길이 판정·오프셋 보존·되돌리기·직렬화·명령/레시피) | monta-timeline-split-at-playhead-batch-ui-prep.mjs | 7/7 | 로그 `EXIT:0`(06:46), 재실행 통과 | 신규 채택 | 대상 |
| monta-export-disk-space-preflight-ui-prep | 내보내기 디스크 여유 사전점검(크기 추정·임시공간·안전여유·proceed/warn/block·권고·직렬화·레시피) | monta-export-disk-space-preflight-ui-prep.mjs | 10/10 | 로그 `EXIT:0`(06:47), 재실행 통과 | 신규 채택 | 대상 |
| monta-clip-volume-keyframe-ui-prep | 클립 볼륨 키프레임(정렬/중복·dB 클램프·보간·리사이즈·직렬화·선언형 연산) | monta-clip-volume-keyframe-ui-prep.mjs | 8/8 | 로그 `EXIT:0`(07:38), 재실행 통과 | 신규 채택 | 대상 |
| monta-ai-recipe-patch-apply-ui-prep | AI 레시피 패치 부분 적용(충돌 판정·항목 선택·move/trim 의존 원자성·diff·직렬화) | monta-ai-recipe-patch-apply-ui-prep.mjs | 8/8 | 로그 `EXIT:0`(07:43), 재실행 통과 | 신규 채택 | 대상 |
| monta-media-pool-smart-collection-ui-prep | 미디어 풀 스마트 컬렉션(규칙/조건 검증·누락 메타 판정·and/or·컬렉션 평가·직렬화·레시피) | monta-media-pool-smart-collection-ui-prep.mjs | 9/9 | 로그 `EXIT:0`(07:06), 재실행 통과 | 신규 채택 | 대상 |
| monta-project-template-save-apply-ui-prep | 프로젝트 템플릿 저장·적용(허용 목록 추출·정규화·병합 적용·중복 이름·직렬화·연산) | monta-project-template-save-apply-ui-prep.mjs | 8/8 | 로그 `EXIT:0`(07:16), 재실행 통과 | 신규 채택 | 대상 |
| monta-autobackup-restore-point-ui-prep | 자동백업 복구 지점(추가/상한 정리·고정 보존·중복 시각 병합·검색·복구 전 자동 보존 판정·직렬화) | monta-autobackup-restore-point-ui-prep.mjs | 8/8 | 로그 `EXIT:0`(07:35), 재실행 통과 | 신규 채택 | 대상 |
| monta-audio-fade-curve-ui-prep | 오디오 페이드 길이·곡선(클램프/비례 축소·곡선 게인·샘플링·직렬화·레시피) | monta-audio-fade-curve-ui-prep.mjs | 9/9 | 로그 `EXIT:0`(07:32), 재실행 통과 | 신규 채택 | 대상 |
| monta-subtitle-style-batch-ui-prep | 자막 스타일 일괄 적용(스타일 검증·범위·개별 덮어쓰기 유지/초기화·차이 목록·직렬화) | monta-subtitle-style-batch-ui-prep.mjs | 11/11 | 로그 `EXIT:0`(07:28), 재실행 통과 | 신규 채택 | 대상 |
| monta-project-save-conflict-ui-prep | 프로젝트 저장 충돌(기준/디스크 비교·충돌 분류·선택지/권고·동작 계획·사본 경로·직렬화) | monta-project-save-conflict-ui-prep.mjs | 9/9 | 로그 `EXIT:0`(06:42), 재실행 통과 | 신규 채택 | 대상 |

- 원본 `INTEGRATION.md` 10개를 `docs/modules/*.md`에 보존했다(원본과 바이트 동일).
- 모듈 소스 10개는 원본과 바이트 동일, 테스트는 import 경로 1줄만 변경했다.
- 원본 로그 10개 전원 `EXIT:0`, 맥2에서 개별 `node --test` 재실행 전원 통과.

## 2. 지시서 명시 대상 및 실행 시점 신규 모듈 처리

- 타임라인 재생헤드 분할 일괄 적용 → 신규 통합(`monta-timeline-split-at-playhead-batch-ui-prep`).
- 내보내기 디스크 여유 사전점검 → 신규 통합(`monta-export-disk-space-preflight-ui-prep`).
- 클립 볼륨 키프레임 → 신규 통합(`monta-clip-volume-keyframe-ui-prep`).
- AI 레시피 패치 부분 적용 → 신규 통합(`monta-ai-recipe-patch-apply-ui-prep`).
- 미디어 풀 스마트 컬렉션 → 신규 통합(`monta-media-pool-smart-collection-ui-prep`).
- 프로젝트 템플릿 저장·적용 → 신규 통합(`monta-project-template-save-apply-ui-prep`).
- 실행 시점(2026-12-19 07:43 KST)까지 AR 이후 완료 확인된 신규 모듈 4개를 추가 통합했다:
  - `monta-project-save-conflict-ui-prep` (06:42 `EXIT:0`)
  - `monta-subtitle-style-batch-ui-prep` (07:28 `EXIT:0`)
  - `monta-audio-fade-curve-ui-prep` (07:32 `EXIT:0`)
  - `monta-autobackup-restore-point-ui-prep` (07:35 `EXIT:0`)
- `~/cb-work/logs/`에서 2026-12-19 AR 보고(06:36) 이후 생성된 모듈 완료 로그는 위 10개가 전부이며, AR `src/modules/` 50개와 파일명·기능이 겹치지 않는다.

## 3. 통합 구조

- `src/modules/` — 기존 AR 50개 + AS 신규 10개 (총 60개)
- `src/index.mjs` — 모듈별 네임스페이스 export 60개
- `tests/*.test.mjs` — 모듈 테스트 60개 + index 스모크 테스트 1개 (총 61파일)
- `docs/modules/*.md` — 기존 50개 + AS 신규 10개 (총 60개)
- `package.json` — `name: monta-integrate-batch-as`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 해결

- 파일명: 신규 10개 모듈·테스트·문서 파일명 모두 기존 50개 및 상호 충돌 없음.
- export 이름 충돌: 공통 함수명(`normalize*`, `apply*`, `serialize*`, `runOperation` 등)이 기존 모듈과 겹치므로 `src/index.mjs`에서 모듈별 네임스페이스로 분리:
  - `timelineSplitAtPlayheadBatch` — `monta-timeline-split-at-playhead-batch-ui-prep.mjs`
  - `exportDiskSpacePreflight` — `monta-export-disk-space-preflight-ui-prep.mjs`
  - `clipVolumeKeyframe` — `monta-clip-volume-keyframe-ui-prep.mjs`
  - `aiRecipePatchApply` — `monta-ai-recipe-patch-apply-ui-prep.mjs`
  - `mediaPoolSmartCollection` — `monta-media-pool-smart-collection-ui-prep.mjs`
  - `projectTemplateSaveApply` — `monta-project-template-save-apply-ui-prep.mjs`
  - `autobackupRestorePoint` — `monta-autobackup-restore-point-ui-prep.mjs`
  - `audioFadeCurve` — `monta-audio-fade-curve-ui-prep.mjs`
  - `subtitleStyleBatch` — `monta-subtitle-style-batch-ui-prep.mjs`
  - `projectSaveConflict` — `monta-project-save-conflict-ui-prep.mjs`
- `tests/index.test.mjs`에서 네임스페이스 구성(60개)과 신규 10개 API 호출을 검증한다.

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 개별 모듈 실행 후 전체 실행

- 총 테스트: 580
- 통과: 580
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-as-test.log`
- 내역: AR 누적 483 + AS 신규 모듈 87 (7+10+8+8+9+8+8+9+11+9) + index 스모크 신규 10 = 580
- 모듈 단위 실행 결과(신규 10개):
  - `monta-timeline-split-at-playhead-batch-ui-prep`: 7 tests / 7 pass / 0 fail, EXIT:0
  - `monta-export-disk-space-preflight-ui-prep`: 10 tests / 10 pass / 0 fail, EXIT:0
  - `monta-clip-volume-keyframe-ui-prep`: 8 tests / 8 pass / 0 fail, EXIT:0
  - `monta-ai-recipe-patch-apply-ui-prep`: 8 tests / 8 pass / 0 fail, EXIT:0
  - `monta-media-pool-smart-collection-ui-prep`: 9 tests / 9 pass / 0 fail, EXIT:0
  - `monta-project-template-save-apply-ui-prep`: 8 tests / 8 pass / 0 fail, EXIT:0
  - `monta-autobackup-restore-point-ui-prep`: 8 tests / 8 pass / 0 fail, EXIT:0
  - `monta-audio-fade-curve-ui-prep`: 9 tests / 9 pass / 0 fail, EXIT:0
  - `monta-subtitle-style-batch-ui-prep`: 11 tests / 11 pass / 0 fail, EXIT:0
  - `monta-project-save-conflict-ui-prep`: 9 tests / 9 pass / 0 fail, EXIT:0
  - `tests/index.test.mjs`: 61 tests / 61 pass / 0 fail, EXIT:0

## 6. 제외 사유

- 미완료로 제외한 대상 없음.
- 지시서 명시 6개는 모두 신규 통합했다.
- 실행 시점까지 AR 이후 완료 확인된 신규 모듈 4개도 모두 통합했다.
- 기존 A~AR 통합분(AR 기준 50개)은 중복 통합하지 않았다.
- failed 표시가 있던 단위도 맥2 로그 `EXIT:0` 및 테스트 통과 증거가 있어 완료로 취급했다. 신규 10개 전원이 원본 로그 `EXIT:0`과 재실행 전원 통과를 충족한다.
- 유사 기능의 기존 통합 모듈(`monta-save-conflict-recovery-ui-prep`, `monta-audio-fade-curve-handle-ui-prep`, `monta-audio-fade-curve-shape-ui-prep` 등)과는 별개 모듈이므로 신규 채택했다.

## 7. 플랫폼 원칙 확인 (맥 기준)

- 신규 10개 모두 DOM·Node FS·OS 분기 의존 없는 순수 ESM.
- `monta-project-template-save-apply-ui-prep.mjs`, `monta-project-save-conflict-ui-prep.mjs`, `monta-autobackup-restore-point-ui-prep.mjs`: 플랫폼 의존 규칙(경로·셸 인용·사본 경로)을 `PLATFORMS` 한곳에 모으고 `darwin` 기본·`MAC_ONLY` 목록화, `linux`/`win32`는 미검증 스텁.
- `monta-export-disk-space-preflight-ui-prep.mjs`: 바이트 계산만 수행하고 실제 디스크 조회·경로·인코더는 호스트 어댑터 경계로 위임.
- `monta-timeline-split-at-playhead-batch-ui-prep.mjs`, `monta-clip-volume-keyframe-ui-prep.mjs`, `monta-ai-recipe-patch-apply-ui-prep.mjs`, `monta-media-pool-smart-collection-ui-prep.mjs`, `monta-audio-fade-curve-ui-prep.mjs`, `monta-subtitle-style-batch-ui-prep.mjs`: 플랫폼 의존 코드 없음, 단축키·경로·인코더는 문서상 호스트 어댑터 경계로 위임.
- Windows·Linux 빌드·테스트는 수행하지 않음.

## 8. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**: 아래 10개 모듈의 소스·테스트·보존 문서, `src/index.mjs` AS 10개 export, `tests/index.test.mjs` AS 네임스페이스·스모크 10건, `INTEGRATION-REPORT.md` 수치 주장.
  - `monta-timeline-split-at-playhead-batch-ui-prep` — 대상 (신규)
  - `monta-export-disk-space-preflight-ui-prep` — 대상 (신규)
  - `monta-clip-volume-keyframe-ui-prep` — 대상 (신규)
  - `monta-ai-recipe-patch-apply-ui-prep` — 대상 (신규)
  - `monta-media-pool-smart-collection-ui-prep` — 대상 (신규)
  - `monta-project-template-save-apply-ui-prep` — 대상 (신규)
  - `monta-autobackup-restore-point-ui-prep` — 대상 (신규)
  - `monta-audio-fade-curve-ui-prep` — 대상 (신규)
  - `monta-subtitle-style-batch-ui-prep` — 대상 (신규)
  - `monta-project-save-conflict-ui-prep` — 대상 (신규)
- **본 보고서(`INTEGRATION-REPORT.md`)**: GLM 사후 검수 대상.
