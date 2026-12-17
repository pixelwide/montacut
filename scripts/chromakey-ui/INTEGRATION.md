# chromakey-ui 통합 지점

DOM 의존 없는 순수 ESM 모듈. 본체에서는 UI 상태 ↔ 파라미터 변환과 미리보기/렌더 파이프라인에서만 호출한다.

## 연결 지점
- **UI 초기화**: `applyPreset('green'|'blue'|'standard')`로 기본 상태 생성.
- **슬라이더/입력 변경**: `normalizeParams({...state, tolerance, softness, spill})`로 클램프 후 상태 반영. 키컬러 피커는 `[r,g,b]` 0~1 배열로 전달.
- **저장/불러오기·AI 레시피**: `serializeParams(params)` / `deserializeParams(json, fallbackPreset)`. 잘못된 JSON·이름은 표준 프리셋으로 폴백하므로 추가 try/catch 불필요.
- **검증 UI**: `validateParams(raw)`의 `ok`/`errors`로 필드별 오류 표시(값은 `value`로 정규화).
- **픽셀 처리**: 프레임 루프에서 `keyPixel({r,g,b}, params)` → `{r,g,b,a}`. 알파만 필요하면 `computeAlpha`, RGB 스필만 필요하면 `suppressSpill`.

## API 요약
- 상수: `PRESETS`, `DEFAULT_PRESET_NAME`
- 정규화: `clamp01`, `normalizeParams`, `applyPreset`, `normalizePixel`
- 계산: `computeAlpha`, `suppressSpill`, `keyPixel`
- 검증/직렬화: `validateParams`, `serializeParams`, `deserializeParams`

## 주의점
- 모든 RGB/파라미터/알파는 0~1 정규화 기준. 0~255 입력은 호출부에서 `/255` 후 전달.
- `computeAlpha`는 키컬러와의 정규화 유클리드 거리 기준: `d <= tolerance` → 0, `d >= tolerance+softness` → 1, 사이는 선형. `softness=0`이면 하드 컷.
- `suppressSpill`은 키컬러의 지배 채널(최대 성분)만 억제하며, 무채색 키컬러면 아무 것도 하지 않음.
- `keyPixel`은 원본 픽셀로 알파를 계산하고 RGB에는 스필 억제만 적용한다(알파 프리멀티플라이 없음).
- 파라미터는 항상 새 객체로 반환(프리셋 동결 객체 직접 변형 금지).
- 테스트: `node --test chromakey-ui.test.mjs`
