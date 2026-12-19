# 마스크 편집 UI 모듈 통합 메모

DOM 의존 없는 순수 모듈. 모든 좌표는 프레임 기준 정규화(0..1)이며, 화면·API·AI 레시피가 같은 함수를 호출한다.

## 파일

- `mask-edit-ui.mjs` — 상태 모델, 드래그 계산, 표시 상태, 실행취소 단위, 명령/레시피 어댑터
- `mask-edit-ui.test.mjs` — `node --test` 44개 테스트

## 본체 연결 지점

| 본체 영역 | 호출 API | 메모 |
|---|---|---|
| 마스크 목록/편집 상태 | `createEditorState`, `addMask`, `removeMask`, `updateMask`, `selectMask` | 상태는 불변 객체. 반환된 새 state로 교체 |
| 자유형 점 편집 | `addPoint`, `movePoint`, `deletePoint` (또는 `addMaskPoint` 등) | `{ state, edit }` 반환. 좌표는 0..1로 클램프 |
| 핸들 드래그 | `computeHandleDrag`, `dragMaskHandle`, `hitTestHandle`, `getBoundaryHandles` | rect/ellipse 전용. `aspectLocked`, `fromCenter`, `minSize`, `allowOutOfFrame` 지원 |
| 캔버스 렌더 | `getDisplayState`, `getMaskDisplay`, `getPointHandles`, `computeFeatherBoundary` | 선택 강조, 비활성 흐림, 페더 표시 폭(px), 점/경계 핸들 목록, 빈 마스크 안내 포함 |
| 실행취소 | `createUndoState`, `applyUndoEdit`, `commitUndo`, `getCommitDecision`, `resolveCommitTrigger` | `edit`를 그대로 넣으면 연속 드래그가 코얼레싱됨 |
| API/AI 레시피 | `applyMaskCommand`, `runMaskRecipe` | 직렬화 가능한 `{ type, ... }` 명령 배열 |

### 최소 사용 흐름

```js
let editor = createEditorState({ masks: [], frame: { width: 1920, height: 1080 } });
let undo = createUndoState();

const added = applyMaskCommand(editor, {
  type: 'add-mask',
  mask: { id: 'mask-1', kind: 'rect', rect: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 } },
});
editor = added.state;
undo = applyUndoEdit(undo, added.edit, { now: performance.now() });

// pointermove 마다 같은 handle로 호출 -> 같은 코얼레싱 키
const dragged = applyMaskCommand(editor, {
  type: 'drag-handle', maskId: 'mask-1', handle: 'se', pointer: { x: 0.7, y: 0.7 },
});
editor = dragged.state;
undo = applyUndoEdit(undo, dragged.edit, { now: performance.now() });

// pointerup 등 확정 시점
undo = commitUndo(undo, { reason: 'pointer-up', now: performance.now() });
const display = getDisplayState(editor); // 렌더용 상태
```

## 통합 시 주의점

- **좌표계**: 모든 입력/출력은 프레임 정규화 좌표. 픽셀 변환은 `frame.width/height`로 호출부에서 수행. 페더 표시 폭만 `pixelWidth`로 환산 제공.
- **불변 상태**: 모든 편집 함수는 새 state를 반환한다. 원본을 직접 수정하지 말 것.
- **중복 id**: `addMask`/`createEditorState`는 중복 시 `DuplicateMaskIdError`. 새 id는 `createUniqueMaskId` 사용.
- **프레임 경계**: 기본은 프레임 안으로 클램프(`clampedToFrame`, `outOfFrame` 반환). 프레임 밖 허용은 `allowOutOfFrame: true`일 때만. 허용 상태의 마스크는 `validateMask(mask, { allowOutOfFrame: true })`로 검증.
- **실행취소 묶음**: 경계 드래그 키 `boundary:<maskId>:<handle>`, 점 이동 키 `point:<maskId>:<pointIndex>`. 점 추가/삭제·속성 변경은 즉시 단위(`getCoalescingKey`가 `null`). `pointerup`/`pointercancel`/`blur`/`tool-change`/`selection-change`에서 `commitUndo`로 확정하고, 핸들·대상이 바뀌거나 `gapMs`(기본 250ms) 초과 시 자동 분리됨.
- **빈 상태 안내**: `getDisplayState().emptyGuidance`의 `code`(`no-masks`, `no-selection`, `empty-freehand`, `incomplete-freehand`)로 안내 UI 분기. 자유형은 3점 미만일 때 안내.
- **핸들 표시**: 선택된 마스크만 `handles`를 반환. 자유형 점 삭제 가능 여부는 `removable`(기본 3점 초과 시 true).
- **에러 처리**: 검증 실패는 `MaskValidationError(errors[])`, 없는 마스크는 `MaskNotFoundError`, 중복 id는 `DuplicateMaskIdError`로 구분.
