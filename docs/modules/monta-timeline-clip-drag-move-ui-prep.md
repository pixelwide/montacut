# 연동 메모 — 타임라인 클립 드래그 이동·트랙 이동

DOM·프레임워크 의존 없는 순수 ESM 모듈. UI와 AI/API·레시피가 같은 상태 전이 함수를 호출한다.
시간 단위는 frame(유한 숫자), 트랙 순서는 `state.tracks` 배열 순서(위 → 아래)다.

## 파일
- `src/modules/monta-timeline-clip-drag-move.mjs` — 코어 모듈 (순수 상태 전이)
- `src/modules/monta-timeline-clip-drag-move.test.mjs` — `node --test` 20개 테스트
- `package.json` — `npm test` 스크립트(`node --test src/modules/*.test.mjs`)

## 데이터 계약
- 클립: `{ id, trackId, start, duration, ...extra }`
  - `start`/`duration`은 유한 숫자(frame), `start >= 0`, `duration > 0`
  - `extra` 필드(assetId, effects, keyframes 등)는 이동 후에도 그대로 보존
- 트랙: `[{ id, locked?: boolean, ...extra }]` — 배열 순서가 트랙 인덱스
- 상태:
  ```js
  {
    version: 1,
    clips: [...],
    tracks: [...],
    playhead: number,
    selection: [clipId, ...],
    snap: { enabled: true, threshold: 8 },
    drag: null | {
      active: true,
      clipIds, primaryId,
      origin: { clips: [{ id, trackId, trackIndex, start, duration }] },
      pointer: { deltaTime, deltaTrack },
      desired: { deltaTime, deltaTrack, clips: [...] },   // 시도 위치(스냅 반영)
      preview: { clips: [...] },                          // 화면 표시 위치(충돌 시 원위치)
      snap: { applied, candidate, delta, guide },
      blocked, blockReason, conflictIds
    },
    lastDrop: null | { committed, reason, blockReason, conflictIds, clipIds, deltaTime?, deltaTrack?, snap }
  }
  ```
- 충돌 판정은 반열린 구간 `[start, start+duration)` 기준이라 경계가 맞닿는 것은 충돌이 아니다.
- 드래그 중에는 `state.clips`를 바꾸지 않고 `drag.preview`만 갱신한다. 커밋 시에만 반영하므로 취소·차단 복원이 단순하다.

## API
- `createClipDragState({ clips, tracks, playhead?, selectedIds?, snap? })`
  - 불량 트랙/클립(중복 id, 없는 트랙, 음수 start, 0 이하 duration 등)은 건너뛴다.
- `selectClips(state, clipIds)` — 선택 갱신(없는 id·중복 제거), 변화 없으면 원본 참조.
- `beginClipDrag(state, { clipIds? })` — 선택(또는 지정) 클립 드래그 시작. 원위치 스냅샷 저장.
  - 원위치 트랙이 잠겨 있으면 시작 시점부터 `blocked: true`, `blockReason: 'locked-track'`.
- `updateClipDrag(state, { deltaTime?, deltaTrack?, targetTrackId?, bypassSnap?, snapEnabled?, snapThreshold? })`
  - `deltaTime`/`deltaTrack`은 드래그 시작 기준 절대 델타. `targetTrackId`로 주 클립의 목표 트랙을 지정할 수도 있다.
  - 스냅: 재생헤드 + 이동 중이 아닌 클립의 시작/끝 경계(대상 트랙별). 그룹 전체에 같은 스냅 델타 적용.
  - 스냅 후 음수 시작·트랙 범위·잠금·같은 트랙 충돌을 검사한다.
  - 차단 시 `preview`는 원위치로 복원되고 `desired`에 시도 위치가 남는다.
- `getClipDragPreview(state)` — `{ active, clipIds, primaryId, clips, desiredClips, blocked, blockReason, conflictIds, snap, canCommit }` 또는 `null`.
- `commitClipDrag(state)` — 성공 시 `preview` 위치를 `clips`에 반영, 차단 시 원위치 복원 후 `lastDrop` 기록.
- `cancelClipDrag(state)` — 취소(Escape) 시 원위치 복원, `lastDrop.reason === 'cancelled'`.
- `handleClipDragKey(state, keyOrEvent, { platform? })` — 플랫폼 바인딩의 취소 키면 `cancelClipDrag`.
- `moveClipOnce(state, { clipIds?, deltaTime, deltaTrack?, targetTrackId?, ... })` — begin→move→commit 단축(차단 시 원위치).
- `collectClipDragSnapCandidates(state, { excludeIds?, trackId? })` — 후보 목록 `{ time, kind: 'playhead'|'clip-start'|'clip-end', clipId, trackId }`.
- `executeClipDragCommand(state, command)` / `runClipDragRecipe(state, steps)` — AI/API·레시피 진입점(아래 op).
- `serializeClipDragState(state)` / `deserializeClipDragState(jsonOrObject)` — 저장/복원용. 드래그 중간 상태는 저장하지 않고 `drag: null`로 복원. 손상·버전 불일치 입력은 `null`.
- 플랫폼: `detectDragPlatform()`, `getClipDragKeyBindings(platform?)`, `PLATFORM_KEY_BINDINGS`
- 상수: `DRAG_STATE_VERSION`, `DEFAULT_SNAP_SETTINGS`, `DRAG_BLOCK_REASONS`, `DRAG_SNAP_KINDS`, `DRAG_SNAP_GUIDE_REASONS`

### 차단 사유 (`DRAG_BLOCK_REASONS`)
- `collision` — 같은 트랙에서 정지 클립과 겹침(`conflictIds`에 충돌 클립 id)
- `locked-track` — 원위치 트랙 또는 대상 트랙이 잠김
- `track-out-of-range` — 대상 트랙 인덱스가 범위 밖
- `negative-start` — 스냅 후 시작이 0 미만

### 스냅 가이드 (`DRAG_SNAP_GUIDE_REASONS`)
- `disabled` — `state.snap.enabled === false`
- `bypass` — 이번 이동에 `bypassSnap: true`
- `blocked` — 트랙 범위 밖으로 스냅 계산 불가
- `no-candidate` — 임계값 안에 후보 없음

## AI/API·레시피 명령
`executeClipDragCommand(state, { op, params })` 및 `runClipDragRecipe(state, steps)`에서 사용.
- `timeline.clip.drag.select` — `params: { clipIds }`
- `timeline.clip.drag.begin` — `params: { clipIds? }`
- `timeline.clip.drag.move` — `params: { deltaTime, deltaTrack?, targetTrackId?, bypassSnap?, snapEnabled?, snapThreshold? }`
- `timeline.clip.drag.end`
- `timeline.clip.drag.cancel`
- `timeline.clip.drag.key` — `params: { key | event, platform? }`
- `timeline.clip.drag.moveOnce` — `params: { clipIds?, deltaTime, deltaTrack?, targetTrackId?, ... }`
- 알 수 없는 op는 원본 상태 참조를 반환한다.

예시 레시피(다중 선택 유지 이동):
```js
runClipDragRecipe(state, [
  { op: 'timeline.clip.drag.select', params: { clipIds: ['c1', 'c2'] } },
  { op: 'timeline.clip.drag.begin' },
  { op: 'timeline.clip.drag.move', params: { deltaTime: 100, deltaTrack: 1 } },
  { op: 'timeline.clip.drag.end' },
]);
```

## 본체 연결 지점
1. **초기화**: 타임라인 스토어의 클립·트랙·재생헤드·선택을 `createClipDragState`에 매핑한다. 트랙 잠금은 `track-lock-mute-solo` 상태의 `locked`를 그대로 넘긴다.
2. **포인터 핸들러**:
   - `pointerdown`(클립): `beginClipDrag(state, { clipIds })`
   - `pointermove`: 화면 px → frame 변환 후 `updateClipDrag(state, { deltaTime, deltaTrack })` (트랙 행 이동은 `targetTrackId` 또는 정수 `deltaTrack`)
   - `pointerup`: `commitClipDrag(state)`
   - `keydown` Escape: `handleClipDragKey(state, event)` 또는 `executeClipDragCommand(state, { op: 'timeline.clip.drag.key', params: { key: event.key } })`
3. **렌더링**: 드래그 중에는 `getClipDragPreview(state)`의 `clips`를 원래 클립 위에 오버레이로 그린다.
   - `blocked === true`면 이동 불가 표시(예: 빨간 외곽선/금지 커서)와 `blockReason`/`conflictIds` 툴팁 표시. `clips`는 이미 원위치로 복원되어 있다.
   - `snap.guide.visible`이면 `guide.time`/`guide.kind`/`guide.label`로 자석 가이드선 표시.
4. **커밋/Undo**: `commitClipDrag` 결과의 `clips`를 스토어에 커밋하고 `lastDrop`(성공/차단/취소)을 상태 표시·로그에 사용. 필요하면 커밋 전 원위치 스냅샷(`drag.origin`)을 Undo 스택에 저장.
5. **저장/복원**: 프로젝트·세션 저장 시 `serializeClipDragState`, 복원 시 `deserializeClipDragState`. 드래그 중간 상태는 저장하지 않는다.
6. **AI/API**: `executeClipDragCommand`/`runClipDragRecipe`로 UI와 동일한 이동을 호출. 한 번에 이동은 `timeline.clip.drag.moveOnce` 사용.

## 플랫폼 경계 (맥 기준)
- 코어는 플랫폼 분기가 없다. 키보드 키 이름·표시 라벨만 `PLATFORM_KEY_BINDINGS`/`getClipDragKeyBindings` 뒤에 모아 두었다.
- 현재 기준 플랫폼은 `darwin`(취소 `Escape`/표시 `Esc`, 스냅 일시 해제 `Alt`/표시 `Option`). `win32`·`linux`는 같은 키에 라벨만 다르게 목록화되어 있고, 빌드·테스트는 맥에서만 수행한다.
- 경로·인코더 의존 없음. px↔frame 변환과 트랙 행 높이 계산은 호스트 타임라인 렌더러가 주입한다.
- 맥 전용으로 표시·목록화한 부분: `darwin` 바인딩의 `Option` 라벨과 `Escape` 키 매핑(어댑터에서 교체 가능).

## 테스트 증거
```sh
node --test src/modules/*.test.mjs
# tests 20 / pass 20 / fail 0
```
커버: 정규화, 드래그 시작·미리보기·커밋, 재생헤드 스냅, 인접 클립 경계 스냅, 경계 맞닿음 비충돌, 같은 트랙 충돌 차단·원위치 복원, 충돌 해제, 잠긴 원위치/대상 트랙, 트랙 범위 밖·음수 시작, 다중 선택 상대 간격 유지·그룹 스냅, 스냅 비활성/우회/후보 없음, 후보 수집, Escape 취소·플랫폼 바인딩, 선택 갱신, 명령/레시피, moveOnce, 직렬화 왕복·손상 입력.
