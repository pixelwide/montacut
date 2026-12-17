# shortcut-keymap-ui 통합 노트

DOM·전역 단축키 실행과 무관한 순수 상태/연산 모듈. 설정 화면·명령 팔레트·AI 레시피가 같은 API를 공유한다.

## 본체 연결 지점

- **단축키 설정 화면**: `createKeymapState(commands)`로 초기 상태 생성 → `searchBindings`로 목록 렌더 → `captureCombo`로 캡처 검증 → 충돌 시 `getConflict`/`findConflicts`로 안내 후 `bindKey(state, id, combo, {policy})` 호출. 결과 상태를 그대로 화면 상태로 교체.
- **명령 팔레트/단축키 실행기**: `getEffectiveCombo` 또는 `listBindings`의 `combo`를 키 이벤트와 비교(정규화 문자열 기준). 실행기는 이 모듈을 수정하지 않고 읽기만 한다.
- **저장/복원**: `serializeKeymap(state)` → 저장, `deserializeKeymap(json)` → 복원. `version: 1` 스키마.
- **AI/API 레시피**: 조회 `searchBindings`/`findConflicts`, 변경 `bindKey`(policy `overwrite|swap|cancel`), 해제 `unbindKey`, 기본값 `restoreDefault`, 카테고리 초기화 `resetCategory`.

## 주요 API

| 구분 | 함수 |
| --- | --- |
| 키 조합 | `normalizeCombo`, `captureCombo`, `comboToDisplay`, `RESERVED_KEYS` |
| 상태 | `createKeymapState`, `getEffectiveCombo`, `listBindings`, `searchBindings` |
| 편집 | `bindKey`, `unbindKey`, `restoreDefault`, `resetCategory`, `resetAll` |
| 충돌 | `findConflicts`, `getConflict`, `bindKey(..., {policy})` |
| 직렬화 | `serializeKeymap`, `deserializeKeymap` |
| 오류 | `KeymapError` (`code`: `INVALID_COMBO`, `MODIFIER_ONLY`, `RESERVED_KEY`, `INVALID_KEY`, `UNKNOWN_COMMAND`, `DUPLICATE_COMMAND_ID`, `INVALID_POLICY`, `AMBIGUOUS_SWAP`, `UNKNOWN_FIELD`, `INVALID_SERIALIZATION` 등) |

## 통합 시 주의점

- 상태는 동결(immutable). 연산 결과가 이전과 같으면 **동일 객체**를 반환하므로 `next === prev`로 변경 여부를 판단해 저장/리렌더를 생략할 수 있다.
- 사용자 변경은 `state.overrides[commandId]`에만 저장된다. `null`은 "기본값이 있어도 명시적 미바인딩", 키가 없으면 기본값 사용.
- `bindKey` 기본 정책은 `overwrite`이며 충돌 상대를 `null`로 미바인딩한다. `swap`은 충돌 상대가 정확히 1개일 때만 동작(2개 이상이면 `AMBIGUOUS_SWAP`). `cancel`은 충돌 시 원본 상태를 그대로 반환.
- 키 조합은 `ctrl+alt+shift+meta` 순서 + 소문자 주키로 정규화된다. 문자열 입력은 `"Ctrl+Shift+K"`처럼 수식키를 앞에 둬야 하며, 표시에는 `comboToDisplay`를 쓴다.
- 명령 id는 고유해야 하며, 알 수 없는 명령 참조·직렬화의 알 수 없는 필드는 예외(`KeymapError`)로 거부된다.
- 기본값 자체가 중복인 키맵도 허용되며 `findConflicts`가 보고한다. 필요 시 `bindKey`로 해소한다.
- 실행기는 키 이벤트의 `event.key`/수식키를 `normalizeCombo` 입력 형식으로 변환해 비교해야 한다(이 모듈은 DOM 이벤트를 모른다).
