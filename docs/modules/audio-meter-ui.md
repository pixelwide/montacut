# 오디오 미터 UI 통합 메모

대상 모듈: `audio-meter-ui.mjs` (DOM/브라우저 의존 없음, 순수 함수)
테스트: `node --test audio-meter-ui.test.mjs`

## 본체 연결 지점

1. **프리뷰 / 믹서 오디오 탭**
   - AnalyserNode 등에서 채널별 순간 dBFS를 읽어 `frame`으로 전달.
   - 프레임마다 `processMeterFrame(state, frame, { nowMs, mode })` 호출.
   - 반환된 `view.channels[i]`로 막대 길이(`barPosition` 0..1), 구간 색상(`zone`/`colorStep`), 피크 마커(`peakPosition`), 클리핑 표시(`clipped`)를 그림.
2. **표시 전용 상태**
   - `state`/`view`는 `displayOnly: true`, `undoable: false`. 문서 히스토리/되돌리기에 넣지 말 것.
   - 컴포넌트 언마운트 시 state만 버리면 됨.
3. **모노/스테레오**
   - `mode: 'auto'`: 2채널 → `L`/`R`, 1채널 → `M`.
   - `mode: 'mono'`: 2채널을 최대 레벨·any-clip 기준으로 1개 `M` 미터로 합침.
   - `mode: 'stereo'`: 2채널은 `L`/`R`, 1채널이면 `M`으로 폴백.

## API 요약

- `createMeterState({ channelCount: 1|2, config? })` → 초기 state
- `updateMeterState(state, frame, nowMs?)` → 새 state (불변)
  - `frame`: `{ nowMs, channels: [dBFS | { levelDb, peakDb?, clipped?, clipAtMs?, clearClip? }] }`
  - 숫자/배열 frame도 허용. `nowMs`는 인자 또는 `frame.nowMs`.
- `getMeterView(state, { nowMs?, mode? })` → 화면 상태
  - 채널별: `levelDb`, `silent`, `barPosition`, `barPercent`, `zone`, `colorStep`, `peakDb`, `peakPosition`, `peakVisible`, `clipped`, `clipRemainingMs`
  - 상단: `layout`, `summary`, `displayOnly`, `undoable`
- `processMeterFrame(state, frame, { nowMs?, mode? })` → `{ state, view }` (UI/AI 레시피용)
- 단위 연산: `dbToPosition`, `positionToDb`, `classifyZone`, `normalizeConfig`

## 판정 규칙 / 주의점

- 스케일: 기본 `-60..0 dBFS` 비선형(구간별 선형 보간). `-Infinity`/`NaN`/`-60 이하` → 위치 `0`, `0 이상` → `1`.
- 구간: `db < warningDb(-12)` safe(0), `warningDb <= db < dangerDb(-3)` warning(1), `db >= dangerDb` danger(2). 경계값은 louder 구간에 포함.
- 피크: 상승 즉시 갱신, `peakHoldMs(1500)` 유지 후 `peakDecayDbPerSec(24)`로 감쇠, `minDb`에서 정지. 스파스 업데이트여도 누적 오차 없음.
- 클리핑: `levelDb >= maxDb(0)` 또는 `clipped: true`에서 래치, `clipHoldMs(2000)` 후 해제. `clearClip: true`로 즉시 초기화(같은 프레임 클립 이벤트가 있으면 재래치). `lastClipAtMs`는 해제 후에도 마지막 발생 시각으로 유지.
- 무음 처리: `-Infinity`, `NaN`, 채널 누락은 무음. 모노 병합은 모든 채널이 무음일 때만 무음.
- `nowMs`는 호출자가 주입. 가능하면 단조 증가하는 시각(performance.now 등)을 사용할 것.
- 설정을 바꾸면 `normalizeConfig`가 검증하며, 기존 state의 `config`는 유지되므로 새 설정은 새 state 생성 시 전달.
