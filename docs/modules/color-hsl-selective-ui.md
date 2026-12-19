# 연동 메모 (color-hsl-selective-ui)

DOM 의존 없는 순수 ESM 모듈. 본체 수정 없음.

## 본체 연결 지점
- **UI 패널 상태**: `createDefaultState()`를 초기 상태로 두고, 슬라이더 변경 시 `setSelectiveColorBand(state, band, patch)` 결과로 교체한다(불변 갱신).
- **초기화 버튼**: 대역별 `resetSelectiveColorBand`, 전체 `resetSelectiveColorState`.
- **입력 검증**: 저장/적용 전 `validateSelectiveColorState(state)`의 `errors`로 안내. 범위 밖 값은 `normalizeSelectiveColorState`가 클램프한다.
- **캔버스 픽셀 루프**: RGB→HSL 변환 후 `applySelectiveColor({h,s,l}, state)` 적용, 다시 HSL→RGB. 픽셀마다 상태를 재정규화하므로 루프 밖에서 `normalizeSelectiveColorState`를 한 번 호출해 넘기는 편이 빠르다.
- **AI/레시피 지시**: `serializeSelectiveColorState(state)` 문자열을 레시피 필드에 저장하고 `deserializeSelectiveColorState(json)`로 복원. `setSelectiveColorBand`는 대역명이 틀리면 `RangeError`를 던지므로 액션 파서에서 포착해 오류로 처리한다.

## 공개 API
- 상수: `BAND_NAMES`(red, orange, yellow, green, aqua, blue, purple, magenta), `BAND_CENTERS`, `LIMITS`, `DEFAULTS`, `SCHEMA_VERSION`(1)
- 상태: `createDefaultState`, `normalizeSelectiveColorState`, `validateSelectiveColorState`, `setSelectiveColorBand`, `resetSelectiveColorBand`, `resetSelectiveColorState`
- 연산: `computeBandWeights(hue)`, `applySelectiveColor({h,s,l}, state)`, `clamp`, `wrapHue`, `normalizeBandName`
- 직렬화: `serializeSelectiveColorState`, `deserializeSelectiveColorState`

## 주의점
- HSL 규약: `h` 0~360(밖이면 wrap), `s`/`l` 0~1(밖이면 클램프). 대역 파라미터는 hue -180~180, saturation/lightness 0~2(기본 1).
- 대역 가중치는 인접 대역 중심 사이 선형 블렌드이며 합이 1이다. `magenta(300)→red(0)` 구간도 순환 처리된다.
- 무채색(`s === 0`) 픽셀은 색조 이동 없이 그대로 반환한다.
- `deserializeSelectiveColorState`는 잘못된 JSON/타입에 `TypeError`, 지원하지 않는 `version`에 `RangeError`를 던진다. `version` 없는 구형 `{bands}` 페이로드도 허용한다.
- `setSelectiveColorBand`의 `patch`는 해당 대역 필드만 덮어쓰며, 알 수 없는 대역명은 `RangeError`다.
