# 몬타컷 완료 모듈 통합 배치 AO 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ao` (맥2 독립)
- 기준 배치: AN (`cb/integrate-20261219-an`, `17b02e38b52297504c1d14fb8472a8624acba2f0`)
- 통합 브랜치: `cb/integrate-20261219-ao`
- 통합 커밋(모듈·테스트·인덱스·문서): `c42185da42396bd8732960fdb4214205b5de2b18`
- 본체 main 수정·병합·push 없음 (로컬 독립 저장소)
- 모든 모듈·테스트: `~/cb-work/` 원본에서 복사, 테스트 import만 `../src/modules/<모듈>.mjs`로 조정
- 개인 절대 경로 치환 대상 없음(신규 통합 파일에서 `gudossi`·`MacStudio`·`cb-work`·`/home/` 없음)

## 1. 통합 모듈 목록 (7개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 완료 증거 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| monta-render-cancel-cleanup-ui-prep | 내보내기 취소·정리 대상 판정 | monta-render-cancel-cleanup-ui-prep.mjs | 7/7 | 로그 `EXIT:0`, 재실행 exit 0 | 채택 | 대상 |
| monta-playback-drop-resume-ui-prep | 드래그앤드롭 재생 복구 계획 | monta-playback-drop-resume-ui-prep.mjs | 7/7 | 로그 `EXIT:0`, 재실행 exit 0 | 채택 | 대상 |
| monta-session-restore-view-ui-prep | 세션 뷰(플레이헤드·선택·스크롤·줌) 복원 | monta-session-restore-view-ui-prep.mjs | 9/9 | 로그 `EXIT:0`, 재실행 exit 0 | 채택 | 대상 |
| monta-export-preflight-missing-media-ui-prep | 내보내기 전 누락·오프라인 미디어 사전 점검 | monta-export-preflight-missing-media-ui-prep.mjs | 9/9 | 로그 `EXIT:0`, 재실행 exit 0 | 채택 | 대상 |
| monta-timeline-batch-trim-gap-ui-prep | 타임라인 일괄 트림·간격 재배치 계획 | monta-timeline-batch-trim-gap-ui-prep.mjs | 9/9 | 로그 `EXIT:0`, 재실행 exit 0 | 채택 | 대상 |
| monta-export-audio-only-format-ui-prep | 오디오만 내보내기 형식·구간 설정 검증 | monta-export-audio-only-format-ui-prep.mjs | 13/13 | 로그 `EXIT:0`, 재실행 exit 0 | 채택 | 대상 |
| monta-media-pool-unused-cleanup-ui-prep | 미디어 풀 미사용 항목 정리 선택 상태 | monta-media-pool-unused-cleanup-ui-prep.mjs | 6/6 | 로그 `EXIT:0`, 재실행 exit 0 | 채택 | 대상 |

- 배치 AN 완료 시점(2026-12-19 02:40~02:47) 이후 이 단위 실행 시점(03:22)까지 완료된 신규 모듈 7개를 모두 통합했다.
- 큐 recover의 failed 표시와 무관하게 7개 전부 맥2 로그 `EXIT:0` 및 테스트 통과 증거를 확인해 완료로 취급했다.
- 원본 `INTEGRATION.md` 7개를 `docs/modules/*.md`에 보존했다.

## 2. 지시서 명시 대상 처리 (중복 통합 제외)

- 이미 배치 AN에 통합된 아래 11개는 파일명·기능 중복이므로 재통합하지 않았다:
  - 클립 블렌드 모드(`monta-clip-blend-mode-ui-prep`)
  - 오디오 채널 스왑·모노(`monta-audio-channel-swap-mono-ui-prep`)
  - 내보내기 자막 사이드카(`monta-export-subtitle-sidecar-ui-prep`)
  - 클립 속도 램프(`monta-clip-speed-ramp-ui-prep`)
  - 프로젝트 백업 스냅샷·복원(`monta-project-backup-restore-ui-prep`)
  - 색상 휠 리프트/감마/게인(`monta-color-wheel-lgg-ui-prep`)
  - 최근 프로젝트 목록(`monta-recent-projects-ui-prep`)
  - 가져오기 실패 재시도(`monta-import-failure-retry-ui-prep`)
  - 저장 충돌 복구(`monta-save-conflict-recovery-ui-prep`)
  - 사운드 위치 정렬 미리듣기 구간(`monta-sound-align-preview-range-ui-prep`)
  - 내보내기 완료 검증(`monta-export-verify-open-ui-prep`)
- 지시서 명시 대상 중 AN 미통합분 2개는 이번에 통합했다:
  - 내보내기 취소·정리(`monta-render-cancel-cleanup-ui-prep`)
  - 드래그앤드롭 재생 복구(`monta-playback-drop-resume-ui-prep`)
- A~AN 통합 모듈과 7개 신규 모듈의 파일명 겹침 없음.

## 3. 통합 구조

- `src/modules/` — AN 25개 + AO 신규 7개 (총 32개)
- `src/index.mjs` — 모듈별 네임스페이스 export 32개
- `tests/*.test.mjs` — AN 26개 + AO 모듈 테스트 7개 + 확장 index 스모크 테스트
- `docs/modules/*.md` — AN 25개 + AO 7개 보존
- `package.json` — `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 해결

- 파일명: 신규 7개 모듈·테스트 파일명 모두 고유, AN 및 상호 충돌 없음.
- export 이름 충돌: `createSession`·`applyCommand`·`applyRecipe`·`serialize`·`deserialize`·`normalizePath`·`OPERATIONS` 등이 기존 모듈과 겹치므로 `src/index.mjs`에서 모듈별 네임스페이스로 분리:
  - `renderCancelCleanup`, `playbackDropResume`, `sessionRestoreView`, `exportPreflightMissingMedia`, `timelineBatchTrimGap`, `exportAudioOnlyFormat`, `mediaPoolUnusedCleanup`
- `tests/index.test.mjs`에서 네임스페이스 구성(32개)과 신규 7개 API 호출을 검증.

## 5. 플랫폼 원칙 확인 (맥 기준)

- 신규 7개 모두 DOM·Node FS 의존 없는 순수 ESM.
- 플랫폼 의존·경계 지점:
  - `monta-render-cancel-cleanup-ui-prep.mjs`: `PLATFORM`(`target:'darwin'`, 경로 구분자) + `normalizePath` 경계
  - `monta-playback-drop-resume-ui-prep.mjs`: `PLATFORM`(`target:'darwin'`) + `normalizePosition` 경계
  - `monta-export-audio-only-format-ui-prep.mjs`: 인코더 이름 차이는 `resolveEncoder(format, overrides)` 경계 뒤에 분리
  - `monta-export-preflight-missing-media-ui-prep.mjs`: 경로는 불투명 문자열, 파일 존재 확인은 호스트/어댑터 몫
  - `monta-session-restore-view-ui-prep.mjs`, `monta-timeline-batch-trim-gap-ui-prep.mjs`, `monta-media-pool-unused-cleanup-ui-prep.mjs`: 플랫폼 의존 없음
- Windows·Linux 빌드·테스트는 수행하지 않음.

## 6. 전수 테스트 결과

실행: `node --test` (작업 위치 루트)

- 총 테스트: 321
- 통과: 321
- 실패: 0
- cancelled/skipped/todo: 0
- 내역: AN 누적 254 + AO 모듈 테스트 60 (7+7+9+9+9+13+6) + AO index 스모크 7 = 321
- exit code: 0
- 로그: `/tmp/batch-ao-test.log` (신규 7개 개별 재실행도 전원 exit 0)

## 7. 제외 사유

- 미완료로 제외한 대상 없음.
- 지시서 명시 대상 중 배치 AN 기통합 11개는 중복 방지를 위해 제외했다.
- AN 이후 완료된 신규 모듈 7개 전부 통합했다.
- 개인 절대 경로 치환 대상 없음(신규 통합 파일 전체에서 `gudossi`, `MacStudio`, `cb-work`, `/home/` 검색 결과 없음; AN 기존 테스트 픽스처 `/Users/me/`는 일반 예시).
