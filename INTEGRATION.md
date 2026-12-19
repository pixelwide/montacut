# 몬타컷 통합 배치 AW — 본체 연결 지점

기준: 배치 AV(`cb/integrate-20261219-av`, HEAD `7e1bfda`)에 배치 AW 신규 3개 모듈을 추가했다.
각 모듈의 상세 계약·전체 연결 지점은 `docs/modules/`에 보존한 원본 `INTEGRATION.md`를 따른다.

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `soundAlignAbPreview` | `src/modules/monta-sound-align-ab-preview-ui-prep.mjs` | `docs/modules/monta-sound-align-ab-preview-ui-prep.md` |
| `recentProjectRecoveryBanner` | `src/modules/recent-project-recovery-banner/` (배럴 `index.mjs`) | `docs/modules/monta-recent-project-recovery-banner-ui-prep.md` |
| `clipRename` | `src/modules/clip-rename.mjs` | `docs/modules/clip-rename.md` |

## 1. 사운드 정렬 전후 미리듣기 비교 (`soundAlignAbPreview`)

- **진입 지점**: 사운드 위치 정렬 단계에서 일괄 정렬 계산 직후 클립별
  `{ clipId, trackId, originalStartMs, alignedStartMs, durationMs }`를 모아
  `createAbPreviewState({ clips, activeSide: 'before', playheadMs })`로 상태를 만든다.
- **미리듣기 토글**: 뷰어·타임라인 토글 버튼은 `toggleActiveSide(state)` 또는
  `executeAbCommand(state, { type: 'toggleSide' })`를 호출한다. `getClipComparisons(state)`의
  `effectiveStartMs`로 고스트 타임라인을 그리고 재생기는 `state.playheadMs`를 그대로 쓴다
  (실제 오디오 시크/재생 엔진 호출은 호스트 어댑터 책임).
- **수락/거절 UI**: 클립 행에서 `acceptClip` / `rejectClip`, 일괄 `acceptAllClips` /
  `rejectAllClips` / `resetDecisions`. 거절 시 `after` 쪽 `effectiveStartMs`가 원래 위치로 복원된다.
- **확정 반영**: 확정 버튼은 `getAlignResult(state).clips[].startMs`를 타임라인 클립 시작 위치로 커밋한다.
- **저장/복원·AI**: `serializeAbPreviewState` ↔ `parseAbPreviewState`, API는
  `executeAbCommand` / `runAbRecipe`를 UI와 동일하게 호출한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(ms·플레인 JSON). 아이콘 매핑·오디오 시크·표시 포맷은 호스트 어댑터.

## 2. 최근 프로젝트 열기·자동복구 배너 (`recentProjectRecoveryBanner`)

- **최근 목록 저장소(main 프로세스)**: 프로젝트 열기/저장 시 `buildRecentProjectList` 또는
  `recordRecentProject`로 목록을 만들고, 파일 존재 확인(`exists`)은 macOS 파일 시스템 검사 결과를 넘긴다.
  없는 파일은 지우지 않고 `missing: true`로 남긴다(최대 10개, `platform: 'darwin'`).
- **시작 화면·드롭다운(`EditorShell.svelte`)**: `createRecoveryUiState(...)` →
  `buildRecoveryUiViewModel(state, { timeZone })` 결과를 렌더링한다. 열기 단축키 표기는
  `view.recents.openShortcut`(맥 `⌘O`), 항목 클릭 시 `reduceRecoveryUi(state, { type: 'record-open', project })`.
- **자동복구 배너**: 앱 시작 시 자동저장 스냅샷이 있으면 `{ type: 'set-recovery', recovery, original, timeZone }`을
  리듀서에 넣는다. 복구 지점이 원본보다 엄격히 최신이거나 원본이 없을 때만 배너가 표시되며,
  `view.banner`의 `recover` / `open-original` / `discard` 3개 선택지와 닫기 버튼을 렌더링한다.
- **선택·닫기 효과**: `{ type: 'choose-recovery', choice }`가 반환한 `effects`의
  `open-recovered-project` / `open-original-project` / `discard-recovery-snapshot`을 실제 열기·정리 계층에 넘긴다.
  닫은 복구 키는 `dismissedRecoveryKeys`에 남아 재시작 후에도 재표시되지 않는다.
- **저장/복원·AI**: `serializeRecoveryUiState` ↔ `deserializeRecoveryUiState`, AI/API는
  `evaluateRecoveryDecision` 또는 `runRecoveryRecipe`만 호출해 UI와 같은 판정을 공유한다.
- **플랫폼 경계**: `platform.mjs`의 `PLATFORM_RULES.darwin`·`MAC_ONLY_FEATURES`에 경로 NFC·대소문자 무시 키·
  시각 표기·`⌘O`·Finder 보기를 모은다. 현재 지원은 `darwin`뿐이며 다른 플랫폼은 교체 가능한 어댑터 경계로만 둔다.

## 3. 픽돌이 클립 이름 일괄 변경 (`clipRename`)

- **진입 지점**: 타임라인에서 클립을 선택한 뒤 일괄 변경 대화상자에서
  `planClipRenames(clips, options)`로 미리보기(`{ id, from, to, changed }[]`)를 보여준다.
- **확정 반영**: 확정 시 `applyClipRenames(clips, plan)` 결과를 한 번의 편집 연산으로 반영해
  실행취소 단위를 하나로 유지한다. 계획과 타임라인이 어긋나면 `TypeError`이므로 계획을 다시 만든다.
- **옵션**: `pattern`(`{name}`/`{original}`, `{index}`, `{index:N}`, `{track}`), `prefix`/`suffix`,
  `find`/`replace`, `startIndex`/`step`, `orderBy: 'start'`, `selectedIds`, `dedupe`.
  요약은 `summarizePlan(plan)`.
- **플랫폼 경계**: 순수 함수, 플랫폼 의존 없음(한글 등 유니코드 유지, 파일시스템 안전 이름 정리만 수행).
