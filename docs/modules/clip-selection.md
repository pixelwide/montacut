# clip-selection 통합 가이드

`clip-selection.mjs`는 DOM/프레임워크에 의존하지 않는 순수 모듈입니다. UI 클릭 핸들러와 AI API 호출이 같은 함수를 공유합니다.

## 데이터 계약

```js
// clip
{ id: 'c1', track: 0, start: 1.2, end: 4.5, ... } // track: number | string, start/end: 초(sec)

// state (불변, 매 명령마다 새 객체 반환)
{ selectedIds: ['c1', 'c2'], anchorId: 'c1' }
```

- `selectedIds`는 항상 `track → start → end → id` 순으로 정렬됩니다.
- `anchorId`는 Shift 범위 선택의 기준이며, 선택이 비면 `null`입니다.
- 잘못된 클립(NaN/비유한 시간, 잘못된 id/track)은 인덱스에서 제외되고, 역전된 `start > end`는 내부에서 스왑됩니다.
- 모든 명령은 `{ state, changes: { added, removed }, changed, selectionChanged }`를 반환합니다.
  - `changes.added/removed`: 선택 변경 이벤트용 id 목록(타임라인 순).
  - `selectionChanged`: 선택 집합이 실제로 바뀐 경우에만 `true` (anchor만 바뀐 경우 `false`).

## 연결 지점

1. **상태 보관**: 타임라인 컴포넌트가 `createSelectionState()`로 초기 state를 만들고, 각 명령의 `result.state`로 교체합니다.
2. **클립 클릭**: `selectClip(state, clips, clipId, modifiers)`
   - 수식키 없음 → 단일 선택
   - Ctrl/Meta (`{ ctrlKey: true }`, `{ metaKey: true }`, `'toggle'`) → 토글
   - Shift (`{ shiftKey: true }`, `'shift'`) → 앵커 기준 범위 선택
   - Shift+Ctrl → 기존 선택에 범위 합집합
   - 없는 id/빈 영역 클릭은 `clickEmpty`와 동일 정책
3. **빈 영역 클릭**: `clickEmpty(state, clips, modifiers)` — 기본은 선택 해제, Ctrl/Meta(토글) 유지 시 선택 유지.
4. **러버밴드 드래그**: 픽셀 좌표를 시간/트랙 범위로 변환해 `applyRubberband(state, clips, rect, modifiers)` 호출.
   - `rect = { start, end, trackStart, trackEnd }` (역전 범위 자동 정규화, NaN이면 무변경)
   - 시간·트랙 경계는 **포함(inclusive)** 판정, 겹치는 클립만 선택
   - `{ mode: 'replace' | 'add' | 'subtract' }` 또는 `{ additive: true }`, `{ subtractive: true }`, `{ shiftKey: true }`(합집합), `{ altKey: true }`(차집합)
5. **삭제 동기화**: 클립 목록이 바뀐 뒤 `pruneSelection(state, clips)`를 호출하면 사라진 id와 앵커가 정리되고 `changes.removed`로 삭제된 선택 id를 받습니다.
6. **선택 이벤트 발행**: `if (result.selectionChanged) emit('selection-change', result.changes)` 형태로 연결. `added`/`removed`를 그대로 사용하면 증분 갱신이 가능합니다.

## AI/API 경로

DOM 이벤트 없이 동일한 함수를 직접 호출합니다.

```js
import {
  createSelectionState, setSelection, selectClip, applyRubberband,
  pruneSelection, getSelectedClips,
} from './clip-selection.mjs';

let state = createSelectionState();

// id 목록으로 직접 지정 (없는 id 제거, 중복 제거, 정렬)
state = setSelection(state, clips, ['c3', 'c1'], { anchorId: 'c1' }).state;

// 단일/토글/범위 명령
state = selectClip(state, clips, 'c2', 'shift').state;
state = selectClip(state, clips, 'c4', 'toggle').state;

// 러버밴드
state = applyRubberband(state, clips, { start: 0, end: 5, trackStart: 0, trackEnd: 1 }, { mode: 'add' }).state;

// 현재 선택 조회
const selected = getSelectedClips(state, clips); // 타임라인 정렬된 클립 객체
```

## API 요약

| 함수 | 용도 |
| --- | --- |
| `createSelectionState(initial?)` | 초기/복원 상태 생성 |
| `selectClip(state, clips, id, modifiers?)` | 클릭 선택(단일/토글/범위/빈 클릭) |
| `toggleClip(state, clips, id)` | 토글 단축 |
| `selectRange(state, clips, id, modifiers?)` | 앵커 기준 범위 선택 |
| `clickEmpty(state, clips, modifiers?)` | 빈 영역 클릭 정책 |
| `applyRubberband(state, clips, rect, modifiers?)` | 러버밴드 선택 |
| `setSelection(state, clips, ids, { anchorId? })` | API용 직접 지정 |
| `pruneSelection(state, clips)` | 삭제된 클립 id 정리 |
| `normalizeSelectionState(state, clips)` | 상태 정규화(정렬/정리) |
| `getSelectedClips / getSelectedIds / isSelected` | 조회 |
| `sortClips / sortIdsByTimeline / compareClips / indexClips` | 결정적 정렬/인덱스 |
| `diffSelection / normalizeModifiers` | 변경 목록 계산 / 수식키 정규화 |

## 주의점

- 명령 함수는 입력 `state`/`clips`를 변경하지 않습니다. 반드시 반환된 `result.state`를 저장하세요.
- `clips` 배열은 매 호출마다 전달해야 하며, 내부에서 매번 검증·정렬 인덱스를 만듭니다. 클립 수가 매우 많으면 호출부에서 `indexClips(clips)` 결과를 캐시하는 래퍼를 두는 것을 권장합니다.
- `applyRubberband`의 시간 경계는 초 단위입니다. 픽셀→시간 변환은 호출부(타임라인 줌/스크롤)에서 수행하세요.
- 트랙은 숫자(인덱스)와 문자열(id)을 모두 지원하지만 혼용 시 숫자 트랙이 항상 문자열 트랙보다 먼저 정렬됩니다.
- 같은 id의 클립이 중복되면 첫 번째 정의만 사용합니다.
- `selectionChanged`가 `false`여도 `anchorId`가 바뀔 수 있으므로(`changed === true`) 필요 시 별도 처리하세요.
