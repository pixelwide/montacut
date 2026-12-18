# 연결 지점 · API

DOM/프레임워크 의존 없음. 타임라인 UI의 선택 클립 배지·간격 표시 계산에 그대로 연결한다.

## 연결 지점
- 타임라인 선택 상태(클립 `startFrame`/`endFrame`, 이웃 클립)를 프레임 정수로 전달.
- 프로젝트 프레임률을 `frameRate`로 전달 (`FRAME_RATES` 키: `23.976, 24, 25, 29.97, 30, 50, 59.94, 60`).
- 반환값의 `clip.durationText.badge`, `gaps.previous|next.text.badge`를 배지 문구로 사용.
- `gaps.*.kind`: `gap`(간격) / `touching`(0 간격) / `overlap`(겹침)로 스타일 분기.
- 이웃 없음은 `gaps.previous` 또는 `gaps.next`가 `null`.

## API
- `computeClipBadge({ frameRate, clip: { id?, startFrame, endFrame }, neighbors?: { previous?, next? }, precision?: { secondsDecimals?: 0..3 } })`
  - 반환: `{ operation, version, frameRate, precision, clip: { durationFrames, durationSeconds, durationText }, gaps: { previous, next } }`
  - 잘못된 입력(정수 아님, 음수, `endFrame <= startFrame`, 미지원 프레임률, 정밀도 범위 밖)은 `TypeError`.
- `resolveFrameRate(rate)`, `framesToSeconds(frames, rate)`, `secondsToFrames(seconds, rate)`, `formatSeconds(frames, rate, decimals)`
- AI API/레시피 직렬화: `toOperation(input)`, `serializeOperation(input)` → JSON, `parseOperation(value)`, `runOperation(value)`
  - 봉투 형식: `{ op: 'monta.timeline.clipDurationGapBadge', version: 1, input }`
  - `OPERATION_SPEC`이 입력 스키마 설명을 제공.
