# subtitle-edit-ui 통합 메모

DOM·프레임워크 의존 없는 순수 상태/연산 모듈. 시간 단위는 모두 정수 `ms`.
기존 SRT 파서/직렬화 모듈과 역할을 분리한다(이 모듈은 화면 편집 상태만 다룸).

## 연결 지점

- 파일: `subtitle-edit-ui.mjs` (단일 파일, 외부 의존성 없음)
- 상태 생성: `createState({ cues?, playheadMs?, filter? })`
- 큐 모델: `{ id, startMs, endMs, text, speaker, styleRef, selected, editing }`
- SRT/저장 포맷 연동: SRT 모듈에서 읽은 큐를 `createState({ cues })`로 주입하고,
  저장 시 `state.cues`의 `id/selected/editing`을 제외한 필드만 직렬화한다.
- 렌더링: 매 변경 후 `getViewState(state, validationOptions)` 결과 하나만 그린다.
  반환값: `playheadMs`, `activeCue`, `activeCues`, `visibleCues`,
  `totalCueCount`, `visibleCueCount`, `filter`, `validation`,
  `canUndo`, `previousSnapshot`.

## 주요 API

편집 연산(모두 순수 함수, 입력 상태 불변, 변경 시 `previous` 스냅샷 포함):
- `insertCue`, `deleteCue`, `updateCueText`, `setCueSpeaker`, `setCueStyleRef`
- `setCueTiming` / `adjustCueStart` / `adjustCueEnd` / `clampCueTiming`(드래그 미리보기)
- `splitCue`, `mergeCueWithNext`
- `shiftAllTimes(state, deltaMs, { clampToZero = true })`
- `scaleAllTimes(state, factor, { anchorMs = 0 })`
- `selectCue`, `setEditingCue`, `setPlayhead`, `setFilter`

조회/검증:
- `validateTimeline(state, { minDurationMs = 500, maxCps = 17 })`
  → `{ ok, errors, warnings, issues }`, 정렬된 결정적 순서
- `getActiveCues`, `getActiveCue`, `getVisibleCues`, `getViewState`
- `createUndoSnapshot`, `restoreSnapshot`, `undo`

AI/레시피 호출용:
- `applyOperation(state, op)` / `applyOperations(state, ops)`
- 지원 `type`: `insert`, `updateText`, `setSpeaker`, `setStyleRef`, `setTiming`,
  `split`, `mergeWithNext`, `delete`, `shiftAll`, `scaleAll`, `select`,
  `setEditing`, `setPlayhead`, `setFilter`, `undo`

## 규칙·주의점

- **겹침 방지**: 인접 큐와 맞닿는 것은 허용(`start === prev.end`, `end === next.start`).
  시작은 이전 큐 `endMs` 이상, 종료는 다음 큐 `startMs` 이하로 클램프되며
  `startMs <= endMs`를 보장한다(역전 입력은 0길이로 붕괴).
- **분할**: `startMs < atMs < endMs`일 때만 동작. 경계/0길이 큐는 no-op.
  첫 큐가 원문 유지, 새 큐 텍스트는 기본 `''`(옵션 `firstText`/`secondText`).
  마지막 큐도 분할 가능하며 새 큐가 마지막이 된다.
- **병합**: 다음 큐와 병합. 텍스트는 빈 문자열이 아닌 경우 `'\n'`(옵션 `separator`)로 결합.
  화자가 다르면 기본은 첫 큐 화자 유지이며 `speakerStrategy: 'first' | 'second' | 'null'`로 명시 변경.
  `styleRef`는 첫 큐 값, 없으면 둘째 값. 병합 후 `editing`은 false.
- **검증 구분**:
  - 오류(error): `NEGATIVE_TIME`, `INVERTED_RANGE`, `OVERLAP`
  - 경고(warning): `ZERO_LENGTH`, `EMPTY_TEXT`, `MIN_DURATION`, `CPS_EXCEEDED`
  - CPS는 공백 제외 유니코드 코드포인트 수 / 표시 초.
- **필터**: `warningsOnly`는 경고뿐 아니라 오류가 있는 큐도 포함한다.
- **활성 큐**: `startMs <= playheadMs < endMs`. 0길이 큐는 활성되지 않음.
- **ID**: 자동 ID는 `cue-N` 형식이며 타임라인 정렬 순으로 할당된다.
  외부 ID를 쓰면 중복 시 예외.
- **되돌리기**: 각 변경 상태의 `previous`에 전체 스냅샷 체인이 저장된다.
  연속 편집이 아주 많으면 체인이 커지므로 필요 시 앱에서 `previous`를 주기적으로 정리하거나
  단일 스냅샷(`createUndoSnapshot`)만 보관해도 된다.
- 존재하지 않는 `cueId`는 예외를 던진다. 필터/플레이헤드처럼 UI 이벤트가 잦은 값도
  동일 상태면 같은 객체를 반환하므로 참조 비교로 리렌더를 스킵할 수 있다.
