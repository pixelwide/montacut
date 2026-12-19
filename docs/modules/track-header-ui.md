# INTEGRATION — track-header-ui.mjs

DOM/프레임워크 의존 없는 순수 모듈. 본체 타임라인 스토어(예: Zustand/Redux/vanilla state)의 트랙 헤더 슬라이스에 그대로 연결한다.

## 상태 형태
```js
state = { tracks: [{ id, name, type, muted, solo, locked, hidden, height, color }] }
```
- `type`: `video | audio | text`
- 허용 토글: video=`muted,locked,hidden` / audio=`muted,solo,locked,hidden` / text=`locked,hidden`
- 이름: 트림 후 1~60자 (`NAME_MAX`), 높이: 48~200 정수 클램프, 색상: `#rgb`/`#rrggbb` → 소문자 6자리 정규화
- 상태는 불변(immutable). 모든 연산은 `{ ok:true, state, undo }` 또는 `{ ok:false, error }` 반환.

## API 요약
| 함수 | 용도 |
|---|---|
| `createTrackHeader(spec, existingIds?)` | 트랙 1개 정규화 생성 (`{ok, track}`) |
| `createState(tracks?)` / `resetState(state)` | 초기화 / 전체 비우기(undo 포함) |
| `addTrack` / `removeTrack` | 추가 / 삭제(undo에 트랙+index 보존) |
| `renameTrack` / `toggleFlag` / `setHeight` / `setColor` | 헤더 편집 연산 |
| `moveTrack(state, id, 'up'\|'down'\|index)` | 순서 이동 (경계는 no-op, 범위 밖 인덱스는 `out_of_range`) |
| `deriveTrackStates(state)` | `{ soloActive, soloIds, byId }` 파생 판정 |
| `serializeState` / `deserializeState` | JSON 왕복 (`version:1`) |
| `applyUndo(state, undo)` | 각 연산의 `undo` 역연산 적용 |

## 파생 판정 규칙 (`deriveTrackStates`)
- `soloActive`: audio 트랙 중 `solo`가 하나라도 있으면 true.
- `effectiveMuted`: audio는 `muted || (soloActive && !solo)`, 그 외는 `muted`.
- `includedInEdit = !hidden && !locked`
- `includedInRender = !hidden && !effectiveMuted`
- 삭제 직후 솔로 정리는 별도 상태 없이 `deriveTrackStates` 재계산으로 처리됨(남은 트랙 기준).

## 연결 지점 / 주의
- UI(트랙 헤더 컴포넌트)는 `state.tracks`를 렌더하고, 각 버튼 핸들러에서 `toggleFlag`/`renameTrack`/`setHeight`/`setColor`/`moveTrack` 결과의 `state`를 스토어에 커밋.
- 렌더/편집 파이프라인은 `deriveTrackStates(state).byId[trackId].includedInRender / includedInEdit`만 참조 (자체 solo/ mute 계산 금지).
- 되돌리기 스택은 연산 결과의 `undo`를 push하고, undo 시 `applyUndo(current, undo)` 결과 `state`를 커밋. `undo === null`은 변화 없음(스택에 넣지 말 것).
- AI/레시피 지시: 연산 이름 + `(id, 인자)` 형태로 직결 가능. 오류 코드: `track_not_found`, `invalid_id`, `duplicate_id`, `invalid_type`, `invalid_name`, `empty_name`, `name_too_long`, `unknown_flag`, `flag_not_allowed`, `invalid_height`, `invalid_color`, `out_of_range`, `invalid_target`, `invalid_undo`, `unknown_undo`, `invalid_json`, `invalid_payload`, `invalid_tracks`.
- 클립 선택/링크·그룹, 오디오 믹서 패널 상태는 이 모듈 범위 밖 — 트랙 단위 헤더 상태만 소유한다.
- 본체 병합 시 파일 1개(`track-header-ui.mjs`)와 테스트 1개만 복사하면 되고 외부 의존성 없음.
