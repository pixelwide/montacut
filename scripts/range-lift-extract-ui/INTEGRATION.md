# 통합 메모 — range-lift-extract-ui

## 연결 지점
- 타임라인 상태를 `{ tracks: [{ id, locked?, clips: [{ id, start, end, linkId? }] }] }` 형태로 전달한다. 클립은 반열린 구간 `[start, end)`(정수 프레임)이며, 기존 클립 메타 필드는 그대로 보존된다.
- 클립 선택 UI·트림 리플 UI는 이 모듈을 호출하지 않는다. 구간 삭제 실행 시점에만 `range-lift-extract-ui.mjs`를 import 한다.
- 결과의 `state`를 타임라인 스토어에 반영하고, `affected`로 리렌더/선택 해제 대상을 판별한다. `inverse.before`(또는 `undo(result)`)로 되돌리기 스택을 쌓는다.

## API 요약
- `createRange(inFrame, outFrame, { minLength = 1, snap = state|null, tolerance = Infinity })` → `{ start, end }` (역전 교정, 최소 길이 검증, 선택적 클립 경계 스냅)
- `normalizeRange` / `snapRange` / `validateState` / `totalLength`
- `liftRange(state, range, { lockedPolicy, linkedPolicy })` → 빈 구간 유지 삭제, `gap` 반환
- `extractRange(state, range, opts)` → 리플 삭제(뒤 클립 당기기)
- `keepOnlyRange(state, range, opts)` → 구간만 남기고 0으로 당기기
- 공통 반환: `{ state, range, beforeLength, afterLength, affected, inverse }`
- `serializeState` / `deserializeState` (JSON 왕복), `runRecipe(state, [{ op, in, out, snap?, ... }])` (AI/API 지시용, `op`: `lift|extract|ripple|keepOnly`)
- 오류는 `error.code`로 구분: `INVALID_FRAME`, `EMPTY_RANGE`, `INVALID_RANGE`, `NO_TRACKS`, `LOCKED_TRACK`, `LINKED_CLIP`, `INVALID_OPTION`, `INVALID_STATE`, `INVALID_CLIP`, `INVALID_RECIPE`, `UNKNOWN_OP`, `NO_INVERSE`

## 주의점
- 잠긴 트랙/연결 클립(`linkId`) 정책 기본값은 `'reject'`. 자동 제외하려면 `{ lockedPolicy: 'skip', linkedPolicy: 'skip' }`을 명시한다. `skip` 시 해당 트랙/링크 클립은 절대 변경되지 않으므로 다른 트랙과 겹칠 수 있다.
- 분할 시 오른쪽 조각은 새 id(`${id}~splitN`)를 받는다. `affected`의 `split` 항목 `newIds`로 매핑하고 선택 상태를 갱신해야 한다.
- 구간 경계는 반열린 `[start, end)`이다. `end === clip.start` 또는 `start === clip.end`인 클립은 영향받지 않는다.
- `snapRange`는 가장 가까운 클립 경계로 스냅(동률 시 start는 앞쪽, end는 뒤쪽), `createRange`에서 스냅 결과가 최소 길이 미만이면 원래 구간을 유지한다.
- 리프트는 총 길이를 유지하고 빈 구간은 `result.gap`으로만 표시된다(상태에 별도 갭 노드 없음).
- 테스트: `node --test` (13개 통과).
