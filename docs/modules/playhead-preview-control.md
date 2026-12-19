# 통합 가이드 (playhead-preview-control)

DOM·미디어 요소·타이머에 의존하지 않는 순수 상태 모듈. 호스트가 시간 진행을 `tick(deltaSeconds)`로 공급하고, 반환된 스냅샷으로 렌더링한다.

## 연결 지점

1. **컨트롤러 생성**: 타임라인 duration/fps가 확정되는 시점에 `createPlayheadPreviewControl({ duration, fps, loop, position, speed, state })`.
2. **재생 루프**: `requestAnimationFrame` 등에서 경과 초를 계산해 `control.tick(deltaSeconds)` 호출. `state === 'playing'`일 때만 위치가 전진하고, 끝 도달 시 `stopped`로 전이한다.
3. **UI 버튼**: 재생/일시정지/정지/프레임 이동/속도/루프를 각 메서드 또는 `execute({ type, ... })`로 연결.
4. **렌더링/클립 조회**: 매 프레임 `control.snapshot()`을 읽어 플레이헤드 위치(`position`, `frame`)와 `loop`, `atEnd`, `progress`를 사용. 스냅샷은 복사본이므로 반환값을 변형해도 내부 상태는 불변.
5. **타임라인 편집**: duration 변경 시 `setDuration()`이 위치/루프를 자동 보정. 클립 구간 조회는 `snapshot().position`을 기준으로 호스트에서 수행.
6. **AI/API 연동**: `control.execute(command)` 또는 `executeCommand(control, command)`로 UI와 동일한 명령 실행. 알 수 없는 명령/잘못된 인자는 상태를 바꾸지 않고 현재 스냅샷을 반환.

## 공개 API

```js
import {
  createPlayheadPreviewControl,
  executeCommand,
  PLAYBACK_STATES, PLAYBACK_SPEEDS, MIN_SPEED, MAX_SPEED,
  normalizeLoop, isValidSpeed, clampPosition,
} from './playhead-preview-control.mjs';
```

### 메서드 (모두 최신 `snapshot()` 반환)

| 메서드 | 동작 |
| --- | --- |
| `play()` | `playing`으로 전이. 끝(또는 duration 0)에서 재생 시 0/루프 시작으로 리셋. duration 0이면 `stopped` 유지 |
| `pause()` | `playing` → `paused` |
| `stop()` | `stopped`, 위치 0 |
| `togglePlay()` | 재생/일시정지 토글 |
| `seek(time)` | 0..duration으로 클램프, 상태 유지. 비유한 값 무시 |
| `stepFrames(frames=1)` | `frames / fps` 이동, 경계 클램프, 재생 중이면 `paused` |
| `setLoop(start, end)` / `setLoop({start,end})` | 유효 범위만 반영. 역전·0길이·비유한 값은 기존 루프 유지 |
| `clearLoop()` | 루프 해제 |
| `setSpeed(speed)` | 0.25~4 사이 유한값만 반영, 그 외 무시 |
| `speedUp()` / `speedDown()` / `stepSpeed(dir)` | `PLAYBACK_SPEEDS` 단계 이동, 경계 고정 |
| `setDuration(duration)` | duration 갱신, 위치/루프 보정 |
| `tick(deltaSeconds)` | 재생 중 `delta * speed` 전진. 루프 끝 도달 시 시작으로 되감기, 루프 없으면 끝에서 `stopped` |
| `snapshot()` | 결정적 상태 복사본 |
| `execute(command)` | 명령 디스패처 |

### `execute` 명령 타입

`play`, `pause`, `stop`, `togglePlay`/`toggle`, `seek {time|position}`, `stepFrames {frames|count}`/`step`, `setLoop {start,end}`, `clearLoop`, `setSpeed {speed|value}`, `speedUp`, `speedDown`, `stepSpeed {direction}`, `setDuration {duration}`, `tick {deltaSeconds|seconds|delta}`/`advance`, `snapshot`/`getState`.

### 스냅샷 필드

`state`, `position`, `frame`(반올림), `duration`, `fps`, `speed`, `loop`(복사본 또는 null), `isPlaying`, `isPaused`, `isStopped`, `atEnd`, `progress`(0~1, duration 0이면 0).

## 통합 시 주의점

- 시간 진행은 반드시 호스트가 `tick(deltaSeconds)`로 공급한다. 모듈 내부 타이머는 없다.
- `deltaSeconds`는 양의 유한수만 반영(0·음수·NaN·Infinity 무시). 탭 전환 등으로 큰 delta가 들어오면 루프는 모듈로 되감기, 비루프는 끝에서 정지한다.
- 루프는 `duration` 기준으로 클램프되며, `setDuration`으로 duration이 줄면 루프 끝도 줄고 유효하지 않게 되면 `null`이 된다.
- `stepFrames`는 재생 중이면 일시정지시킨다. `seek`는 상태를 바꾸지 않는다.
- 스냅샷은 렌더링용 복사본이며, 상태 변경은 항상 컨트롤러 메서드/`execute`를 통해서만 한다.
- `execute`의 알 수 없는 명령과 잘못된 인자는 예외 없이 무시된다. `executeCommand`는 컨트롤러가 아닌 값에만 `TypeError`를 던진다.
