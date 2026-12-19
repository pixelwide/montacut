# 오디오 노이즈 게이트 UI 모듈 통합 노트

대상: `audio-noise-gate-ui.mjs` (순수 ES 모듈, DOM·WebAudio·타이머·파일 I/O 의존 없음)
테스트: `node --test audio-noise-gate-ui.test.mjs` (16개)
단위: 시간 **ms**, 레벨/임계값 **dBFS**, `gainReductionDb`는 **양수 감쇠량**(0 = 완전 열림, 60 = 닫힘).

## 본체 연결 지점

| 본체 영역 | 연결 API | 비고 |
| --- | --- | --- |
| 게이트 설정 패널(임계값/어택/홀드/릴리스) | `normalizeSettings`, `validateSettings`, `LIMITS`, `DEFAULTS` | 입력값은 `normalizeSettings`로 클램프 후 상태에 반영. 저장 전 `validateSettings`로 확인 |
| 프리셋 선택(음성/음악/현장음) | `PRESETS`, `PRESET_NAMES`, `applyPreset` | 알 수 없는 이름은 `RangeError`. 현재 설정에 프리셋 덮어쓰기 |
| AI/API 레시피 | `applyRecipe` | `'voice'` 또는 `{ preset: 'music', thresholdDb: -30, ... }` |
| 레벨 미터/게이트 표시 | `simulateGate`, `stepGate`, `createGateState`, `summarizeGate`, `dbToPosition` | 프레임별 `mode`(`open`/`hold`/`closed`), `open`, `gainReductionDb`, `meter` 위치·임계값 초과 여부 |
| 설정 저장/복원 | `serializeSettings`, `deserializeSettings` | 문자열/객체 모두 허용, 버전 불일치 시 `RangeError` |
| 실제 오디오 적용 | `state.settings` (확정 설정) | dB 감쇠 → 선형 게인 `10 ** (-gainReductionDb / 20)` |

## API 요약

```js
// 설정
normalizeSettings(input?, base?) -> { thresholdDb, attackMs, holdMs, releaseMs }
validateSettings(settings) -> { ok, errors: [{ field, message }] }
applyPreset(name, base?) -> settings        // 'voice' | 'music' | 'field'
applyRecipe(base?, recipe) -> settings      // 문자열 또는 { preset?, ...patch }
serializeSettings(settings) -> JSON string
deserializeSettings(jsonOrObject) -> settings
LIMITS, DEFAULTS, PRESETS, PRESET_NAMES, VERSION, MAX_ATTENUATION_DB

// 미터/시뮬레이션
dbToPosition(db) -> 0..1                    // -60..0 dBFS 스케일, 범위 밖 클램프
createGateState(settings?) -> state
stepGate(state, levelDb | { levelDb, timeMs }) -> { state, view }
simulateGate(series, settings?, { stepMs? }) -> view[]   // 기본 stepMs 10
summarizeGate(frames) -> { frameCount, openFrames, holdFrames, closedFrames, maxGainReductionDb }
```

`view` 형식:
`{ timeMs, levelDb, mode: 'open'|'hold'|'closed', open, gainReductionDb, meter: { levelPosition, thresholdPosition, overThreshold } }`

## 통합 시 주의점

1. **상태 불변성**: `normalizeSettings`·`applyPreset`·`applyRecipe`·`stepGate`·`simulateGate`는 입력을 변경하지 않고 새 객체를 반환. UI는 반환값으로 상태를 교체.
2. **클램프 규칙**: `normalizeSettings`는 범위 밖/비유한 값을 경계값·기본값으로 보정(임계값은 -60..0 dB를 벗어나지 않음). 엄격 검증이 필요하면 `validateSettings` 결과의 `errors`를 사용자 메시지로 표시.
3. **프리셋 이름**: 문자열은 앞뒤 공백만 허용하며 대소문자 구분. 잘못된 이름/타입은 `applyPreset`·`applyRecipe`에서 `RangeError`.
4. **게이트 판정**: `levelDb >= thresholdDb`에서 열림(경계값 포함), 미만이면 유지/홀드 후 닫힘. `NaN`/누락 레벨은 무음(`-Infinity`)으로 처리.
5. **홀드/릴리스**: 임계값 아래로 떨어진 첫 프레임에서 홀드 타이머가 시작되고, 홀드 만료 후 남은 시간만큼 릴리스 램프가 적용됨. `attackMs`/`holdMs`/`releaseMs`가 0이면 즉시 전환.
6. **첫 프레임**: `createGateState`는 닫힘(`gainReductionDb = 60`)에서 시작하며 첫 프레임은 경과 시간 0으로 처리. 스트리밍 UI는 `stepGate`에 단조 증가하는 `timeMs`를 전달(비단조면 dt 0으로 클램프).
7. **시리즈 입력**: 숫자 배열은 `index * stepMs` 시각으로 해석, 객체 배열은 `timeMs`를 그대로 사용(누락 시 `index * stepMs`).
8. **직렬화**: `deserializeSettings`는 `version`이 다르면 `RangeError`, JSON 파싱 실패는 `SyntaxError`, 객체 아님은 `TypeError`. 저장소에는 `serializeSettings` 결과 문자열을 그대로 보관.
