# 연동 메모 — clip-attribute-reset-batch

## 파일
- `src/modules/clip-attribute-reset-batch.mjs` — DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈
- `src/modules/clip-attribute-reset-batch.test.mjs` — `node --test` 테스트 (27개 통과)

미리보기(`planClipAttributeReset`)와 실행(`executeClipAttributeReset`)이 같은 내부 `computePlan` 계산을 공유하므로, 확인 전 표시 수치(바뀌는 클립·항목·항목 엔트리 수)와 실행 결과가 항상 일치한다. 모든 함수는 입력을 변경하지 않고 새 객체를 반환한다.

## API
- 상수:
  - `CLIP_ATTRIBUTE_RESET_VERSION` (1)
  - `RESET_ATTRIBUTES` / `RESET_ATTRIBUTE_IDS` — `position`, `size`, `rotation`, `opacity`, `speed`, `volume`
  - `RESET_ATTRIBUTE_DEFAULTS` — `position {x:0,y:0}`, `size {width:1,height:1}`, `rotation 0`, `opacity 1`, `speed 1`, `volume 1`
  - `RESET_ATTRIBUTE_ICONS` / `RESET_ATTRIBUTE_META` — 속성별 초기화 아이콘 키(`move`, `resize`, `rotate`, `opacity`, `speed`, `volume`)와 순서·기본값
  - `RESET_SKIP_REASONS` — `CLIP_NOT_FOUND`, `INACTIVE_CLIP`, `LOCKED_TRACK`, `LOCKED_CLIP`
  - `RESET_BLOCK_REASONS` — `INVALID_INPUT`, `INVALID_CLIPS`, `INVALID_CLIP`, `INVALID_TRACKS`, `INVALID_SELECTION`, `INVALID_ATTRIBUTES`, `EMPTY_ATTRIBUTES`, `UNKNOWN_ATTRIBUTE`, `INVALID_VALUE`, `INVALID_RECIPE`, `UNKNOWN_COMMAND`, `NOTHING_TO_UNDO`
- 값 유틸: `normalizeAttributeValue(attribute, value)`, `getDefaultAttributeValue(attribute)`, `isAttributeDefault(attribute, value)`
- 미리보기: `planClipAttributeReset(input)`, `previewClipAttributeReset` (동일 함수 별칭)
- 실행: `executeClipAttributeReset(input)`, `applyClipAttributeReset` (동일 함수 별칭)
- 되돌리기: `undoClipAttributeReset(clips, snapshot)`
- AI/API 레시피: `runClipAttributeResetRecipe(clips, steps, options?)`

### input
```js
{
  clips: [{
    id, trackId?, locked?, active?,        // enabled도 active 별칭으로 허용(active 우선)
    attributes: { position?, size?, rotation?, opacity?, speed?, volume?, ...기타 유지 }
  }],
  selectedClipIds: ['c1', 'c2'],            // 중복은 1회만 처리, duplicates에 보고
  attributes: ['position', 'opacity'],      // 생략 시 전체 6종, 빈 배열은 차단
  tracks: [{ id, locked }],                 // 선택
  lockedTrackIds: ['t1'],                   // 선택(교집합 합산)
}
```
값이 `attributes`에 없거나 `undefined`면 기본값으로 간주한다(변경 없음). 알 수 없는 속성 키는 건드리지 않고 보존한다.

### 미리보기 결과
```js
{
  ok, status: 'ready' | 'noop' | 'blocked', blocked,
  selectedClipIds, attributes, duplicates: { clipIds, attributes },
  skipped: [{ clipId, trackId, reason }],
  summary: { clipCount, attributeCount, entryCount, skippedCount },
  preview: {
    clips: [{ clipId, trackId, changes: [{ attribute, icon, from, to }], unchangedAttributes }],
    defaultOnlyClips: [{ clipId, trackId, unchangedAttributes }],
    attributes: [{ id, icon, selected, default, changedClipCount }], // 아이콘 바·체크 표시용
    changedAttributeIds,
  },
}
```
- `summary.clipCount`: 실제로 값이 바뀌는 클립 수
- `summary.attributeCount`: 하나 이상의 클립에서 바뀌는 속성 종류 수
- `summary.entryCount`: (클립 × 변경 속성) 엔트리 수 — 이미 기본값인 항목은 제외

### 실행 결과
```js
{
  ok, status: 'applied' | 'noop' | 'blocked', blocked,
  selectedClipIds, attributes, duplicates, skipped, preview, summary,
  snapshot: [{ clipId, trackId, before: { attribute: 이전값 } }], // 변경된 항목만
  changes: [{ clipId, trackId, attribute, icon, from, to }],
  clips: [...갱신된 클립 배열],   // blocked면 미반환(또는 plan 결과), noop은 복제본
}
```

### 되돌리기 / 레시피
- `undoClipAttributeReset(result.clips, result.snapshot)` → `{ ok, status: 'undone' | 'noop' | 'blocked', clips, restored, skipped }`. 스냅샷은 JSON 직렬화 가능한 순수 객체라 저장/복원 후에도 사용 가능.
- `runClipAttributeResetRecipe(clips, steps, options?)`
  - steps: `{ type: 'reset', clipIds? | selectedClipIds?, attributes?, tracks?, lockedTrackIds? }`, `{ type: 'undo' }`
  - 반환: `{ ok, status, steps: [{ index, type, ok, status, blocked, summary?, snapshot?, changes?, restored?, skipped? }], clips, undoDepth }`

## 동작 규칙
- **건너뛰기 우선순위**: 없는 클립(`CLIP_NOT_FOUND`) → 비활성(`INACTIVE_CLIP`, `active:false` 또는 `enabled:false`) → 잠긴 트랙(`LOCKED_TRACK`) → 잠긴 클립(`LOCKED_CLIP`). 건너뛴 클립은 스냅샷·요약에 포함되지 않는다.
- **차단**: 요청 구조 오류, 중복 클립 id가 `clips` 안에 존재, 알 수 없는 속성, 빈 속성 배열, 잘못된 속성값(불투명도 0..1, 속도 0.1..8, 볼륨 0..2, 크기 > 0, 위치·회전 유한수)은 `ok:false` + `blocked.code`로 반환한다.
- **중복 선택**: `selectedClipIds`/`attributes`의 중복은 1회만 계산하고 `duplicates`에 나열한다.
- **변경 없음**: 선택 클립이 모두 기본값이거나 모두 건너뛰면 `status:'noop'`, `snapshot:[]`, `changes:[]`.

## 본체 연결 지점
1. **타임라인 → 모듈 입력**: 선택 클립을 `{ id, trackId, locked, active, attributes }`로 매핑하고 트랙 잠금은 `tracks`로 전달. 클립 속성(위치·크기·회전·불투명도·속도·볼륨)은 본체 편집 모델에서 해당 필드를 그대로 매핑한다.
2. **아이콘 바 / 체크 표시**: `RESET_ATTRIBUTE_META`로 속성별 초기화 아이콘 버튼을 그리고, `planClipAttributeReset`의 `preview.attributes[].changedClipCount`로 항목별 변경 예정 표시(0이면 비활성/체크 해제)를 렌더한다.
3. **확인 모달/툴팁 미리보기**: `preview.clips`, `summary.clipCount/attributeCount`, `skipped`를 그대로 표시. `skipped[].reason`으로 "잠긴 트랙", "잠긴 클립", "비활성 클립", "없는 클립" 아이콘/툴팁을 구분한다.
4. **실행 커밋**: `executeClipAttributeReset` 결과의 `clips`를 스토어에 커밋하고, `snapshot`을 타임라인 Undo 스택에 push. `blocked`면 `blocked.code`를 배지/토스트로 표시하고 원본 유지.
5. **되돌리기**: Undo 스택에서 pop한 스냅샷으로 `undoClipAttributeReset(currentClips, snapshot)` 호출 후 `clips` 커밋.
6. **AI/API·레시피**: `runClipAttributeResetRecipe(clips, steps, { tracks })`를 호출해 UI와 동일한 판정을 실행. 각 스텝의 `ok/status/summary/blocked`를 그대로 보고.

## export 이름 충돌 확인
- 본체(`montacut-publish`)에는 현재 `src/modules/` 디렉터리가 없고, `src/`, `engine/`, `desktop/` 전체에서 위 export 식별자 18개 모두 기존 선언 0건임을 확인했다.
- `src/modules/clip-attribute-reset-batch.mjs` 경로 자체도 기존 파일과 충돌하지 않는다.

## 플랫폼 경계
- 이 모듈에는 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드가 없다. 맥 전용 부분은 **없음**.
- 아이콘 렌더링, 툴팁 문구, 단축키, 파일 저장 경로는 호스트 UI 어댑터 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 27`, `pass 27`, `fail 0`
- 범위: 상수/메타, 값 정규화·기본값 판정, 미리보기 제외 규칙, 미리보기=실행 요약 일치, 실행·스냅샷·변경 목록, 입력 불변성, 속성 부분 선택, 잠긴 트랙/클립·비활성·없는 클립 사유 구분과 우선순위, 중복 선택·속성, 알 수 없는 속성/빈 속성/잘못된 입력·값 차단, noop, 아이콘·체크 메타, 스냅샷 되돌리기·JSON 왕복, AI 레시피 reset/undo 및 오류 처리.
