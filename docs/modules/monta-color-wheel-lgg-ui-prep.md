# monta-color-wheel-lgg-ui-prep 연결 지점

DOM·플랫폼 의존 없는 순수 ESM 모듈. UI 패널, AI API 핸들러, 레시피 러너가 같은 함수를 공유한다.

## 파일
- `monta-color-wheel-lgg-ui-prep.mjs` — 모델/변환/명령 (170줄)
- `monta-color-wheel-lgg-ui-prep.test.mjs` — `node --test` 11건

## 데이터 모델
```js
{ lift: { angle: 0..360, strength: 0..100, brightness: -100..100 },
  gamma: {...}, gain: {...} }
```
- `angle`: 색조 방향(0=red, 120=green, 240=blue)
- `strength`: 휠 강도(%), `brightness`: 밝기 오프셋(%)

## API
| 함수 | 용도 |
|---|---|
| `createState()` | 0으로 초기화된 3휠 상태 |
| `clampWheel(w)` / `normalizeAngle(a)` | UI 드래그용 클램프·각도 랩 (NaN은 throw) |
| `validateWheel(w)` / `validateState(s)` | NaN·범위 밖·누락·미지 키 거부 |
| `wheelToRgb(w)` → `{r,g,b}` | 휠 → 채널 오프셋 (범위 대략 -2..2) |
| `rgbToWheel({r,g,b})` | 채널 오프셋 → 휠 (역변환) |
| `serializeState(s)` / `deserializeState(json)` | 스키마 `monta-color-wheel-lgg/v1` 왕복 |
| `copyWheel(s,w)` / `pasteWheel(s,w,payload)` | 휠 복사 페이로드(JSON 문자열) / 붙여넣기(휠 간 이동 허용) |
| `applyPreset(s,name)` | `warm` · `cool` 프리셋 |
| `runCommand(s, cmd, clipboard?)` → `{state, clipboard}` | 명령 실행 (아래) |

## 명령 (AI API·레시피 공용)
```js
{ op: 'reset', wheel? }                       // wheel 없으면 전체 초기화
{ op: 'set', wheel, angle?, strength?, brightness? }
{ op: 'preset', name: 'warm' | 'cool' }
{ op: 'copy', wheel }                         // 결과의 clipboard 사용
{ op: 'paste', wheel, payload? }              // payload 또는 3번째 인자 clipboard
```
모든 함수는 불변(새 객체 반환). 검증 실패 시 `TypeError`(NaN/타입/누락) 또는 `RangeError`(범위/미지 값).

## 연결 지점
- **UI 휠 위젯**: 드래그 중 `clampWheel`, 확정 시 `runCommand(state, {op:'set',...})`; 초기화·복사·붙여넣기·프리셋 버튼은 각 op로 매핑.
- **렌더러/색보정**: `wheelToRgb(state.lift|gamma|gain)` 결과를 lift/gamma/gain 오프셋으로 전달.
- **저장/프로젝트 파일**: `serializeState`/`deserializeState`.
- **AI API/레시피**: 명령 JSON을 그대로 `runCommand`에 전달, 실패는 예외 타입으로 구분해 400 응답.
- **플랫폼 의존 코드 없음**: Node ESM만 사용, 맥 전용 분기 없음.
