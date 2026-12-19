# stabilizer-ui 통합 메모

DOM 의존 없는 순수 ESM 모듈(`stabilizer-ui.mjs`). 본체 UI/워커/AI 레시피 어디서든 동일하게 호출한다.

## 본체 연결 지점

- 클립 설정 상태: `DEFAULT_SETTINGS`로 초기화, 프리셋은 `applyPreset`, 세부 조정은 `patchSettings` 결과의 `settings`를 저장.
- 되돌리기 스택: 각 변경 결과의 `inverse` 토큰을 스택에 push, 실행 취소 시 `applyInverse(token)`.
- 저장/불러오기: `serializeSettings` / `deserializeSettings` (스키마 `v:1`).
- 분석 워커: 시작 시 `makeSourceKey({start,end,speed})` 후 `startAnalysis`, 진행률은 `updateAnalysisProgress`, 종료 시 `completeAnalysis`/`failAnalysis`, 취소 시 `cancelAnalysis`.
- 타임라인 원본 구간·속도 변경: 새 `sourceKey`로 `syncSource` 호출 → `status === 'stale'`이면 재분석 버튼 표시.
- 자동 크롭 미리보기/적용: 프레임별 이동·회전 샘플을 `computeAutoCrop`에 전달, 반환 `scale`·`resolutionLossPct`·`warning`·`capped` 표시. `cropMode`가 `fill`/`none`이면 `scale`은 1.

## API 요약

- 상수: `CROP_MODES`, `ANALYSIS_RESOLUTIONS`, `RANGES`, `PRESET_NAMES`, `PRESETS`, `DEFAULT_SETTINGS`, `CROP_WARN_SCALE`, `MAX_CROP_SCALE`
- 설정: `normalizeSettings(input, {strict})`, `validateSettings(input)`, `applyPreset(name, current)`, `patchSettings(current, patch, {strict})`, `applyInverse(token)`, `serializeSettings`, `deserializeSettings`
- 분석: `createAnalysisState`, `startAnalysis`, `updateAnalysisProgress`, `completeAnalysis`, `failAnalysis`, `cancelAnalysis`, `syncSource`, `makeSourceKey`
- 크롭: `computeAutoCrop(samples, {cropMode, warnScale, maxScale})`, `resolutionLossPct(scale)`
- 오류: `StabilizerError` (`code` 속성으로 분기)

## 주의점

- `strict: true`는 범위 밖 숫자를 클램프하되 잘못된 타입·열거형·미지 필드는 `StabilizerError`로 거부한다. `strict: false`는 기본값으로 대체한다.
- `patchSettings`는 프리셋 값과 달라지면 `preset`을 `'custom'`으로 바꾼다. 변경이 없으면 기존 프리셋을 유지한다.
- 분석 상태 전이는 잘못된 상태에서 호출하면 원래 상태를 그대로 반환한다(UI에서 중복 클릭 방어).
- `computeAutoCrop`의 `tx`/`ty`는 프레임 폭·높이 대비 정규화 값, `rot`은 도(degree)다. `requiredScale`은 `MAX_CROP_SCALE`로 상한 처리되며 초과 시 `capped: true`.
- 모듈은 상태를 저장하지 않으므로 클립별 설정·분석 상태·히스토리는 본체 스토어에서 보관한다.
