# 몬타컷 완료 모듈 통합 배치 AQ 재시도 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-aq-retry` (맥2 독립)
- 기준 배치: AP (`cb/integrate-20261219-ap`, `9b552a1ddb26d05eca3df4950a9a66f36b64a572`)
- 통합 브랜치: `cb/integrate-20261219-aq`
- 직전 AQ 재사용: `~/cb-work/monta-integrate-batch-aq`의 `cb/integrate-20261219-aq` HEAD `460360f`(통합 커밋 `3ae642d`, 7개 모듈)를 그대로 복사해 재사용했다. 지시서에 적힌 실패 커밋 `37abb882`은 해당 작업 위치에 없었고, 확인 시점의 AQ 브랜치는 이미 7개 모듈 통합·412/412 통과·독립 검수 통과 상태였다.
- 재시도 추가 통합 커밋(모듈·테스트·인덱스·문서): `6cc4125687bdf2542e7f9f86b00840f23381f12e`
- 본체 main 수정·병합·push 없음 (로컬 독립 저장소, remote 없음)
- 모든 모듈·테스트는 `~/cb-work/` 원본에서 복사, 테스트 import만 `../src/modules/<모듈>.mjs`로 조정
- 개인 절대 경로 치환 대상 없음(신규 3개 모듈·테스트·문서에 `gudossi`·`MacStudio`·`cb-work` 없음)

## 1. 통합 모듈 목록 (총 10개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-playback-delete-clip-ui-prep | 재생 중 클립 삭제 시 플레이헤드 유지·이동·정지 처리 | monta-playback-delete-clip-ui-prep.mjs | 8/8 | 직전 AQ 재사용, 로그 `EXIT:0` | 재사용 | 대상 |
| monta-import-large-file-progress-ui-prep | 대용량 가져오기 진행률·취소 정리·부분 실패 정책 | monta-import-large-file-progress-ui-prep.mjs | 9/9 | 직전 AQ 재사용, 로그 `EXIT:0` | 재사용 | 대상 |
| monta-timeline-scroll-follow-playhead-ui-prep | 재생 중 타임라인 자동 스크롤(page/continuous/off) | monta-timeline-scroll-follow-playhead-ui-prep.mjs | 10/10 | 직전 AQ 재사용, 로그 `EXIT:0` | 재사용 | 대상 |
| monta-autosave-recovery-prompt-ui-prep | 비정상 종료 자동저장 복구 선택·백업 계획 | monta-autosave-recovery-prompt-ui-prep.mjs | 8/8 | 직전 AQ 재사용, 로그 `EXIT:0` | 재사용 | 대상 |
| monta-sound-align-overlap-track-ui-prep | 사운드 위치 정렬 겹침 시 새 트랙 배치 | monta-sound-align-overlap-track-ui-prep.mjs | 7/7 | 직전 AQ 재사용, 로그 `EXIT:0` | 재사용 | 대상 |
| monta-text-style-preset-apply-ui-prep | 텍스트 스타일 프리셋 일괄 적용·되돌리기 | monta-text-style-preset-apply-ui-prep.mjs | 9/9 | 직전 AQ 재사용, 로그 `EXIT:0` | 재사용 | 대상 |
| monta-render-frame-drop-report-ui-prep | 렌더 프레임 누락·중복·역전 리포트 | monta-render-frame-drop-report-ui-prep.mjs | 8/8 | 직전 AQ 재사용, 로그 `EXIT:0` | 재사용 | 대상 |
| monta-clip-speed-pitch-keep-ui-prep | 클립 속도 0.1~8·피치 유지/연동 설정·일괄 적용·undo·AI 레시피 | monta-clip-speed-pitch-keep-ui-prep.mjs | 10/10 | 로그 `EXIT:0`, 재실행 통과 | 신규 채택 | 대상 |
| monta-subtitle-import-offset-ui-prep | 자막 가져오기 오프셋 미리보기·클램프·겹침 경고·명령 직렬화 | monta-subtitle-import-offset-ui-prep.mjs | 8/8 | 로그 `EXIT:0`, 재실행 통과 | 신규 채택 | 대상 |
| monta-project-notes-panel-ui-prep | 프로젝트 메모 추가·수정·삭제·해결·검색·정렬·직렬화 | monta-project-notes-panel-ui-prep.mjs | 7/7 | 로그 `EXIT:0`, 재실행 통과 | 신규 채택 | 대상 |

- 지시서 명시 9개 전부를 통합 상태로 확보했다(기존 AQ 7개 중 명시 6개 + 재시도 신규 명시 3개).
- 직전 AQ에서 함께 통합된 `monta-render-frame-drop-report-ui-prep`도 중복 없이 유지했다.
- 원본 `INTEGRATION.md` 10개를 `docs/modules/*.md`에 보존했다(신규 3개는 원본과 바이트 동일).

## 2. 지시서 명시 대상 처리

- 재생 중 클립 삭제 플레이헤드 유지 → 재사용(`monta-playback-delete-clip-ui-prep`)
- 대용량 가져오기 진행률 → 재사용(`monta-import-large-file-progress-ui-prep`)
- 재생 중 타임라인 자동 스크롤 → 재사용(`monta-timeline-scroll-follow-playhead-ui-prep`)
- 비정상 종료 자동저장 복구 선택 → 재사용(`monta-autosave-recovery-prompt-ui-prep`)
- 사운드 위치 정렬 겹침 새 트랙 배치 → 재사용(`monta-sound-align-overlap-track-ui-prep`)
- 텍스트 스타일 프리셋 일괄 적용 → 재사용(`monta-text-style-preset-apply-ui-prep`)
- 클립 속도 피치 유지 → 신규 통합(`monta-clip-speed-pitch-keep-ui-prep`)
- 자막 오프셋 조정 → 신규 통합(`monta-subtitle-import-offset-ui-prep`)
- 프로젝트 메모 패널 → 신규 통합(`monta-project-notes-panel-ui-prep`)
- 신규 모듈 파일명은 A~AP 및 직전 AQ 모듈과 겹침 없음.

## 3. 통합 구조

- `src/modules/` — AP 35개 + AQ 10개 (총 45개)
- `src/index.mjs` — 모듈별 네임스페이스 export 45개
- `tests/*.test.mjs` — 모듈 테스트 45개 + index 스모크 테스트 1개 (총 46파일)
- `docs/modules/*.md` — AP 35개 + AQ 10개 (총 45개)
- `package.json` — `name: monta-integrate-batch-aq`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 해결

- 파일명: 신규 3개 모듈·테스트 파일명 모두 고유, 기존 42개 및 상호 충돌 없음.
- export 이름 충돌: 공통 함수명(`applyRecipe`, `createState`, `serialize*` 등)이 기존 모듈과 겹치므로 `src/index.mjs`에서 모듈별 네임스페이스로 분리:
  - `clipSpeedPitchKeep`, `subtitleImportOffset`, `projectNotesPanel`
- `tests/index.test.mjs`에서 네임스페이스 구성(45개)과 신규 3개 API 호출을 검증한다.
- 원본 대비 무결성: 신규 3개 모듈 소스·보존 문서는 원본과 diff 0, 테스트는 import 경로 1줄만 변경.

## 5. 플랫폼 원칙 확인 (맥 기준)

- 신규 3개 모두 DOM·Node FS·OS 분기 의존 없는 순수 ESM.
- `monta-clip-speed-pitch-keep-ui-prep.mjs`: 경로·인코더·단축키 의존 없음. UI 이벤트·숫자 포맷·키 매핑은 호스트 어댑터에 위임.
- `monta-subtitle-import-offset-ui-prep.mjs`: 경로·인코더·단축키 의존 없음. 시간 값은 ms 순수 계산.
- `monta-project-notes-panel-ui-prep.mjs`: 시간 표시 포맷을 `formatTimecode` 한 곳에 격리하고 타임라인 fps 변환은 외부 어댑터로 위임.
- 직전 AQ 7개 중 `autosave-recovery`의 경로 구분자 경계, `render-frame-drop-report`의 `PLATFORM = { target: 'darwin', platformDependent: false }` 표시도 유지.
- Windows·Linux 빌드·테스트는 수행하지 않음.

## 6. 전수 테스트 결과

실행: `node --test` (작업 위치 루트), 모듈 단위 분할 실행 후 전체 실행

- 총 테스트: 440
- 통과: 440
- 실패: 0
- cancelled/skipped/todo: 0
- 내역: AP 누적 346 + AQ 재사용 모듈 59 (8+9+10+8+7+9+8) + AQ 신규 모듈 25 (10+8+7) + index 스모크 10 (재사용 7 + 신규 3) = 440
- exit code: 0
- 전체 로그: `/tmp/batch-aq-retry-test.log`
- 모듈 단위 실행 결과(신규 3개):
  - `monta-clip-speed-pitch-keep-ui-prep`: 10 tests / 10 pass / 0 fail, EXIT:0
  - `monta-subtitle-import-offset-ui-prep`: 8 tests / 8 pass / 0 fail, EXIT:0
  - `monta-project-notes-panel-ui-prep`: 7 tests / 7 pass / 0 fail, EXIT:0
  - `tests/index.test.mjs`: 46 tests / 46 pass / 0 fail, EXIT:0

## 7. 제외 사유

- 미완료로 제외한 대상 없음.
- 지시서 명시 9개 전부 통합(재사용 6 + 신규 3).
- 직전 AQ 7개는 재사용해 중복 통합하지 않았다.
- A~AP 배치 기통합 모듈은 중복 통합하지 않았다.
- `monta-clip-replace-keep-trim-ui-prep`은 AP 시점에 이미 배치 AI 기통합으로 제외된 모듈이라 중복 제외했다.
- AP 통합(04:13) 이후 현재까지 완료 확인된 미통합 모듈은 재시도 신규 3개(05:46~05:49 완료 로그 `EXIT:0`)뿐이며, 추가 미통합 완료 모듈은 없었다.
- 개인 절대 경로 치환 대상 없음(기존 테스트의 `/Users/me/...`는 일반 예시 fixture).

## 8. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**: 아래 10개 모듈의 소스·테스트·보존 문서, `src/index.mjs` AQ 10개 export, `tests/index.test.mjs` AQ 네임스페이스·스모크, `INTEGRATION-REPORT.md` 수치 주장.
  - `monta-playback-delete-clip-ui-prep` — 대상
  - `monta-import-large-file-progress-ui-prep` — 대상
  - `monta-timeline-scroll-follow-playhead-ui-prep` — 대상
  - `monta-autosave-recovery-prompt-ui-prep` — 대상
  - `monta-sound-align-overlap-track-ui-prep` — 대상
  - `monta-text-style-preset-apply-ui-prep` — 대상
  - `monta-render-frame-drop-report-ui-prep` — 대상
  - `monta-clip-speed-pitch-keep-ui-prep` — 대상 (신규)
  - `monta-subtitle-import-offset-ui-prep` — 대상 (신규)
  - `monta-project-notes-panel-ui-prep` — 대상 (신규)
- **본 보고서(`INTEGRATION-REPORT.md`)**: GLM 사후 검수 대상.
