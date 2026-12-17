# 조정 레이어 모듈 통합 노트

대상: `adjustment-layer-ui.mjs` (순수 함수, DOM/타이머 의존 없음)

## 본체 연결 지점
- 타임라인 상태에 `adjustmentLayerState`(직렬화 가능)를 보관하고, 모든 변경은 반환된 `state`로 교체.
- UI 조작 → 모듈 함수 호출 → `{ state, inverse }` 수신 → 상태 반영 + `inverse`를 undo 스택에 push.
- undo/redo는 `applyOp(state, inverse)` 결과의 `inverse`를 다시 스택에 넣는 방식으로 처리.
- 렌더링/재생 시 `computeTargets(state, timeline, time)`으로 적용 대상 클립과 레이어 순서를 조회.
- `timeline.tracks`는 **아래→위** 순서의 trackId 배열이어야 하며, `layer.trackId`와 동일한 id 체계 사용.
- 클립 모델은 최소 `{ id, trackId, start, duration }`만 있으면 됨(원본 클립 불변).

## 공개 API
| 구분 | 함수 |
|---|---|
| 상태 | `createState({ minDuration, timelineDuration, effectSpecs })`, `resetState(state)` |
| 레이어 | `createLayer`, `duplicateLayer`, `deleteLayer`, `renameLayer`, `setLayerEnabled`, `setOpacity`, `moveLayer`, `trimLayer` |
| 효과 스택 | `addEffect`, `removeEffect`, `reorderEffect`, `setEffectEnabled`, `setEffectParam` |
| 적용 대상 | `computeTargets(state, timeline, time)` → `{ time, layers, clips }` |
| 영속/실행취소 | `serialize`, `deserialize`, `applyOp(state, inverse)` |
| 상수 | `VERSION`, `MIN_DURATION`, `DEFAULT_OPACITY` |

`createState.effectSpecs` 형식:
`{ [effectType]: { [param]: { min, max, default } } }`

## 동작 규칙
- 시간 단위는 호출자 일관 단위(프레임/ms 등). 레이어 구간은 `[start, start+duration)` (끝점 제외).
- 같은 트랙 레이어 구간 겹침은 거부(`RangeError`), 맞닿음(`end === next.start`)은 허용. 다른 트랙 겹침 허용.
- `start`/`duration`은 클램프: `start >= 0`, `duration >= minDuration`, `timelineDuration`이 있으면 `duration <= limit`, `start + duration <= limit` (이동/트림 시 duration 유지 후 start 보정).
- `opacity`는 `[0,1]` 클램프. 효과 파라미터는 spec 범위로 클램프, 기본값 채움.
- 거부 규칙: 알 수 없는 레이어/효과 id(`RangeError`), 알 수 없는 효과 타입/파라미터(`RangeError`), 비유한 숫자/잘못된 타입(`TypeError`), 중복 id/구간 위반(`RangeError`).
- 같은 효과 타입은 한 레이어에 중복 추가 가능. 효과 실행 순서는 배열 순서.
- `computeTargets`의 적용 순서는 트랙 인덱스 오름차순(아래→위), 동률 시 `start` 오름차순, `id` 오름차순. 레이어는 자신보다 **아래** 트랙의 클립에만 적용. 비활성 레이어/비활성 효과는 제외되며, 활성 레이어의 `opacity`와 활성 효과 목록을 반환.
- `resetState`는 `layers`만 비우고 `effectSpecs`/`minDuration`/`timelineDuration` 설정은 유지.
- `deserialize`는 `version`, id 중복, 구간/겹침, 파라미터 범위, `nextId` 정합성을 검증하고 실패 시 예외.

## 통합 시 주의
- `state`와 내부 객체는 불변으로 취급(함수는 새 객체 반환). 반환된 `layer`/`effect`는 복사본.
- `applyOp`의 `inverse`는 상태를 정확히 되돌리기 위해 `nextId`까지 복원하므로 임의 조작하지 말 것.
- `computeTargets`는 상태를 변경하지 않으며, 존재하지 않는 trackId의 클립/레이어는 대상에서 제외.
- `effectSpecs`는 상태에 저장되므로 직렬화/역직렬화 왕복 시 별도 레지스트리 동기화가 필요 없음. 단, 새 효과 타입 추가 시 기존 state의 `effectSpecs`도 갱신 필요.
