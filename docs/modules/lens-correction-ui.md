# lens-correction-ui 통합 메모

DOM 의존 없는 순수 ESM 모듈(`lens-correction-ui.mjs`). 본체 UI·프리뷰 워커·AI 레시피 어디서든 동일하게 호출한다.
크롭/변형/마스크, 흔들림 보정과 상태를 공유하지 않고 클립별 렌즈 보정 설정만 다룬다.

## 본체 연결 지점

- 클립 설정: `createInitialSettings()`로 초기화, 프로파일은 `applyProfile(current, name)`, 세부 조정은 `patchSettings(current, patch)` 결과의 `settings`를 클립 스토어에 저장.
- 되돌리기 스택: 각 변경 결과의 `inverse` 토큰을 push, 실행 취소 시 `applyInverse(token)`.
- 저장/불러오기: `serializeSettings` / `deserializeSettings` (스키마 `v:1`).
- 프리뷰/렌더: `computeGeometry(settings)`의 `effectiveScale`·`requiredScale`·`effectiveAreaPct`·`warnings`·`overcorrected`를 사용. `autoCrop: true`면 `effectiveScale = min(MAX_CROP_SCALE, requiredScale)`, `false`면 `cropScale`을 그대로 사용.
- 비네팅 미리보기: `sampleVignetteCurve(settings, n)` 또는 `vignetteGain(r, settings)`.
- 클립 간 복사: `copyProfile(targetSettings, sourceSettings)`.
- AI/레시피: `applyAction(settings, {type:'profile'|'patch'|'copy'|'reset', ...})`, 일괄 실행은 `runRecipe(settings, actions)`.

## API 요약

- 상수: `RANGES`, `PROFILE_NAMES`, `PROFILES`, `PROFILE_FIELDS`, `DEFAULT_SETTINGS`, `WARN_CROP_SCALE`, `MAX_CROP_SCALE`
- 설정: `normalizeSettings(input, {strict})`, `validateSettings(input)`, `createInitialSettings`, `applyProfile`, `patchSettings`, `copyProfile`, `resetSettings`, `applyInverse`, `serializeSettings`, `deserializeSettings`
- 레시피: `applyAction`, `runRecipe`
- 기하/비네팅: `distortionFactor(r, k1, k2)`, `computeGeometry(settings)`, `vignetteGain(r, settings)`, `sampleVignetteCurve(settings, samples)`
- 오류: `LensError` (`code` 속성으로 분기)

## 주의점

- `strict: true`는 범위 밖 숫자를 클램프하되 잘못된 타입·열거형·미지 필드는 `LensError`로 거부한다. `strict: false`는 기본값으로 대체한다.
- 프로파일은 `k1·k2·vignette·midpoint·roundness`만 덮어쓴다. `centerX/Y·autoCrop·cropScale`은 클립 고유 값으로 유지된다. 프로파일 값과 달라지면 `profile`은 `'custom'`이 된다.
- 좌표계: x,y ∈ [-1,1] 정규화, 모서리 반지름 기준 r=1. `centerX/Y`는 반프레임 기준 오프셋(±0.5).
- 왜곡: `source_r = r * (1 + k1*r^2 + k2*r^4)`. 비네팅 `vignette`는 양수 = 모서리 밝게(보정), 음수 = 어둡게, 반환 gain은 1이 무변화.
- 경고 코드: `fold`(비단조/반전), `over-crop`(필요 배율 > `WARN_CROP_SCALE`), `capped`(> `MAX_CROP_SCALE`), `black-border`(자동 크롭 꺼짐 상태에서 배율 부족). `overcorrected`는 `fold`/`over-crop` 포함 여부.
- 모듈은 상태를 저장하지 않으므로 클립별 설정·히스토리는 본체 스토어에서 보관한다. 입력 객체는 변경하지 않는다.
