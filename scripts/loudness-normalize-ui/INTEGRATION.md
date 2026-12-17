# loudness-normalize-ui 통합 메모

`loudness-normalize-ui.mjs`는 DOM·Web Audio 의존 없는 순수 모듈이다. 상태는 전부 JSON 직렬화 가능한 객체이며, 함수는 입력 상태를 바꾸지 않고 새 상태를 반환한다.

## 본체 연결 지점

| 영역 | API | 용도 |
| --- | --- | --- |
| 목표 프리셋 | `PRESETS`, `applyPreset(state, name)` | youtube(-14 LUFS)/broadcast(-23)/podcast(-16), 트루피크 상한 기본 -1 dBTP |
| 사용자 목표 | `setTarget(state, {lufs?, truePeakCeiling?})` | lufs -30~-8, 상한 -6~0 클램프. 실제 변경 시 `preset='custom'` |
| 적용 범위 | `setScope(state, scope)` | `clip`/`track`/`sequence`. 변경 시 기존 측정 무효화 |
| 게인 산출 | `computeGain({integratedLufs,truePeakDb}, target)` | 필요 게인·피크 제한·리미터 필요·전후 예상값 |
| 정규화 요약 | `computeNormalization(state)` | 측정 완료 시 `{ready:true, ...gain}`, 아니면 `{ready:false}` |
| 측정 상태 | `startMeasurement` / `advanceMeasurement` / `completeMeasurement` / `failMeasurement` / `cancelMeasurement` | idle→measuring(progress 0~100)→done/failed, 취소 시 `needsRemeasure=true` |
| 재측정 표시 | `markRemeasureNeeded(state)`, `resetMeasurement(state)` | 외부 변경 알림, 측정값만 초기화 |
| 클립 목록 | `upsertClip` / `removeClip` / `setClipMeasurement` | 구간·볼륨 변경 시 해당 클립 측정 제거 + 전체 측정 무효화 |
| 클립 경고 | `listClipMeasurements(state, {warnLufs?})` | 시작 시각·clipId 정렬, `deviationLufs = 측정-target`, `|deviation| > warnLufs`(기본 1.5) 경고 |
| 저장/복원 | `serializeState` / `deserializeState` | `{version:1, state}` JSON, 역직렬화 시 범위 클램프·상태 검증 |
| 되돌리기 | `undo(state)` | 각 변경이 직전 상태 스냅샷을 `state.undo`에 보관 |
| 초기화 | `resetState()` | 기본 상태(유튜브·시퀀스·미측정) 반환 |

## 경계/거부 규칙

- 숫자 파라미터가 아니거나 `NaN`/`Infinity`: `TypeError`. 범위 밖 유한수는 클램프(목표·볼륨·역직렬화 값).
- 알 수 없는 목표 키·프리셋·범위·클립 id: `RangeError`.
- 측정값 `integratedLufs`(-70~0), `truePeakDb`(-60~6) 범위 밖은 `RangeError`, 비유한수는 `TypeError`.
- 클립은 `clipId` 비어 있지 않은 문자열, `startSec >= 0`, `endSec > startSec` 필수. `volumeDb`는 -24~24 클램프(기본 0).
- 잘못된 상태 전이(`already running`, `not running`)는 `Error`. `cancelMeasurement`는 측정 중이 아니면 원래 상태를 그대로 반환.
- `advanceMeasurement`는 진행률만 갱신하며 100이 되어도 `measuring`을 유지한다. 완료는 반드시 `completeMeasurement(state, {integratedLufs, truePeakDb})`로 처리한다.
- `computeGain`의 `limitedByPeak`/`limiterNeeded`는 원하는 게인이 피크 상한 때문에 잘린 경우 `true`, `shortfallLufs`는 목표 대비 부족분이다. 목표 게인과 피크 여유가 정확히 같으면 제한 아님.

## 주의점

- 클립 추가·제거·구간 변경·볼륨 변경은 해당 클립 측정을 지우고 전체 `measurement`를 `idle` + `needsRemeasure=true`로 만든다(측정 전 상태면 플래그를 세우지 않음). 목표·프리셋 변경은 측정을 무효화하지 않는다.
- `undo` 스냅샷은 직전 상태를 통째로 보관하므로 여러 단계 되돌리기는 본체 상태 스택에서 관리한다. `serializeState`는 `undo` 체인까지 포함하므로 저장 페이로드를 줄이려면 `undo`를 제거한 사본을 저장한다.
- 역직렬화는 알 수 없는 프리셋이나 목표와 맞지 않는 프리셋을 `'custom'`으로, 한쪽만 있는 측정값 쌍을 둘 다 `null`로 정규화한다.
- 오디오 EQ·다이내믹스, 미터, 노이즈 제거 상태와 필드가 겹치지 않으므로 클립/시퀀스 상태에 `loudnessNormalize` 키로 분리 보관한다.
