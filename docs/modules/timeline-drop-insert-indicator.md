# INTEGRATION — timeline-drop-insert-indicator

DOM·프레임워크·Node API 의존 없는 순수 ESM 모듈. 타임라인 시간 단위는 frame, 포인터/레이아웃 단위는 px다.
미리보기(`resolveDropInsertion`)와 드롭 확정(`applyDropInsertion`)이 같은 계산 결과(`indicator.ghosts`, `indicator.nextTrackClips`)를 사용하므로, 드롭 시각을 다시 계산하지 않는다.

## 파일
- `timeline-drop-insert-indicator.mjs` — 순수 판정·커밋·AI 명령/레시피 모듈
- `timeline-drop-insert-indicator.test.mjs` — `node --test` 25개 테스트
- `INTEGRATION.md` — 본체 연결 지점·API 요약

## 본체 연결 지점
1. **레이아웃 주입**: `TimelineDom`의 현재 줌/스크롤에서
   `layout = { pixelsPerFrame: pxPerSec / fps, originX: -scrollPx, startFrame: 0, trackLayout: tracks.map(t => ({ trackId: t.track_id, y, height })) }`
   를 만든다. 트랙 y/height를 `tracks` 항목에 직접 넣어도 된다.
2. **드래그 오버(미리보기)**: `dragover`에서 포인터의 트랙 상대 좌표 `{ x, y }`와 드래그 중인 미디어/파일 목록을 `resolveDropInsertion(input)`에 넘긴다.
   - `ok === true`: `insertLine`(트랙·시각)으로 삽입선, `ghosts`로 고스트 클립을 그린다. `kind`가 `overwrite`이면 `overlappingClips`를 덮어쓰기 하이라이트로 표시한다.
   - `ok === false`: `reason`(`outside-track | locked-track | incompatible-media | invalid-pointer | invalid-layout | invalid-mode | no-tracks | empty-drop | invalid-media`)에 맞는 금지 커서/사유를 표시하고 삽입선을 숨긴다(`insertLine.visible === false`).
   - 스냅은 `snap.applied`, `snap.target`, `snap.reason`으로 표시한다. Alt(Option) 우회는 `bypassSnap: true`.
3. **드롭 확정**: `ondrop`에서 미리보기와 **동일한 input**으로 `applyDropInsertion(input)`을 호출한다.
   - 성공 시 `result.tracks`를 타임라인 스토어에 반영하고 `result.placedClips`를 새 클립으로 추가한다. `placedClips[i].start`는 미리보기 `ghosts[i].start`와 항상 같다.
   - `result.changes[0]`을 Undo 스택에 push한다(`placedClipIds`, `overlappingClipIds`, `pushedClipIds`, `splitClipIds`, `removedClipIds`, `trimmedClipIds`).
   - 드롭 핸들러에서 재생 상태를 건드리지 않고 이 결과만 커밋하면 "드롭 시 재생/편집 화면 이탈" 재발을 막는다.
4. **본체 데이터 매핑**:
   - 트랙 `track_id` → `id`, `kind`(`video_primary`/`video_overlay` → `video`, `audio_*` → `audio`, `subtitle` → `subtitle`), `locked` 그대로.
   - 클립 `tl_range.start.num`/`end.num` → `start`/`duration = end - start` (frame), `sourceIn` 유지.
   - 미디어 `media_kind`/파일 확장자 → `kind`(`video`/`audio`/`subtitle`, `image`는 `video` 별칭), 길이 → `duration`(frame). 중복은 `path`/`id`/`name` 기준으로 자동 제거되고 `duplicates`에 기록된다.
5. **AI/API·레시피**:
   - `executeDropIndicatorCommand(input, { op, params })`
     - `timeline.drop.resolve` / `preview`: `{ ok, indicator, state }`
     - `timeline.drop.commit` / `commit`: `{ ok, tracks, applied, indicator }`
   - `runDropIndicatorRecipe(input, steps)`: `{ op, params }` 배열을 순서대로 실행하고 커밋 후 `tracks`를 다음 단계에 전달한다. 결과 `{ ok, results, input }`.

## API 요약
- 판정: `resolveDropInsertion(input)` (별칭 `createDropIndicator`)
- 확정: `applyDropInsertion(input)` (별칭 `commitDropInsertion`)
- 미디어 정규화: `normalizeDropItems(rawItems)` → `{ items, duplicates, invalidItems, totalCount }`
- AI: `executeDropIndicatorCommand`, `runDropIndicatorRecipe`
- 플랫폼: `detectDropPlatform`, `getDropPlatformBindings`, `PLATFORM_DROP_BINDINGS`
- 상수: `DROP_INDICATOR_VERSION`, `MEDIA_KINDS`, `DROP_MODES`, `DROP_KINDS`, `DROP_REASONS`, `SNAP_REASONS`, `INVALID_ITEM_REASONS`, `DEFAULT_SNAP`

### 입력 계약
- `tracks`: `[{ id, kind, locked?, y?, height?, clips?: [...] }]` (중첩 클립) 또는 `clips: [{ id, trackId, start, duration }]` (평면 클립) 모두 지원.
- `layout`: `{ pixelsPerFrame, originX?, startFrame?, trackHeight?, top?, trackLayout? }`.
- `pointer`: `{ x, y }` (또는 `pointerX`/`pointerY`, `x`/`y`).
- `items`/`files`/`media`/`assets`: `[{ id?, path?, name?, kind, duration }]`.
- `mode`: `insert`(기본) | `overwrite` | `auto`(클립 내부면 overwrite, 경계/빈 구간이면 insert).
- `snap`: `{ enabled?, thresholdPx?, bypass? }`, `bypassSnap`, `playhead`.

### 결과 계약 (성공)
`{ ok, available, reason, message, track, targetTrackId, rawTime, time, endTime, duration, requestedMode, mode, kind, snap, items, duplicates, invalidItems, ghosts, placedClips, insertLine, overlappingClips, overlappingClipIds, overwriteCandidate, pushedClips, splitClips, removedClipIds, trimmedClipIds, nextTrackClips }`

- `kind`: `insert-gap`(빈 구간, 뒤 클립 없음) | `insert-between`(기존 클립/경계 사이, 뒤 클립 밀기 또는 클립 분할) | `overwrite`(겹치는 클립 덮어쓰기 후보).
- `overlappingClips`: `[time, endTime)`과 겹치는 트랙 클립 목록(`overlapStart`, `overlapEnd` 포함). insert 모드에서도 반환하므로 `overwriteCandidate`로 대체 모드 후보를 표시할 수 있다.
- `ghosts`: 다중 파일이 `time`부터 순서대로 이어 붙은 고스트 구간(`id, start, end, duration`). 파일 간 중복 id는 자동 접미사(`-2` 등)로 회피.
- `insertLine`: `{ visible, trackId, time, endTime, mode, kind }`.
- 실패 시 `{ ok:false, available:false, reason, message, ... }`를 반환하며 예외를 던지지 않는다.

## 플랫폼 경계 (맥 기준)
- 코어는 플랫폼 분기가 없다. 키보드 표시/바인딩만 `PLATFORM_DROP_BINDINGS`·`getDropPlatformBindings()` 뒤에 모아 두었다(darwin 기준 `Alt`/표시 `Option`, win32·linux는 `Alt`). 빌드·테스트는 맥에서만 수행한다.
- 경로·인코더 의존 없음. px↔frame 변환은 `pixelsPerFrame`/`originX`/`startFrame` 주입으로 호스트가 담당한다.
- 기존 본체/모듈 export 이름 충돌 없음(`resolveDropInsertion`, `applyDropInsertion`, `timeline-drop-insert-indicator` 신규).

## 테스트 증거
```sh
node --test timeline-drop-insert-indicator.test.mjs
# tests 25 / pass 25 / fail 0
```
커버: 빈 트랙/빈 구간/클립 사이/경계/클립 내부 삽입·분할·밀기, 덮어쓰기 트림·삭제·분할, auto 모드, 다중 파일 순차 고스트·ID 충돌, 중복 파일·불량 항목 방어, 트랙 밖·잠금·호환성·잘못된 입력 사유 구분, 레이아웃/스냅(클립 경계·플레이헤드·타임라인 시작·비활성·우회), flat/nested 클립, 미리보기↔커밋 위치 일치, 불변성, 명령/레시피, 플랫폼 바인딩, 호스트 kind 별칭.
