# 몬타컷 완료 모듈 통합 배치 AQ 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-aq` (맥2 독립)
- 기준 배치: AP (`cb/integrate-20261219-ap`, `9b552a1ddb26d05eca3df4950a9a66f36b64a572`)
- 통합 브랜치: `cb/integrate-20261219-aq`
- 통합 커밋(모듈·테스트·인덱스·문서): `3ae642d40d1bf64df0264c6927afe504590f6a9f`
- 본체 main 수정·병합·push 없음 (로컬 독립 저장소)
- 모든 모듈·테스트: `~/cb-work/` 원본에서 복사, 테스트 import만 `../src/modules/<모듈>.mjs`로 조정
- 개인 절대 경로 치환 대상 없음(신규 통합 파일에서 `gudossi`·`MacStudio`·`cb-work` 없음)

## 1. 통합 모듈 목록 (7개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-playback-delete-clip-ui-prep | 재생 중 클립 삭제 시 플레이헤드 유지·이동·정지 처리 | monta-playback-delete-clip-ui-prep.mjs | 8/8 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-import-large-file-progress-ui-prep | 대용량 가져오기 진행률·취소 정리·부분 실패 정책 | monta-import-large-file-progress-ui-prep.mjs | 9/9 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-timeline-scroll-follow-playhead-ui-prep | 재생 중 타임라인 자동 스크롤(page/continuous/off) | monta-timeline-scroll-follow-playhead-ui-prep.mjs | 10/10 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-autosave-recovery-prompt-ui-prep | 비정상 종료 자동저장 복구 선택·백업 계획 | monta-autosave-recovery-prompt-ui-prep.mjs | 8/8 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-sound-align-overlap-track-ui-prep | 사운드 위치 정렬 겹침 시 새 트랙 배치 | monta-sound-align-overlap-track-ui-prep.mjs | 7/7 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-text-style-preset-apply-ui-prep | 텍스트 스타일 프리셋 일괄 적용·되돌리기 | monta-text-style-preset-apply-ui-prep.mjs | 9/9 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |
| monta-render-frame-drop-report-ui-prep | 렌더 프레임 누락·중복·역전 리포트 | monta-render-frame-drop-report-ui-prep.mjs | 8/8 | 로그 `EXIT:0`, 재실행 통과 | 채택 | 대상 |

- 배치 AP 통합 시점(2026-12-19 04:13) 이후 이 단위 실행 시점(05:07)까지 완료된 신규 모듈 7개를 모두 통합했다.
- 지시서 명시 6개 전부와, 같은 기간 완료된 신규 모듈 `monta-render-frame-drop-report-ui-prep`(04:26, 8/8 통과)를 포함한다.
- `monta-sound-align-overlap-track-ui-prep`는 디렉토리 생성 시각이 전날이나 완료 로그가 04:50 `EXIT:0`·7/7 통과이며 A~AP 미통합분이라 채택했다.
- 원본 `INTEGRATION.md` 7개를 `docs/modules/*.md`에 보존했다.

## 2. 지시서 명시 대상 처리

- 재생 중 클립 삭제 플레이헤드 유지 → 통합(`monta-playback-delete-clip-ui-prep`)
- 대용량 가져오기 진행률 → 통합(`monta-import-large-file-progress-ui-prep`)
- 재생 중 타임라인 자동 스크롤 → 통합(`monta-timeline-scroll-follow-playhead-ui-prep`)
- 비정상 종료 자동저장 복구 선택 → 통합(`monta-autosave-recovery-prompt-ui-prep`)
- 사운드 위치 정렬 겹침 새 트랙 배치 → 통합(`monta-sound-align-overlap-track-ui-prep`)
- 텍스트 스타일 프리셋 일괄 적용 → 통합(`monta-text-style-preset-apply-ui-prep`)
- 신규 모듈 파일명은 A~AP 통합 모듈과 겹침 없음.

## 3. 통합 구조

- `src/modules/` — AP 35개 + AQ 신규 7개 (총 42개)
- `src/index.mjs` — 모듈별 네임스페이스 export 42개
- `tests/*.test.mjs` — AP 35개 + AQ 모듈 테스트 7개 + 확장 index 스모크 테스트
- `docs/modules/*.md` — AP 35개 + AQ 7개 보존
- `package.json` — `name: monta-integrate-batch-aq`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 해결

- 파일명: 신규 7개 모듈·테스트 파일명 모두 고유, AP 및 상호 충돌 없음.
- export 이름 충돌: 공통 함수명(`applyRecipe`, `serialize` 등)이 기존 모듈과 겹치므로 `src/index.mjs`에서 모듈별 네임스페이스로 분리:
  - `playbackDeleteClip`, `importLargeFileProgress`, `timelineScrollFollowPlayhead`, `autosaveRecoveryPrompt`, `soundAlignOverlapTrack`, `textStylePresetApply`, `renderFrameDropReport`
- `tests/index.test.mjs`에서 네임스페이스 구성(42개)과 신규 7개 API 호출을 검증.

## 5. 플랫폼 원칙 확인 (맥 기준)

- 신규 7개 모두 DOM·Node FS·플랫폼 분기 의존 없는 순수 ESM.
- `monta-autosave-recovery-prompt-ui-prep.mjs`: 경로 구분자·백업 이름 규칙을 모듈 내 단일 platform boundary 블록에 격리.
- `monta-render-frame-drop-report-ui-prep.mjs`: `PLATFORM = { target: 'darwin', platformDependent: false }`로 맥 기준·비의존 명시.
- 나머지 5개는 경로·인코더·단축키 의존 없음(호스트 타임라인/UI 어댑터에 위임).
- Windows·Linux 빌드·테스트는 수행하지 않음.

## 6. 전수 테스트 결과

실행: `node --test` (작업 위치 루트)

- 총 테스트: 412
- 통과: 412
- 실패: 0
- cancelled/skipped/todo: 0
- 내역: AP 누적 346 + AQ 모듈 테스트 59 (8+9+10+8+7+9+8) + AQ index 스모크 7 = 412
- exit code: 0
- 로그: `/tmp/batch-aq-test.log`

## 7. 제외 사유

- 미완료로 제외한 대상 없음.
- A~AP 배치 기통합 모듈은 중복 통합하지 않았다.
- 개인 절대 경로 치환 대상 없음.
