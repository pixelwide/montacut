# 연결 지점 (monta-clip-speed-ramp-ui-prep.mjs)

DOM·플랫폼 의존 없는 순수 ES 모듈. 클립 타임라인은 `{ durationMs, segments }`이며
`segments`는 0..durationMs를 빈틈/겹침 없이 연속으로 덮는다.

## 클립 데이터 모델
```js
{
  durationMs: 10000,
  segments: [
    { startMs: 0, endMs: 5000, startSpeed: 1, endSpeed: 2, easing: 'linear' }, // easing: 'linear' | 'smooth'(코사인)
    { startMs: 5000, endMs: 10000, startSpeed: 2, endSpeed: 2, easing: 'smooth' },
  ],
}
```
속도 범위 `MIN_SPEED=0.1` ~ `MAX_SPEED=10`. 위반/겹침/빈틈/형식 오류는 `RampError`(`code` 필드)로 거부.

## UI 편집 연결
- 목록 표시: `validateClip(clip)` / `speedAt(seg, tMs)`
- 구간 추가: `addSegment(clip, { startMs, endMs, startSpeed, endSpeed, easing })` — 겹치는 기존 구간을 자동 분할해 대체
- 구간 분할: `splitSegment(clip, atMs)` — 분할점 속도는 `speedAt`으로 보간
- 구간 삭제: `removeSegment(clip, index)` — 이전(없으면 다음) 구간이 시간을 흡수, 마지막 구간은 거부
- 속도 변경: `setSegmentSpeeds(clip, index, startSpeed, endSpeed)`
- 미리보기/재생 길이: `segmentPlaybackMs(seg)`, `clipPlaybackMs(clip)` (linear: 로그 평균, smooth: `len/sqrt(a*b)`)
- 모든 연산은 새 클립을 반환(원본 불변).

## 저장/불러오기
- `serializeClip(clip)` → `{"version":1,"durationMs":...,"segments":[...]}` 문자열
- `deserializeClip(json)` → 검증 통과 시 클립, 잘못된 입력은 `RampError`

## AI API / 레시피
- 단일 지시: `applyRampOperation(clip, op)`
  - `{ type:'add', segment }`, `{ type:'remove', index }`, `{ type:'split', atMs }`, `{ type:'speeds', index, startSpeed, endSpeed }`
- 일괄 지시: `applyRampRecipe(clip, { version:1, operations:[...] })` — 순차 적용, 하나라도 실패 시 전체 거부

## 플랫폼 경계
이 모듈은 ms/배속 숫자만 다루므로 맥·윈도우·리눅스 공통. 파일 경로·인코더·단축키·ffmpeg 연동은
본체에서 이 모듈을 감싸는 어댑터 계층에 둔다.
