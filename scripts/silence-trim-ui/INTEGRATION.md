# 통합 메모 — silence-trim-ui

## 연결 지점
- 오디오 무음 감지 결과 `[{ start, end, level? }]`를 그대로 전달한다. 단위는 호출자 정의(초 또는 프레임), 모든 구간은 반열린 `[start, end)`, 값은 유한한 수·0 이상이어야 한다.
- 클립 경계는 `createState(silences, { clipStart, clipEnd, minDuration, padding, mergeGap, maxLevel })`로 넘긴다. `clipEnd`를 생략하면 무음 최대 끝을 사용한다.
- 후보 UI는 `state.candidates`를 렌더링하고 `toggleCandidate`/`setSelected`/`selectAll`/`clearSelection`/`selectRange`로 새 상태를 받는다(불변).
- 적용 시 `applyTrim(state)` 결과의 `kept`(유지 구간 + `outStart/outEnd` 리플 매핑)와 `removed`, `saved`를 타임라인/클립 분할·병합 계층에 넘긴다. 되돌리기는 `undoTrim(result)` 또는 `result.inverse.state`.
- AI/API 지시는 `runRecipe(state, [{ op, ... }])`로 실행한다. `op`: `select|deselect|selectAll|clear|selectRange|apply`. 결과는 `{ state, applied }`.

## API 요약
- `detectCandidates(silences, options)` → 후보 배열(id `s1`…, `selected:false`)
- `createState` / `serializeState` / `deserializeState`
- `toggleCandidate`, `setSelected`, `selectAll`, `clearSelection`, `selectRange`
- `applyTrim(state, { clipStart?, clipEnd? })` → `{ kept, removed, saved, beforeDuration, afterDuration, inverse }`
- `undoTrim(result)`
- 오류 코드: `INVALID_INPUT`, `INVALID_SILENCE`, `INVALID_OPTION`, `INVALID_CLIP`, `INVALID_STATE`, `UNKNOWN_CANDIDATE`, `INVALID_RECIPE`, `UNKNOWN_OP`, `NO_INVERSE`

## 주의점
- 패딩은 무음 안쪽으로 깎는다(`start + padding.start`, `end - padding.end`). 남는 후보 길이가 `minDuration` 미만이면 버린다.
- `level <= maxLevel`만 후보로 남긴다(기본 `maxLevel: Infinity`). `level` 생략 시 0.
- 겹치는 입력 무음은 먼저 병합되고, `mergeGap` 이하 간격의 후보는 다시 병합된다(레벨은 최댓값 유지).
- `selectRange`는 범위에 걸치는 후보를 **선택 해제하지 않고** 추가 선택만 한다.
- `applyTrim`은 상태를 변경하지 않는다. 역연산 정보는 적용 직전 상태 스냅샷이므로 큰 상태에서는 필요 시점에만 보관한다.
- 테스트: `node --test` (16개 통과).
