# monta-scope-histogram-ui 통합 메모

## 연결 지점
- 미리보기 옆 스코프 패널의 **표시 설정/통계 계산 전용** 순수 모듈. 색보정 패널의 조정 값은 다루지 않는다.
- DOM 의존 없음: UI는 `createScopeState` 상태를 들고, 패널 렌더는 `state.scopes` 순서와 `intensity/grid/safeLines`를 그대로 사용.
- 픽셀 입력: `[[r,g,b], ...]` 배열(0–255). `analyzePixels(pixels, { stride, columns, thresholds })` 결과로 히스토그램·웨이브폼·벡터스코프·경고를 렌더.
- `analyzePixels` 결과의 `histogram[r|g|b|luma]`(256빈), `stats`(mean/median/p05/p95/clipLow/clipHigh), `waveform.{min,max}`(열별 휘도, 빈 열은 null), `vectorscope.{hueBins(36), saturation, skin}`, `warnings.{overexposed, shadowCrushed, broadcastSafeExceeded, skinToneNear, values}`를 사용.

## API 요약
- 상태: `createScopeState(overrides)`, `resetScopeState()`, `normalizeState(input)`
- 설정: `setScopes(state, scopes)`, `setScopeOption(state, key, value)` (`intensity|grid|safeLines|stride|columns`), `setScopeThresholds(state, thresholds)`
- AI/레시피: `applyScopeAction(state, action)` → `{ state, inverse }`, `applyScopeRecipe(state, actions)` → `{ state, inverses }`
  - action: `setScopes | setOption | setThresholds | reset | replace`
  - `inverse`는 직전 상태를 복원하는 `replace` 액션. 실행 취소는 `inverses`를 역순 적용.
- 저장: `serializeScopeState(state)` / `deserializeScopeState(text)` (version 1 검증, 왕복 동일)
- 계산: `samplePixels(pixels, stride)`, `analyzePixels(pixels, options)`

## 경계/규칙
- 빈 입력(null/undefined/[])은 `empty:true`, 0 통계·null 파형 열·경고 false 반환(throw 없음). 배열이 아닌 입력만 `TypeError`.
- 범위 밖 숫자는 0–255로 클램프 후 집계, 비유한/형식 불량 샘플은 건너뛰고 `skipped`에 누적.
- `stride`는 원본 인덱스 기준 N개마다 샘플링. 웨이브폼 열은 원본 인덱스 비율로 매핑.
- 백분위/중앙값은 히스토그램 기반 nearest-rank. 클리핑 비율은 클램프 후 0/255 빈 비율.
- 경고 임계 기본값: highlight 0.02, shadow 0.02(luma 0 비율), broadcastSafe 0.01(16–235 이탈 비율), skinTone 0.5.
- 스킨톤 선은 벡터스코프 Cb/Cr 각도 123° 기준 표시용 근접도(0–1)이며 색 조정에 사용하지 않음.
- 상태는 불변 갱신(원본 미변경). 옵션/임계는 범위 클램프, 알 수 없는 종류·옵션·액션은 `RangeError`.
