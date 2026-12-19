# 속도 램프 UI 모듈 통합 메모

파일: `speed-ramp-ui.mjs` (순수 ES 모듈, DOM/IO 없음), `speed-ramp-ui.test.mjs` (`node --test`).
모든 좌표·길이는 **프레임 단위 연속값**이며, 반환 객체는 불변(입력 curve 미수정)이다.

## 본체 연결 지점

1. **클립 데이터**: `clip.speedRamp = curve` (또는 기존 speed 필드를 curve로 마이그레이션).
   - `curve = { sourceDuration, segments:[{ id, start, end, speed, direction, kind, duration? }] }`
   - `kind:'speed'` speed 0.1~10, `direction:'forward'|'reverse'`
   - `kind:'freeze'` speed 0, `duration`(타임라인 프레임 정수 ≥1), `start` 프레임 고정
   - 구간은 `[0, sourceDuration)`을 빈틈/겹침 없이 정렬해야 함.
2. **타임라인/렌더러**: `buildLayout` 또는 `getTimelineDuration`/`getTimelineFrameCount`로 출력 길이 산출,
   `mapSourceToTimeline`·`mapTimelineToSource`(연속 좌표), `mapTimelineToSourceFrame`·`mapSourceToTimelineFrame`(정수 인덱스)로 프레임 매핑.
3. **UI 캔버스/패널**: `computeUiState(curve, { selectedSegmentId, width, height, padding })`
   - `handles[]`의 `x/y`(0..1, y는 로그 스케일)와 `pixel.{x,y}`, `selected`, `locked` 사용.
   - 드래그 확정 시 `dragSegmentBoundary` / `dragHandle`(경계), `dragSegmentSpeed`(배율).
   - 실패 시 `reason.code`(`MIN_SEGMENT_LENGTH`, `BOUNDARY_LOCKED`, `NON_INTEGER_FRAME`, `OUT_OF_RANGE`, `FREEZE_SEGMENT`, `INVALID_*`)를 그대로 토스트/가이드에 표시.
   - 배율 스냅 UI는 `SPEED_SNAP_PRESETS`와 `snapSpeedMultiplier`/`getSnapStops` 사용.
4. **오디오 트랙**: 속도 변경/드래그 확정 후 `buildAudioPlan(curve, { pitchMode, audio:{present, timelineFrames}, toleranceFrames })` 호출.
   - `effectivePitchMode`: `original`(변화 없음) | `preserve` | `resample` | `none`(오디오 없음)
   - `mismatch`: `kind`(`match`/`audio-shorter`/`audio-longer`), `deltaFrames`
   - `muteRecommended`/`muteReasons`(`FREEZE_SEGMENT`, `EXTREME_SLOW_SPEED`, `EXTREME_FAST_SPEED`, `AUDIO_LENGTH_MISMATCH`), `muteSegmentIndices`
5. **프리셋/레시피**: `createPresetCurve(name, opts)` / `applyPreset(curve, name, opts)` — `constant`, `accelerate`, `decelerate`.
6. **API/AI 레시피**: UI 없이 1~5 함수를 그대로 호출하고 `{ok, curve|errors}` / `{ok, reason}` 구조를 반환하면 동일 동작.

## 사용 예

```js
import { createPresetCurve, computeUiState, dragSegmentBoundary, buildAudioPlan } from './speed-ramp-ui.mjs';

const r = createPresetCurve('accelerate', { sourceDuration: 300, steps: 4, startSpeed: 0.5, endSpeed: 2 });
if (!r.ok) return r.errors;
const ui = computeUiState(r.curve, { selectedSegmentId: 'seg-1', width: 640, height: 160, padding: 12 });
const drag = dragSegmentBoundary(r.curve, 1, 'start', 80, { minSegmentFrames: 6 });
if (!drag.ok) showReason(drag.reason); // {code, message, actual, required, segmentIndex}
const audio = buildAudioPlan(drag.curve, { pitchMode: 'auto', audio: { present: true, timelineFrames: 200 } });
```

## 통합 시 주의점

- **프레임 경계**: 구간 start/end는 정수, 첫 구간 start=0, 마지막 end=sourceDuration. 경계 이동은 인접 구간을 함께 갱신하며 `minSegmentFrames` 미만이면 거부된다.
- **프리즈**: 소스 구간을 소비하지만 타임라인 길이는 `duration`으로 고정, 매핑은 `start` 프레임 고정. 프리즈 구간에는 연속 오디오가 없으므로 해당 구간 음소거를 권고한다.
- **역방향**: 타임라인 0이 소스 `end`에서 시작하며, 경계 좌표는 다음 구간에 귀속된다(연속 좌표계). 정수 프레임은 `mapTimelineToSourceFrame` 사용.
- **길이 불일치**: `audio.timelineFrames`는 현재 타임라인에 붙은 오디오 길이(정수)와 `getTimelineFrameCount`(올림) 비교. 기본 허용 오차 1프레임.
- **피치/음소거 임계값**: 기본 `pitchMode:'auto'`는 속도/역방향/프리즈가 있으면 `preserve`. 보존 품질·음소거 권고 임계(0.25~4)는 옵션으로 조정 가능.
- **검증 우선**: 외부 입력(저장 데이터·AI 레시피)은 `createSpeedCurve` 또는 `validateCurve`로 통과시킨 뒤 사용.
