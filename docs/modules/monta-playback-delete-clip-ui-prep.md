# 연결 지점

DOM·플랫폼 의존 없는 순수 ESM 모듈. UI/재생 엔진은 상태를 넘기고 결과만 반영한다.

## 상태와 결과

- 입력 상태: `{ clips: [{ id, startMs, durationMs }], playheadMs, playing }`
  - `clips`는 `startMs` 오름차순, 겹침 없음. `durationMs > 0`.
- 삭제 명령: `{ type: 'deleteClip', clipId, ripple }`
- 결과: `{ state, outcome }`
  - `outcome.deletedPosition`: `'before' | 'current' | 'after'`
  - `outcome.playheadAction`: `'held' | 'shifted' | 'snappedToClipStart'`
  - `outcome.playbackAction`: `'continue' | 'jumpToNext' | 'stop' | 'idle'`
  - `outcome.nextClipId`, `outcome.playheadMs`, `outcome.clamped`

## API

- `deleteClip(state, command)` — 클립 삭제 후 보정된 상태와 판정 반환. 입력 불변.
- `serializeCommand` / `deserializeCommand` — AI API·레시피용 JSON 왕복, 스키마 위반 시 `TypeError`.
- `applyRecipe(state, { version: 1, commands })` — 명령 순차 적용, `{ state, outcomes }`.
- `serializeRecipe` / `deserializeRecipe` — 레시피 JSON 왕복.

## UI/엔진 연결 지점

1. 삭제 버튼·단축키 핸들러: 현재 상태와 `{ type: 'deleteClip', clipId, ripple }`로 `deleteClip` 호출 → 반환 `state`를 타임라인·플레이헤드에 반영.
2. 재생 루프/오디오 전환부: `outcome.playbackAction`이 `jumpToNext`면 `nextClipId`부터 `outcome.playheadMs`로 재생 시작, `stop`이면 재생 정지, `continue`면 기존 재생 유지.
3. AI API·레시피 실행기: 수신 JSON을 `deserializeCommand`/`deserializeRecipe`로 검증 후 `deleteClip`/`applyRecipe` 실행. 잘못된 입력은 예외로 거부.
4. 저장/Undo 경계: `state`와 명령 JSON만 보관하면 동일 연산 재현 가능.
