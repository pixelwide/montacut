# 몬타컷 플레이헤드·루프 구간·재생 속도 정합 검사기 (프로토타입)

의존성 없는 Node ESM 순수 모듈로, 합성 타임라인 입력에 대해 플레이헤드·인/아웃 구간·루프 구간·재생 속도·셔틀 상태·프레임 스텝·클립 경계 통과를 검사한다.

> 결과는 제안용이며 실제 서비스에는 검수 후 반영한다. 외부 서비스·인증·결제·개인정보·유료 작업을 사용하지 않고 합성 데이터만 다룬다.

## 실행 방법

```bash
# 단위 테스트 (76개)
node --test

# 샘플 전체를 마크다운 요약으로 검사 (오류 판정이 있으면 종료 코드 1)
node src/cli.js samples

# 특정 파일을 JSON으로 검사
node src/cli.js --json samples/01-normal-loop.json

# npm 스크립트
npm test
npm run check
```

요구 환경: Node.js ESM 지원 버전(개발/검증 환경 v26.8.1). 외부 패키지 의존성 없음.

## 입력 구조

입력은 JSON 객체 하나이며 모든 필드는 합성 데이터다.

```json
{
  "id": "01-normal-loop",
  "title": "정상 루프 재생",
  "timeline": {
    "totalFrames": 300,
    "fps": 30,
    "clips": [
      { "id": "c1", "startFrame": 0, "endFrame": 150 },
      { "id": "c2", "startFrame": 150, "endFrame": 300 }
    ]
  },
  "playhead": { "frame": 30 },
  "range": { "in": 10, "out": 280 },
  "loop": { "enabled": true, "in": 20, "out": 120 },
  "speed": 1,
  "state": "playing",
  "shuttle": { "direction": 1 },
  "transition": { "to": "shuttle" },
  "step": { "frames": 1 }
}
```

| 필드 | 필수 | 설명 |
| --- | --- | --- |
| `id`, `title` | 선택 | 판정 결과와 마크다운 제목에 사용 |
| `timeline.totalFrames` | 필수 | 총 길이 프레임. 1 이상의 정수 |
| `timeline.fps` | 필수 | 0보다 큰 유한수 |
| `timeline.clips[]` | 선택 | `{ id, startFrame, endFrame }`. 정수, `0 <= start < end <= totalFrames` |
| `playhead.frame` | 필수 | 현재 플레이헤드 위치(프레임). 유한수, `0 <= frame <= totalFrames` |
| `range.in`, `range.out` | 필수 | 인/아웃 구간. 유한수, `0 <= in < out <= totalFrames` |
| `loop.enabled` | 선택 | `true`일 때만 루프 구간을 검사 |
| `loop.in`, `loop.out` | 루프 on 시 필수 | 루프 구간. `in < out`이고 인/아웃 구간 안이어야 함 |
| `speed` | 필수 | 재생 속도. 0이 아니고 절댓값 `0.25 ~ 4`. 음수는 역방향 |
| `state` | 필수 | `stopped`, `playing`, `shuttle` 중 하나 |
| `shuttle.direction` | 셔틀 시 필수 | `1`(정방향) 또는 `-1`(역방향). 속도 부호와 일치해야 함 |
| `transition.to` | 선택 | 요청된 상태 전이 대상 |
| `step.frames` | 선택 | 프레임 스텝 요청. 정수(음수 가능) |

## 출력 구조

`checkTimeline(input, options?)`가 판정 JSON을 반환한다. `options.snapTolerance`로 스냅 허용치(프레임)를 바꿀 수 있으며 기본값은 `0.25`다.

```json
{
  "schemaVersion": "1.0",
  "id": "01-normal-loop",
  "title": "정상 루프 재생",
  "status": "pass",
  "summary": { "error": 0, "warning": 0, "pass": 9, "total": 9 },
  "findings": [
    { "severity": "pass", "code": "TIMELINE_OK", "message": "타임라인 길이와 fps가 유효합니다.", "detail": { "...": "..." } }
  ],
  "timeline": { "totalFrames": 300, "fps": 30, "clips": [] },
  "range": { "in": 10, "out": 280, "valid": true },
  "loop": { "enabled": true, "in": 20, "out": 120, "valid": true },
  "playhead": { "frame": 30, "valid": true },
  "speed": { "value": 1, "direction": "forward", "valid": true },
  "computed": {
    "direction": "forward",
    "nextFrame": {
      "startFrame": 30,
      "rawFrame": 31,
      "snappedFrame": 31,
      "finalFrame": 31,
      "snapErrorFrames": 0,
      "snapErrorMs": 0,
      "snapToleranceFrames": 0.25,
      "loopWrapped": false,
      "wrapDirection": null,
      "clamped": false
    },
    "step": null,
    "state": { "current": "playing", "requested": null, "next": "playing", "changed": false }
  },
  "events": [
    { "type": "loop-wrap", "source": "speed", "direction": "forward", "from": 98, "to": 11 },
    { "type": "clip-boundary", "source": "speed", "frame": 40, "clipId": "c1", "edge": "end", "direction": "forward" }
  ]
}
```

- `status`: `findings`에 `error`가 있으면 `error`, 없고 `warning`이 있으면 `warning`, 아니면 `pass`
- `findings[]`: `{ severity: "error" | "warning" | "pass", code, message, detail? }` — `code`는 고정 식별자, `message`는 한국어 사유
- `events[]`: 루프 랩어라운드(`loop-wrap`), 경계 클램프(`range-clamp`), 클립 경계 통과(`clip-boundary`) 이벤트 목록
- `toMarkdown(result)`: 판정 JSON을 마크다운 요약 문자열로 변환

## 판정 규칙

### 공통
- 심각도는 `error` / `warning` / `pass` 세 가지이며, 오류가 하나라도 있으면 전체 판정은 `error`다.
- 모든 사유 코드에는 한국어 메시지가 대응한다(`src/codes.js`).

### 타임라인·클립
- `totalFrames`: 1 이상의 정수가 아니면 `TIMELINE_TOTAL_INVALID`(오류)
- `fps`: 0보다 큰 유한수가 아니면 `TIMELINE_FPS_INVALID`(오류)
- 클립: 정수 프레임, `0 <= start < end <= totalFrames`가 아니면 `CLIP_RANGE_INVALID`(오류)
- 클립 구간이 겹치면 `CLIP_OVERLAP`(경고)

### 인/아웃 구간
- 누락 `RANGE_MISSING`, 비수치 `RANGE_INVALID_NUMBER`(오류)
- `in < 0` → `RANGE_IN_NEGATIVE`, `out < 0` → `RANGE_OUT_NEGATIVE`, `out > totalFrames` → `RANGE_OUT_EXCEEDS_TOTAL`, `in >= out` → `RANGE_IN_GE_OUT`(오류)
- 정수가 아니면 `RANGE_NON_INTEGER`(경고, 구간 유효성은 유지)

### 루프 구간
- 루프 off: `LOOP_DISABLED`(통과), 루프 구간은 검사하지 않음
- 루프 on인데 구간 누락 `LOOP_RANGE_MISSING`, 비수치 `LOOP_RANGE_INVALID_NUMBER`(오류)
- `in < 0` → `LOOP_IN_NEGATIVE`, `out < 0` → `LOOP_OUT_NEGATIVE`, `out > totalFrames` → `LOOP_OUT_EXCEEDS_TOTAL`(오류)
- `in >= out`(길이 0 포함) → `LOOP_LENGTH_ZERO`(오류)
- 루프 구간이 인/아웃 구간 밖이면 `LOOP_OUTSIDE_INOUT`(오류)
- 정수가 아니면 `LOOP_NON_INTEGER`(경고)

### 플레이헤드·속도
- 플레이헤드 누락 `PLAYHEAD_MISSING`, 비유한값 `PLAYHEAD_INVALID`, `0..totalFrames` 밖 `PLAYHEAD_OUT_OF_TOTAL`(오류)
- 소수 프레임 `PLAYHEAD_NOT_INTEGER`(경고), 인/아웃 밖 `PLAYHEAD_OUTSIDE_RANGE`(경고), 루프 밖 `PLAYHEAD_OUTSIDE_LOOP`(경고)
- 속도 누락 `SPEED_MISSING`, 비유한값 `SPEED_INVALID`, 0 `SPEED_ZERO`, 절댓값 `0.25~4` 밖 `SPEED_OUT_OF_RANGE`(오류). 음수는 역방향으로 유효

### 상태와 전이
- 상태는 `stopped` / `playing` / `shuttle`만 허용, 아니면 `STATE_INVALID`(오류)
- `shuttle` 상태는 `direction`이 `1` 또는 `-1`이어야 하며(`SHUTTLE_DIRECTION_INVALID`), 속도 부호와 다르면 `SHUTTLE_DIRECTION_CONFLICT`(오류)
- `transition.to`가 허용 상태가 아니면 `TRANSITION_TARGET_INVALID`(오류)
- 같은 상태로의 전이는 `TRANSITION_NOOP`(경고)
- `playing`으로의 전이는 0이 아닌 유효 속도가 필요(`TRANSITION_SPEED_REQUIRED`)
- `shuttle`로의 전이는 방향이 필요하고(`TRANSITION_SHUTTLE_DIRECTION_REQUIRED`) 속도 부호와 일치해야 함
- 유효한 전이는 `TRANSITION_OK`(통과)와 `computed.state`에 기록

### 다음 프레임·스냅·랩어라운드
- `state`(또는 유효한 전이 대상)가 `playing`/`shuttle`일 때만 다음 프레임을 계산한다. 입력 오류로 계산할 수 없으면 `NEXT_FRAME_SKIPPED`(경고)
- 원시 다음 위치: `rawFrame = playhead.frame + speed`
- 스냅: `snappedFrame = round(rawFrame)`, `snapErrorFrames = snappedFrame - rawFrame`, `snapErrorMs = snapErrorFrames / fps * 1000`
- 루프 on: `[loop.in, loop.out)` 반개구간으로 모듈로 랩어라운드. 정방향/역방향 모두 처리하며 `LOOP_WRAP_FORWARD` / `LOOP_WRAP_REVERSE`(통과)와 `loop-wrap` 이벤트를 남긴다
- 루프 off: `[range.in, range.out]` 범위로 클램프하고 `RANGE_BOUNDARY_CLAMPED`(경고)와 `range-clamp` 이벤트를 남긴다
- 스냅 오차 절댓값이 허용치(기본 0.25프레임)를 넘으면 `FRAME_SNAP_DRIFT`(경고), 이내면 `FRAME_SNAP_OK`(통과)

### 프레임 스텝
- `step.frames`는 정수여야 하며 아니면 `STEP_INVALID`(오류)
- 루프 on이면 루프 구간으로 랩어라운드(`STEP_WRAP_FORWARD` / `STEP_WRAP_REVERSE`), off이면 인/아웃 범위로 클램프(`STEP_CLAMPED`)
- 재생 중 스텝 요청은 `STEP_WHILE_PLAYING`(경고)과 `computed.step.pausesPlayback = true`
- 정수 스텝은 스냅 오차가 0이며, 소수 플레이헤드에서 발생한 오차가 허용치를 넘으면 `STEP_SNAP_DRIFT`(경고)

### 클립 경계 통과 이벤트
- 활성 구간(루프 on이면 루프 구간, 아니면 인/아웃 구간) 안에 있는 클립의 `startFrame`/`endFrame` 경계만 대상으로 한다
- 정방향 이동은 `(from, to]`, 역방향 이동은 `[to, from)` 경계를 통과로 본다
- 랩어라운드는 `[시작 → 루프 아웃]`과 `[루프 인 → 최종]` 두 세그먼트로 나눠 검사한다
- 속도 이동(`source: "speed"`)과 스텝 이동(`source: "step"`) 모두 이벤트로 기록하며 `CLIP_BOUNDARIES_CHECKED`(통과)로 집계한다

## 합성 샘플 (12건)

| 파일 | 내용 | 판정 |
| --- | --- | --- |
| `01-normal-loop.json` | 정상 루프 재생 | 통과 |
| `02-reverse-wrap.json` | 역방향 루프 랩어라운드 | 통과 |
| `03-range-exceeds.json` | 인아웃 음수·총 길이 초과·루프 초과 | 오류 |
| `04-empty-loop.json` | 길이 0 루프 구간 | 오류 |
| `05-speed-snap.json` | 0.3배 재생의 프레임 스냅 오차 | 경고 |
| `06-state-transition-error.json` | 셔틀 방향과 속도 부호 충돌 | 오류 |
| `07-clip-crossing.json` | 구간 내 클립 경계 통과 | 통과 |
| `08-playhead-fractional.json` | 소수 플레이헤드와 스냅 오차 | 경고 |
| `09-step-clamp.json` | 프레임 스텝 경계 클램프 | 경고 |
| `10-loop-outside-inout.json` | 인/아웃 밖 루프 구간 | 오류 |
| `11-forward-loop-wrap.json` | 정방향 루프 랩어라운드 | 통과 |
| `12-shuttle-valid.json` | 정상 셔틀 전이 | 통과 |

## 한계

- 합성 타임라인 입력만 다루며 실제 미디어 파일 디코딩, 렌더링, 오디오 동기, 가변 프레임레이트(VFR)는 고려하지 않는다.
- 한 번의 입력에서 단일 `transition`과 단일 `step` 요청만 검사한다. 다단계 전이 시퀀스나 반복 스텝 루프는 지원하지 않는다.
- 루프 구간은 `[in, out)` 반개구간, 루프 off 클램프는 `[in, out]` 경계로 규약을 단순화했다. 실제 편집기 규약과 다를 수 있다.
- 셔틀 속도도 일반 재생 속도와 같은 `0.25~4` 범위를 적용한다(셔틀 전용 고속 범위 없음).
- 클립 경계는 시작/종료 프레임만 보며 클립 내부 트랜지션·키프레임·필터 경계는 다루지 않는다.
- 속도 변화에 따른 누적 스냅 오차(장기 드리프트)는 단일 스텝 기준으로만 계산한다.
- 결과는 제안용이며 검수 후 실제 제품 규칙에 맞춰 조정이 필요하다.
