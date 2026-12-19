# INTEGRATION — 오디오 페이드 길이·곡선 편집 UI

모듈: `monta-audio-fade-curve-ui-prep.mjs` (DOM·Node·플랫폼 의존 없음, 순수 함수, 반환값 동결)
테스트: `monta-audio-fade-curve-ui-prep.test.mjs` (`node --test` 9개 통과)

## 상태 모델

```js
{ clipDuration: 4,
  in:  { length: 1, curve: 'linear' },      // 페이드 인 (초)
  out: { length: 1, curve: 'exponential' } } // 페이드 아웃 (초)
```

- 곡선: `linear`(t), `exponential`(t²), `s-curve`(smoothstep `3t²-2t³`).
- 페이드 인 게인 = `gainAt(curve, t)` (0→1), 페이드 아웃 게인 = `gainAt(curve, 1-t)` (1→0, 시간 대칭).
- 길이 단위는 클립 길이와 동일(초). 단위 변환 없음.

## 연결 지점

- **길이 입력/드래그**: `clampFadeLength(len, clipDuration, { onOverflow })`
  - 기본 `clamp`: 클립 길이 초과분을 클립 길이로 축소, `{ length, requested, clamped }` 반환.
  - `reject`: 초과 시 `RangeError`.
- **상태 편집**: `applyFadeEdit(state, { in?: { length?, curve? }, out?: { length?, curve? } })`
  - 부분 패치 병합 후 정규화. 각 길이는 먼저 클립 길이로 축소되고,
    `in.length + out.length > clipDuration`이면 **비례 축소**(`factor = clipDuration / sum`)한다.
  - `{ onOverflow: 'reject' }`면 초과/겹침을 throw로 거부.
- **정규화/불러오기 검증**: `normalizeFadeState(state, { onOverflow })` — 잘못된 키·곡선·음수·비유한값 거부.
- **게인 샘플/미리보기**: `sampleFadeGains(curve, count)` → `[{ t, in, out }]` (양 끝 0/1 보장, 단조).
  특정 시점 게인은 `fadeGainAt(state, 'in' | 'out', offsetSeconds)`; 페이드 구간 밖과 길이 0은 1.
- **저장/불러오기**: `serializeFadeState(state)` → 버전 1 JSON 문자열,
  `deserializeFadeState(json)` → 엄격 검증(버전·알 수 없는 키·곡선·음수·겹침 거부) 후 동결 상태 복원.
- **AI API·레시피**: `applyFadeRecipe(state, recipe)` — 편집 객체 또는 JSON 문자열을 그대로 적용.

## API 요약

| 함수 | 동작 |
| --- | --- |
| `clampFadeLength(length, clipDuration, { onOverflow })` | 길이 상한 축소/거부 |
| `normalizeFadeState(state, { onOverflow })` | 검증·클램프·겹침 비례 축소 |
| `createFadeState({ clipDuration, in?, out? })` | 기본 길이 0·선형으로 생성 |
| `applyFadeEdit(state, edit, { onOverflow })` | 부분 편집 적용 |
| `applyFadeRecipe(state, recipe, { onOverflow })` | 편집 객체/JSON 레시피 적용 |
| `gainAt(curve, progress)` | 곡선별 게인 0~1 |
| `sampleFadeGains(curve, count = 5)` | 곡선별 in/out 샘플 배열 |
| `fadeGainAt(state, channel, offsetSeconds)` | 클립 내 시점별 게인 (0 길이=1) |
| `serializeFadeState` / `deserializeFadeState` | 버전 1 JSON 왕복·검증 |

## AI 레시피 예시

```json
{"in":{"length":1.5,"curve":"s-curve"},"out":{"curve":"exponential"}}
```

`applyFadeRecipe(state, jsonText)` 또는 `applyFadeRecipe(state, obj)`로 적용.
`out.length`처럼 생략한 필드는 기존 값을 유지한다.
저장 형식은 `{ "version":1, "clipDuration":4, "in":{...}, "out":{...} }`로 동일하게 왕복한다.

## 주의사항

- 0 길이 페이드는 유효하며 게인 1(영향 없음). `clipDuration: 0`이면 모든 길이는 0으로 정규화된다.
- 잘못된 입력은 `TypeError`(객체/JSON 형식 오류) 또는 `RangeError`(범위·곡선·키·버전·겹침 거부)를 던진다.
- `deserializeFadeState`는 저장 데이터 손상을 잡기 위해 겹침/초과를 `reject`로 검증한다.
- 플랫폼 의존 코드 없음(맥 기준 개발, 경로·인코더·단축키·DOM 접근은 호스트 UI 책임).
