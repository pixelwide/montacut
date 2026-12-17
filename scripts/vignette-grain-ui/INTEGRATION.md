# INTEGRATION — vignette-grain-ui.mjs

DOM/프레임워크 의존 없는 순수 ESM 모듈. UI 인스펙터, 미리보기 캔버스, 렌더 파이프라인, AI API/레시피 어디서든 동일하게 사용.

## 본체 연결 지점

1. **인스펙터 패널 (비네트·그레인 섹션)**
   - 상태는 `{ vignette: { intensity, radius, softness }, grain: { intensity, size, monochrome } }` 형태로 보관.
   - 슬라이더 입력은 `normalizeParams(raw)`로 클램프, 저장 전 `validateParams(params)`로 검증.
   - 프리셋 드롭다운은 `PRESET_NAMES`를 사용하고 `applyPreset(name, overrides)` 결과를 상태에 반영. 알 수 없는 이름은 throw하므로 UI에서 catch해 토스트 처리.
2. **미리보기 / 렌더**
   - 픽셀 루프에서 `vignetteFactor(params, x, y)`로 감쇠 계수(1=원본, 낮을수록 어둡게)를 곱하고, `grainSample(params, x, y, seed, frame)`의 `{r,g,b}`(-1..1, intensity 반영)를 가산. 좌표는 0..1 정규화 기준이며 범위 밖/NaN은 클램프됨.
   - 그레인은 `(seed, frame)` 조합으로 결정적이므로 프리뷰와 최종 렌더가 같은 seed/frame을 쓰면 동일 결과. 프레임마다 `frame`을 증가시켜 재생 시 변화를 줌.
   - `grain.monochrome === true`면 r=g=b 동일 값.
3. **프로젝트 저장 / AI API / 레시피**
   - 저장·전송은 `serializeParams(params)` (version:1 포함 JSON), 복원은 `deserializeParams(text)`.
   - AI 액션 스키마는 `PRESET_NAMES`, `RANGES`, `DEFAULT_PARAMS`를 그대로 노출해 파라미터 범위/프리셋을 제한.
   - 버전 불일치·잘못된 JSON은 `deserializeParams`가 throw → 상위에서 기본값(`DEFAULT_PARAMS`) 폴백 권장.

## 주의점

- 좌표계는 좌상단 (0,0) ~ 우하단 (1,1) 정규화 좌표이며 중심은 (0.5, 0.5). 픽셀 좌표를 쓸 경우 `x = px / width`, `y = py / height`로 변환.
- `vignette.radius`는 클수록 가장자리가 밝게 유지됨(감쇠 시작이 바깥으로 이동). `softness`는 0=선형, 1=스무스스텝.
- `grain.size`는 픽셀 단위가 아니라 64셀 기준 입자 크기(셀 수 = round(64/size))이므로 해상도 독립적.
- 모듈은 상태를 저장하지 않음(순수 함수). 시드/프레임은 호출자가 관리.
- 테스트: `node --test vignette-grain-ui.test.mjs` (17개).
