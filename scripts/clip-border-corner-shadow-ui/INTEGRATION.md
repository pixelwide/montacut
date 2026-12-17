# 통합 노트 — clip-border-corner-shadow-ui

순수 ESM 모듈(DOM/브라우저 API 미사용). 브라우저·Node·워커 어디서든 import 가능.

## 본체 연결 지점

1. **클립 선택 시 상태 로드** — 클립 메타데이터에 저장된 `clipStyle`을 `deserializeClipStyle(json, { width, height })`로 읽어 정규화한다. 클립 크기를 넘기면 둥근 모서리가 짧은 변 절반으로 자동 클램프된다.
2. **속성 패널 UI** — 테두리 두께/색/위치, 모서리 반경(일괄·개별), 그림자 오프셋/블러/불투명도/색 입력값을 각각 `normalizeBorder` / `normalizeCornerRadius` / `normalizeShadow`로 즉시 정규화해 표시값과 모델을 맞춘다. 저장 전 엄격 검증이 필요하면 `validateClipStyle`을 사용한다.
3. **프리셋 버튼** — `BORDER_PRESET_NAMES`로 버튼 목록을 만들고 클릭 시 `applyBorderPreset(style, name)` 결과를 상태에 반영한다. 알 수 없는 이름은 `RangeError`.
4. **캔버스/미리보기 렌더링** — `toCssClipStyle(style, clipSize)` 결과를 그대로 CSS에 매핑한다.
   - `borderPosition === 'inside'` → `border: none` + `boxShadow`의 `inset` 항목
   - `'center'` → `border` 값 사용
   - `'outside'` → `outline` 값 사용 (`outline-offset: 0`)
   - `borderRadius`, `boxShadow`는 CSS 문자열이므로 DOM `style`에 직접 대입 가능.
5. **저장/불러오기·AI 지시** — `serializeClipStyle(style, clipSize)`로 정규화된 JSON 문자열을 저장한다. AI/레시피는 `{ border, cornerRadius, shadow }` 객체나 프리셋 이름(`none`/`thinWhite`/`thickBlack`)으로 지시하면 동일 경로로 처리된다.

## 공개 API 요약

- 상수: `LIMITS`, `BORDER_POSITIONS`, `CORNER_KEYS`, `BORDER_PRESETS`, `BORDER_PRESET_NAMES`, `DEFAULT_BORDER`, `DEFAULT_CORNER_RADIUS`, `DEFAULT_SHADOW`
- 색: `isValidColor`, `normalizeColor`, `hexToRgba`
- 테두리: `normalizeBorder`, `validateBorder`, `getBorderPreset`, `applyBorderPreset`
- 모서리: `cornerRadiusLimit`, `normalizeCornerRadius`, `validateCornerRadius`
- 그림자: `normalizeShadow`, `validateShadow`, `toBoxShadow`
- CSS: `toCssBorder`, `toCssBorderRadius`, `toCssClipStyle`
- 스타일/직렬화: `normalizeClipStyle`, `validateClipStyle`, `serializeClipStyle`, `deserializeClipStyle`

## 주의점

- `normalize*`는 범위 밖 숫자를 클램프하고 잘못된 색/위치를 기본값(`#000000`/`#ffffff`/`inside`)으로 대체한다. 오류를 사용자에게 알려야 하면 `validate*`를 먼저 호출한다(범위 밖 `RangeError`, 타입/색 오류 `TypeError`, 잘못된 프리셋 이름 `RangeError`).
- 색상은 hex(`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`)만 지원하며 소문자로 정규화된다. 3·4자리는 6·8자리로 확장된다.
- 그림자 기본 `opacity`는 `1`이다. 오프셋·블러가 모두 0이거나 `opacity <= 0`이면 `toBoxShadow`는 `'none'`을 반환한다.
- 직렬화/역직렬화는 동일한 `clipSize`를 넘겨야 클램프 결과가 왕복 보존된다. `clipSize` 생략 시 모서리 한도는 200px이다.
- `serializeClipStyle`은 입력을 변형하지 않으며 정규화된 키만 출력한다.
