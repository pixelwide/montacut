# 몬타컷 완료 모듈 브랜치 통합 배치 AX 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ax` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: AW 통합 (`cb/integrate-20261219-aw`, HEAD `b203d0cb6c514f0516e8276e339f555eec85d4c0`, 누적 73모듈·883/883)
- 통합 브랜치: `cb/integrate-20261219-ax`
- 통합 커밋(모듈·테스트·인덱스·문서·`INTEGRATION.md`·`package.json`): `c6401d692faa8c661c58283e45a6be8893978c58`
- 본체 main 수정·병합·push 없음 (AW 로컬 저장소 클론 기반 독립 작업, push 없음)
- 신규 모듈 소스·보존 문서는 원본과 바이트 동일, 테스트는 `tests/` 이동에 따라 import 경로 1행만 조정했다(105개 전부).
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 1. 통합 모듈 목록 (신규 105개, 전원 GLM 사후 검수 대상)

| 원본 디렉토리 (`~/cb-work/`) | 기능·본체 연결 지점 요약 | 통합 위치 (`src/modules/`) | 네임스페이스 | 개별 테스트 | 완료 증거 | GLM 사후 검수 |
|---|---|---|---|---|---|---|
| `monta-adjustment-layer-ui-prep` | 타임라인 상태에 `adjustmentLayerState`(직렬화 가능)를 보관하고, 모든 변경은 반환된 `state`로 교체. | `adjustment-layer-ui.mjs` | `adjustmentLayer` | 10/10 | 원본 로그 `EXIT:0`(12-18 03:40), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-ai-candidate-review-ui-prep` | **UI 렌더링**: `getSessionView(session)`의 `candidates[]`(`decision`, `conflicts`, `lockedForReplace`)와 `confirmed`를 그대로 바인딩. 뷰는 스냅샷이며 상태를 변경하지 않음. | `ai-candidate-review-ui.mjs` | `aiCandidateReview` | 17/17 | 원본 로그 `EXIT:0`(12-18 01:54), 맥2 재실행 17/17 `EXIT:0` | 대상 |
| `monta-ai-cursor-prep` | 캔버스 크기는 미리보기/플레이어 뷰포트 크기를 그대로 전달합니다(좌표계 일치 필수). | `ai-cursor-plan.mjs` | `aiCursor` | 16/16 | 원본 로그 `EXIT:0`(12-17 20:23), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-ai-live-view-prep` | 클립 목록: 타임라인 클립의 `id`, `startSec`, `durationSec`, `sourceInSec`, `sourceOutSec`, `speed` | `ai-live-view-plan.mjs` | `aiLiveView` | 16/16 | 원본 로그 `EXIT:0`(12-17 20:18), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-anchor-point-ui-prep` | 클립 속성 패널: 프리셋 9버튼 + 좌표 입력 → `normalizeAnchor` → `applyAnchorChange`. | `anchor-point-ui.mjs` | `anchorPoint` | 9/9 | 원본 로그 `EXIT:0`(12-18 04:57), 맥2 재실행 9/9 `EXIT:0` | 대상 |
| `monta-audio-channel-mapping-ui-prep` | **클립/시퀀스 모델**: 클립(또는 시퀀스) 오디오 메타에 `mapping` 필드로 직렬화 상태 저장. | `audio-channel-mapping-ui.mjs` | `audioChannelMapping` | 13/13 | 원본 로그 `EXIT:0`(12-18 03:59), 맥2 재실행 13/13 `EXIT:0` | 대상 |
| `monta-audio-compressor-ratio-ui-prep` | INTEGRATION — audio-compressor-ratio-ui | `audio-compressor-ratio-ui.mjs` | `audioCompressorRatio` | 12/12 | 원본 로그 `EXIT:0`(12-18 05:47), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-audio-deesser-ui-prep` | DOM·오디오 노드에 의존하지 않는 ESM 순수 모듈. 본체에서는 UI 상태와 오디오 처리 루프 사이의 어댑터로만 연결한다. | `audio-deesser-ui.mjs` | `audioDeesser` | 9/9 | 원본 로그 `EXIT:0`(12-18 06:14), 맥2 재실행 9/9 `EXIT:0` | 대상 |
| `monta-audio-eq-dynamics-ui-prep` | **저장/복원**: 클립·트랙 설정을 `serializeState`/`deserializeState`로 저장. 스키마 버전(`SCHEMA_VERSION`) 불일치는 `RangeError`. | `audio-eq-dynamics-ui.mjs` | `audioEqDynamics` | 12/12 | 원본 로그 `EXIT:0`(12-18 02:45), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-audio-mixer-panel-ui-prep` | **믹서 상태 소스**: 트랙 배열을 `createMixerState({ tracks, masterVolumeDb })`로 정규화하거나 동일 shape(`id, name, volumeDb, pan, muted, solo`) 유지. 트랙 추가/삭제는 호스트 스토어가 담당. | `audio-mixer-panel.mjs` | `audioMixerPanel` | 76/76 | 원본 로그 `EXIT:0`(12-17 22:21), 맥2 재실행 76/76 `EXIT:0` | 대상 |
| `monta-audio-noise-gate-ui-prep` | 오디오 노이즈 게이트 UI 모듈 통합 노트 | `audio-noise-gate-ui.mjs` | `audioNoiseGate` | 16/16 | 원본 로그 `EXIT:0`(12-18 05:44), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-auto-reframe-ui-prep` | DOM/프레임워크 의존 없음. UI는 `createRecipe`/`serializeRecipe`로 레시피를 저장하고, 렌더·미리보기 루프는 `planAutoReframe` 결과의 `frames[i].window`(픽셀 x/y/width/height)를 그대로 사용한다. | `auto-reframe-ui.mjs` | `autoReframe` | 8/8 | 원본 로그 `EXIT:0`(12-18 02:30), 맥2 재실행 8/8 `EXIT:0` | 대상 |
| `monta-beatsync-prep` | 본체에서는 아래 두 지점에만 연결하면 된다. | `beat-sync.mjs` | `beatSync` | 24/24 | 원본 로그 `EXIT:0`(12-17 20:00), 맥2 재실행 24/24 `EXIT:0` | 대상 |
| `monta-blend-opacity-ui-prep2` | **속성 패널**: `describeCapabilities()`로 모드/그룹/기본값/명령 목록을 받아 셀렉트·슬라이더를 렌더링한다. | `blend-opacity-ui.mjs` | `blendOpacity2` | 24/24 | 원본 로그 `EXIT:0`(12-18 02:21), 맥2 재실행 24/24 `EXIT:0` | 대상 |
| `monta-blur-strength-ui-prep` | **UI control -> state**: `normalizeSettings({ radius, kind, angle })` or `applyPreset(name, overrides)`. Use `validateSettings(raw)` to surface field errors before sav... | `blur-strength-ui.mjs` | `blurStrength` | 14/14 | 원본 로그 `EXIT:0`(12-18 06:18), 맥2 재실행 14/14 `EXIT:0` | 대상 |
| `monta-chroma-key-prep` | 테스트는 `./chroma-key-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지. | `chroma-key-plan.mjs` | `chromaKey` | 61/61 | 원본 로그 `EXIT:0`(12-17 19:56), 맥2 재실행 61/61 `EXIT:0` | 대상 |
| `monta-clip-align-distribute-ui-prep` | 타임라인 다중 선택 상태(`selectedIds`, `clips`, `playhead`)를 그대로 넘겨 `runRecipe` 또는 `compute*` 호출. | `clip-align-distribute-ui.mjs` | `clipAlignDistribute` | 12/12 | 원본 로그 `EXIT:0`(12-18 05:00), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-clip-duplicate-array-ui-prep` | UI 복제 다이얼로그/단축키: 옵션을 `validateDuplicateOptions`로 검증해 필드별 에러 표시. | `clip-duplicate-array-ui.mjs` | `clipDuplicateArray` | 15/15 | 원본 로그 `EXIT:0`(12-18 04:54), 맥2 재실행 15/15 `EXIT:0` | 대상 |
| `monta-clip-gain-envelope-ui-prep` | 클립 상태에는 `gainEnvelope` 같은 별도 키로 보관한다. 기존 오디오 페이드 곡선 핸들·믹서 | `clip-gain-envelope-ui.mjs` | `clipGainEnvelope` | 10/10 | 원본 로그 `EXIT:0`(12-18 05:34), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-clip-link-group-ui-prep` | **상태 보관**: `createLinkState()`, `createGroupState()`로 초기 상태를 만들고 각 명령의 반환 상태로 교체합니다. | `clip-link-group-ui.mjs` | `clipLinkGroup` | 29/29 | 원본 로그 `EXIT:0`(12-18 00:32), 맥2 재실행 29/29 `EXIT:0` | 대상 |
| `monta-clip-metadata-tag-ui-prep` | **클립 로드/저장**: `normalizeClips(clips)`로 읽기 정규화, `serializeClips`/`deserializeClips`로 저장·복원(스키마 `version: 1`). | `clip-metadata-tag-ui.mjs` | `clipMetadataTag` | 7/7 | 원본 로그 `EXIT:0`(12-18 04:35), 맥2 재실행 7/7 `EXIT:0` | 대상 |
| `monta-clip-poster-frame-ui-prep` | **클립 모델/스토어**: 클립별 `start`/`end`는 `{ id, start, end }` 형태로 전달. 상태는 프로젝트 타임라인 스토어(또는 클립 메타데이터)에 저장하고, 실행취소 스택에는 각 연산이 반환한 `inverse` 토큰을 푸시한다. | `clip-poster-frame-ui.mjs` | `clipPosterFrame` | 11/11 | 원본 로그 `EXIT:0`(12-18 04:31), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-clip-selection-ui-prep` | **상태 보관**: 타임라인 컴포넌트가 `createSelectionState()`로 초기 state를 만들고, 각 명령의 `result.state`로 교체합니다. | `clip-selection.mjs` | `clipSelection` | 46/46 | 원본 로그 `EXIT:0`(12-17 21:30), 맥2 재실행 46/46 `EXIT:0` | 대상 |
| `monta-clip-slip-slide-trim-ui-prep` | Surface `reason` directly in the reject toast; `clamped` can drive a boundary-hint UI state. | `monta-clip-slip-slide-trim-ui-prep.mjs` | `clipSlipSlideTrim` | 7/7 | 원본 로그 `EXIT:0`(12-18 19:19), 맥2 재실행 7/7 `EXIT:0` | 대상 |
| `monta-clip-slip-slide-ui-prep` | 편집 UI 핸들 드래그: `slip(state, clipIndex, delta)` / `slide(state, clipIndex, delta)`. | `slip-slide-ui.mjs` | `clipSlipSlide` | 12/12 | 원본 로그 `EXIT:0`(12-18 04:11), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-clip-split-merge-ui-prep` | 잠금 기본 정책은 `'reject'`. `lockedPolicy: 'skip'`은 대상이 잠겼으면 `{ skipped: true, reason, state(원본 복사), inverse: null }`을 반환하므로 `inverse`가 없는 결과는 되돌리기 스택에 넣지 않는다. | `clip-split-merge-ui.mjs` | `clipSplitMerge` | 10/10 | 원본 로그 `EXIT:0`(12-18 03:57), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-clip-trim-ripple-ui-prep` | **드래그 이동(pointermove)**: `updateTrim(session, { delta })` — `delta`는 드래그 시작점 기준 누적 초. 원본 스냅샷에서 매번 재계산하므로 드리프트 없음. 반환된 `session.timeline`으로 미리보기 렌더. | `clip-trim-ripple.mjs` | `clipTrimRipple` | 25/25 | 원본 로그 `EXIT:0`(12-17 23:37), 맥2 재실행 25/25 `EXIT:0` | 대상 |
| `monta-clipreplace-prep` | **소스 교체 액션 핸들러** (클립 교체 UI/커맨드 진입점) | `clip-replace.mjs` | `clipReplace` | 17/17 | 원본 로그 `EXIT:0`(12-17 19:57), 맥2 재실행 17/17 `EXIT:0` | 대상 |
| `monta-color-grade-prep` | 테스트는 `./color-grade-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지. | `color-grade-plan.mjs` | `colorGrade` | 43/43 | 원본 로그 `EXIT:0`(12-17 19:44), 맥2 재실행 43/43 `EXIT:0` | 대상 |
| `monta-color-hsl-selective-ui-prep` | **UI 패널 상태**: `createDefaultState()`를 초기 상태로 두고, 슬라이더 변경 시 `setSelectiveColorBand(state, band, patch)` 결과로 교체한다(불변 갱신). | `color-hsl-selective-ui.mjs` | `colorHslSelective` | 16/16 | 원본 로그 `EXIT:0`(12-18 06:17), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-color-panel-ui-prep` | `color-panel-ui.mjs` → 본체 모듈 디렉터리(예: `scripts/color/` 또는 UI 상태 모듈 옆) | `color-panel-ui.mjs` | `colorPanel` | 67/67 | 원본 로그 `EXIT:0`(12-17 23:10), 맥2 재실행 67/67 `EXIT:0` | 대상 |
| `monta-color-preset-prep` | 테스트는 `./color-preset-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지. | `color-preset-plan.mjs` | `colorPreset` | 41/41 | 원본 로그 `EXIT:0`(12-17 19:47), 맥2 재실행 41/41 `EXIT:0` | 대상 |
| `monta-color-temperature-tint-ui-prep` | color-temperature-tint-ui 통합 메모 | `color-temperature-tint-ui.mjs` | `colorTemperatureTint` | 11/11 | 원본 로그 `EXIT:0`(12-18 05:52), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-command-palette-ui-prep` | 순수 ES 모듈(`command-palette-ui.mjs`) — DOM/단축키/클립 연산 없음. 본체에서는 상태를 보관하고 렌더링·키맵·실행만 연결한다. | `command-palette-ui.mjs` | `commandPalette` | 39/39 | 원본 로그 `EXIT:0`(12-18 02:02), 맥2 재실행 39/39 `EXIT:0` | 대상 |
| `monta-crop-safearea-overlay-ui-prep` | **오버레이 캔버스/레이어**: `SAFE_AREA_PRESETS[state.safeArea].occluded`를 가림 영역으로 그리고, 자막·텍스트 요소는 `findSafeAreaCollisions`로 겹침 경고 표시. | `crop-safearea-overlay-ui.mjs` | `cropSafeareaOverlay` | 11/11 | 원본 로그 `EXIT:0`(12-18 05:38), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-crop-transform-ui-prep` | `planHandleDrag(state, { handle, pointer, modifiers }, { pointerSpace, preview })` | `crop-transform-ui.mjs` | `cropTransform` | 25/25 | 원본 로그 `EXIT:0`(12-17 22:45), 맥2 재실행 25/25 `EXIT:0` | 대상 |
| `monta-denoise-ui-prep` | denoise-ui 통합 메모 | `denoise-ui.mjs` | `denoise` | 10/10 | 원본 로그 `EXIT:0`(12-18 02:55), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-detach-audio-ui-prep` | 클립 선택 상태 → `clipIds` (영상 클립만 분리 대상) | `detach-audio-ui.mjs` | `detachAudio` | 11/11 | 원본 로그 `EXIT:0`(12-18 04:44), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-effect-stack-panel-ui-prep` | effect-stack-panel-ui 통합 가이드 | `effect-stack-panel-ui.mjs` | `effectStackPanel` | 39/39 | 원본 로그 `EXIT:0`(12-17 22:53), 맥2 재실행 39/39 `EXIT:0` | 대상 |
| `monta-export-queue-ui-prep` | **큐 화면 렌더링**: `deriveQueueView(queue)` → `{ summary, overall, items }` | `export-queue-ui.mjs` | `exportQueue` | 41/41 | 원본 로그 `EXIT:0`(12-17 23:04), 맥2 재실행 41/41 `EXIT:0` | 대상 |
| `monta-frame-extract-ui-prep` | `frame-extract-ui.mjs`는 DOM·디코딩·파일 I/O가 없는 순수 모듈이다. 본체에서는 UI 입력을 요청 객체로 만들고, 계획을 화면에 표시한 뒤, 실제 디코딩/저장 결과를 상태 전이로 반영한다. | `frame-extract-ui.mjs` | `frameExtract` | 25/25 | 원본 로그 `EXIT:0`(12-18 01:34), 맥2 재실행 25/25 `EXIT:0` | 대상 |
| `monta-freeze-reverse-ui-prep` | `freeze-reverse-ui.mjs`는 DOM·디코딩·I/O가 없는 순수 ES 모듈이다. 모든 좌표는 **클립 기준 0-based 정수 프레임**, 구간은 반열림 `[start, end)`이다. 본체 수정은 하지 않았고 연결 지점만 정리한다. | `freeze-reverse-ui.mjs` | `freezeReverse` | 12/12 | 원본 로그 `EXIT:0`(12-18 02:37), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-gifexport-prep` | 의존성 없음(`gif-export.mjs`는 순수 함수만 export). | `gif-export.mjs` | `gifExport` | 33/33 | 원본 로그 `EXIT:0`(12-17 20:05), 맥2 재실행 33/33 `EXIT:0` | 대상 |
| `monta-inspector-property-ui-prep` | 인스펙터 UI와 AI 명령 핸들러가 같은 API를 그대로 호출할 수 있습니다. 입력 객체는 변경하지 않습니다. | `inspector-property-ui.mjs` | `inspectorProperty` | 28/28 | 원본 로그 `EXIT:0`(12-17 21:44), 맥2 재실행 28/28 `EXIT:0` | 대상 |
| `monta-jl-cut-ui-prep` | 컷 경계 드래그/키보드/레시피 → `applyCut`/`nudgeCut`/`invertCut`/`releaseCut` 호출, 결과 `state`를 스토어에 반영하고 `inverse`를 undo 스택에 push. | `jl-cut-ui.mjs` | `jlCut` | 10/10 | 원본 로그 `EXIT:0`(12-18 04:03), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-keyframe-copy-paste-ui-prep` | 타임라인/키프레임 패널의 복사 액션에서 선택 키프레임 배열과 속성 필터를 `createClipboard(keyframes, { properties, sourceClipId })`로 전달. | `keyframe-copy-paste-ui.mjs` | `keyframeCopyPaste` | 16/16 | 원본 로그 `EXIT:0`(12-18 05:09), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-keyframe-edit-ui-prep` | 그래프 에디터 UI와 AI 명령 핸들러가 같은 API를 그대로 호출할 수 있습니다. | `keyframe-edit-ui.mjs` | `keyframeEdit` | 47/47 | 원본 로그 `EXIT:0`(12-17 22:32), 맥2 재실행 47/47 `EXIT:0` | 대상 |
| `monta-lens-correction-ui-prep` | 클립 설정: `createInitialSettings()`로 초기화, 프로파일은 `applyProfile(current, name)`, 세부 조정은 `patchSettings(current, patch)` 결과의 `settings`를 클립 스토어에 저장. | `lens-correction-ui.mjs` | `lensCorrection` | 13/13 | 원본 로그 `EXIT:0`(12-18 03:00), 맥2 재실행 13/13 `EXIT:0` | 대상 |
| `monta-loudness-normalize-ui-prep` | loudness-normalize-ui 통합 메모 | `loudness-normalize-ui.mjs` | `loudnessNormalize` | 8/8 | 원본 로그 `EXIT:0`(12-18 03:29), 맥2 재실행 8/8 `EXIT:0` | 대상 |
| `monta-magnetic-snap-prep` | `candidates`: 플레이헤드, 각 클립의 `clip-start`/`clip-end`, 마커를 `{ kind, time, id? }` 배열로 전달. 매 이동마다 최신 목록을 넘긴다. | `magnetic-snap.mjs` | `magneticSnap` | 31/31 | 원본 로그 `EXIT:0`(12-17 20:26), 맥2 재실행 31/31 `EXIT:0` | 대상 |
| `monta-mask-edit-ui-prep` | 마스크 편집 UI 모듈 통합 메모 | `mask-edit-ui.mjs` | `maskEdit` | 44/44 | 원본 로그 `EXIT:0`(12-17 22:59), 맥2 재실행 44/44 `EXIT:0` | 대상 |
| `monta-media-bin-sort-filter-ui-prep` | media-bin-sort-filter-ui 통합 노트 | `media-bin-sort-filter-ui.mjs` | `mediaBinSortFilter` | 16/16 | 원본 로그 `EXIT:0`(12-18 04:19), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-media-import-queue-ui-prep` | **가져오기 화면 상태 저장소** | `media-import-queue-ui.mjs` | `mediaImportQueue` | 46/46 | 원본 로그 `EXIT:0`(12-18 02:15), 맥2 재실행 46/46 `EXIT:0` | 대상 |
| `monta-media-relink-ui-prep` | 차단 처리: `project: { locked, readOnly }`를 넘기면 `locked` → `LOCKED_PROJECT`, `readOnly` → `READ_ONLY`로 모든 변경 액션이 비활성화되고 배치 결과는 항목별 `failed`로 반환된다. | `media-relink-ui.mjs` | `mediaRelink` | 34/34 | 원본 로그 `EXIT:0`(12-18 00:16), 맥2 재실행 34/34 `EXIT:0` | 대상 |
| `monta-motion-tracking-ui-prep` | **상태 보관**: 편집 세션의 프로젝트 상태에 `tracking` 슬롯으로 `createState()` 결과를 저장. 모든 변경 함수는 `{ state, inverse }`를 반환하므로 반환된 `state`로 교체. | `motion-tracking-ui.mjs` | `motionTracking` | 11/11 | 원본 로그 `EXIT:0`(12-18 03:50), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-multicam-switch-ui-prep` | **그룹 생성/복원**: 프로젝트 로드 시 `createMulticamGroup(raw)` 호출. 사전 검증이 필요하면 `validateMulticamGroup(raw)`로 `{ valid, errors }` 확인. 각도 활성/음소거/오프셋 변경은 `setAngleState(group, id, pa... | `multicam-switch-ui.mjs` | `multicamSwitch` | 41/41 | 원본 로그 `EXIT:0`(12-17 23:50), 맥2 재실행 41/41 `EXIT:0` | 대상 |
| `monta-nested-compound-ui-prep` | **초기 상태**: `createState(clips, { maxDepth, bounds })` — 클립은 프레임 정수로 전달. | `nested-compound-ui.mjs` | `nestedCompound` | 32/32 | 원본 로그 `EXIT:0`(12-18 01:45), 맥2 재실행 32/32 `EXIT:0` | 대상 |
| `monta-output-format-ui-prep` | 화면 진입 시 `createOutputFormatStore(savedSettingsOrSerializedString)` 생성. | `output-format-settings.mjs` | `outputFormat` | 58/58 | 원본 로그 `EXIT:0`(12-17 20:36), 맥2 재실행 58/58 `EXIT:0` | 대상 |
| `monta-paste-attributes-ui-prep` | **복사 액션(인스펙터/클립 컨텍스트 메뉴)**: 현재 클립을 `createBundleFromClip(clip)`으로 묶음화하고, 사용자가 체크한 범주는 `setCategoryIncluded`로 반영합니다. | `paste-attributes-ui.mjs` | `pasteAttributes` | 23/23 | 원본 로그 `EXIT:0`(12-18 02:28), 맥2 재실행 23/23 `EXIT:0` | 대상 |
| `monta-playhead-preview-control-prep` | **컨트롤러 생성**: 타임라인 duration/fps가 확정되는 시점에 `createPlayheadPreviewControl({ duration, fps, loop, position, speed, state })`. | `playhead-preview-control.mjs` | `playheadPreviewControl` | 42/42 | 원본 로그 `EXIT:0`(12-17 21:25), 맥2 재실행 42/42 `EXIT:0` | 대상 |
| `monta-preview-playback-quality-ui-prep` | DOM/프레임워크 의존 없는 순수 상태 모듈. 본체에서는 상태를 보관하고 결과만 렌더링/디코더에 전달한다. | `playback-quality-ui.mjs` | `previewPlaybackQuality` | 6/6 | 원본 로그 `EXIT:0`(12-18 04:16), 맥2 재실행 6/6 `EXIT:0` | 대상 |
| `monta-privacy-blur-track-ui-prep` | **타임라인 프레임 렌더러** | `privacy-blur-track-ui.mjs` | `privacyBlurTrack` | 42/42 | 원본 로그 `EXIT:0`(12-18 01:50), 맥2 재실행 42/42 `EXIT:0` | 대상 |
| `monta-project-media-consolidate-ui-prep` | project-media-consolidate-ui 통합 노트 | `project-media-consolidate-ui.mjs` | `projectMediaConsolidate` | 15/15 | 원본 로그 `EXIT:0`(12-18 05:12), 맥2 재실행 15/15 `EXIT:0` | 대상 |
| `monta-project-snapshot-ui-prep` | 스냅샷 목록 렌더: `sortSnapshots` / `groupSnapshotsByDate` 결과를 그대로 그림. | `project-snapshot-ui.mjs` | `projectSnapshot` | 12/12 | 원본 로그 `EXIT:0`(12-18 04:42), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-range-lift-extract-ui-prep` | 타임라인 상태를 `{ tracks: [{ id, locked?, clips: [{ id, start, end, linkId? }] }] }` 형태로 전달한다. 클립은 반열린 구간 `[start, end)`(정수 프레임)이며, 기존 클립 메타 필드는 그대로 보존된다. | `range-lift-extract-ui.mjs` | `rangeLiftExtract` | 13/13 | 원본 로그 `EXIT:0`(12-18 02:34), 맥2 재실행 13/13 `EXIT:0` | 대상 |
| `monta-render-cache-range-ui-prep` | INTEGRATION — render-cache-range-ui | `render-cache-range-ui.mjs` | `renderCacheRange` | 20/20 | 원본 로그 `EXIT:0`(12-18 05:02), 맥2 재실행 20/20 `EXIT:0` | 대상 |
| `monta-safe-area-guide-ui-prep` | **프리뷰 렌더러**: `computeOverlayGeometry({ canvas, preview, state })` 결과의 `overlays[kind]`를 SVG/Canvas 오버레이 레이어에 그림. | `safe-area-guide-ui.mjs` | `safeAreaGuide` | 45/45 | 원본 로그 `EXIT:0`(12-18 01:13), 맥2 재실행 45/45 `EXIT:0` | 대상 |
| `monta-safe-margin-guides-ui-prep` | Integration (monta-safe-margin-guides-ui) | `monta-safe-margin-guides-ui.mjs` | `safeMarginGuides` | 16/16 | 원본 로그 `EXIT:0`(12-18 07:39), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-scene-detect-split-ui-prep` | scene-detect-split-ui 통합 메모 | `scene-detect-split-ui.mjs` | `sceneDetectSplit` | 64/64 | 원본 로그 `EXIT:0`(12-17 23:30), 맥2 재실행 64/64 `EXIT:0` | 대상 |
| `monta-scope-histogram-ui-prep` | 미리보기 옆 스코프 패널의 **표시 설정/통계 계산 전용** 순수 모듈. 색보정 패널의 조정 값은 다루지 않는다. | `scope-histogram-ui.mjs` | `scopeHistogram` | 11/11 | 원본 로그 `EXIT:0`(12-18 03:20), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-shortcut-keymap-ui-prep` | **단축키 설정 화면**: `createKeymapState(commands)`로 초기 상태 생성 → `searchBindings`로 목록 렌더 → `captureCombo`로 캡처 검증 → 충돌 시 `getConflict`/`findConflicts`로 안내 후 `bindKey(state, id,... | `shortcut-keymap-ui.mjs` | `shortcutKeymap` | 25/25 | 원본 로그 `EXIT:0`(12-18 02:19), 맥2 재실행 25/25 `EXIT:0` | 대상 |
| `monta-silence-trim-ui-prep` | 오디오 무음 감지 결과 `[{ start, end, level? }]`를 그대로 전달한다. 단위는 호출자 정의(초 또는 프레임), 모든 구간은 반열린 `[start, end)`, 값은 유한한 수·0 이상이어야 한다. | `silence-trim-ui.mjs` | `silenceTrim` | 16/16 | 원본 로그 `EXIT:0`(12-18 04:34), 맥2 재실행 16/16 `EXIT:0` | 대상 |
| `monta-speed-ramp-ui-prep` | **타임라인/렌더러**: `buildLayout` 또는 `getTimelineDuration`/`getTimelineFrameCount`로 출력 길이 산출, | `speed-ramp-ui.mjs` | `speedRamp` | 34/34 | 원본 로그 `EXIT:0`(12-17 23:18), 맥2 재실행 34/34 `EXIT:0` | 대상 |
| `monta-split-pip-layout-ui-prep` | **편집 상태 스토어**: 프로젝트/타임라인 상태에 `layout` 필드를 추가하고 `createLayout`으로 초기화. 변경은 `applyOp(state, op)`로만 수행하고 반환된 `{ state, inverse }`를 히스토리에 push, 되돌리기는 `applyOp(current, inve... | `split-pip-layout-ui.mjs` | `splitPipLayout` | 10/10 | 원본 로그 `EXIT:0`(12-18 02:43), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-stabilizer-ui-prep` | 클립 설정 상태: `DEFAULT_SETTINGS`로 초기화, 프리셋은 `applyPreset`, 세부 조정은 `patchSettings` 결과의 `settings`를 저장. | `monta-stabilizer-ui-prep.mjs` | `stabilizer` | 8/8 | 원본 로그 `EXIT:0`(12-18 02:49), 맥2 재실행 8/8 `EXIT:0` | 대상 |
| `monta-stabilizer-ui-prep2` | DOM/프레임워크 의존 없는 순수 모듈. 본체는 상태 객체를 만들어 UI·워커·AI 레시피가 같은 API를 호출하고, 렌더러는 `computeApplication` 결과만 소비한다. | `monta-stabilizer-ui-prep2.mjs` | `stabilizer2` | 12/12 | 원본 로그 `EXIT:0`(12-18 03:45), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-sticker-prep` | 본체 `scripts/sticker/`로 복사해 쓰는 것을 전제로 한다. 외부 패키지·이미지 다운로드 없음. | `sticker-plan.mjs` | `sticker` | 36/36 | 원본 로그 `EXIT:0`(12-17 20:11), 맥2 재실행 36/36 `EXIT:0` | 대상 |
| `monta-style-look-prep` | 테스트가 `./style-look-plan.mjs` 를 상대 import 하므로 두 파일의 상대 위치를 유지한다. | `style-look-plan.mjs` | `styleLook` | 49/49 | 원본 로그 `EXIT:0`(12-17 19:52), 맥2 재실행 49/49 `EXIT:0` | 대상 |
| `monta-subtitle-edit-ui-prep` | 상태 생성: `createState({ cues?, playheadMs?, filter? })` | `subtitle-edit-ui.mjs` | `subtitleEdit` | 26/26 | 원본 로그 `EXIT:0`(12-18 00:56), 맥2 재실행 26/26 `EXIT:0` | 대상 |
| `monta-subtitle-linebreak-ui-prep` | 자막 편집기 텍스트 필드: 저장 전 `wrapSubtitle(text, { maxCharsPerLine, maxLines, durationSec })` 호출해 `lines`를 줄바꿈 미리보기/적용 값으로 사용. 적용 시 `state.text`를 편집 값에 반영. | `subtitle-linebreak-ui.mjs` | `subtitleLinebreak` | 14/14 | 원본 로그 `EXIT:0`(12-18 05:04), 맥2 재실행 14/14 `EXIT:0` | 대상 |
| `monta-subtitle-speaker-label-ui-prep` | **Speaker registry state**: keep the frozen state (`{ version, labelsVisible, palette, speakers }`) alongside subtitle cue state; cue `speaker` maps to a speaker `id`. | `monta-subtitle-speaker-label-ui.mjs` | `subtitleSpeakerLabel` | 9/9 | 원본 로그 `EXIT:0`(12-18 07:58), 맥2 재실행 9/9 `EXIT:0` | 대상 |
| `monta-subtitle-style-preset-ui-prep` | 자막 스타일 UI: `state.presets`를 목록/편집 폼에 바인딩, 저장 시 `createPreset`/`renamePreset`/`clonePreset` 결과로 교체. | `subtitle-style-preset-ui.mjs` | `subtitleStylePreset` | 9/9 | 원본 로그 `EXIT:0`(12-18 04:48), 맥2 재실행 9/9 `EXIT:0` | 대상 |
| `monta-subtitle-timing-shift-ui-prep` | 순수 모듈: `subtitle-timing-shift-ui.mjs` (DOM·Node I/O·전역 상태 없음). UI 패널, 편집 스토어, AI API/레시피 핸들러 어디서든 import 가능. | `subtitle-timing-shift-ui.mjs` | `subtitleTimingShift` | 10/10 | 원본 로그 `EXIT:0`(12-18 04:56), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-template-library-ui-prep` | **패널 UI**: `createLibrary(catalog)`로 상태 생성 → `updateQuery`/`queryCatalog`로 목록 렌더링 → `selectTemplate`/`previewTemplate`/`cancelPreview`/`toggleFavorite`/`markUsed`로 상호작... | `template-library-ui.mjs` | `templateLibrary` | 23/23 | 원본 로그 `EXIT:0`(12-18 01:58), 맥2 재실행 23/23 `EXIT:0` | 대상 |
| `monta-text-counter-roll-ui-prep` | **에디터 프리뷰 / 렌더러**: 재생 시간으로 진행률 `p = clamp((t - startMs) / durationMs, 0, 1)`을 만든 뒤 `counterText(config, p)` 결과를 텍스트 레이어에 표시. | `monta-text-counter-roll-ui.mjs` | `textCounterRoll` | 11/11 | 원본 로그 `EXIT:0`(12-18 07:24), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-text-edit-ui-prep` | **편집 시작** — 클립 더블클릭/편집 버튼에서 `createTextEditSession({ text })` | `text-edit-session.mjs` | `textEdit` | 63/63 | 원본 로그 `EXIT:0`(12-17 20:31), 맥2 재실행 63/63 `EXIT:0` | 대상 |
| `monta-text-gradient-fill-ui-prep` | DOM/런타임 의존 없는 순수 ES 모듈(`text-gradient-fill-ui.mjs`). 본체에서는 아래 지점만 연결한다. | `text-gradient-fill-ui.mjs` | `textGradientFill` | 11/11 | 원본 로그 `EXIT:0`(12-18 06:14), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-text-kerning-leading-ui-prep` | 순수 ESM 모듈(`text-kerning-leading-ui.mjs`)로 DOM/프레임워크 의존이 없다. 브라우저 UI, 워커, Node 테스트, AI 레시피 실행기에서 동일하게 import한다. | `text-kerning-leading-ui.mjs` | `textKerningLeading` | 11/11 | 원본 로그 `EXIT:0`(12-18 05:49), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-text-shadow-outline-ui-prep` | **스타일 패널(텍스트/자막 인스펙터)**: 슬라이더·색상 입력을 `style`에 바인딩하고, 변경 시 `normalizeStyle`로 보정한 값만 상태에 반영. 그림자 프리셋 버튼은 `listShadowPresets()`로 렌더, 클릭 시 `applyShadowPreset`. | `text-shadow-outline-ui.mjs` | `textShadowOutline` | 14/14 | 원본 로그 `EXIT:0`(12-18 05:17), 맥2 재실행 14/14 `EXIT:0` | 대상 |
| `monta-text-typing-anim-ui-prep` | 애니메이션 시작 시 `buildTimeline(cfg)`으로 타임라인 생성(또는 저장된 JSON을 `deserializeTimeline`). | `text-typing-anim-ui.mjs` | `textTypingAnim` | 11/11 | 원본 로그 `EXIT:0`(12-18 05:36), 맥2 재실행 11/11 `EXIT:0` | 대상 |
| `monta-timeline-loop-playback-ui-prep` | 재생 틱마다: `const d = loop.onPlayhead(currentFrame)` → `d.action === 'loop'`이면 플레이어를 `d.nextFrame`으로 시크, `'stop'`이면 정지, `'continue'`면 계속. | `loop-playback-ui.mjs` | `timelineLoopPlayback` | 10/10 | 원본 로그 `EXIT:0`(12-18 04:09), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-timeline-minimap-ui-prep` | **맵 생성**: 타임라인 전체 길이 `duration`, 미니맵 렌더 폭 `width`, 최소 뷰포트 폭 `minViewportMs`로 `createMinimapMap()`을 만든다. 타임라인 길이/리사이즈 시 재생성한다. | `timeline-minimap-ui.mjs` | `timelineMinimap` | 12/12 | 원본 로그 `EXIT:0`(12-18 04:25), 맥2 재실행 12/12 `EXIT:0` | 대상 |
| `monta-timeline-ruler-grid-ui-prep` | DOM 의존 없는 순수 모듈. 본체 타임라인의 **눈금자·격자 간격 계산에만** 사용하고, 자석 스냅·줌/스크롤 상태는 본체가 소유한다. | `timeline-ruler-grid-ui.mjs` | `timelineRulerGrid` | 14/14 | 원본 로그 `EXIT:0`(12-18 05:31), 맥2 재실행 14/14 `EXIT:0` | 대상 |
| `monta-timeline-thumb-wave-ui-prep` | **클립 렌더러 (타임라인 트랙/클립 컴포넌트)** | `timeline-thumb-wave-layout.mjs` | `timelineThumbWave` | 32/32 | 원본 로그 `EXIT:0`(12-17 20:59), 맥2 재실행 32/32 `EXIT:0` | 대상 |
| `monta-timeline-zoom-scroll-ui-prep` | **줌 UI**: 휠·핀치·키보드 이벤트를 그대로 `controller.handleInput(eventLike)`에 넘기거나, `normalizeZoomInput()`으로 정규화한 뒤 `zoomAt`/`zoomAtPlayhead`/`zoomBy`를 호출. 앵커 고정 스크롤 보정은 모듈이 수행한다. | `timeline-zoom-scroll.mjs` | `timelineZoomScroll` | 30/30 | 원본 로그 `EXIT:0`(12-17 22:00), 맥2 재실행 30/30 `EXIT:0` | 대상 |
| `monta-track-header-control-prep` | **트랙 상태 소스**: 타임라인 스토어의 트랙 배열을 `createState(tracks)`로 감싸거나 동일 shape(`id, kind, locked, muted, hidden, solo, height, collapsed, expandedHeight`)을 유지. | `track-header-control.mjs` | `trackHeaderControl` | 29/29 | 원본 로그 `EXIT:0`(12-17 21:37), 맥2 재실행 29/29 `EXIT:0` | 대상 |
| `monta-track-header-ui-prep` | UI(트랙 헤더 컴포넌트)는 `state.tracks`를 렌더하고, 각 버튼 핸들러에서 `toggleFlag`/`renameTrack`/`setHeight`/`setColor`/`moveTrack` 결과의 `state`를 스토어에 커밋. | `track-header-ui.mjs` | `trackHeader` | 10/10 | 원본 로그 `EXIT:0`(12-18 04:05), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-track-lock-mute-solo-bulk-ui-prep` | DOM/프레임워크 의존 없는 순수 모듈. 상태는 `{ version, tracks: [{ id, kind, locked, muted, solo, ... }] }`. | `track-lock-mute-solo-bulk-ui.mjs` | `trackLockMuteSoloBulk` | 9/9 | 원본 로그 `EXIT:0`(12-18 05:13), 맥2 재실행 9/9 `EXIT:0` | 대상 |
| `monta-track-name-color-bulk-ui-prep` | 일괄 편집 패널: 입력 변경 시 `previewBulkEdit`로 목록 갱신, 적용 시 `applyBulkEdit` 결과의 `tracks`를 트랙 스토어에 반영하고 `inverse`를 undo 스택에 push. | `track-name-color-bulk-ui.mjs` | `trackNameColorBulk` | 15/15 | 원본 로그 `EXIT:0`(12-18 05:06), 맥2 재실행 15/15 `EXIT:0` | 대상 |
| `monta-transition-duration-drag-ui-prep` | `const next = dragDuration(state, e.movementX ?? dx, { snap })` | `transition-duration-drag-ui.mjs` | `transitionDurationDrag` | 23/23 | 원본 로그 `EXIT:0`(12-18 05:41), 맥2 재실행 23/23 `EXIT:0` | 대상 |
| `monta-transition-prep` | 본체 `scripts/transition/`로 복사해 쓰는 것을 전제로 한다. | `transition-plan.mjs` | `transitionPlan` | 41/41 | 원본 로그 `EXIT:0`(12-17 19:41), 맥2 재실행 41/41 `EXIT:0` | 대상 |
| `monta-transition-ui-prep` | DOM·프레임워크 의존 없는 순수 모듈. 상태는 `{ [cutId]: TransitionRecord }` 불변 객체이며 | `transition-ui.mjs` | `transitionUi` | 9/9 | 원본 로그 `EXIT:0`(12-18 04:06), 맥2 재실행 9/9 `EXIT:0` | 대상 |
| `monta-voiceover-record-ui-prep` | **세션 생성**: 녹음 버튼 클릭 시 현재 타임라인/플레이헤드/입력 장치로 `createSession({ id?, targetTrackId, startFrame, inputDeviceId, sampleRate, channels, countdownSec, fps, script })` 호출. 반환 `... | `voiceover-record-ui.mjs` | `voiceoverRecord` | 61/61 | 원본 로그 `EXIT:0`(12-18 01:30), 맥2 재실행 61/61 `EXIT:0` | 대상 |
| `monta-workspace-dock-ui-prep2` | 편집 화면 컨테이너가 `createState()`로 상태를 보관하고, 레이아웃이 바뀔 때만 다시 렌더한다. | `workspace-dock-ui.mjs` | `workspaceDock2` | 10/10 | 원본 로그 `EXIT:0`(12-18 02:40), 맥2 재실행 10/10 `EXIT:0` | 대상 |
| `monta-timeline-thumb-wave-ui-prep2` | **타임라인 클립 렌더러** — 클립 박스의 썸네일 스트립과 파형 오버레이를 그리기 직전에 `computeClipOverlayLayout()` 호출. | `monta-timeline-thumb-wave-ui-prep2.mjs` | `timelineThumbWave2` | 47/47 | 원본 로그 `EXIT:1`(rate limit), 맥2 재실행 47/47 `EXIT:0` | 대상 |

- 원본 `INTEGRATION.md` 105개를 `docs/modules/<모듈명>.md`에 바이트 동일하게 보존했다(각 문서에 본체 연결 지점 포함).
- 루트 `INTEGRATION.md`에 배치 AX 105개 모듈의 본체 연결 지점을 요약했다(기존 AW 3개 요약은 유지).
- 원본 소스 105파일·보존 문서 105개는 원본과 바이트 동일, 테스트 105개는 import 경로 1행만 조정했다.
- `monta-timeline-thumb-wave-ui-prep`(원본, 32 tests, 로그 EXIT:0)와 `monta-timeline-thumb-wave-ui-prep2`(재등록본, 47 tests, 로그 EXIT:1·재실행 EXIT:0)는 API가 다른 별개 모듈로 둘 다 채택했다.
- `monta-stabilizer-ui-prep`(초기 설정 API)와 `monta-stabilizer-ui-prep2`(상태 머신·적용 API)는 구현·API가 다른 별개 모듈로 둘 다 채택했다(소스 파일명 충돌은 디렉토리명 기반 파일명으로 해소).
- `monta-clip-slip-slide-ui-prep`(정수 프레임 상태 편집)와 `monta-clip-slip-slide-trim-ui-prep`(초 단위 슬립/슬라이드 트림 레시피)도 API가 다른 별개 모듈로 둘 다 채택했다.
- `monta-transition-prep`(전환 계획·ffmpeg 필터 플랜)과 `monta-transition-ui-prep`(컷별 전환 레코드 상태)도 별개 모듈로 둘 다 채택했다.

## 2. 지시서 명시 대상 및 신규 모듈 탐색 처리

- 지시서 명시 대상 3건은 이미 A~AW에 통합돼 있어 **중복 통합하지 않았다**:
  1. 타임라인 클립 드래그 이동·트랙 이동 재등록 → `monta-timeline-clip-drag-move-ui-prep`은 배치 AV에 통합(`src/modules/monta-timeline-clip-drag-move.mjs`, `timelineClipDragMove`).
  2. 트랙 이동(트랙 순서 드래그) → `monta-track-reorder-drag-ui-prep`은 배치 O에 통합(`src/modules/monta-track-reorder-drag-ui.mjs`, `trackReorderDrag`).
  3. 픽돌이 클립 이름 일괄 변경 → `monta-integrate-pikdori-rename`은 배치 AW에 통합(`src/modules/clip-rename.mjs`, `clipRename`).
- AW 실행 시점 이후 새로 완료된 모듈은 없었다(이후 생성물은 AW 검수 보고서·AX 통합 저장소·로그·프롬프트뿐).
- 대신 `~/cb-work/`에서 **A~AW 어느 배치 보고서에도 통합·언급되지 않은 완료 모듈**을 전수 탐색해 105개를 통합했다. 선정 기준:
  - `monta-*` 디렉토리이며 테스트 가능한 순수 모듈 소스(`*.mjs`, `*.test.mjs`)와 `INTEGRATION.md`가 존재
  - 원본 완료 로그가 `EXIT:0`(단, `monta-timeline-thumb-wave-ui-prep2`는 원본 로그 `EXIT:1`이나 맥2 재실행 47/47 `EXIT:0`으로 지시서의 완료 취급 규칙 적용)
  - A~AW 통합 배치 보고서에 디렉토리명이 없고, 통합 모듈 파일명·네임스페이스와 충돌하지 않음
- 105개 전부 원본 디렉토리에서 `node --test`를 재실행해 실패 0을 확인한 뒤 복사했다.

## 3. 통합 구조

- `src/modules/` — 기존 AW 73개 + AX 신규 105개 = 178개 엔트리
- `src/index.mjs` — 기존 73개 + AX 신규 105개 네임스페이스 export = 178개(중복 0, export 대상 파일 누락 0)
- `tests/` — 기존 74개(AW 모듈 테스트 73 + index 스모크) + AX 신규 모듈 테스트 105개 = 179개
- `tests/index.test.mjs` — 네임스페이스 목록 178개로 갱신 + AX 신규 105개 네임스페이스 스모크 테스트 추가(총 179 tests)
- `docs/modules/` — 기존 73개 + AX 신규 105개 = 178개
- 루트 `INTEGRATION.md` — 기존 AW 연결 지점 유지 + AX 105개 모듈 연결 지점 표 추가
- `package.json` — `name: monta-integrate-batch-ax`, `type: module`, `npm test` = `node --test`

## 4. 파일명·export 이름 충돌 및 테스트 조정

- 파일명: 신규 105개 모듈·테스트·문서 파일명 모두 기존 AW 73개 및 상호 충돌 없음.
- 소스 파일명이 겹치는 2쌍은 디렉토리명 기반 파일명으로 분리했다:
  - `stabilizer-ui.mjs` 2개 → `monta-stabilizer-ui-prep.mjs`, `monta-stabilizer-ui-prep2.mjs`
  - `timeline-thumb-wave-layout.mjs` 2개 → `timeline-thumb-wave-layout.mjs`, `monta-timeline-thumb-wave-ui-prep2.mjs`
- export 이름 충돌: 신규 105개는 모듈별 네임스페이스로 분리해 기존 73개 및 상호 top-level 충돌 0(네임스페이스 178개 중복 0). 내부 공개 export 이름은 다수 겹치지만 네임스페이스 격리로 안전하다.
- 테스트 조정: 신규 테스트 105개 모두 `tests/` 이동에 따라 `./<원본 모듈>.mjs` → `../src/modules/<통합 모듈>.mjs` import 경로 1행만 조정했다(그 외 diff 0).
- 기존 AW 73개 모듈·테스트·문서는 변경하지 않았다(수정 파일은 `package.json`, `src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`뿐).

## 5. 전수 테스트 결과

실행: `node --test` (작업 위치 루트, Node v26.8.1), 개별 모듈 재실행 후 전체 실행

- 총 테스트: 3448
- 통과: 3448
- 실패: 0
- cancelled/skipped/todo: 0
- exit code: 0
- 전체 로그: `/tmp/batch-ax-test.log`
- 내역: AW 누적 883 + AX 신규 모듈 테스트 2460 + index 스모크 신규 105 = 3448
- `tests/index.test.mjs`: 179 tests / 179 pass / 0 fail, EXIT:0 (`/tmp/batch-ax-index-test.log`)
- 신규 모듈 105개 개별 재실행 합계: 2460 tests / 2460 pass / 0 fail (최소 6, 최대 76 tests/모듈)

## 6. 제외 사유

- **A~AW 기통합분 중복 제외**: AW 누적 73개(AN~AW 계보)와 A~AM 개별 배치 통합분. 특히 지시서 명시 대상인 트랙 순서 드래그(배치 O), 타임라인 클립 드래그 이동(배치 AV), 픽돌이 클립 이름 일괄 변경(배치 AW), 사운드 정렬 A/B 미리듣기·최근 프로젝트 자동복구 배너(배치 AW)는 재통합하지 않았다.
- **모듈이 아닌 디렉토리 제외**: `monta-*-workflow`, `monta-*-edit`, `monta-*-catalog`, `monta-*-templates`, `monta-*-cheatsheet`, `monta-*-notes`, `monta-*-support`, `monta-*-kit`, `monta-*-qc`, `monta-*-guide` 등 소스·테스트가 없는 가이드/워크플로 문서 디렉토리(약 79개).
- **작업/검수/통합 저장소 제외**: `monta-integrate-batch-*`, `monta-review-batch-*`, `monta-fix-*`, `monta-fix-batch-*`, `logs`, `prompts`, `monta-media-manager` 등 모듈 산출물이 아닌 디렉토리.
- **기통합 디렉토리 내부 초안 파일 제외**: `monta-audio-pan-balance-ui-prep/pan-balance-ui.mjs`, `monta-vignette-grain-ui-prep/vignette-grain-ui.mjs` 등은 이미 통합된 최종 모듈의 초안으로 보고 별도 모듈로 세지 않았다.
- **미완료 제외**: 없음. `monta-timeline-thumb-wave-ui-prep2`는 원본 로그 `EXIT:1`이었으나 맥2 재실행 47/47 `EXIT:0` 증거로 완료 취급해 포함했다.

## 7. 플랫폼 원칙(맥 기준) 확인

- 신규 105개 모두 DOM·프레임워크·Node 전용 API 의존 없는 순수 ESM이다. `process.platform`·`node:path`·`node:fs`·OS 분기·경로 구분자·인코더·단축키 바인딩 코드는 없다.
- `timeline-loop-playback-ui-prep`의 `window`는 DOM 전역이 아니라 함수 내부 지역 변수(`const window = this.playback`)임을 확인했다.
- `Date.now`/`new Date`(3개), `Intl.Segmenter`(2개)는 표준 JS 내장이며 시간·언어 경계는 호스트 주입/기본값으로 문서화돼 있다. 경로·인코더·단축키 차이는 각 모듈 `INTEGRATION.md`의 호스트 어댑터 경계에 위임한다.
- 맥 전용 코드·경로·단축키 분기 없음(플랫폼 의존 없음). Windows·Linux 빌드·테스트는 수행하지 않았다(원칙 준수).

## 8. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**:
  - AX 신규 105개 모듈 전체 — `src/modules/` 105파일, `tests/` 105파일, `docs/modules/` 105파일(각 원본 바이트 동일, 테스트 import 1행 제외)
  - `src/index.mjs` AX 105개 네임스페이스 export(누적 178개)
  - `tests/index.test.mjs` 네임스페이스 목록 178개·AX 스모크 105건
  - 루트 `INTEGRATION.md` AX 105개 본체 연결 지점 표
  - `INTEGRATION-REPORT.md` 수치·제외 사유·플랫폼 주장
- AW 기통합 73개 모듈은 AW 검수(`~/cb-work/monta-review-batch-aw/REVIEW-REPORT.md`)에서 확인된 기통합분이며 이번 AX 변경분은 없다.
