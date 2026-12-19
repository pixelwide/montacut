# 몬타컷 인스펙터 속성 편집 UI — 연동 문서

의존성 없는 Node ESM 순수 모듈입니다. DOM·파일·네트워크·환경 변수에 접근하지 않으므로
인스펙터 UI와 AI 명령 핸들러가 같은 API를 그대로 호출할 수 있습니다. 입력 객체는 변경하지 않습니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `inspector-property-ui.mjs` | 속성 정의·정규화·슬라이더/파싱/포맷·트랜잭션·다중 선택 모듈 |
| `inspector-property-ui.test.mjs` | `node --test` 테스트 28건 |
| `INTEGRATION.md` | 본 문서 (연결 지점·API 요약) |

실행: `node --test`

## 속성 정의 (`PROPERTY_DEFINITIONS` / `PROPERTY_KEYS`)

| 키 | 라벨 | 단위 | 범위 | 기본값 | 단계 | 소수 |
| --- | --- | --- | --- | --- | --- | --- |
| `x`, `y` | 위치 X/Y | `px` | -10000..10000 | 0 | 1 | 2 |
| `width`, `height` | 너비/높이 | `px` | 1..10000 | 100 | 1 | 2 |
| `rotation` | 회전 | `°` | -360..360 | 0 | 1 | 2 |
| `opacity` | 불투명도 | `%` | 0..100 | 100 | 1 | 1 |
| `volume` | 볼륨 | `%` | 0..200 | 100 | 1 | 1 |

`step`은 UI 증분/슬라이더 스텝용이며 정규화는 `decimals` 기준으로 결정적 반올림합니다.
불투명도·볼륨은 0..100/0..200 퍼센트 값으로 주고받습니다(0..1 아님).

## API 요약

```js
import {
  PROPERTY_DEFINITIONS, PROPERTY_KEYS, getPropertyDefinition,
  parseNumericInput, normalizePropertyValue, roundToDecimals,
  formatNumber, formatPropertyValue,
  valueToSlider, sliderToValue,
  applyPropertyPatch, planPropertyTransaction, revertPropertyTransaction,
  summarizeSelection, planBulkPropertyTransaction,
} from './inspector-property-ui.mjs';
```

- **정의 조회**: `getPropertyDefinition(key)` → 정의 또는 `null`.
- **파싱**: `parseNumericInput(input, keyOrDef?)` → `{ ok, value, unit, percent, ... }`.
  숫자·`"120px"`·`"50%"`·`"45deg"`/`"45°"`·공백·지수 표기 허용. 빈 입력/NaN/단위 불일치 방어.
- **정규화**: `normalizePropertyValue(key, input)` → `{ ok, value, clamped, rounded, code, message }`.
  파싱 실패 시 `ok:false, value:null`이며 `빈_입력`/`숫자_아님`/`단위_불일치`/`알수_없는_속성` 코드를 반환.
  범위는 클램프, 소수는 `decimals`로 반올림, `-0`은 `0`으로 정규화.
- **표시**: `formatPropertyValue(key, value, { withUnit, trimTrailingZeros })` →
  `"120 px"`, `"50%"`, `"-45°"` 등 로케일 비의존 문자열.
- **슬라이더**: `valueToSlider(value, keyOrDef)` ↔ `sliderToValue(position, keyOrDef, { snapToStep })`.
  위치는 `0..1`. `scale:'log'` 지원(`min>0`은 log, `min<=0`은 log1p). 미지 키는 `RangeError`.
- **트랜잭션**: `planPropertyTransaction(currentValues, changes)` →
  `{ ok, status, issues, reasonCodes, changes, patch, previousValues, nextValues, partial }`.
  `changes`는 `{ x: 10, opacity: '50%' }` 객체 또는 `[{ key, value }]` 배열.
  `patch`는 검증 통과 속성만, `previousValues`는 되돌리기용 이전 값 스냅샷.
  일부 오류 시 `ok:false`지만 유효 속성 `patch`는 유지(`partial:true`).
- **되돌리기**: `revertPropertyTransaction(currentValues, tx)` → `{ patch, nextValues, ... }`.
- **병합**: `applyPropertyPatch(values, patch)` → 새 객체(원본 불변).
- **다중 선택**: `summarizeSelection(selection)` →
  `{ ok, status: '공통'|'혼합'|'오류', properties: { key: { status, value, values, display } }, commonValues, mixedKeys, hasMixed }`.
  `selection`은 `[{ id, values }]` 또는 값 객체 배열.
- **일괄 적용**: `planBulkPropertyTransaction(selection, changes)` →
  `{ ok, status, issues, reasonCodes, patch, perItem: [{ id, previousValues, patch, nextValues }], summary }`.

## 본체 연결 지점

1. **인스펙터 패널 초기화**: 선택 클립 상태를 `currentValues`로 매핑하고
   `PROPERTY_DEFINITIONS`의 `label/unit/min/max/step`으로 슬라이더·숫자 입력을 렌더링합니다.
   슬라이더는 `valueToSlider`로 초기 위치를 잡고, 입력 이벤트마다 `sliderToValue`를 호출합니다.
2. **숫자 입력/표시**: 입력 커밋 시 `parseNumericInput` 또는 `planPropertyTransaction`을 호출하고,
   표시는 `formatPropertyValue`를 사용합니다. 오류 `code`는 그대로 토스트/필드 메시지에 매핑합니다.
3. **적용/실행 취소**: 여러 필드 동시 수정은 `planPropertyTransaction`으로 한 번에 계획합니다.
   `ok`이면 `nextValues`를 클립 상태에 반영하고 `previousValues`를 실행 취소 스택에 저장합니다.
   되돌리기 시 `revertPropertyTransaction(current, tx).nextValues`를 반영합니다.
   부분 적용을 허용할지는 `ok`/`partial`/`patch`로 UI에서 결정합니다.
4. **다중 선택 패널**: `summarizeSelection(selectedClips)`으로 공통값 표시·혼합 표시(`display === '혼합'`)를
   결정하고, 값 입력 시 `planBulkPropertyTransaction`의 `perItem[].nextValues`를 각 클립에 반영합니다.
5. **AI 명령 핸들러**: DOM 없이 동일 함수를 호출합니다. 예: `{ type:'setProperties', clipIds, changes }`
   → 선택 클립 상태 배열을 만들어 `planBulkPropertyTransaction` 실행, `ok`/`issues`/`reasonCodes` 반환.
   되돌리기는 트랜잭션 객체의 `previousValues`를 보관해 `revertPropertyTransaction`으로 수행합니다.

## 주의사항

- `changes` 배열/객체 입력 순서와 무관하게 `patch`·`changes`·`issues` 순서는 속성 키 순서로 결정됩니다.
- 범위 클램프는 오류가 아니라 `경고`(`범위_보정`)이며 `ok`는 유지됩니다.
- 일부 속성이 오류여도 `patch`에는 유효한 속성만 들어가므로, 전체 거부하려면 `tx.ok`를 확인하세요.
- 다중 선택에서 기존 값이 없거나 파싱 불가면 해당 속성 기본값으로 간주해 공통/혼합을 판정합니다.
- 이 모듈은 UI 상태·실행 취소 스택·렌더링을 소유하지 않습니다. 본체 스토어와 실행 취소 스택에
  `patch`/`previousValues`를 연결하세요.
