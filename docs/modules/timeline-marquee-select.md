# 연동 메모 — timeline-marquee-select

DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈. 좌표/크기는 CSS px, 입력 불변, 상태 전이는 새 JSON 직렬화 가능 객체 반환.

## 파일
- `src/modules/timeline-marquee-select.mjs`
- `src/modules/timeline-marquee-select.test.mjs` (`node --test` 26개 전원 통과)

## 데이터 계약
```js
// clip (호스트에서 프레임/트랙행 -> px로 변환해 전달)
{
  id: 'c1',
  trackId: 'v1',
  bounds: { left, top, right, bottom }, // 또는 rect / {x,y,width,height}
  locked: false,        // 선택: 트랙 잠금은 tracks로도 전달 가능
  enabled: true,        // false | disabled:true | active:false -> 비활성 제외
}

// drag
{ startX, startY, currentX, currentY } // 역방향 드래그 자동 정규화

// state
{ version: 1, selectedIds: [], drag: null, mode: 'intersect', minDragDistancePx: 4 }
```

## API
- 상수: `TIMELINE_MARQUEE_SELECT_VERSION`, `DEFAULT_MIN_DRAG_DISTANCE_PX`(4), `MARQUEE_SELECT_MODES`(`intersect` 부분 교차 포함 · `contain` 완전 포함), `MARQUEE_SELECTION_ACTIONS`(`replace` · `add` · `subtract`), `MARQUEE_EXCLUSION_REASONS`(`locked-track` · `disabled-clip` · `invalid-bounds`), `MARQUEE_BLOCK_REASONS`, `MARQUEE_SELECT_API`
- 기하(순수):
  - `normalizeMarqueeRect(drag)` → `{ left, top, right, bottom, width, height }` (역방향 정규화)
  - `getDragDistance(dragOrRect)` → 유클리드 이동 px
  - `normalizeClipBounds(clip)` → 정규화 rect 또는 `null`
  - `rectsIntersect(clipRect, marqueeRect, mode?)` — 경계 포함(inclusive). `intersect`는 부분 교차 포함, `contain`은 마퀴가 클립을 완전히 포함
- 판정(순수):
  - `normalizeMarqueeModifiers(modifiers)` → `{ shiftKey, altKey, action }` (기본 replace, Shift add, Alt subtract, 둘 다면 Alt 우선)
  - `evaluateClipHits(clips, rect, { mode?, tracks?, includeLocked?, includeDisabled? })` → `{ hits, excluded, mode }` (잠긴 트랙·비활성 클립 제외, 마퀴와 겹치는 제외 항목만 `excluded`에 기록)
  - `resolveClickTargetAtPoint(clips, point, options?)` → 클릭 지점 포함 클립 id 또는 `null`
  - `applyMarqueeSelection(existingIds, hitIds, modifiers, orderedIds?)` → `{ selectedIds, added, removed, selectionChanged, action }`
  - `computeMarqueeSelection({ clips, drag, existingIds?, modifiers?, mode?, minDragDistancePx?, clickTargetId?, tracks?, includeLocked?, includeDisabled? })`
    → `{ kind: 'marquee'|'click', fallback, rect, dragDistancePx, mode, action, hitIds, excluded, clickTargetId, selectedIds, added, removed, selectionChanged }`
    최소 드래그 거리 미만이면 `fallback: true`, 시작 지점 클릭 선택(또는 명시 `clickTargetId`)으로 폴백
- 상태: `createMarqueeState`, `normalizeMarqueeState`, `beginMarquee(state, point)`, `moveMarquee(state, point)`, `finishMarquee(state, clips, options?)` → `{ state, result }`, `cancelMarquee`, `setMarqueeSelection`, `setMarqueeMode`, `setMinDragDistance`
- 직렬화: `serializeMarqueeState(state)`, `deserializeMarqueeState(jsonOrObject)` → 손상·버전 불일치 시 `null`
- AI/API·레시피:
  - `executeMarqueeCommand(state, command)` → `{ ok, status, state, blocked, reason, result }` (차단 시 원본 state 참조 유지)
  - command: `{ type: 'begin'|'move', x, y }`, `{ type: 'finish', clips, modifiers?, mode?, minDragDistancePx?, tracks?, clickTargetId? }`, `{ type: 'cancel' }`, `{ type: 'select', selectedIds }`, `{ type: 'setMode', mode }`, `{ type: 'setMinDragDistance', px }`, `{ type: 'evaluate', clips, drag, existingIds?, modifiers?, ... }`, `{ type: 'serialize' }`, `{ type: 'deserialize', json }`
  - `runMarqueeRecipe(state, stepsOr{steps}OrJson)` → `{ ok, status, state, blocked, reason, results, failedStepIndex }` (첫 차단 단계에서 중단)

## 본체 연결 지점
1. **타임라인 빈 영역 pointerdown**: `beginMarquee(state, { x, y })` 호출(클립 클릭 핸들러와 분리). 포인터 좌표는 타임라인 콘텐츠 원점 기준으로 보정.
2. **pointermove**: `moveMarquee(state, { x, y })`; 오버레이 사각형은 `normalizeMarqueeRect(state.drag)`로 렌더.
3. **pointerup**: `finishMarquee(state, clips, { modifiers, mode, tracks, minDragDistancePx })`. 결과 `state.selectedIds`를 `onSelectClips`로 전달하고, `result.selectionChanged`일 때만 선택 이벤트 발행. `result.kind === 'click'`이면 기존 클립 클릭 선택과 동일 경로로 처리.
4. **클립 어댑터**: 본체 `JsonClip.tl_range`(프레임/fps)와 트랙 행 y를 px로 변환해 `bounds`와 `id`(=`clip_id`), `trackId`(=`track_id`)를 구성. 잠금은 트랙 잠금 상태 모듈의 `locked`, 비활성은 클립 활성/비활성 모듈의 `enabled`를 그대로 매핑.
5. **선택 표시**: 아이콘 중심 심플 UI 원칙에 맞춰 선택 상태는 클립 외곽선과 작은 아이콘으로만 렌더(마퀴 사각형은 얇은 점선). `result.added`/`removed`로 증분 갱신 가능.
6. **저장/복원**: 세션에 `serializeMarqueeState(state)` 저장, 복원 시 `deserializeMarqueeState`.
7. **AI/API**: UI와 동일하게 `executeMarqueeCommand`/`runMarqueeRecipe` 호출. `evaluate` 명령으로 드래그 없이 동일 판정 가능.

## export 이름 충돌 확인
- 본체(`montacut-publish`) `src/`, `engine/`, `desktop/`의 기존 export 식별자와 겹치지 않음을 확인했다(`src/modules/` 디렉터리는 아직 없음). `normalizeMarqueeRect`, `computeMarqueeSelection`, `evaluateClipHits`, `runMarqueeRecipe` 등 이 모듈의 export는 기존 `timelineMath`/`timelineKeyboardNav` 선언과 충돌하지 않는다.

## 플랫폼 경계
- 경로·인코더·단축키·OS 분기 없음. 맥 전용 부분 없음. 프레임/fps 변환, 트랙 행 좌표, 아이콘 매핑은 호스트 어댑터 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 26`, `pass 26`, `fail 0`
- 범위: 마퀴 정규화(역방향/혼합/음수 좌표), 이동 거리, 클립 경계 형식, 부분 교차/완전 포함/경계 접촉, 수식키(replace/add/subtract), 잠긴 트랙·비활성 클립 제외 및 오버라이드, 최소 드래그 임계값 클릭 폴백, 클릭 지점 판정, 상태 전이/불변성, 직렬화 왕복·손상 입력, AI 명령/레시피·차단 사유.
