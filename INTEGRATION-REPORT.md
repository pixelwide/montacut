# 몬타컷 완료 모듈 통합 배치 AN 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-an` (맥2 독립)
- 통합 브랜치: `cb/integrate-20261219-an`
- 통합 커밋(모듈·테스트·인덱스·문서): `54fcb1b7f9d4738d92300201f6bf17a8c0eb750a`
- 본체 main 수정·병합·push 없음 (로컬 독립 저장소)
- 기준 배치: A~AM 통합 완료분(파일명 기준) 중복 검사 완료
- 모든 모듈·테스트: `~/cb-work/` 원본에서 복사, 테스트 import만 `../src/modules/<모듈>.mjs`로 조정
- 개인 절대 경로 치환: `gudossi`·`MacStudio`·`cb-work`·`/home/` 없음. 테스트 픽스처 `/Users/me/...` 1건은 일반 예시 경로(개인 경로 아님)

## 1. 통합 모듈 목록 (25개)

### 1-1. 지시서 명시 대상 (10개)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|
| monta-sound-align-low-confidence-queue | 사운드 위치 정렬 저신뢰 보류 큐 | monta-sound-align-low-confidence-queue.mjs | 8/8 (로그 EXIT:0) | 채택 | 대상 |
| monta-export-history-ui-prep | 최근 내보내기 이력 | monta-export-history-ui-prep.mjs | 7/7 (로그 EXIT:0) | 채택 | 대상 |
| monta-timeline-search-jump-ui-prep | 타임라인 클립 검색·점프 | monta-timeline-search-jump-ui-prep.mjs | 8/8 (로그 EXIT:0) | 채택 | 대상 |
| monta-subtitle-font-size-bulk-ui-prep | 자막 폰트 크기 일괄 조정 | monta-subtitle-font-size-bulk-ui-prep.mjs | 11/11 (로그 EXIT:0) | 채택 | 대상 |
| monta-preview-playback-speed-step-ui-prep | 미리보기 재생 속도 단계 | monta-preview-playback-speed-step-ui-prep.mjs | 8/8 (로그 EXIT:0) | 채택 | 대상 |
| monta-sound-align-batch-progress-ui-prep | 사운드 위치 정렬 일괄 진행률 | monta-sound-align-batch-progress-ui-prep.mjs | 11/11 (로그 EXIT:0) | 채택 | 대상 |
| monta-export-queue-pause-resume-ui-prep | 내보내기 큐 일시정지·재개 | monta-export-queue-pause-resume-ui-prep.mjs | 7/7 (로그 EXIT:0) | 채택 | 대상 |
| monta-media-import-duplicate-choice-ui-prep | 미디어 가져오기 중복 처리 | monta-media-import-duplicate-choice-ui-prep.mjs | 7/7 (로그 EXIT:0) | 채택 | 대상 |
| monta-clip-opacity-keyframe-ui-prep | 클립 불투명도 키프레임 | monta-clip-opacity-keyframe-ui-prep.mjs | 9/9 (로그 EXIT:0) | 채택 | 대상 |
| monta-clip-crop-aspect-lock-ui-prep | 클립 크롭·종횡비 잠금 | monta-clip-crop-aspect-lock-ui-prep.mjs | 11/11 (로그 EXIT:0) | 채택 | 대상 |

### 1-2. 배치 AM 이후 실행 시점까지 완료된 신규 모듈 (15개)

| 원본 디렉토리 (`~/cb-work/`) | 기능 | 통합 모듈 | 개별 테스트 | 채택 | GLM 사후 검수 |
|---|---|---|---|---|---|
| monta-preview-adaptive-quality-ui-prep | 미리보기 적응형 품질 배율 | monta-preview-adaptive-quality-ui-prep.mjs | 8/8 (로그 EXIT:0) | 채택 | 대상 |
| monta-timeline-drag-edge-autoscroll-ui-prep | 타임라인 드래그 가장자리 자동 스크롤 | monta-timeline-drag-edge-autoscroll-ui-prep.mjs | 10/10 (로그 EXIT:0) | 채택 | 대상 |
| monta-export-size-bitrate-estimate-ui-prep | 내보내기 예상 크기·비트레이트 | monta-export-size-bitrate-estimate-ui-prep.mjs | 12/12 (로그 EXIT:0) | 채택 | 대상 |
| monta-clip-zoom-pan-keyframe-ui-prep | 클립 줌·팬 키프레임 | monta-clip-zoom-pan-keyframe-ui-prep.mjs | 10/10 (로그 EXIT:0) | 채택 | 대상 |
| monta-color-wheel-lgg-ui-prep | LGG 컬러 휠 | monta-color-wheel-lgg-ui-prep.mjs | 11/11 (로그 EXIT:0) | 채택 | 대상 |
| monta-clip-blend-mode-ui-prep | 클립 블렌드 모드 | monta-clip-blend-mode-ui-prep.mjs | 10/10 (로그 EXIT:0) | 채택 | 대상 |
| monta-audio-channel-swap-mono-ui-prep | 오디오 채널 스왑·모노 다운믹스 | monta-audio-channel-swap-mono-ui-prep.mjs | 10/10 (로그 EXIT:0) | 채택 | 대상 |
| monta-export-subtitle-sidecar-ui-prep | 내보내기 자막 사이드카 | monta-export-subtitle-sidecar-ui-prep.mjs | 6/6 (로그 EXIT:0) | 채택 | 대상 |
| monta-clip-speed-ramp-ui-prep | 클립 속도 램프 | monta-clip-speed-ramp-ui-prep.mjs | 9/9 (로그 EXIT:0) | 채택 | 대상 |
| monta-project-backup-restore-ui-prep | 프로젝트 백업·복원 | monta-project-backup-restore-ui-prep.mjs | 8/8 (로그 EXIT:0) | 채택 | 대상 |
| monta-recent-projects-ui-prep | 최근 프로젝트 목록·고정·정리 | monta-recent-projects-ui-prep.mjs | 9/9 (로그 EXIT:0) | 채택 | 대상 |
| monta-import-failure-retry-ui-prep | 미디어 가져오기 실패 재시도 | monta-import-failure-retry-ui-prep.mjs | 7/7 (로그 EXIT:0) | 채택 | 대상 |
| monta-save-conflict-recovery-ui-prep | 저장 충돌 복구 | monta-save-conflict-recovery-ui-prep.mjs | 8/8 (로그 EXIT:0) | 채택 | 대상 |
| monta-sound-align-preview-range-ui-prep | 사운드 위치 정렬 미리듣기 구간 | monta-sound-align-preview-range-ui-prep.mjs | 9/9 (로그 EXIT:0) | 채택 | 대상 |
| monta-export-verify-open-ui-prep | 내보내기 검증·열기 동작 | monta-export-verify-open-ui-prep.mjs | 14/14 (로그 EXIT:0) | 채택 | 대상 |

- 25개 전부 맥2 로그 `EXIT:0` 및 재실행 테스트 통과 증거 확인. 큐 recover의 failed 표시가 있더라도 로그·재실행 증거로 완료로 취급한다.
- `monta-recent-projects-ui-prep`는 배치 A의 초안 `recent-projects-ui.mjs`를 대체하는 신규 파일명·확장 API 모듈(검색·누락 정리·플랫폼 경계·명령 디스패치)로, 파일명 중복 없이 신규 통합했다.
- 원본 `INTEGRATION.md` 25개를 `docs/modules/*.md`에 보존했다.

### A~AM 배치 중복 확인
- A~AM 통합 모듈 파일명과 25개 대상 모듈 파일명 겹침 없음.
- 기존 관련 모듈(`monta-media-duplicate-detect-ui-prep.mjs`, `monta-recent-projects-ui.mjs`, `monta-export-size-estimate-ui-prep.mjs`, `monta-audio-volume-keyframe-ui-prep.mjs` 등)과 파일명·기능 중복 없음(관련 기능의 후속/세분 모듈로 병존).

## 2. 통합 구조

- `src/modules/` — 신규 통합 모듈 25개
- `src/index.mjs` — 모듈별 네임스페이스 export 25개
- `tests/*.test.mjs` — 원본 테스트 25개 + 통합 인덱스 스모크 테스트 1개
- `docs/modules/*.md` — 원본 `INTEGRATION.md` 25개 보존
- `package.json` — `type: module`, `npm test` = `node --test`

## 3. 파일명·export 이름 충돌 및 해결

- 파일명: 25개 모듈·테스트 파일명 모두 고유, A~AM 및 상호 충돌 없음.
- export 이름 충돌: 다수 모듈이 `createState`·`serializeState`·`deserializeState`·`applyCommand`·`applyRecipe`·`createQueue`·`normalizePath`·`VERSION` 등을 공유하므로 `src/index.mjs`에서 모듈별 네임스페이스로 분리:
  - `soundAlignLowConfidenceQueue`, `exportHistory`, `timelineSearchJump`, `subtitleFontSizeBulk`, `previewPlaybackSpeedStep`, `soundAlignBatchProgress`, `exportQueuePauseResume`, `mediaImportDuplicateChoice`, `clipOpacityKeyframe`, `clipCropAspectLock`, `previewAdaptiveQuality`, `timelineDragEdgeAutoscroll`, `exportSizeBitrateEstimate`, `clipZoomPanKeyframe`, `colorWheelLgg`, `clipBlendMode`, `audioChannelSwapMono`, `exportSubtitleSidecar`, `clipSpeedRamp`, `projectBackupRestore`, `recentProjects`, `importFailureRetry`, `saveConflictRecovery`, `soundAlignPreviewRange`, `exportVerifyOpen`
- `tests/index.test.mjs`에서 네임스페이스 구성과 각 네임스페이스 API 호출을 검증.

## 4. 플랫폼 원칙 확인 (맥 기준)

- 대부분 DOM·Node API·경로·인코더 의존 없는 순수 ESM.
- 플랫폼 의존 코드는 교체 가능한 경계에 분리되어 있음:
  - `monta-recent-projects-ui-prep.mjs`: `PLATFORM`(경로 정규화·대소문자·`node:fs` existsSync) — 맥 전용 의존 지점
  - `monta-project-backup-restore-ui-prep.mjs`: `PLATFORMS`·`DEFAULT_PLATFORM='darwin'`·`MAC_ONLY`
  - `monta-export-size-bitrate-estimate-ui-prep.mjs`: `PLATFORM_CODEC_ENCODERS`(기본 darwin)
  - `monta-export-verify-open-ui-prep.mjs`: `PLATFORMS`·`PLATFORM_ORDER`(맥 우선)
  - `monta-clip-blend-mode-ui-prep.mjs`: `PLATFORM_SHORTCUTS.mac`
  - `monta-media-import-duplicate-choice-ui-prep.mjs`: `PLATFORM_RULES`·`DEFAULT_PLATFORM='darwin'`
  - `monta-export-subtitle-sidecar-ui-prep.mjs`: 파일명 충돌 비교 대소문자 무시(맥 APFS 기준), 경로 해석은 호스트 경계
- Windows·Linux 빌드·테스트는 수행하지 않음.

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1)

- 총 테스트: 254
- 통과: 254
- 실패: 0
- cancelled/skipped/todo: 0
- 내역: 모듈 테스트 25개 합계 228 (8+7+8+11+8+11+7+7+9+11+8+10+12+10+11+10+10+6+9+8+9+7+8+9+14) + index 스모크 26 = 254
- exit code: 0
- 로그: `/tmp/batch-an-test.log` (개별 모듈 재실행도 전원 exit 0)

## 6. 제외 사유

- 미완료로 제외한 대상 없음.
- `monta-timeline-find-clip-ui-prep`(2026-12-18 04:41 완료)은 배치 AN 이전 구간의 구형 클립 찾기 모듈로, 이번 지시 대상인 `monta-timeline-search-jump-ui-prep`(검색·다음/이전 점프·종류 필터·직렬화·레시피)가 대체하므로 중복 제외했다.
- 개인 절대 경로 치환 대상 없음(통합 파일 전체에서 `gudossi`, `MacStudio`, `cb-work`, `/home/` 검색 결과 없음; 테스트 픽스처 `/Users/me/`는 일반 예시).
- A~AM 기통합 모듈은 중복 통합하지 않음.
