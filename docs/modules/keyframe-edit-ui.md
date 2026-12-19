# 몬타컷 키프레임 편집 UI — 연동 문서

의존성 없는 Node ESM 순수 모듈입니다. DOM·파일·네트워크·환경 변수에 접근하지 않으므로
그래프 에디터 UI와 AI 명령 핸들러가 같은 API를 그대로 호출할 수 있습니다.
입력 객체는 변경하지 않으며 같은 입력은 항상 같은 결과를 냅니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `keyframe-edit-ui.mjs` | 트랙 모델·보간·편집 계획·그래프 표시 상태 모듈 |
| `keyframe-edit-ui.test.mjs` | `node --test` 테스트 47건 |
| `INTEGRATION.md` | 본 문서 (연결 지점·API 요약) |

실행: `node --test`

## 데이터 모델

```js
// 트랙 (속성별 1개)
{
  property: 'opacity', // x, y, width, height, rotation, opacity, volume
  keyframes: [
    {
      id: 'kf-1',            // 문자열|숫자, 없으면 결정적 생성
      time: 0.5,             // 초, 클립과 같은 시간 기준(로컬/타임라인 무관)
      value: 80,             // 속성 단위(%·px·°), 속성 범위로 클램프
      interpolation: 'linear', // linear|easeIn|easeOut|easeInOut|step|bezier
      easing: null,          // bezier일 때 { x1, y1, x2, y2 }
    },
  ],
}
```

클립 범위는 `{ start, end }`(또는 `{ start, duration }`, `[start, end]`, duration 숫자)로 받습니다.
키프레임 시간은 클립 범위와 같은 시간 도메인이어야 하며, 범위 밖이면 경계로 클램프됩니다.

## API 요약

```js
import {
  KEYFRAME_PROPERTIES, KEYFRAME_PROPERTY_KEYS, INTERPOLATION_TYPES, SNAP_TARGET_TYPES,
  getKeyframeProperty, normalizeClipRange, normalizeInterpolation,
  normalizeBezierHandles, cubicBezierEasing, applyEasing,
  normalizeTrack, evaluateTrack,
  planSelectionChange, planMoveKeyframes, planDeleteKeyframes, planDuplicateKeyframes,
  planKeyframeEdit,
  computeGraphView, timeToPixelX, valueToPixelY, pixelXToTime, pixelYToValue,
} from './keyframe-edit-ui.mjs';
```

- **정규화** `normalizeTrack(track, { clipRange?, epsilon?, clampValues? })` →
  `{ ok, status, track, issues, reasonCodes, stats }`.
  시간순 안정 정렬, `epsilon`(기본 1e-6) 이내 중복 시간은 **나중 입력 우선** 병합,
  시간/값 클램프, 누락·중복 id 보정, 미지 보간은 `linear` 대체(경고).
  비유한 time/value 키프레임은 오류로 제외(`ok:false`).
- **보간** `evaluateTrack(track, time, options?)` →
  `{ ok, value, empty, segment: { fromId, toId, interpolation, progress, easedProgress } | null, issues }`.
  구간 밖은 첫/마지막 값 유지, 키프레임과 같은 시간은 해당 키프레임 값,
  구간 보간은 시작 키프레임의 `interpolation/easing` 사용. `step`은 다음 키프레임 전까지 시작값 유지.
  `easeIn=t²`, `easeOut=1-(1-t)²`, `easeInOut` 2차 대칭 곡선.
- **베지어** `normalizeBezierHandles(handles)` → 동결된 `{ x1, y1, x2, y2 }`.
  x는 0..1 클램프, `x1 > x2`면 제어점 교환, y는 -4..4 클램프, 6자리 반올림.
  `cubicBezierEasing(handles, t)`는 x(u)=t를 이분법으로 푼 y(t).
- **선택** `planSelectionChange(track, currentSelection, action, options?)` →
  `{ ok, status, issues, reasonCodes, selection, previousSelection, added, removed, changed }`.
  `action.type`: `replace|add|remove|toggle|clear|all|invert|range`(`range`는 `startTime/endTime`).
  결과 `selection`은 항상 트랙 시간순.
- **이동** `planMoveKeyframes(track, { selection, deltaTime, deltaValue, clipRange, playhead, snap, snapThreshold, snapTargets, epsilon, clampValues })` →
  `{ ok, status, issues, reasonCodes, selection, selectionAfter, changes, snap, delta, nextTrack, changed }`.
  다중 선택은 동일 delta 공유. 스냅 대상: 플레이헤드, 클립 시작/끝, **선택되지 않은** 다른 키프레임,
  사용자 `snapTargets: [{ time, type, id? }]`. 가장 가까운 이동 키프레임 1개를 기준으로 전체에 동일 보정.
  거리 동률 시 우선순위: 플레이헤드 > 클립 시작 > 클립 끝 > 키프레임 > 사용자.
  `snap:false`로 비활성, `snap:{ threshold, playhead, clipBounds, keyframes }`로 세부 제어.
- **삭제** `planDeleteKeyframes(track, { selection, clipRange?, epsilon? })` →
  `{ ok, status, issues, reasonCodes, selection, selectionAfter, removed, removedIds, nextTrack, changed }`.
- **복제** `planDuplicateKeyframes(track, { selection, offsetTime=0.1, offsetValue=0, clipRange?, epsilon?, clampValues? })` →
  `{ ok, status, issues, reasonCodes, selection, selectionAfter, added, changes, nextTrack, changed }`.
  복사본 id는 `${원본id}-copy`, 충돌 시 `-copy-2`…로 결정적 생성. 원본 뒤에 추가되며 동일 시간이면 복사본이 병합 우선.
- **디스패처** `planKeyframeEdit(track, command, options?)`:
  `command.type`이 `select|move|delete|duplicate`면 해당 계획에 위임하고 `type`을 덧붙여 반환.
  `select`는 `command.action` 또는 `{ ids }`/`{ mode }`를 받고 `currentSelection`을 현재 선택으로 사용.
- **그래프 표시** `computeGraphView(track, { width=640, height=240, padding?, clipRange?, selection?, selectedIds?, valueRange?, timeRange?, showHandles='selected'|'all'|'none', includeEasingOvershoot=true, minValueSpan=1, minTimeSpan=0.1, valuePaddingRatio=0.1, timePaddingRatio=0, epsilon?, clampValues? })` →
  `{ ok, status, issues, property, def, plot:{left,top,width,height,right,bottom}, timeRange:{start,end}, valueRange:{min,max}, keyframes:[{ id, time, value, interpolation, easing, selected, x, y, hasHandles, handleVisibility, handles:{in,out} }], handlesVisibleAny, autoFit }`.
  값 범위는 키프레임 값 + 베지어 오버슈트(제어점 y) 기준 자동 맞춤(평탄하면 `minValueSpan` 확장, 패딩 비율 적용).
  시간 범위는 `timeRange` > `clipRange` > 키프레임 범위(+최소 폭 확장) 순.
  y는 위로 갈수록 큰 값(반전). 핸들은 bezier 구간에만 존재하며 `showHandles:'selected'`면 선택 키프레임의 인접 핸들만 노출.
- **좌표 변환** `timeToPixelX(view, time)`, `valueToPixelY(view, value)`, `pixelXToTime(view, x)`, `pixelYToValue(view, y)`.
  픽셀 좌표는 소수 4자리로 반올림.

## 본체 연결 지점

1. **그래프 에디터 렌더링**: 선택 클립의 속성별 트랙을 `normalizeTrack`으로 정규화한 뒤
   `computeGraphView`의 `plot/keyframes/handles`를 그대로 그립니다. 값 축·시간 축 눈금은
   `timeRange/valueRange`와 `timeToPixelX/valueToPixelY`로 생성합니다.
2. **포인터 드래그**: 픽셀 delta를 `pixelXToTime`/`pixelYToValue`로 시간·값 delta로 바꿔
   `planMoveKeyframes`에 전달합니다. `changes[].to`를 미리보기로 표시하고, 드롭 시
   `nextTrack`을 클립 상태에 반영한 뒤 `selectionAfter`를 선택 상태로 사용합니다.
   스냅 미리보기는 `snap.applied/target/candidateId`로 표시합니다.
3. **선택/삭제/복제 UI**: 클릭·박스 선택은 `planSelectionChange`, Delete는 `planDeleteKeyframes`,
   Ctrl+D는 `planDuplicateKeyframes`를 호출하고 `nextTrack`/`selectionAfter`를 반영합니다.
4. **속성 값 편집/재생**: 플레이헤드 시간의 값은 `evaluateTrack(track, playheadTime)`으로 계산합니다.
   키프레임 추가 시 현재 값·시간으로 트랙을 갱신한 뒤 `normalizeTrack`으로 병합·정렬합니다.
5. **AI 명령 핸들러**: DOM 없이 `planKeyframeEdit` 또는 각 `plan*` 함수를 직접 호출합니다.
   예: `{ type:'move', selection:['kf-1'], deltaTime:0.5, playhead, snap:true }` →
   `ok/issues/reasonCodes/changes/nextTrack` 반환. 실행 취소는 호출부에서 `nextTrack` 반영 전 트랙을 보관해 처리합니다.

## 통합 시 주의점

- **실행은 호출부 몫**: `plan*` 함수는 계획과 `nextTrack`만 만들고 원본을 변경하지 않습니다.
  반영 시 `nextTrack`을 통째로 교체하거나 `changes`를 적용하세요(둘을 섞지 말 것).
- **시간 기준 통일**: `clipRange`와 키프레임 `time`은 반드시 같은 시간 도메인이어야 합니다.
  클립 로컬 시간을 쓰면 `clipRange`도 `{ start: 0, end: duration }`으로 넘기세요.
- **병합 정책**: 같은 시간(기본 1e-6 이내)은 나중 입력이 이깁니다. 이동/복제 후 클램프로
  키프레임이 겹치면 `changes`에 있던 id가 `nextTrack`에서 사라질 수 있으므로
  반드시 `selectionAfter`를 사용하세요.
- **값 단위**: `opacity`는 0..100(%), `volume`은 0..200(%), `rotation`은 도(°), 위치/크기는 px입니다(0..1 아님).
  값 클램프를 원치 않으면 `clampValues:false`를 넘기세요.
- **스냅**: 스냅은 이동 후보 시간과 대상의 거리로 판정하며, 선택된 키프레임끼리는 서로 스냅하지 않습니다.
  클램프는 스냅 보정 뒤에 적용됩니다.
- **핸들 표시**: `showHandles:'selected'` 기본값에서는 선택 키프레임의 인접 bezier 핸들만 `handles`에 채워집니다.
  핸들 존재 여부는 `hasHandles`, 실제 표시 여부는 `handleVisibility`로 구분하세요.
- **오류 처리**: `ok:false`여도 `issues/reasonCodes`를 UI 메시지에 매핑하세요. 경고(`경고`)는 결과가 유효합니다.
