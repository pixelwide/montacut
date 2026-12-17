# monta-audio-spectrum-bars-ui 연결 메모

순수 모듈(DOM/브라우저 의존 없음). Node `node --test`로 검증됨.

## 본체 연결 지점

- 오디오 분석 루프: `AnalyserNode.getByteFrequencyData` 또는 `getFloatFrequencyData` 결과를 `raw`로 전달.
  - `getByteFrequencyData`(0..255): `normalize: { scale: 'linear' }` 전에 255로 나눈 배열을 넘기거나 `scale: 'linear'`로 0..1 정규화 후 사용.
  - `getFloatFrequencyData`(dB): `normalize: { scale: 'db', minDb: -90, maxDb: 0 }`.
- 렌더링 루프: 매 프레임 `buildSpectrumFrame(input)` 호출 → 반환된 `bars`의 `x`, `width`, `value`, `peak`를 캔버스/SVG/CSS에 그대로 매핑. `totalWidth`로 컨테이너 폭 설정.
- 상태 유지: 반환된 `state`를 다음 프레임 `input.state`로 전달(피크 홀드 지속). 영속화가 필요하면 `serializePeakState`/`deserializePeakState` 사용.
- 프레임 간격: `dtMs`는 실제 경과 ms(예: `requestAnimationFrame` 타임스탬프 차이). 0 이하/비유한 값은 거부됨.

## API

- `normalizeBands(raw, { scale: 'linear' | 'db', minDb, maxDb }) -> number[]` (0..1, 빈 배열 → `[]`)
- `resampleBands(values, barCount) -> number[]` (다운샘플=구간 평균, 업샘플=최근접, 빈 입력 → 0 채움)
- `computeBarLayout({ count, width, gap, padding }) -> { totalWidth, bars: [{ index, x, width }] }`
- `createPeakState(count) -> { peaks, holds }`
- `advancePeaks(state, values, dtMs, { holdMs = 250, decayPerSecond = 1.2 }) -> { peaks, holds }` (불변 반환)
- `serializePeakState(state) -> string` / `deserializePeakState(json) -> { peaks, holds }` (`version: 1`)
- `buildSpectrumFrame({ raw, width, gap, padding, barCount, dtMs, state, normalize, peak }) -> { totalWidth, bars: [{ index, x, width, value, peak }], state }`

## 주의점

- 잘못된 입력은 `TypeError`(타입/비유한 값) 또는 `RangeError`(범위/정수 위반)를 던짐. 렌더 루프에서 try/catch로 방어하거나 입력을 먼저 검증할 것.
- `state` 길이와 `barCount`(또는 `raw` 길이)가 다르면 `RangeError`. `barCount`를 바꾸면 `state`를 `createPeakState`로 재생성하거나 `barCount`를 고정할 것.
- `raw`가 비어 있고 `barCount` 미지정이면 `bars: []`. `barCount`를 주면 0값 막대로 채워짐.
- `advancePeaks`는 입력 state를 변경하지 않음. 반환 state를 반드시 이어서 사용.
- 정규화는 0..1로 클램프하며, NaN/Infinity/문자열은 거부.
