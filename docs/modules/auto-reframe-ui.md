# 통합 지점 (auto-reframe-ui.mjs)

DOM/프레임워크 의존 없음. UI는 `createRecipe`/`serializeRecipe`로 레시피를 저장하고, 렌더·미리보기 루프는 `planAutoReframe` 결과의 `frames[i].window`(픽셀 x/y/width/height)를 그대로 사용한다.

## API
- `RATIO_PRESETS`, `parseRatio(ratio)` — `"9:16"`, `[w,h]`, `{width,height}`. 잘못된 비율은 `RangeError`.
- `assertResolution(source)` — 정수 width/height >= 2 강제.
- `computeCropSize(source, ratio)` — 최대 맞춤 크롭, 2의 배수로 내림 보정.
- `normalizeSegments(segments)` / `sampleFocus(segments, time)` — 구간 `{start,end,x,y}`. x/y는 0..1로 클램프, 시각은 start>=0·end>start·정렬·비중첩 필수. 구간 안은 고정, 구간 사이는 선형 보간, 앞/뒤는 가장자리 구간 값 유지, 빈 구간은 중앙(0.5,0.5).
- `placeCropWindow(source, crop, focus)` — 초점을 창 중심에 두고 원본 경계로 클램프(연속적, 경계 부근 튐 없음). 좌표는 float; 인코더 전달 시 반올림.
- `smoothFocusSamples(samples, options)` — `{fps,maxSpeed,alpha,jumpThreshold}`. `maxSpeed`(정규화 단위/초) 속도 제한 후 `alpha` 저역 통과. 원본 샘플 간 거리 > `jumpThreshold`이면 `jumps`/`suggestedSplits`에 시각 기록.
- `createRecipe` / `serializeRecipe` / `deserializeRecipe` — `{version:1, source, ratio, segments, options, duration}` JSON 왕복. 버전 불일치·잘못된 값 거부.
- `planAutoReframe(recipe)` — `{source, ratio, crop, frames:[{time, focus, rawFocus, window, jump}], jumps, suggestedSplits, splitSuggested}`.

## 주의
- 기본 옵션: `fps:30, maxSpeed:0.75, alpha:0.35, jumpThreshold:0.25`. `alpha:1`이면 평활 없음.
- 중심점 범위 밖은 거부가 아니라 클램프 규칙(직렬화 왕복 시 정규화됨).
- `splitSuggested`는 제안 플래그일 뿐 구간을 자동 분할하지 않음. UI에서 `suggestedSplits` 시각에 구간 추가를 제안할 것.
- 크롭·변형/출력 설정 UI와 무관하게 창 궤적만 계산한다. 기존 본체 파일 수정 없음.
