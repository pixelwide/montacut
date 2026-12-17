# audio-eq-dynamics-ui 통합 메모

DOM·Web Audio 의존 없는 순수 모듈. 상태는 전부 JSON 직렬화 가능한 객체이며, 함수는 입력 상태를 변경하지 않고 새 상태를 반환한다.

## 연결 지점
- **저장/복원**: 클립·트랙 설정을 `serializeState`/`deserializeState`로 저장. 스키마 버전(`SCHEMA_VERSION`) 불일치는 `RangeError`.
- **EQ 패널**: `setParam(state, 'eq.midGain', v)`, `toggleBypass(state, 'mid')`, `applyPreset(state, 'voice')`. 값 변경은 `preset`을 `'custom'`으로 바꿈(다이내믹스 편집은 프리셋 유지).
- **주파수 곡선 UI**: `computeResponse(state.eq, { points, fMin, fMax, sampleRate })` → `[{ freq, gainDb }]` (로그 축, SVG/canvas 그대로 매핑).
- **다이내믹스 미터**: `evaluateDynamics(state.dynamics, inputDb, { heldMs })` → `{ reductionDb, compOutputDb, gateOpen, gateGainDb, outputDb }`. 실시간 스무딩은 `smoothReduction`.
- **오디오 그래프 매핑**: `PRESETS`/`PARAM_RANGES`의 수치를 그대로 BiquadFilter·DynamicsCompressor 파라미터로 사용. 하이/로우패스 Q는 `Math.SQRT1_2`.
- **되돌리기**: 변경 전후 상태에서 `diffState(prev, next)` → `invertChanges` → `applyChanges`로 undo/redo. `applyChanges`는 `preset`을 `'custom'`으로 덮지 않는다.

## 경계 규칙
- 숫자가 아니거나 `NaN`/`Infinity`: 항상 `TypeError`.
- 유한한 범위 밖 값: 기본은 클램프, `{ strict: true }`면 `RangeError`.
- 알 수 없는 파라미터 경로·밴드·프리셋·스키마 버전: `RangeError`.
- `deserializeState`는 범위 밖 값을 클램프하고 알 수 없는 프리셋을 `'custom'`으로, 비불리언 우회값을 기본값으로 정규화한다.
- `flat` 프리셋도 하이패스 20Hz/로우패스 20kHz가 켜져 있어 끝단에서 -3dB가 될 수 있다. 완전 평탄이 필요하면 두 밴드를 우회할 것.
