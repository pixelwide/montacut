# timeline-ab-loop-range 통합 메모

DOM·I/O·플랫폼 의존 없는 순수 ESM 모듈. 타임라인 재생 단계에서 A-B 구간 반복 재생 상태를
다루며, 모든 전이는 입력을 변경하지 않고 새 동결 상태를 반환한다. 시간 단위는 ms다.

## 파일
- `src/modules/timeline-ab-loop-range.mjs` — 상태 전이·UI 모델·직렬화·AI 명령/레시피
- `src/modules/timeline-ab-loop-range.test.mjs` — `node --test` 테스트 16개 전원 통과
- `INTEGRATION.md` — 본 문서

## 본체 연결 지점
- 재생 틱마다: `state = applyAbLoopPlayhead(state, currentPlayheadMs)` 후 `state.playheadMs`를 플레이어에 반영.
  B를 **초과**하면 A로 복귀하고 `loopCount`가 1 증가한다(B 정확히 도달 시에는 유지).
- 반복 아이콘 토글: `toggleAbLoopEnabled(state)` 또는 `setAbLoopEnabled(state, bool)`.
  A/B가 모두 없으면 켜기 실패(`RangeError`). 구간 밖 플레이헤드에서 켜면 A로 이동한다.
- A/B 마커 버튼: `setLoopPointA(state, timeMs)`, `setLoopPointB(state, timeMs)`,
  `clearLoopPointA`, `clearLoopPointB`, `clearAbLoopRange`. 범위 지정은 `setAbLoopRange(state, aMs, bMs)`.
- 선택 구간 가져오기: `captureAbLoopFromSelection(state, { startMs, endMs }, { clipEdges, snapToleranceMs })`.
  `state.snapToClipEdges`가 켜져 있고 `clipEdges`가 있으면 각 경계를 허용 오차 내 가장 가까운 클립 경계로 스냅한다.
- 스냅 토글 상태: `setAbLoopSnapEnabled(state, bool)`, 단독 스냅 계산은 `snapTimeToClipEdges(timeMs, clipEdges, toleranceMs)`.
- 아이콘 중심 UI: `getAbLoopUiModel(state)`의 `toggle` / `markers.a,b` / `snap` / `actions`의 `icon` 키를
  호스트 아이콘 세트(`TIMELINE_AB_LOOP_ICONS`)에 매핑한다. `range.startRatio`/`endRatio`로 구간 오버레이를 그린다.
- 프로젝트 저장/복원: `serializeAbLoopState(state)` ↔ `parseAbLoopState(jsonOrObject)` (schema version 1).
- AI/API: `executeAbLoopCommand(state, command)` / `runAbLoopRecipe(state, stepsOrVersionedRecipe)`.
  UI 버튼과 AI가 같은 순수 전이 함수를 사용한다.

## 상태와 정책
```js
{
  version: 1,
  projectDurationMs: 60000,       // > 0 필수
  minRangeMs: 100,                // 최소 구간 길이(기본 100ms)
  pointOrderPolicy: 'sort',       // 'sort' | 'reject'
  pointA: 2000,                   // null | 0..projectDurationMs
  pointB: 5000,                   // null | 0..projectDurationMs
  enabled: false,
  snapToClipEdges: false,
  playheadMs: 0,
  loopCount: 0,
}
```
- 역순 입력 정책: 기본 `sort`는 A/B를 자동 정렬, `reject`는 `RangeError`로 거부한다.
- 방어: NaN·Infinity·음수·비숫자·프로젝트 길이 초과·최소 구간 미만·A==B는 `RangeError`.
  `enabled`는 A/B가 모두 있어야 true를 유지하며, 구간/포인트 변경 시 `loopCount`를 0으로 초기화한다.
- 구간을 바꿀 때 반복이 켜져 있고 플레이헤드가 새 구간 밖이면 A로 이동한다.
- 명령 타입: `setPointA`, `setPointB`, `clearPointA`, `clearPointB`, `clearRange`, `setRange`,
  `setEnabled`, `enableLoop`, `disableLoop`, `toggleLoop`, `setSnap`/`setSnapToClipEdges`,
  `captureSelection`, `setPlayhead`(직접 이동), `applyPlayhead`(A-B 루프 전이).
- 플랫폼 의존 코드 없음. macOS 기준 개발·검증만 수행하며 경로·단축키·아이콘 매핑은 호스트 경계에 둔다.
- export 이름은 기존 `src/modules` 및 cb-work 모듈들과 충돌 없음.
