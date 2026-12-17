# pan-balance-ui 통합 메모

DOM 의존 없는 순수 ES 모듈. 본체 수정 없이 `pan-balance-ui.mjs`를 그대로 복사/임포트해 사용한다.

## 상태 형태

`{ mode: 'pan' | 'balance', law: 'constant-power' | 'linear' | 'minus3db' | 'minus6db', value: -1..1, keyframes: [{ time, value }] }`

- 기본값: `mode: 'pan'`, `law: 'constant-power'`, `value: 0`, `keyframes: []`
- `minus3db`는 `constant-power`의 별칭(동일 게인). `minus6db`는 중앙 0.5 감쇠, 하드팬 1.0.
- `balance`는 스테레오 소스의 반대 채널만 감쇠(부스트 없음), `law`와 무관하게 동일 곡선.

## API

- 생성/검증: `createPanBalance(init)`, `clampPan(v)`, `assertFinite(v)`
- 게인: `gainsFor(value, { law, mode }) -> { left, right }`
- 샘플링: `samplePan(state, time)`, `sampleGains(state, time) -> { pan, left, right }`
- 구간 지점: `panPointsInRange(state, start, end, step)` (키프레임 없으면 정적 값, 끝점 포함)
- 편집(불변): `setPan`, `centerPan`, `setMode`, `setLaw`, `setKeyframes`, `resetPanBalance` → 모두 `{ state, inverse }`
- 되돌리기: `applyInverse(state, inverse)` (inverse는 JSON 직렬화 가능)
- 저장/복원: `serializePanBalance(state)`, `deserializePanBalance(json)` (version 1)

## 본체 연결 지점

1. **오디오 그래프**: 채널/트랙 스테레오 출력의 좌·우 `GainNode.gain`에 `sampleGains(state, t).left/right` 적용. 모노 소스는 `mode: 'pan'`, 스테레오 소스는 `mode: 'balance'`.
2. **트랙 오디오 설정 모델**: 트랙/클립 오디오 속성에 상태 객체 저장. 프로젝트 저장 시 `serializePanBalance`, 로드 시 `deserializePanBalance`.
3. **UI 패널**: 슬라이더·중앙 복귀 버튼은 `setPan`/`centerPan` 결과의 `state`를 반영하고 `inverse`를 undo 스택에 push. 모드/법칙 토글은 `setMode`/`setLaw`.
4. **타임라인/미리듣기**: `sampleGains` 또는 `panPointsInRange`로 구간 게인 곡선을 뽑아 램프/오토메이션에 사용.
5. **AI/API 지시**: 상태 JSON과 액션 이름(`setPan`, `centerPan`, `setMode`, `setLaw`, `setKeyframes`, `resetPanBalance`)만으로 조작 가능. DOM 접근 불필요.

## 주의점

- `NaN`/비유한 값은 `TypeError`, 범위 밖 유한 값은 `[-1, 1]`로 클램프. 알 수 없는 mode/law는 `RangeError`.
- 모든 편집 함수는 불변(원본 state 미변경). 반환된 `state`를 저장해야 한다.
- `keyframes`는 time 기준 정렬·중복 time 덮어쓰기, 구간 밖은 양끝 값 유지. time NaN은 거부.
- `deserializePanBalance`는 `version: 1`만 허용하며 JSON `null`/타입 오류를 거부한다.
- 채널 매핑·EQ·다이내믹스·덕킹·라우드니스는 이 모듈 범위 밖이며, 게인 합산은 본체 믹서에서 처리한다.
