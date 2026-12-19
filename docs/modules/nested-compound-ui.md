# nested-compound-ui 통합 가이드

DOM/프레임워크 의존 없는 순수 모듈입니다. 타임라인 UI 핸들러와 AI API/레시피가 같은 함수를 호출합니다. 클립 링크·그룹과 별개로 실제 중첩 시퀀스(컴파운드)만 다룹니다.

## 데이터 계약

```js
// state (불변)
{
  version: 1,
  clips: [{ id, sequenceId?, track, start, end, ... }], // 프레임 단위 정수, start < end
  compounds: {
    'cmp-1': {
      id, name, sequenceId, start, end, baseTrack, depth,
      items: [{
        clipId, originalIndex, offset, duration, trackOffset, track,
        clip: { ...원본 클립 스냅샷 }
      }]
    }
  },
  editStack: ['cmp-1'], // 진입 스택
  maxDepth: 3,
  nextId: 2,
  bounds: { start: 0, end: 1000 } | null
}

// 타임라인에 남는 컴파운드 클립
{ id: 'cmp-1', kind: 'compound', compoundId: 'cmp-1', name, sequenceId,
  track: baseTrack, start, end, depth }
```

- 모든 명령은 입력을 변경하지 않고 새 상태/결과를 반환합니다.
- 실패는 throw 대신 `{ ok:false, reason:{ code, message, ... } }` (`REASON_CODES` 참고).
- `clips`의 원래 배열 순서·시작 간격·트랙 상대 오프셋(`trackOffset`)을 보존하며, 풀기 시 `originalIndex`로 원래 순서를 복원합니다.
- `selection`은 id 배열 또는 `{ selectedIds }` / `{ ids }`를 받습니다.

## 연결 지점

1. **초기 상태**: `createState(clips, { maxDepth, bounds })` — 클립은 프레임 정수로 전달.
2. **묶기 버튼**: `previewWrap(state, selection, { name })`으로 미리보기 생성 →
   - 확정: `commitWrap(preview)`의 `state`로 교체
   - 취소: `cancelWrap(preview).state`가 이전 상태와 동일 객체
   - 유효성 사유는 `preview.reason.code`를 그대로 UI에 표시
3. **바로 묶기 / AI API**: `wrapSelection(state, selection, { name })` (미리보기 생략).
4. **풀기**: `unwrapCompound(state, compoundId)` — 한 단계만 풀며, 중첩 컴파운드는 내부 컴파운드 클립으로 복원됩니다.
5. **진입/복귀**: `enterCompound(state, id)` / `exitCompound(state)`, 경로 표시는 `getEditPath(state)`의 `path`·`depthLabel`·`breadcrumb`.
6. **저장/불러오기**: `serializeState(state)` → `deserializeState(jsonOrObject)`.
7. **무변경 처리**: 같은 컴파운드 재진입, 루트에서 복귀, 취소, 미리보기 재확정은 같은 `state` 객체를 반환합니다.

## API 요약

| 함수 | 용도 |
| --- | --- |
| `createState / validateState` | 상태 생성 / 구조·프레임·참조 검증 |
| `previewWrap / commitWrap / cancelWrap` | 선택→미리보기→확정/취소 |
| `wrapSelection` | 검증 + 즉시 묶기 (단일 컴파운드 클립 생성) |
| `unwrapCompound` | 컴파운드 한 단계 풀기 (원본 클립 복원) |
| `enterCompound / exitCompound / getEditPath` | 내부 편집 진입 스택·깊이 경로 |
| `detectCycle` | 컴파운드 그래프 순환 참조 감지 |
| `serializeState / deserializeState` | 직렬화 왕복·잘못된 입력 거부 |
| `REASON_CODES` | 실패 사유 코드 상수 |

## AI/API 예

```js
import {
  createState, previewWrap, commitWrap, cancelWrap,
  unwrapCompound, enterCompound, exitCompound, getEditPath,
} from './nested-compound-ui.mjs';

let state = createState(clips, { maxDepth: 3 });
const preview = previewWrap(state, { selectedIds: ['v1', 'v2', 'a1'] }, { name: 'Hook' });
if (!preview.ok) return preview.reason;
state = commitWrap(preview).state;
state = enterCompound(state, preview.preview.compoundId).state;
const path = getEditPath(state); // depthLabel: '1/3'
state = exitCompound(state).state;
const unwrapped = unwrapCompound(state, preview.preview.compoundId);
```

## 주의점

- 프레임은 0 이상의 정수여야 하며 `start < end`여야 합니다. NaN·소수·역전·음수는 `INVALID_FRAME`.
- `bounds`가 있으면 클립/컴파운드 범위를 벗어날 때 `OUT_OF_RANGE`.
- 선택 클립의 `sequenceId`(기본 `'main'`)가 다르면 `MIXED_SEQUENCES`, 트랙 타입이 섞이면 `MIXED_TRACK_TYPES`.
- 컴파운드 깊이는 선택 클립 최대 깊이 + 1이며 `maxDepth` 초과 시 `DEPTH_LIMIT`.
- 컴파운드 그래프 순환 참조와 `editStack` 재진입은 `CIRCULAR_REFERENCE`.
- 풀기는 최상위 타임라인의 컴파운드 클립에만 적용됩니다. 중첩 내부를 풀려면 먼저 진입/복귀 상태를 맞추거나 상위를 한 단계 푸세요.
