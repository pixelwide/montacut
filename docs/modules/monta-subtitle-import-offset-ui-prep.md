# 자막 가져오기 시간 오프셋 모듈 연결 지점

파일: `monta-subtitle-import-offset-ui-prep.mjs` (DOM/런타임 의존 없음, 순수 ESM)

## 연결 지점
- 자막 가져오기 직후 큐 배열을 `previewOffset(cues, { offsetMs, target })`로 미리보기.
  - `target`: `'all'` 또는 큐 id/0-based 인덱스 배열.
  - 반환: `{ cues, diff, warnings, changedCount, clampedCount }`.
- `diff`: 변경된 큐만 `{ index, id, startBefore, startAfter, endBefore, endAfter, deltaMs, clamped }`.
- `warnings`: 인접 큐 겹침 `{ index, ids, overlapMs, newlyIntroduced }`. UI는 `newlyIntroduced`만 강조.
- `cues`는 입력 순서를 유지하며, 시작이 0 미만이면 0으로 클램프하고 길이를 보존한다.
- 적용 확정 시 반환된 `cues`를 큐 상태에 반영(입력 배열 비변경).

## AI API / 레시피용 명령
- 스키마: `monta.subtitle.offset/v1`.
- 명령 객체: `{ schema, offsetMs, target }` — `createOffsetCommand`로 생성.
- 직렬화/복원: `serializeCommand` / `parseCommand` (JSON 문자열 또는 객체, 알 수 없는 필드 거부).
- 실행: `applyOffsetCommand(cues, commandOrJson)` — 내부적으로 `previewOffset`와 동일 연산.
- 큐 스냅샷 왕복: `serializeCues` / `parseCues`.

## 오류 처리
- 모든 잘못된 입력은 `OffsetInputError` (`code: 'INVALID_INPUT'`)로 throw.
- UI에서는 미리보기 전에 try/catch로 사용자 메시지 표시.

## 플랫폼
- 순수 JS(ESM)로 맥/타 OS 차이 없음. 경로·인코더·단축키 의존 없음.
