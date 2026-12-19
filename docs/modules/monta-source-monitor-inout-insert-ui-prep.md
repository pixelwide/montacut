# INTEGRATION — monta-source-monitor-inout-insert-ui-prep

순수 ESM 모듈 `src/modules/monta-source-monitor-inout-insert.mjs`.
DOM·브라우저·Node API 의존 없음. 프레임 단위는 프로젝트 fps 기준 정수 인덱스(내부에서 `Math.round` 정규화).
모든 상태 전이는 새 객체를 반환하며 입력 상태를 변경하지 않는다.

## 파일

- `src/modules/monta-source-monitor-inout-insert.mjs` — 코어 상태 전이 + AI/API 레시피 + 직렬화 + 플랫폼 경계
- `src/modules/monta-source-monitor-inout-insert.test.mjs` — `node --test` 19개 테스트
- `package.json` — `npm test` = `node --test src/modules/*.test.mjs`

## 상태 계약

```js
{
  version: 1,
  fps: 30,
  assets: [{ id, durationFrames, ...extra }],
  sourceAssetId: string | null,
  sourceInFrame: number | null,   // 둘 다 있을 때만 명시 구간, 아니면 전체 구간
  sourceOutFrame: number | null,
  sourcePlayheadFrame: number,    // 소스 모니터 미리보기 위치
  insertMode: 'ripple' | 'overwrite',
  playhead: number,               // 타임라인 재생헤드(삽입 기준 위치)
  tracks: [{
    id, locked,
    clips: [{ id, trackId, assetId, start, duration, sourceIn, sourceOut?, locked, ...extra }]
  }],
  selectedTrackId: string | null,
  selectedClipIds: string[],
  lastInsert: null | { clipId, trackId, assetId, mode, start, end, duration, sourceRange }
}
```

- `sourceInFrame`/`sourceOutFrame`은 0..에셋 길이 안에서 `In < Out`을 검증한다. 위반 시 `RangeError`.
- 한쪽만 설정되거나 둘 다 미설정이면 `getSourceRange()`가 전체 구간 `[0, durationFrames]`를 반환한다.
- `ripple`: 재생헤드 이후 클립을 삽입 길이만큼 뒤로 밀고, 재생헤드를 가로지르는 클립은 좌/우로 분할한다.
- `overwrite`: `[playhead, playhead + duration)`와 겹치는 클립을 제거·트림·분할한다.
- 대상 트랙 `locked`이면 `track-locked`, 영향받는 클립 중 `locked`가 있으면 `collision`으로 삽입 불가.
  (`conflictIds`에 충돌 클립 id 목록)
- 삽입 성공 시 `selectedClipIds = [newClipId]`, `selectedTrackId = 대상 트랙`, `playhead = 삽입 끝 프레임`으로 이동한다.
- 실패 시 `insertSourceRange`는 입력 상태 참조를 그대로 반환한다.

## 본체 연결 지점 (`monta-media-manager` 기준)

| 지점 | 호출/매핑 | 비고 |
|---|---|---|
| 소스 선택 (`EditorShell.svelte` `sourceAssetId`, `MediaBin`) | `selectSourceAsset(state, assetId)` | 선택 변경 시 In/Out·소스 재생헤드 초기화 |
| 소스 모니터 미리보기/스크럽 | `seekSource(state, frame)`, `state.sourcePlayheadFrame` | 타임라인 `playheadFrame`과 분리된 소스 전용 위치 |
| 소스 In/Out 버튼 (`ViewerPanel.svelte` `onSetIn`/`onSetOut`, ACT-09/ACT-10) | `setSourceInPoint(state, frame)` / `setSourceOutPoint(state, frame)` / `clearSourceRange(state)` | 현재 소스 재생헤드 프레임 전달. 검증 실패는 `RangeError` → 배너/상태 표시 |
| 유효 구간 표시 | `getSourceRange(state)` | `{ start, end, duration, explicit, source: 'inout' \| 'full' }` |
| 삽입 방식 선택 UI | `setInsertMode(state, 'ripple' \| 'overwrite')` | 기본 `ripple` |
| 타임라인 재생헤드/트랙/선택 동기화 | `setPlayhead`, `selectTrack`, `selectClips` | `boot.view_state`의 playhead/selected_track_id/selected_clip_ids 매핑 |
| 삽입 가능 여부 표시 | `previewSourceInsert(state, { trackId?, mode?, clipId?, clip? })` | `{ ok, canInsert, reason, message, conflictIds, previewClips, ... }` |
| 실제 삽입 | `insertSourceRange(state, { trackId?, mode?, clipId?, clip? })` | `{ ok, state, result }`; 성공 시 새 상태의 `tracks`·`playhead`·`selectedClipIds`를 스토어에 커밋 |
| 기존 소스 편집 인텐트 (`src/lib/editor/sourceEditIntents.ts`) | `mode: 'ripple'` → `ACT-14 InsertRange`(`at_time=makeRationalTime(start)`, `src_range=makeTimeRange(sourceRange.start, sourceRange.end)`, `ripple_override=null`), `mode: 'overwrite'` → `ACT-15 OverwriteRange`(`tl_range=makeTimeRange(start, end)`) | `new_clip_id`는 `result.newClipId`, `asset_id`는 `result.assetId`, `track_id`는 `result.trackId` |
| 커밋/선택/재생헤드 반영 (`api.ts`, `EditorShell.svelte`) | `commitKeyboardIntent(intent)` 후 `sendViewIntent({ intent: { SelectClips: [newClipId] } })` 및 `seekTo(result.end)` | 재생헤드는 삽입 끝으로 이동 |
| 타임라인 표시 (`TimelineDom.svelte`) | `tracks[].clips`의 `start`/`duration` → `tl_range`, `sourceIn`/`sourceOut` → `src_range` | `inFrame`/`outFrame` 표시는 `getSourceRange` 또는 세션 In/Out 어댑터에서 공급 |
| 잠금 상태 | 트랙 잠금은 `track-lock-mute-solo` 상태의 `locked`, 클립 잠금은 HARD_LOCK/LOCK 테이블의 클립 id를 `clip.locked=true`로 어댑터 매핑 | 잠금 충돌 시 `track-locked` / `collision` 표시 |
| 사운드 위치 정렬 (`audioAlign.ts`) | 삽입 클립의 `start`(frame), `sourceIn`/`sourceOut`을 그대로 사용 | `planSoundAlign`의 `currentStartFrame`·`src_range`와 프레임 단위 일치 |
| MP4 출력/저장·재개 | `serializeSourceInsertState(state)` / `deserializeSourceInsertState(jsonOrObject)` | `version: 1`; 손상/버전 불일치/역전 범위는 `null` |
| AI/API·레시피 | `executeSourceInsertCommand(state, command)`, `runSourceInsertRecipe(state, steps)`, `SOURCE_INSERT_RECIPE` | UI와 동일한 순수 전이 함수 호출. 명령은 `{ type, ... }` 또는 `{ op, params }` 모두 허용 |

## AI/API 명령

`executeSourceInsertCommand(state, command)` → `{ ok, state, result }`.
`runSourceInsertRecipe(state, steps)` → `{ ok, state, results }` (첫 실패에서 중단).

- `selectSource` — `{ assetId }`
- `seekSource` — `{ frame }`
- `setInPoint` (별칭 `setSourceInPoint`) — `{ frame }`
- `setOutPoint` (별칭 `setSourceOutPoint`) — `{ frame }`
- `clearSourceRange` — `{}`
- `setInsertMode` — `{ mode: 'ripple' | 'overwrite' }`
- `setPlayhead` — `{ frame }`
- `selectTrack` — `{ trackId }`
- `selectClips` — `{ clipIds }`
- `getSourceRange` — `{}`
- `previewInsert` — `{ trackId?, mode?, clipId? }`
- `insert` (별칭 `insertSourceRange`) — `{ trackId?, mode?, clipId?, clip?, newClipId? }`

예시:
```js
runSourceInsertRecipe(state, [
  { type: 'selectSource', assetId: 'asset-b' },
  { type: 'seekSource', frame: 20 },
  { type: 'setInPoint', frame: 20 },
  { type: 'setOutPoint', frame: 50 },
  { type: 'setInsertMode', mode: 'overwrite' },
  { type: 'selectTrack', trackId: 'trk-v2' },
  { type: 'setPlayhead', frame: 80 },
  { type: 'previewInsert' },
  { type: 'insert' },
]);
```

## 삽입 불가 사유 (`SOURCE_INSERT_REASONS`)

- `no-source-asset` — 선택된 소스 에셋 없음
- `invalid-source-range` — In/Out 범위 오류
- `track-not-found` — 대상 트랙 없음
- `track-locked` — 대상 트랙 잠김
- `collision` — 영향받는 클립이 잠겨 있음(`conflictIds`)
- `invalid-playhead` — 재생헤드가 음수/비숫자
- `invalid-mode` — `ripple`/`overwrite` 외 값
- `unknown-command` — 알 수 없는 AI/API 명령

## 플랫폼 경계 (맥 기준)

- 코어에는 OS 분기·경로·인코더 의존이 없다. 단축키 키 이름과 표시 라벨만 `SOURCE_INSERT_PLATFORM_BINDINGS` 뒤에 모았다.
- `detectSourceInsertPlatform()`, `getSourceInsertKeyBindings(platform?)`, `matchSourceInsertKey(keyOrEvent, platform?)`로 어댑터가 주입/조회한다.
- 맥 기준(`darwin`) 바인딩: In `i`/`I`, Out `o`/`O`, 구간 해제 `x`/`X`, ripple 삽입 `F9`, overwrite 삽입 `F10`.
- `win32`·`linux`는 같은 키의 어댑터용 목록만 제공하며, 현재 빌드·테스트는 맥에서만 수행한다.
- 맥 전용으로 표시·목록화한 부분: `darwin` 바인딩/라벨과 `detectSourceInsertPlatform()`의 프로세스 없을 때 기본값(`darwin`). 경로·인코더·px↔frame 변환은 호스트 UI 어댑터가 주입한다.

## 확인 증거

### 테스트

```sh
node --test src/modules/*.test.mjs
```

결과: `tests 19 / pass 19 / fail 0` (2026-12-19 실행).
커버: 정규화, In<Out 검증·미설정 전체 구간, 소스 선택/스크럽, ripple 분할·이동·소스 오프셋, overwrite 제거·트림·분할, 잠긴 트랙/잠긴 클립 충돌, 삽입 후 선택·재생헤드 이동, id 유일성, 미리보기 비변형, 모드/트랙/선택 헬퍼, AI 명령·레시피 일치·실패 중단, 직렬화 왕복·손상 입력, 플랫폼 단축키 경계.

### export 이름 충돌 확인

- 모듈 export 25개, 내부 중복 0개.
- `monta-media-manager`의 `src/**` export 359개와 교집합 0개.
