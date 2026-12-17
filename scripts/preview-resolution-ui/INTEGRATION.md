# 프리뷰 해상도 UI 통합 메모

모듈: `preview-resolution-ui.mjs` (DOM 의존 없음, 순수 ESM)

## 연결 지점

- **UI(해상도 선택 컨트롤)**: 선택값을 `selectStage(value)`로 전달하고, 표시는 `getStage()`/`getEffectiveStage()`를 사용.
  - 입력값은 `auto | full | 1/2 | 1/4 | 1/8` 및 별칭(`100%`, `50%`, `0.5`, `quarter`, `자동` 등).
  - 잘못된 값은 `normalizeStage`가 `auto`로 폴백.
- **프리뷰 렌더러**: 원본 해상도가 정해지면 `setSource({ width, height })` 또는 `computePreviewSize(source, stage, { minSize })`로
  실제 프리뷰 캔버스 크기를 얻는다. 결과 width/height는 항상 짝수, 최소 64(옵션 조정 가능), 원본 초과 없음.
- **프레임 루프**: 매 프레임 `recordFrame(true | false)` 또는
  `recordFrame({ frameTimeMs, budgetMs })` 호출. 반환값의 `changed`, `direction`, `stage`, `previewSize`로
  해상도 변경/드롭 표시. 자동 모드에서만 `stage`가 실제 반영되며 수동 단계는 고정.
- **저장/복원**: `toJSON()` 결과를 저장하고 `deserializePreviewResolution(json)`으로 복원.
  손상된 JSON/잘못된 소스는 기본값(`auto`, 1280x720, autoStage `1/2`)으로 폴백하며 throw하지 않음.
- **AI/레시피 지시**: `createPreviewResolution({ stage, source, policy, auto })`에 JSON 객체를 그대로 전달.
  정책 키: `downshiftAfterDrops`, `upshiftAfterGood`, `cooldownFrames`, `comfortRatio`, `minSize`.

## 주의점

- `computePreviewSize`는 0/음수/비유한 해상도에 `RangeError`를 던진다(저장 복원 경로는 폴백 처리).
- 자동 강등/승격은 `cooldownFrames` 동안 잠금, 승격 임계값이 강등보다 크게 기본 설정되어 있어 진동을 방지한다.
- `recordFrame`은 수동 모드에서도 내부 자동 상태를 갱신한다. 수동 단계는 `getEffectiveStage()`에 영향을 주지 않는다.
- 원본보다 작은 최소 크기는 원본의 짝수 내림 크기로 캡된다(업스케일 방지).
