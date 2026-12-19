# 통합 메모 — monta-clip-crop-aspect-lock-ui-prep

DOM 의존 없는 순수 ESM 모듈. 상태는 불변(새 객체 반환)이며 플랫폼 의존 코드 없음(맥 기준, 경로·인코더·단축키 차이 무관).

## 상태 규약
- `state = { source:{width,height}, crop:{left,top,right,bottom}, aspect }`
- `crop` 여백은 각 변에서 정규화된 0~1 비율. 크롭 픽셀 영역은 `x=left*W`, `y=top*H`, `w=(1-left-right)*W`, `h=(1-top-bottom)*H`.
- `aspect`는 `'free' | '16:9' | '9:16' | '1:1' | '4:5'`이며 값은 **픽셀 비율**(w/h). `ASPECT_PRESETS` 참고.

## 본체 연결 지점
1. **크롭 편집기 초기화**: `createState({ source:{width,height}, crop, aspect })`. 기본 크롭은 전체 프레임, `aspect` 기본 `'free'`.
2. **여백 핸들 드래그**: `adjustMargin(state, 'left'|'top'|'right'|'bottom', delta, { minSize })`.
   - `delta`는 정규화 비율(양수 = 크롭 축소). 여백은 0~`1-minSize`로 클램프.
   - 종횡비 잠금 시 반대 축을 중심 유지로 자동 보정하고 최소 크기(`minSize`, 기본 `0.05`)를 지킨다.
3. **종횡비 프리셋 UI**: `setAspect(state, aspect, { minSize })` 또는 `setMargins(state, {left,top,right,bottom})`.
   - 잠금 프리셋은 현재 크롭 안쪽으로 중심 유지 축소, `'free'`는 잠금 해제(여백 유지).
4. **원본 픽셀 환산/렌더·내보내기**: `toPixelRect(state)` → `{ x, y, width, height }` (반올림, 원본 범위 클램프). 정밀 계산은 `{ round:false }`.
5. **저장/복원**: `serializeState(state)` → JSON 문자열, `deserializeState(json)` → 상태. 버전(`SCHEMA_VERSION=1`)·필드·범위 검증 실패 시 예외.
6. **AI API·레시피**: `applyAction(state, action)` / `runRecipe(state, actions)`.
   - 액션: `{type:'adjustMargin', edge, delta, options}`, `{type:'setAspect', aspect, options}`, `{type:'setMargins', margins, options}`.
   - 조회: `{type:'query', query:'pixelRect'|'state'}` → `runRecipe`의 `steps[].result`.
   - 예시:
     ```js
     const { state, steps } = runRecipe(createState({ source:{width:1920,height:1080} }), [
       { type: 'setAspect', aspect: '9:16' },
       { type: 'adjustMargin', edge: 'left', delta: 0.05 },
       { type: 'query', query: 'pixelRect' },
     ]);
     ```

## 주의점
- 잘못된 입력은 예외로 거부: 비객체/비숫자/NaN/음수 여백, 1 초과 여백, 알 수 없는 프리셋·edge·action, 비양수 해상도, 깨진 JSON.
- 잠금 상태에서 `adjustMargin`은 조정한 축을 기준으로 반대 축을 재계산하므로 픽셀 비율이 항상 유지된다.
- `node --test monta-clip-crop-aspect-lock-ui-prep.test.mjs`로 회귀 검증(11개 통과).
