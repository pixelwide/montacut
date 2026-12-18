# 통합 메모 — monta-sound-align-undo-ui-prep

DOM·IO·플랫폼 의존 없는 순수 ESM 모듈(맥/윈도우/리눅스 동일). 본체 수정·커밋 없이 import만으로 연결한다.
사운드 위치 정렬 결과를 클립별로 선택 적용·제외하고, 전체/부분 되돌리기와 되돌린 뒤 재적용을 결정하는 규칙을 담는다.
형제 모듈 `monta-sound-align-batch-undo-ui-prep`(일괄 스냅샷 되돌리기)와 달리 클립별 상태(`pending/applied/excluded/undone`)와 겹침 경고 목록을 제공한다.

## 산출물·검증
- `monta-sound-align-undo-ui-prep.mjs` — 169줄 (한도 180줄 이하)
- `monta-sound-align-undo-ui-prep.test.mjs` — 132줄 (한도 140줄 이하)
- 검증: `node --test monta-sound-align-undo-ui-prep.test.mjs` → 9개 테스트 전원 통과

## 본체 연결 지점
- 일괄 정렬 직후(정렬 전 `before`, 정렬 후 `after` 위치 확보 시점) `createAlignSnapshot({ batchId?, before, after, now?, ttlMs? })`으로 스냅샷 생성.
- 부분 적용/제외 UI: `applyAlign(state, { clipIds?, exclude?, now? })` 결과의 `changes`를 타임라인에 적용하고 `state`로 교체.
  - `clipIds` 생략/null이면 전체 대상, 배열이면 해당 클립만 적용. `exclude`에 든 클립은 제외 상태(`excluded`, 위치는 `before`).
- 되돌리기 버튼: `undoAlign(state, { clipIds?, now? })` — 전체(생략) 또는 부분(`clipIds`) 되돌리기. `changes`를 그대로 타임라인에 적용.
- 재적용 버튼: `reapplyAlign(state, { clipIds?, now? })` — `undone` 상태 클립만 `after`로 재적용.
- 버튼 활성/사유·카운트·겹침 경고·클립별 플래그는 `getAlignUiState(state, now?)`만 사용.
- 겹침 경고 목록만 따로 그릴 때는 `getOverlapWarnings(state)` 사용(현재 `applied` 상태 클립의 `after` 구간끼리 같은 트랙에서 겹치는 쌍).
- 세션 저장/복원·API 응답에는 `serializeAlignState(state)` JSON을 싣고 `parseAlignState(json)`로 복원.

## 공개 API
- 상수: `UNDO_SCHEMA_VERSION`(1), `MAX_CLIPS`(100), `DEFAULT_TTL_MS`(10분),
  `STATUS`(`pending|applied|excluded|undone`), `COMMAND`(`sound-align.apply|undo|reapply`).
- `createAlignSnapshot({ batchId?, before, after, now?, ttlMs? })` — `before`/`after`는
  `{ clipId, trackId, start, duration? }[]` (1~100개, clipId 집합 일치, 중복 거부). 모든 클립은 `pending`으로 시작.
- `applyAlign(state, { clipIds?, exclude?, now? })` → `{ state, changes, warnings, command }`.
- `undoAlign(state, { clipIds?, now? })` → `{ state, changes, warnings, command }`.
- `reapplyAlign(state, { clipIds?, now? })` → `{ state, changes, warnings, command }`.
- `changes` 항목: `{ clipId, from: { trackId, start, duration }, to: { trackId, start, duration } }`.
  위치가 바뀌는 클립만 포함(제외만 하는 경우 `changes`는 빈 배열, 상태만 변경).
- `warnings` 항목: `{ trackId, clipIds: [a, b], overlapStart, overlapEnd, overlapMs }` (duration 0은 겹침 아님).
- `getOverlapWarnings(state)` → 동결된 경고 배열.
- `getAlignUiState(state, now?)` → `{ batchId, expired, total, pending, applied, excluded, undone,
  canApply, canUndo, canReapply, applyReason, undoReason, reapplyReason, warningCount, warnings,
  clips: [{ clipId, status, canApply, canUndo, canReapply }] }`.
- `serializeAlignState(state)` / `parseAlignState(json)` — 검증·정규화 후 직렬화/복원.
- `runAlignCommand(state, command, { now? })` — `command`를 검증 후 같은 연산으로 실행.

## AI API·레시피 연동
- 모든 연산 결과에 순수 JSON `command`가 포함되며, `serializeAlignState`/`parseAlignState`로 상태를 왕복할 수 있다.
- 커맨드 형식:
  - `{ "type": "sound-align.apply", "batchId": "b1", "clipIds": null, "exclude": ["c2"] }`
  - `{ "type": "sound-align.undo", "batchId": "b1", "clipIds": ["c1"] }`
  - `{ "type": "sound-align.reapply", "batchId": "b1", "clipIds": ["c1"] }`
- 레시피/API 요청 예시:
  1. `{"op":"sound-align.apply","batchId":"b1","clipIds":null,"exclude":["c2"]}` → `runAlignCommand(state, cmd, { now })`
  2. 응답의 `state`(직렬화)와 `warnings`를 UI에 표시, `changes`를 타임라인 명령으로 전달
  3. 되돌리기: `{"op":"sound-align.undo","batchId":"b1","clipIds":["c1"]}` → `runAlignCommand`
- `batchId`가 상태와 다르면 `INVALID_INPUT`, 모르는 `type`은 `UNKNOWN_COMMAND`로 거부한다.

## 오류 코드 (`Error.code`)
`INVALID_INPUT`, `OUT_OF_RANGE`, `DUPLICATE_CLIP_ID`, `CLIP_OUT_OF_RANGE`,
`SNAPSHOT_EXPIRED`, `NOTHING_TO_APPLY`, `NOTHING_TO_UNDO`, `NOTHING_TO_REAPPLY`, `UNKNOWN_COMMAND`.

## 주의점
- 상태는 동결된 불변 객체다. 전이 결과로 반환된 `state`로 교체해서 사용하고, 원본 스냅샷은 변경하지 않는다.
- `clipIds: []`는 `OUT_OF_RANGE`. `clipIds` 생략/null만 전체 대상. `exclude`는 빈 배열 허용.
- 이미 적용된 클립 재적용·적용 안 된 클립 되돌리기 등 바뀔 것이 없으면 `NOTHING_TO_*`로 거부.
- `now >= expiresAt`이면 만료(`SNAPSHOT_EXPIRED`). `now` 생략 시 `Date.now()` 사용(테스트·재현 시 명시 전달 권장).
- `start`/`duration`은 0 이상 유한 수만 허용. 음수·NaN은 `OUT_OF_RANGE`.
- 플랫폼 의존 코드 없음. 경로·인코더·단축키·파일 시스템 의존이 없어 맥 기준 구현이 그대로 다른 플랫폼에도 적용된다(현재 맥에서만 테스트).
