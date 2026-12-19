# history-panel 통합 가이드

`history-panel.mjs`는 DOM/프레임워크에 의존하지 않는 순수 모듈입니다. UI 클릭 핸들러와 AI API 호출이 같은 함수를 공유하며, 실제 편집 적용/롤백은 호출부가 수행합니다(모듈은 스택·포인터·계획만 계산).

## 데이터 계약

```js
// state (불변, 모든 명령은 새 frozen 객체 반환)
{
  version: 1,
  entries: Entry[],   // 오래된 항목 -> 최신 항목
  pointer: 0..entries.length, // entries[0..pointer-1] 적용됨, entries[pointer..]는 다시실행 가능(취소됨)
  limit: 100,         // 1 이상 정수
  evictGroups: false, // true면 연속된 같은 groupId 묶음을 단위로 정리
  nextSeq: 1,         // 새 항목 seq/id 생성용 단조 증가 값
}

// Entry (frozen)
{
  id: 'h1', seq: 1,
  label: '클립 자르기', kind: 'trim', at: 1700000000000,
  groupId: 'g1' | null, groupLabel: '드래그 이동' | null,
  meta: null | JSON-safe 값,
}
```

- `kind`는 비어 있지 않은 문자열이면 됩니다. UI 아이콘/라벨 매핑용 추천 목록은 `SUGGESTED_KINDS`.
- `at` 누락 시 `pushCommand(state, command, { now })`의 `now`, 없으면 `Date.now()`.
- `id` 누락 시 `h<seq>` 자동 배정(기존 id와 충돌 시 접미사). 사용자 지정 id 중복은 `TypeError`.
- `groupId`가 같은 **연속 구간**이 하나의 접기 가능한 묶음입니다(비연속이면 별도 묶음 행).

## 연결 지점

1. **상태 보관**: 타임라인/편집 컨트롤러가 `createHistoryState({ limit, evictGroups })`로 시작하고 모든 명령의 `result.state`로 교체합니다.
2. **명령 기록**: 실제 편집이 성공한 뒤 `pushCommand(state, { label, kind, at?, groupId?, groupLabel?, meta? })` 호출.
   - 현재 포인터 뒤의 redo 가지는 자동 절단되며 `result.discarded`로 반환됩니다.
   - 상한 초과 시 오래된 항목이 정리되며 `result.evicted`로 반환됩니다.
3. **실행취소/다시실행 버튼**: `undo(state)` / `redo(state)`로 포인터를 1칸 이동하고, 반환된 `entry`(또는 `null`)를 보고 호출부가 실제 편집을 되돌리거나 재적용합니다.
4. **패널 목록 렌더링**: `buildPanelView(state, { collapseGroups: true, expandedGroupIds })` 결과의 `rows`를 그대로 렌더링합니다.
   - `row.highlight`/`row.isCurrent`: 현재 위치(마지막 적용 항목 또는 그 항목을 포함한 그룹 행) 강조.
   - `row.dimmed`/`row.isUndone`: 취소된(redo 가능) 항목 흐림.
   - `row.type === 'group'`: 접힌 묶음 행. `status`는 `applied | undone | partial`, `mixed`는 일부만 적용된 경우 `true`.
   - 펼치기: `expandedGroupIds`에 해당 `groupId`를 추가해 다시 호출.
5. **항목 클릭**: `planTo(state, target, { position: 'before' | 'after' })`로 단계 목록을 만들고, 호출부가 `plan.steps`를 순서대로 실행한 뒤 `applyPlan(state, plan)`으로 포인터를 커밋합니다.
   - `target`: entry id(문자열/숫자) 또는 `{ id }`, `{ index }`, `{ pointer }`, `{ groupId }`.
   - `plan.steps[i] = { action: 'undo'|'redo', entryId, entry, index, fromPointer, toPointer }`.
   - 계획 후 상태가 바뀌면 `applyPlan`이 `error: 'STALE_PLAN'`으로 거부하므로 재계획 후 적용하세요.
   - 그룹 행 클릭은 `{ groupId }` 대상으로 묶음 끝 경계까지 이동합니다(묶음 전체 적용/해제).
6. **저장/복원**: `serializeHistory(state)` → 문자열을 프로젝트 파일/자동저장에 기록, 복원 시 `deserializeHistory(jsonOrObject)`.
   - 결과 `{ ok, state, errors, warnings, evicted }`. 치명 오류면 `ok:false, state:null`.
   - 누락 필드/상한 초과는 경고(`warnings[].code`)와 함께 보정됩니다. `errors`/`warnings`는 `{ code, message }` 목록.

## AI/API 경로 (DOM 이벤트 없이 동일 함수 호출)

```js
import {
  createHistoryState, pushCommand, undo, redo,
  planTo, applyPlan, buildPanelView,
  serializeHistory, deserializeHistory, validateHistoryState,
} from './history-panel.mjs';

let history = createHistoryState({ limit: 100 });

history = pushCommand(history, { label: '클립 자르기', kind: 'trim' }).state;
history = pushCommand(history, {
  label: '클립 이동 A', kind: 'move', groupId: 'g1', groupLabel: '드래그 이동',
}).state;
history = pushCommand(history, {
  label: '클립 이동 B', kind: 'move', groupId: 'g1', groupLabel: '드래그 이동',
}).state;

// 패널 행 목록 (그룹 접힘 상태)
const view = buildPanelView(history);
// view.rows -> [{ type:'entry'|'group', label, status, highlight, dimmed, pointerBefore, pointerAfter, ... }]

// 특정 항목/그룹 클릭 -> 다단계 계획 (실행은 호출부 몫)
const plan = planTo(history, { id: 'h1' });
for (const step of plan.steps) {
  // step.action === 'undo' ? 호출부의 실제 되돌리기 : 다시 적용
}
const committed = applyPlan(history, plan);
history = committed.state;

// 저장/복원
const saved = serializeHistory(history);
const restored = deserializeHistory(saved);
if (restored.ok) history = restored.state;
```

## API 요약

| 함수 | 용도 |
| --- | --- |
| `createHistoryState(options?)` | 초기 상태 생성 (`limit`, `evictGroups`) |
| `pushCommand(state, command, options?)` | 명령 추가, redo 가지 절단, 상한 정리 |
| `undo(state)` / `redo(state)` | 포인터 1칸 이동 (`{ state, changed, entry }`) |
| `undoMany(state, n)` / `redoMany(state, n)` | 다단계 이동 계획+적용 (`steps` 포함) |
| `setLimit(state, limit)` | 상한 변경 및 즉시 정리 |
| `canUndo / canRedo / getCurrentEntry / getEntry / getGroupEntries` | 조회 |
| `planTo(state, target, options?)` | 대상까지 다단계 undo/redo 계획 생성 |
| `planUndo(state, count?)` / `planRedo(state, count?)` | 개수 기준 계획(가용 범위로 클램프) |
| `applyPlan(state, plan)` | 계획 검증 후 포인터만 커밋 |
| `moveTo(state, target, options?)` | `planTo` + `applyPlan` 단축 |
| `buildPanelView(state, options?)` | 패널 행 목록/현재 강조/취소 흐림/묶음 접기 산출 |
| `serializeHistory(state)` / `deserializeHistory(input)` | 저장/복원 직렬화 및 검증 |
| `validateHistoryState(state)` | 상태 검증 (`{ ok, errors, warnings }`) |

## 주의점

- 모든 상태/항목/계획/행은 frozen입니다. 직접 변형하지 말고 반환된 새 객체로 교체하세요.
- `pointer`는 "적용된 항목 수" 경계입니다. 항목 클릭 기본값(`position:'after'`)은 해당 항목이 마지막 적용 상태가 되는 지점입니다.
- `applyPlan`은 포인터만 이동합니다. 실제 클립/트랙 데이터 변경은 `plan.steps`를 실행하는 호출부 책임입니다.
- `limit` 초과 정리에서 `evictGroups:true`는 연속 묶음 전체를 제거하므로 스택 길이가 `limit`보다 작아질 수 있습니다.
- `deserializeHistory`는 예외를 던지지 않습니다. `ok`와 `errors`/`warnings`를 확인하고, 오류가 있으면 빈 상태로 시작하거나 저장 이전 값을 유지하세요.
- 저장 데이터의 `version`은 `1`이며, 다른 버전은 `UNSUPPORTED_VERSION` 오류로 거부됩니다.
