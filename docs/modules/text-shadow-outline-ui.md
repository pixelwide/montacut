# text-shadow-outline-ui 통합 메모

텍스트/자막의 그림자·외곽선만 다루는 순수 ESM 모듈(DOM/저장소/React 의존 없음).
텍스트 편집 세션(`text-edit-session`)·자막 스타일 프리셋과는 데이터가 겹치지 않는다.

## 파일
- `text-shadow-outline-ui.mjs` — 검증·정규화·프리셋·비율 환산·가독성·일괄 적용·직렬화
- `text-shadow-outline-ui.test.mjs` — `node --test text-shadow-outline-ui.test.mjs` (14개 통과)
- `INTEGRATION.md` — 이 문서

## 상태 형태
```js
style = {
  shadow: { offsetX, offsetY, blur, opacity, color }, // offset -50~50, blur 0~50, opacity 0~1
  outline: { width, color },                          // width 0~20px, color #rgb/#rrggbb/#rrggbbaa
}
```
- 색상은 소문자 `#rrggbb`/`#rrggbbaa`로 정규화. 잘못된 값은 `normalizeStyle`에서 기본 검정으로 보정되고 `errors`에 `invalid_color`가 남는다.
- `opacity: 0`, `outline.width: 0`은 유효한 경계값이다.

## API 요약
- 검증/보정: `normalizeColor`, `validateStyle`, `normalizeStyle`, `cloneStyle`
- 프리셋: `SHADOW_PRESETS`(weak/normal/strong = 약하게/보통/강하게), `listShadowPresets`, `applyShadowPreset`
- 외곽선 비율: `outlineWidthToRatio(width, fontSize)`, `outlineRatioToWidth(ratio, fontSize)` (비율 0~0.25, 두께 0~20px 클램프)
- 가독성: `relativeLuminance`, `contrastRatio`, `recommendOutline`, `evaluateReadability`
- 복사/일괄: `selectBulkTargets(items, scope)`, `applyBulkStyle(items, { style, scope })`, `copyStyleToTargets(items, { sourceId, scope, includeSource })`
  - `scope`: `{ type:'selected', ids }` | `{ type:'kind', kinds:['text','subtitle'] }` | `{ type:'all' }`
  - `items`: `[{ id, kind:'text'|'subtitle'|'video'..., locked?, style }]`; 결과는 원본 불변 새 배열, `targetIds`/`changes`/`skipped[{id,reason}]` 반환
- 영속화: `serializeStyle` / `deserializeStyle` (`{ version:1, style }`, 실패 시 `{ ok:false, errors }`)

## 본체 연결 지점
1. **스타일 패널(텍스트/자막 인스펙터)**: 슬라이더·색상 입력을 `style`에 바인딩하고, 변경 시 `normalizeStyle`로 보정한 값만 상태에 반영. 그림자 프리셋 버튼은 `listShadowPresets()`로 렌더, 클릭 시 `applyShadowPreset`.
2. **미리보기/렌더러**: `shadow.offsetX/Y/blur`와 `outline.width/color`를 CSS `text-shadow`/`-webkit-text-stroke` 또는 Canvas/Pixi/렌더 파이프라인 속성으로 변환. 외곽선은 `outlineRatioToWidth`로 글자 크기 변경 시 재계산.
3. **가독성 안내**: 배경/글자색·`fontSize`로 `evaluateReadability` 호출 → `score`·`needsOutline`·`recommendedOutlineWidth`를 경고 배지/“권장 두께 적용” 버튼에 연결.
4. **복사/일괄 적용**: 선택 클립·종류별·전체 스코프로 `copyStyleToTargets`/`applyBulkStyle`. 잠금(`locked`)·비텍스트 항목은 `skipped`로 분리해 안내.
5. **저장/불러오기**: 프로젝트 저장 시 `serializeStyle`, 로드 시 `deserializeStyle`; `ok:false`면 `errors[].code`를 노출하고 기본값 유지.
6. **AI/레시피**: DOM 없이 동일 함수를 JSON 인자로 호출. 예: 프리셋 적용은 `applyShadowPreset(style, 'strong')`, 일괄 적용은 `applyBulkStyle(items, { style, scope })`.

## 통합 시 주의점
- `normalizeStyle`은 항상 유효한 스타일을 반환하지만, `validateStyle`/`deserializeStyle`은 엄격 검증이다(누락·범위·색상 오류를 거부).
- `outlineWidthToRatio`는 비율을 0~0.25로 클램프하므로 아주 작은 `fontSize`에서는 요청 두께보다 작아질 수 있다.
- `applyBulkStyle`은 원본 `items`를 변경하지 않는다. 결과 `items`로 교체해야 반영된다.
- `copyStyleToTargets`는 기본적으로 원본 자신을 대상에서 제외한다(`includeSource:true`로 포함).
- 잘못된 색상은 `contrastRatio`에서 `null`, `recommendOutline`/`evaluateReadability`에서는 최저 대비(1)로 처리된다.
- 직렬화 스키마 버전은 `1`; 버전이 다르면 `unsupported_version`으로 거부한다.
