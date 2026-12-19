# 연동 메모 — clip-color-label-batch

## 파일
- `src/modules/clip-color-label-batch.mjs` — DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈
- `src/modules/clip-color-label-batch.test.mjs` — `node --test` 테스트 (26개 통과)

모든 함수는 입력을 변경하지 않고 새 객체를 반환한다. UI 일괄 지정/해제, 되돌리기, AI/API 레시피가 모두 같은 배치 판정 함수를 호출하므로 미리보기·실행·레시피 결과가 일치한다.

## API
- 상수/메타:
  - `CLIP_COLOR_LABEL_BATCH_VERSION` (1)
  - `CLIP_COLOR_LABEL_PALETTE` — 고정 팔레트 `[{ key, name, color, order }]`: `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `gray`
  - `CLIP_COLOR_LABEL_KEYS`, `CLIP_COLOR_LABEL_NAMES`, `CLIP_COLOR_LABEL_COLORS`
  - `CLIP_COLOR_LABEL_UI_HINTS` — 작은 색 점(`color-dot`, `circle`) + 우클릭 메뉴(`context`), 해제 아이콘(`label-off`)
  - `CLIP_COLOR_LABEL_FAILURE_REASONS` / `CLIP_COLOR_LABEL_FAILURE_MESSAGES` — `CLIP_NOT_FOUND`, `INACTIVE_CLIP`, `LOCKED_TRACK`, `LOCKED_CLIP`
  - `CLIP_COLOR_LABEL_BLOCK_REASONS` — 구조 오류 코드
  - `CLIP_COLOR_LABEL_FILTER_MODES` — `all`, `include`, `exclude`, `unlabeled`, `labeled`
  - `ClipColorLabelBatchError` (`code` 포함)
- 상태/조회:
  - `createClipColorLabelState({ assignments? })` → `{ version: 1, assignments: { clipId: labelKey } }`
  - `getClipColorLabel(state, clipId)` → `labelKey | null`
  - `getClipColorLabelMeta(state, clipId)` → 팔레트 엔트리 `{ key, name, color, order } | null` (색 점 렌더용)
  - `getClipColorLabelPaletteEntry(key)`, `isValidClipColorLabelKey(key)`
- 지정/해제:
  - 단일: `assignClipColorLabel(state, clipId, labelKey, options?)`, `clearClipColorLabel(state, clipId, options?)`
  - 일괄: `applyClipColorLabelBatch(state, request)`, `clearClipColorLabelBatch(state, request)`
  - `request`: `{ clipIds? | selectedClipIds?, labelKey?, clips?, tracks?, lockedTrackIds? }`
    - `clips`: `[{ id, trackId?, locked?, active?, enabled? }]` (없으면 상태만 대상으로 적용)
    - `tracks`: `[{ id, locked? }]`, `lockedTrackIds`: `['t1']` (둘은 합집합)
  - 반환: `{ ok, status, action, labelKey, blocked?, state, snapshot, changes, results, failed, unchanged, duplicates, summary }`
    - `status`: `applied` | `partial` | `failed` | `noop` | `blocked`
    - 개별 실패는 `failed: [{ clipId, reason }]`, 클립별 결과는 `results: [{ clipId, ok, status, reason?, before, after }]`
    - 잠긴 트랙 클립은 `LOCKED_TRACK`으로 거부하되 나머지 선택 클립은 적용(`partial`)
    - 우선순위: `CLIP_NOT_FOUND` → `INACTIVE_CLIP` → `LOCKED_TRACK` → `LOCKED_CLIP`
- 실행 취소:
  - `createClipColorLabelSnapshot(state, clipIds?)` → `{ version: 1, entries: [{ clipId, before }] }` (`before`는 `labelKey | null`)
  - `restoreClipColorLabelSnapshot(state, snapshot)` / `undoClipColorLabel(state, snapshot)` → `{ ok, status: 'restored' | 'noop' | 'blocked', state, restored, unchanged }`
  - 배치 결과의 `snapshot`은 변경된 클립의 이전 라벨만 담으며 JSON 직렬화 가능
- 필터/집계:
  - `filterClipIdsByColorLabel(state, clipIds, { mode?, labelKeys? | labelKey? })` → 필터된 clipId 배열(입력 순서 유지, 중복 제거)
  - `countClipsByColorLabel(state, clipIds)` → `{ total, labeled, unlabeled, byLabel, rows }` (`byLabel`은 7색 키 모두 0 포함, `rows`는 팔레트 순서)
- AI/API 레시피:
  - `runClipColorLabelRecipe(state, steps, options?)` → `{ ok, status: 'completed' | 'partial' | 'blocked', blocked?, steps, state, undoDepth }`
  - step 타입: `assign`/`set`/`apply`, `clear`/`unassign`, `undo`, `restore`, `filter`, `count`
  - `options`: `{ clips?, tracks?, lockedTrackIds?, clipIds? | selectedClipIds? }` 공통 컨텍스트
- 저장/복원:
  - `serializeClipColorLabelState(state)` → 정렬된 JSON 문자열
  - `deserializeClipColorLabelState(jsonOrObject)` → 상태 객체 (잘못된 JSON/version/키는 `INVALID_STATE` 예외)

## 본체 연결 지점
1. **타임라인 → 모듈 입력**: 선택 클립을 `{ id, trackId, locked, active }`로 매핑하고 트랙 잠금은 `tracks: [{ id, locked }]` 또는 `lockedTrackIds`로 전달. 본체 IR의 `clip_id`/`track_id`는 이 형태로 매핑한다.
2. **색 점 + 우클릭 메뉴**: 클립에 `getClipColorLabelMeta(state, clipId)`의 `color`로 작은 원형 점을 표시. 우클릭 메뉴는 `CLIP_COLOR_LABEL_PALETTE` 항목과 "라벨 없음"(`clearClipColorLabelBatch`)을 렌더한다. 텍스트 목록 없이 색 점·체크 표시 중심으로 구성한다.
3. **일괄 적용**: 메뉴에서 색 선택 시 `applyClipColorLabelBatch(state, { selectedClipIds, labelKey, clips, tracks })` 결과의 `state`를 스토어에 커밋하고 `snapshot`을 Undo 스택에 push. `blocked.code`는 토스트/배지로, `failed[].reason`은 클립별 툴팁으로 표시한다.
4. **필터/집계 바**: `countClipsByColorLabel`의 `rows`로 라벨별 개수·라벨 없음 개수를 그리고, `filterClipIdsByColorLabel(state, allClipIds, { labelKeys: [선택키] })` 또는 `{ mode: 'unlabeled' }`로 타임라인 표시 클립을 필터링한다.
5. **되돌리기**: Undo 스택에서 pop한 스냅샷으로 `restoreClipColorLabelSnapshot(currentState, snapshot)` 호출 후 `state` 커밋.
6. **AI/API·레시피**: `runClipColorLabelRecipe(state, steps, { clips, tracks, lockedTrackIds })`를 호출해 UI와 동일한 판정을 실행하고 각 step의 `ok/status/summary/failed/blocked`를 그대로 보고한다.
7. **저장/복원**: 프로젝트 저장 시 `serializeClipColorLabelState(state)` 문자열을 저장하고 열 때 `deserializeClipColorLabelState`로 복원한다.

## export 이름 충돌 확인
- 본체(`montacut-publish`)에는 현재 `src/modules/` 디렉터리가 없고, `src/`, `engine/`, `desktop/` 전체에서 위 export 식별자 28개 모두 기존 선언 0건임을 확인했다.
- 관련 색상 라벨 선행 모듈(`monta-clip-color-label-ui-prep`, `monta-clip-label-color-ui-prep`, `monta-clip-color-tag-ui-prep`, `monta-clip-label-display-ui-prep`, `monta-clip-attribute-reset-batch-ui-prep`)과도 export 이름 중복 0건이다. 모든 식별자에 `ClipColorLabel`/`CLIP_COLOR_LABEL_` 접두사를 사용한다.
- `src/modules/clip-color-label-batch.mjs` 경로 자체도 기존 파일과 충돌하지 않는다.

## 플랫폼 경계
- 이 모듈에는 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드가 없다. 맥 전용 부분은 **없음**.
- 색 점 크기/픽셀, 우클릭 메뉴 위치, 툴팁 문구, Undo 단축키는 호스트 UI 어댑터 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 26`, `pass 26`, `fail 0`
- 범위: 팔레트/메타, 상태 생성·검증·조회, 단일 지정/해제와 불변성, 다중 선택 일괄 지정/해제, 개별 실패 분리(`partial`/`failed`)와 실패 사유 우선순위, 잠긴 트랙(`tracks`+`lockedTrackIds`) 거부, 중복 선택 정규화, 구조 오류 차단, 스냅샷 생성·JSON 왕복·복원·되돌리기, 라벨별/라벨 없음/전체 필터와 개수 집계, 상태 직렬화·역직렬화 및 오류, AI 레시피(assign/clear/undo/restore/filter/count·부분 실패·오류), 일요일 저녁 검수 흐름 종단 테스트.
