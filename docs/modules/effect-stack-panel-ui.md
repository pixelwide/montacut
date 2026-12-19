# effect-stack-panel-ui 통합 가이드

DOM 의존 없는 순수 모듈. 본체에서는 상태를 보관하고, 이 모듈의 반환값으로 렌더링/히스토리만 처리하면 된다.

## 파일

- `effect-stack-panel-ui.mjs` — 상태 모델, 파라미터 보정, 패널 뷰, 실행취소 코얼레싱
- `effect-stack-panel-ui.test.mjs` — `node --test effect-stack-panel-ui.test.mjs` (39개)

## 상태 형태

```js
// stack state
{
  items: [{
    id, kind, label, enabled,
    params: [{ id, label, type: 'number', min, max, step, unit, precision, default, value }],
  }],
  selectedId: string | null,
  collapsed: boolean,
}
```

모든 변경 함수는 불변(immutable)이며, 변화가 없으면 같은 state 참조를 반환한다. 실패 시 `EffectStackError`(`code`: `DUPLICATE_ID`, `DUPLICATE_PARAM_ID`, `NOT_FOUND`, `INVALID_INDEX`, `INVALID_PARAM`, `INVALID_ITEM`, `INVALID_EVENT`, `INVALID_ACTION`, `UNKNOWN_ACTION`)를 던진다.

## 연결 지점

### 1. 초기화 · 항목 조작

```js
import {
  createStackState, createEffectItem, applyPanelAction, computePanelView,
} from './effect-stack-panel-ui.mjs';

let state = createStackState({
  items: clipEffects, // { id, kind, label, enabled, params } 배열
  selectedId: null,
});

// UI/AI 공용 디스패처
state = applyPanelAction(state, { type: 'move-effect', id: 'fx-2', toIndex: 0 });
state = applyPanelAction(state, { type: 'toggle-enabled', id: 'fx-1' });
state = applyPanelAction(state, { type: 'duplicate-effect', id: 'fx-1' });
state = applyPanelAction(state, { type: 'remove-effect', id: 'fx-1' });
state = applyPanelAction(state, { type: 'set-param', effectId: 'fx-1', paramId: 'amount', value: 70 });
state = applyPanelAction(state, { type: 'adjust-param', effectId: 'fx-1', paramId: 'amount', delta: 5 });
state = applyPanelAction(state, { type: 'reset-param', effectId: 'fx-1', paramId: 'amount' });
```

개별 함수: `addEffect`, `removeEffect`, `duplicateEffect`, `moveEffect`, `moveEffectById`, `moveEffectBy`, `setEffectEnabled`, `toggleEffectEnabled`, `selectEffect`, `setCollapsed`, `toggleCollapsed`, `setParamValue`, `adjustParamValue`, `resetParamValue`, `resetEffectParams`.

- `addEffect`/`duplicateEffect`는 새 항목을 자동 선택한다(`duplicateEffect(..., { select: false })`로 해제).
- `duplicateEffect`는 기본적으로 `${id}-copy`, `${id}-copy-2`… 로 중복 없는 id를 만들고 원본 바로 뒤에 삽입한다.
- `removeEffect`는 선택 항목이 지워지면 다음 항목 → 이전 항목 → `null` 순으로 선택을 넘긴다.

### 2. 파라미터 슬라이더/수치 입력

```js
import { getParamView, setParamValue } from './effect-stack-panel-ui.mjs';

const view = getParamView(param);
// view.sliderValue === view.value, view.inputValue === String(value)
// view.isChanged, view.canReset, view.percent, view.min/max/step/unit

// 슬라이더 input, 숫자 입력 change 모두 같은 함수로
state = setParamValue(state, effectId, paramId, rawInput);
```

- 범위 클램프와 step 스냅은 `min` 기준으로 수행되고, step/min/max 소수 자릿수에 맞춰 반올림된다.
- 빈 문자열/`null`/`NaN`은 현재 값으로 폴백한다. 명시 폴백이 필요하면 `normalizeParamValue(param, raw, { fallback })`.
- `getParamView`의 `sliderValue`와 `inputValue`는 항상 같은 정규화 값에서 파생된다.

### 3. 패널 렌더링

```js
import { computePanelView } from './effect-stack-panel-ui.mjs';

const view = computePanelView(state, {
  emptyTitle: '이펙트 없음',
  emptyMessage: '이펙트를 추가하세요.',
});
```

- `view.expanded` / `view.bodyVisible` — 접기 상태. `toggleCollapsed`로 변경.
- `view.isEmpty`, `view.showEmptyState`, `view.emptyState.visible` — 빈 스택 안내(접힌 상태에서는 `visible: false`).
- `view.items[i]`: `dimmed`(비활성), `selected`/`highlighted`(선택), `changed`, `canMoveUp/Down`, `params[j].dimmed`.
- `view.selectedItem`은 선택된 항목 뷰 또는 `null`.

### 4. 실행취소 코얼레싱

```js
import {
  createUndoState, createParamUndoEvent, applyUndoEvent,
  resolveUndoCommit, applyUndoCommit,
} from './effect-stack-panel-ui.mjs';

let undo = createUndoState(); // { active, history }

// 슬라이더 input마다
undo = applyUndoEvent(undo, createParamUndoEvent({
  effectId, paramId, timestamp: performance.now(), before, after,
})).state;

// pointerup / change / blur / enter / keyup / timeout 등 확정 시점
const decision = resolveUndoCommit({ phase: 'pointerup', now: performance.now(), lastAt });
const { state: nextUndo, entry } = applyUndoCommit(undo, decision, { timestamp: now });
undo = nextUndo;
if (entry) history.push(entry); // entry는 하나의 undo 단위
```

- 같은 `coalesceKey`(`getCoalesceKey`로 생성, 예: `param:fx-1:amount`)이고 `windowMs`(기본 500ms) 이내의 연속 이벤트는 `merge`되어 `count`만 증가한다.
- 키 변경, 시간 초과, 비연속 액션(`coalesceable: false` 또는 key `null`)은 이전 단위를 `committedEntry`로 확정한다(`commitReason`: `timeout` / `superseded` / `action-change` / `discrete`).
- `resolveUndoCommit`은 `input`/`slide`/`drag`/`pointerdown`/`keydown`을 연속 단계로 보고 시간 초과 시에만 `timeout` 확정, `change`/`pointerup`/`mouseup`/`touchend`/`blur`/`enter`/`keyup`/`timeout`/`action-change`/`explicit`은 즉시 확정으로 판정한다.
- `shouldCommitUndo(active, { now, windowMs })`로 타임아웃 커밋을 직접 판정할 수도 있다.

## 통합 시 주의점

1. **히스토리 엔트리는 스냅샷이 아니라 메타데이터**다. `before`/`after`/`payload`에 원하는 상태 스냅샷이나 패치를 실어 본체 히스토리 스택에 넣어야 한다.
2. **시간은 단조 증가 값 사용.** `applyUndoEvent`는 `timestamp`가 이전보다 작으면 병합하지 않는다.
3. **패널 UI의 이벤트와 확정 시점 매핑**: 슬라이더 `input`은 `applyUndoEvent`만, `pointerup`/`change`/`blur`에서 `resolveUndoCommit`+`applyUndoCommit`을 호출한다. 같은 조작에서 `change`와 `blur`가 연속 발생해도 active가 비었으면 `entry`는 `null`이라 중복 커밋되지 않는다.
4. **비활성 이펙트**: `enabled: false`여도 파라미터 값은 유지되고 뷰에서 `dimmed`로만 표시된다. 실제 클립 렌더링에서 enabled 여부를 반영해야 한다.
5. **`createEffectItem`/`createStackState`는 알려진 필드만 정규화**한다. 항목에 임의 메타데이터를 붙이려면 `items`를 별도 맵으로 관리하거나 본체에서 래핑한다.
6. **`applyPanelAction`의 `move-effect`**는 `id`+`toIndex` 또는 `fromIndex`+`toIndex`를 지원한다. 인덱스는 0-based이며 빈 스택 이동은 `INVALID_INDEX`다.
7. **빈 스택 안내**는 접힘 상태에서 `showEmptyState: false`이므로, 접힌 헤더에 별도 안내를 표시하려면 `view.isEmpty`를 사용한다.
