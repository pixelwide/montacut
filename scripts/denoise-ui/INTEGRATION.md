# denoise-ui 통합 메모

`denoise-ui.mjs`는 DOM·프레임워크 의존이 없는 순수 상태/연산 모듈이다. 본체에서는 클립별 상태를 `createState()`로 만들고, 모든 변경은 반환된 새 상태로 교체하는 방식으로 연결한다.

## 본체 연결 지점

| 영역 | API | 용도 |
| --- | --- | --- |
| 영상 설정 | `updateVideo(state, patch)` | strength/temporalMix/detailPreserve(0~100), skinToneProtect(boolean) |
| 오디오 설정 | `updateAudio(state, patch)` | strength(0~100), reverbReduction(boolean), gateThreshold(-60~0) |
| 노이즈 프로파일 | `setNoiseProfile(state, {startSec,endSec}, {durationSec?})` | 최대 30초로 자동 절단, 변경 시 재분석 필요 표시 |
| 프리셋 | `PRESETS`, `applyPreset(state, name)` | weak/standard/strong/indoorLowLight/windNoise, 수동 조정 시 `preset='custom'` |
| 분석 상태 | `startAnalysis` / `advanceAnalysis` / `failAnalysis` / `cancelAnalysis` | idle→analyzing(progress)→done/failed, 취소 시 needsReanalysis=true |
| 원본 변경 | `markSourceChanged(state, sourceKey)` | 다른 sourceKey면 분석 초기화 + needsReanalysis=true |
| 미리보기 | `setPreviewRange` / `setPreviewAB` / `togglePreviewAB` / `setPreviewActive` | A/B 토글, 구간 최대 10초(옵션 maxSec) |
| 비용 추정 | `estimateCost({width,height,durationSec,strength})` | `{relativeCost, grade, proxyRecommended, detailLossWarning}` |
| 저장/복원 | `serializeState` / `deserializeState` | `{version:1, state}` JSON, 역직렬화 시 재검증·클램프 |
| 되돌리기 | `undo(state)` | 각 변경이 직전 스냅샷을 `state.undo`에 보관 |

## 경계/거부 규칙

- 숫자 파라미터는 유한수만 허용(아니면 `TypeError`), 범위 밖은 클램프.
- 불리언은 `boolean`만 허용, 미지 키는 `RangeError`.
- `noiseProfile`/미리보기 구간은 `endSec > startSec` 필수, 아니면 `RangeError`.
- 분석 전이 위반(`already running`, `not running`)은 `Error`.
- `estimateCost`는 width/height > 0, durationSec >= 0 필수.
- 디테일 손실 경고 임계는 `LIMITS.detailLossThreshold`(80), 강도 80 이상에서 true.

## 주의점

- 분석 결과는 `sourceKey` 기준이며, 노이즈 프로파일 구간을 바꾸면 기존 분석을 무효화한다(재분석 필요).
- UI는 `analysis.status`, `analysis.progress`, `analysis.needsReanalysis`, `preview.ab/active/startSec/endSec`만 읽어 렌더링하면 된다.
- 상태는 불변으로 취급하고 `undo` 스냅샷은 1단계만 유지된다. 여러 단계 되돌리기가 필요하면 본체에서 상태 스택을 관리한다.
- `serializeState`는 `undo` 스냅샷까지 포함하므로 저장 페이로드가 커질 수 있으면 본체에서 `undo`를 제거한 사본을 저장한다.
- 오디오 EQ/다이내믹스, 흔들림 보정 상태와는 필드가 겹치지 않으므로 클립 상태에 `denoise` 키로 분리 보관한다.
