# 통합 메모 — clip-split-merge-ui

## 파일
- `clip-split-merge-ui.mjs` — 순수 분할/병합 모듈 (DOM·스토어 의존 없음, 242줄)
- `clip-split-merge-ui.test.mjs` — `node --test` (10개 테스트, 전원 통과)

## 데이터 계약
```js
{
  tracks: [{
    id: 'v1', locked: false,
    clips: [{
      id: 'clip-a', start: 0, end: 100,       // 정수 프레임, 반열린 [start, end)
      sourceId: 'src1', sourceOffset: 10,      // 소스 인점(프레임, speed 반영)
      speed: 1, volume: 1,
      effects: [], keyframes: [{ at: 0, v: 0 }], // keyframes.at = 클립 로컬 프레임
      fadeIn: 0, fadeOut: 0,
      linkId: 'L1', locked: false
    }]
  }],
  markers: [{ id: 'split-1', kind: 'split', frame: 70, clipIds: ['clip-a', 'clip-a~split'] }]
}
```
- 모든 시간/오프셋은 프레임 단위. 클립은 `[start, end)`이며 `sourceId` 필수.
- 입력 상태는 변경하지 않는다(모든 반환은 새 객체).

## API
- `validateState(state)` / `createState(tracks)` / `resetState()`
- `splitClip(state, { clipId, at, minLength = 1, allowShort = false, lockedPolicy = 'reject' })`
  - `at`은 클립 내부 프레임. 결과: `{ state, at, splitPoint: { frame, pairs }, marker, warnings, inverse }`
  - 왼쪽 조각은 원본 id 유지, 오른쪽은 `${id}~split`, 충돌 시 `~split2`…
  - 오른쪽 `sourceOffset = 원본 + (at - start) * speed`. 효과는 양쪽에 깊은 복사 승계.
  - 키프레임: `at < offset`은 왼쪽 유지, `at >= offset`은 오른쪽으로 이동(`at - offset`).
  - 페이드: 왼쪽은 `fadeIn` 유지·`fadeOut=0`, 오른쪽은 `fadeIn=0`·`fadeOut` 유지(각 조각 길이로 클램프).
  - `linkId`가 같으면 오디오·비디오 연결 클립을 같은 프레임에서 함께 분할.
  - `minLength` 미만 조각은 기본 거부(`PIECE_TOO_SHORT`), `allowShort: true`면 `warnings`에 `SHORT_PIECE` 기록.
- `mergeClips(state, { leftId, rightId, lockedPolicy = 'reject' })`
  - 결과: `{ state, merged: { id, trackId, start, end, length, sourceOffset, removedId }, inverse }`
  - 허용 조건: 같은 트랙·`right.start === left.end`·같은 `sourceId`·같은 `speed`/`volume`/`effects`/`linkId`·`right.sourceOffset === left.sourceOffset + (left.end-left.start)*speed`.
  - 병합 결과: 왼쪽 id/시작/소스오프셋 유지, `end=right.end`, `fadeIn`=왼쪽·`fadeOut`=오른쪽, 키프레임은 오른쪽을 `leftLen`만큼 시프트해 병합.
  - 경계에 있던 split 마커(`frame === boundary`이고 두 클립을 참조)는 제거.
- `undo(result)` / `redo(result)` — `inverse.before` / `inverse.after` 복원.
- `serializeState` / `deserializeState` — JSON 왕복(검증 포함).
- `runRecipe(state, { steps: [{ op: 'split', clipId, at, ... }, { op: 'merge', leftId, rightId }] })` — AI/API 일괄 지시용, 결과 `{ state, results, inverse }`.

## 오류 코드 (`error.code`)
`INVALID_STATE`, `INVALID_CLIP`, `INVALID_FRAME`, `INVALID_MIN_LENGTH`, `INVALID_OPTION`, `CLIP_NOT_FOUND`, `OUTSIDE_CLIP`, `PIECE_TOO_SHORT`, `LOCKED_TRACK`, `LOCKED_CLIP`, `LINKED_BOUNDARY`, `INVALID_MERGE`, `TRACK_MISMATCH`, `NOT_ADJACENT`, `SOURCE_MISMATCH`, `SPEED_DIFFER`, `VOLUME_DIFFER`, `EFFECTS_DIFFER`, `LINK_MISMATCH`, `SOURCE_GAP`, `INVALID_RECIPE`, `UNKNOWN_OP`, `NO_INVERSE`

## 본체 연결 시 주의점
- 잠금 기본 정책은 `'reject'`. `lockedPolicy: 'skip'`은 대상이 잠겼으면 `{ skipped: true, reason, state(원본 복사), inverse: null }`을 반환하므로 `inverse`가 없는 결과는 되돌리기 스택에 넣지 않는다.
- 연결 클립 분할 시 연결된 클립이 `at`을 포함하지 않으면 `LINKED_BOUNDARY`로 거부한다. `skip`에서 연결 클립 일부가 잠겨 있으면 잠긴 클립만 분할에서 제외된다(동기 깨짐 주의).
- `effects` 동등 비교는 `JSON.stringify` 순서 기준이다. 효과 객체 키 순서가 다르면 다른 효과로 판정된다.
- 병합은 `left.end === right.start`만 허용한다(역순 인자 자동 교정 없음). UI에서 좌→우 순으로 전달한다.
- `markers`가 없는 입력 상태도 허용되지만 분할 후에는 `state.markers`가 생성된다. 스토어 스키마에 `markers` 배열을 미리 두는 것을 권장한다.
- `undo(result)`는 `inverse.before` 전체 스냅샷을 복원하므로 다른 편집과 섞어 쓰지 말고 편집 커맨드 단위로 스택에 쌓는다.
