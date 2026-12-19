# clip-gain-envelope-ui 통합 노트

DOM·Web Audio 의존 없는 순수 모듈(`clip-gain-envelope-ui.mjs`). 상태는 JSON 직렬화 가능한
`{ version:1, clipDuration, curve, points:[{ time, gainDb, curve? }] }`이며 모든 함수는 입력을
바꾸지 않고 새 상태를 반환한다. 시간 단위는 호스트 타임라인 단위(초), 게인은 dB다.

## 본체 연결 지점

| 영역 | API | 용도 |
| --- | --- | --- |
| 생성/정규화 | `createEnvelope({clipDuration, curve, points})`, `normalizeEnvelope(env)` | 정렬·중복 시간 병합(뒤 항목 우선)·시간/게인 클램프 |
| dB 변환 | `dbToLinear(db)`, `linearToDb(gain)` | 렌더러 게인 배율 변환. `linearToDb(0) = -Infinity` |
| 재생/그래프 샘플 | `sampleGainDb(env, timeSec)`, `sampleLinearGain(env, timeSec)` | 임의 시점 게인. 선형/부드러운(smoothstep) 보간 |
| 포인트 편집 | `addPoint`, `movePoint(env, index, patch)`, `removePoint(env, index)`, `setCurve` | 포인트 추가·이동·삭제, 기본 곡선 변경 |
| 일괄 편집 | `shiftPoints(env, deltaSec, {indices?})`, `applyGainOffset(env, deltaDb, {indices?})` | 선택 포인트 이동/게인 오프셋, 클립 범위·게인 한계로 클램프 |
| 클립 리사이즈 | `resizeClip(env, newDuration, {mode:'clamp'\|'scale'})` | `{action:'keep'\|'clamp'\|'scale', changed, movedCount, mergedCount, envelope}` |
| 저장/복원 | `serializeEnvelope(env)`, `deserializeEnvelope(jsonOrObj)` | 버전 1 JSON 왕복, 역직렬화 시 범위 클램프 |
| AI/레시피 | `runCommand(env, cmd)`, `runRecipe(env, commands)` | `setCurve`/`addPoint`/`movePoint`/`removePoint`/`shiftPoints`/`gainOffset`/`resizeClip`/`clear` |

## 연결 시 주의점

- 클립 상태에는 `gainEnvelope` 같은 별도 키로 보관한다. 기존 오디오 페이드 곡선 핸들·믹서
  볼륨 필드와 섞지 않는다.
- 포인트는 시간 오름차순으로 정규화되므로 UI 선택은 정규화된 `points` 인덱스를 기준으로
  관리하고, 추가·이동·삭제 직후 선택 인덱스를 다시 매핑한다. 같은 시간으로 이동/병합되면
  이동한 포인트(`movePoint`) 또는 나중 항목이 남는다.
- `point.curve`가 있으면 구간 왼쪽 포인트의 값이 엔벨로프 기본 `curve`보다 우선한다.
  `setCurve`는 기본 곡선만 바꾸므로 명시 곡선을 지우려면 `movePoint` 패치에 `curve:null`을 준다.
- 포인트 0개는 0 dB(선형 1)를 반환한다. 첫 포인트 이전·마지막 포인트 이후는 가장 가까운
  포인트 값을 유지하고, 클립 밖 시간은 `[0, clipDuration]`으로 클램프해 샘플링한다.
- 게인 한계는 `LIMITS.gainDb = [-60, 24]` dB, 포인트 상한은 `LIMITS.maxPoints = 512`다.
  한계 밖 값은 클램프되고, 비유한 수는 `TypeError`, 잘못된 곡선/모드/인덱스/버전은 `RangeError`다.
- 클립 길이 변경 시 기본 `mode:'clamp'`는 새 끝을 넘는 포인트만 끝으로 모은다. 비율 유지가
  필요하면 `mode:'scale'`을 쓰고, `action==='keep'`이면 포인트 위치 변경이 없다.
- `sampleGainDb`는 호출마다 정규화하므로 오디오 렌더 루프처럼 고빈도 호출에서는 미리
  정규화한 엔벨로프를 두고 구간 샘플링을 캐시하거나 제어점 단위로만 호출한다.
