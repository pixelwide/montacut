# scene-detect-split-ui 통합 메모

DOM·프레임워크 의존 없는 순수 모듈입니다. 시간 단위는 **초(second)**, 원본 타임라인 범위는 `[0, duration]`입니다. 모든 함수는 입력을 변경하지 않으며 새 객체를 반환합니다. UI 핸들러와 AI/API 호출이 같은 함수를 공유합니다.

## 파일
- `scene-detect-split-ui.mjs` — 후보 모델·검토 상태·분할 계획·화면 상태
- `scene-detect-split-ui.test.mjs` — `node --test scene-detect-split-ui.test.mjs` (64개)

## 본체 연결 지점

### 1) 감지 결과 → 후보 모델
`scripts/scene/planner.mjs`의 `analyzeMontage()` 결과를 그대로 넣을 수 있습니다.
```js
import { createCandidateModel, setModelThreshold } from './scene-detect-split-ui.mjs';

const model = createCandidateModel(analysis.candidates, {
  duration: analysis.duration,
  fps: 30,
  minSceneLength: analysis.settings.minSceneSec,
  threshold: 0.5,
});
```
- `normalizeCandidates(raw, { duration, fps })` — `t`/`time`/`position`/`frameIndex` 위치 검증, `confidence` 0~1 검증(실패 항목은 `rejected[{ index, reason }]`), 동일 위치 중복 제거(높은 신뢰도 유지).
- `applyMinSceneLength(candidates, { duration, minSceneLength })` — 최소 씬 길이 미만 구간의 후보를 병합/제거. 내부 후보는 낮은 신뢰도 제거(동률이면 뒤쪽 제거), 시작·끝 경계는 후보 제거(`mergedInto: null`).
- `createCandidateModel(raw, options)` — 정규화 → 최소 길이 병합 → 임계값 채택/제외(`confidence >= threshold`). 반환: `{ duration, fps, minSceneLength, threshold, candidates, merged, rejected, duplicates, counts, sourceCandidates }`.
- `setModelThreshold(model, threshold)` / `recomputeModel(model, { threshold, minSceneLength })` — 슬라이더 변경 시 채택/제외 재계산, `merged` 재계산, 모델의 수동 결정은 기본 보존.

### 2) 검토 상태 (타임라인/패널 커맨드)
```js
import {
  createReviewState, acceptCandidate, excludeCandidate, addManualCandidate,
  moveCandidate, nudgeCandidate, selectCandidate, acceptAll, excludeAll,
  setReviewThreshold, undo, snapshotState, restoreSnapshot,
} from './scene-detect-split-ui.mjs';

let state = createReviewState(model); // 또는 createReviewState(analysis, { fps: 30 })
state = acceptCandidate(state, id).state;
```
- 반환 규약: `{ state, ok, changed, reason, details?, changedIds?, previous?, candidate? }`.
  - 거부 시 `ok:false`와 `reason`(예: `candidate_not_found`, `invalid_decision`, `boundary_position`, `invalid_position`, `invalid_confidence`, `duplicate_id`, `min_gap_violation`, `nothing_to_undo`). `min_gap_violation`의 `details`에 `neighborId`/`edge`/`side`/`gap`/`minSceneLength`.
- `setDecision / acceptCandidate / excludeCandidate / toggleDecision` — 후보별 수동 채택·제외.
- `addManualCandidate(state, time | { time, confidence?, id?, decision? }, options?)` — 수동 추가(기본 채택, `manual-1…` 결정적 id, 추가 후 선택). 경계·최소 간격 위반 시 거부.
- `moveCandidate(state, id, newTime)` / `nudgeCandidate(state, id, delta)` — 위치 미세조정. 인접 후보와 클립 시작/끝 모두 최소 간격 검사.
- `selectCandidate(state, id | null)` — 선택 후보 강조(히스토리 미적용).
- `bulkSetDecision / acceptAll / excludeAll` — 일괄 채택/해제(대상 `ids` 필터 가능). 한 번의 스냅샷으로 되돌리기 가능.
- `setReviewThreshold(state, threshold, { preserveManual })` — 자동 결정만 재계산, 수동 결정 보존.
- `undo(state)` — `history` 스택(최대 100)에서 이전 스냅샷 복원. `snapshotState` / `restoreSnapshot`으로 외부 undo/redo 스택에도 연결 가능.

### 3) 분할 연산 (타임라인 클립 분할)
```js
import { buildSplitPlan, validateSplitPlan } from './scene-detect-split-ui.mjs';

const plan = buildSplitPlan(state, { fps: 30, sourceOffset: 0, sourceClipId: clipId });
if (plan.valid) applyClipRanges(plan.clips); // 호스트에서 실행
```
- 채택된 후보만 분할 지점으로 사용(제외 후보 무시). 수동 추가 후보 포함.
- 반환: `{ cuts, clips, cutCount, clipCount, totalDuration, sourceDuration, invariant, issues, valid }`.
  - 각 클립: `{ index, start, end, duration, sourceStart, sourceEnd, sourceDuration, sourceClipId, startCutId, endCutId, startFrame, endFrame, startTimecode, endTimecode }`.
  - `sourceStart/sourceEnd`에 원본 타임코드 보존(`sourceOffset`으로 원본 타임라인 시작 오프셋 반영). `fps` 지정 시 프레임/타임코드(`HH:MM:SS:FF`) 포함, 미지정 시 `HH:MM:SS.mmm`.
- `validateSplitPlan(plan, { duration })` — 구간 길이·총 길이 불변, 연속성, 원본 타임코드 길이 검증. 이슈 코드: `clip_duration_mismatch`, `source_time_mismatch`, `non_contiguous`, `duration_mismatch`, `bounds_mismatch`, `negative_duration`, `invalid_clip`.
- `buildSplitPlan` 이슈 코드: `cut_at_boundary`, `cut_out_of_range`, `duplicate_cut`, `min_scene_violation`.
- `formatTimecode(seconds, fps?)` — 타임코드 문자열 생성.

### 4) 화면 상태 (타임라인 마커·패널)
```js
import { getScreenState, getConfidenceTier, CONFIDENCE_TIERS } from './scene-detect-split-ui.mjs';

const screen = getScreenState(state);
```
- 반환: `{ duration, threshold, minSceneLength, markers, selectedId, selectedMarker, acceptedCutTimes, splitPreview, counts, canUndo, undoDepth }`.
- `markers[]`: `{ id, time, position, positionRatio, frameIndex, confidence, tier, tierLabel, color, decision, accepted, decisionSource, manual, selected, kind, source }` (시간 오름차순).
- 신뢰도 색상 단계: `high`(≥0.75, `#22c55e`) / `medium`(≥0.5, `#f59e0b`) / `low`(<0.5, `#ef4444`). `getScreenState(state, { thresholds: { high, medium } })`로 조정 가능.
- 선택 후보는 `markers[].selected === true` 및 `selectedMarker`로 강조. `splitPreview`는 `{ cutCount, clipCount }`.

## AI/API 경로
DOM 이벤트 없이 같은 함수를 순서대로 호출합니다.
```js
let state = createReviewState(analysis, { fps: 30, threshold: 0.5 });
state = setReviewThreshold(state, 0.7).state;
state = excludeCandidate(state, candidateId).state;
state = moveCandidate(state, candidateId, 4.2).state;
state = addManualCandidate(state, 8.5).state;
const plan = buildSplitPlan(state, { fps: 30 });
const screen = getScreenState(state);
```

## 주의점
- **duration 필수**: `createCandidateModel`/`normalizeCandidates`/`buildSplitPlan`에 `duration`이 필요합니다. planner 결과 객체를 넘기면 `duration`을 자동 추출합니다.
- **초 단위**: 본체 `JsonClip`의 `src_range`/`tl_range`(rational time)와 연결할 때 초↔프레임 변환은 호출부에서 수행하세요. `fps`를 넘기면 `frameIndex`/`startFrame`/`endFrame`/타임코드를 함께 산출합니다.
- **경계 후보**: `0`/`duration` 위치 후보는 최소 길이 병합에서 제거되며, 분할 계획에서는 `cut_at_boundary` 이슈로 무시됩니다.
- **최소 간격 검사 범위**: 기본은 활성 후보 전체 기준입니다. 채택 후보만 기준으로 삼으려면 `validateGap`/`addManualCandidate`/`moveCandidate`에 `{ acceptedOnly: true }`를 전달하세요.
- **수동 결정 보존**: `setReviewThreshold`/`setModelThreshold`는 `decisionSource === 'manual'`인 결정을 기본 보존합니다(`preserveManual: false`로 초기화). 일괄 채택/해제도 수동 결정으로 기록됩니다.
- **불변성**: 명령 함수는 입력 `state`를 변경하지 않습니다. 반드시 반환된 `result.state`를 저장하세요. 거부 결과는 원래 `state` 참조를 그대로 돌려줍니다.
- **히스토리**: 선택(`selectCandidate`)은 히스토리를 쌓지 않습니다. 그 외 명령은 성공 시에만 스냅샷을 쌓으며 최대 `MAX_HISTORY`(100)개를 유지합니다.
