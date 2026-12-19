# 몬타컷 오디오 덕킹 UI 연결 가이드

순수 ES 모듈(DOM·WebAudio·파일 I/O 없음). 단위: 구간/클립 길이/엔벨로프 시간은 **초**, attack/release/hold 설정은 **밀리초**.

## 파일

- `monta-audio-ducking-ui-prep.mjs` — 덕킹 정책·엔벨로프·레시피·직렬화
- `monta-audio-ducking-ui-prep.test.mjs` — `node --test monta-audio-ducking-ui-prep.test.mjs` (14개)

## 본체 연결 지점

| 본체 영역 | 연결 API | 비고 |
| --- | --- | --- |
| 덕킹 설정 패널(dB, attack, release, hold) | `validateSettings`, `LIMITS`, `DEFAULTS` | 입력값 검증. 범위 밖/타입 오류는 throw → UI에서 메시지 표시 |
| 타임라인 음성 구간 → 감쇠 구간 | `mergeIntervals`, `buildRegions` | 겹침·인접 구간 병합, `{ duration }` 전달 시 클립 경계 클램프 |
| 미리보기 게인 커브/적용 | `buildEnvelope` | `{ time, gain }` 쌍. 선형 게인을 GainNode 등에 그대로 사용 |
| AI/API 레시피 지시 | `applyRecipe(baseSettings, recipe)` | 객체 또는 JSON 문자열. `{ duckDb, attackMs, releaseMs, holdMs, intervals? }` |
| 저장/불러오기 | `serializeConfig`, `deserializeConfig` | `{ version: 1, settings, intervals }` JSON 왕복, 버전·범위 검증 |
| dB↔선형 변환 | `dbToGain` | `10 ** (db / 20)` |

## API 요약

```js
validateSettings(input, base?) -> Settings        // 동결 객체, 범위 밖이면 RangeError
mergeIntervals(intervals, { duration }?) -> [{ start, end }]
buildRegions(voiceIntervals, settings, { duration }?) -> [{ start, end, attackEnd, holdEnd, releaseEnd, duckDb, gain }]
buildEnvelope(regions, { duration }?) -> [{ time, gain }]
applyRecipe(baseSettings, recipe) -> { settings, intervals? }
serializeConfig({ settings, intervals }) -> string
deserializeConfig(json) -> { settings, intervals }
```

## 주의점

1. `attackMs`/`releaseMs`/`holdMs`는 ms, 나머지 시간은 초.
2. `hold`는 음성 구간 종료 후 유지 시간이며, attack이 구간 끝보다 길면 attack 종료 시점부터 hold가 시작된다.
3. 다음 음성 구간이 이전 구간의 release 안에 들어오면 하나의 감쇠 구간으로 병합된다.
4. `duration`을 주면 release가 클립 끝을 넘지 않게 잘리고, `duration` 밖 구간은 거부된다.
5. 같은 시각의 엔벨로프 포인트는 마지막 값이 우선한다(어택 0ms면 시작 시점부터 감쇠 게인, 릴리스 0ms면 종료 시점에 원음 복귀).
