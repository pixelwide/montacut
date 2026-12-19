# 통합 지점 (monta-voiceover-record-ui)

## 파일
- `voiceover-record-ui.mjs` — DOM·실제 오디오 장치 의존 없는 순수 ESM 모듈. 세션 상태는 JSON 직렬화 가능, 모든 함수 불변.
- `voiceover-record-ui.test.mjs` — `node --test voiceover-record-ui.test.mjs` (61 tests 통과).
- `INTEGRATION.md` — 이 문서.

## 본체 연결 지점
1. **세션 생성**: 녹음 버튼 클릭 시 현재 타임라인/플레이헤드/입력 장치로 `createSession({ id?, targetTrackId, startFrame, inputDeviceId, sampleRate, channels, countdownSec, fps, script })` 호출. 반환 `ok=false`면 `reason`(`invalid-track`, `invalid-device`, `invalid-value`, `invalid-fps`, `invalid-script`, `invalid-sentence-index`)을 그대로 토스트/비활성화 사유로 사용.
   - `script`는 문자열 또는 `{ text, currentSentenceIndex }`. 문장 분할은 `script.sentences`에 저장되고 `getCurrentSentence(state)`로 프롬프트 표시.
   - `startFrame`은 타임라인 프레임, `fps`는 타임라인 fps(오디오 `sampleRate`와 별개). `audioFrames`는 `sampleRate` 기준으로 산출.
2. **상태 전이**: 모든 전이는 `{ ok, state, reason?, event? }` 반환. `ok=true`면 반환된 `state`로 스토어 교체, `ok=false`면 기존 state 유지.
   - `startCountdown(state,{atMs})`: idle → countdown(또는 `countdownSec=0`이면 즉시 recording).
   - `tick(state,{atMs})`: 카운트다운 만료 시 recording으로 자동 전이. UI 프레임마다 호출해도 무해(`transitioned:false`).
   - `beginRecording(state,{atMs})`: countdown 만료 확인 후 recording. 미만이면 `countdown-not-elapsed` + `remainingMs`.
   - `pauseRecording` / `resumeRecording`: recording ↔ paused. 일시정지 구간은 `totalPausedMs`에 누적되고 녹음 길이에서 제외.
   - `endRecording(state,{atMs, existingClips, newTrackId?, existingTrackIds?})`: recording/paused → ended. 길이·배치·테이크 저장.
   - `cancelSession(state,{atMs})`: idle/countdown/recording/paused → cancelled. 진행 중 테이크는 추가하지 않고 `placement` 없음(이전 완료 테이크가 있으면 유지).
   - `startRerecord(state,{atMs})`: ended → countdown/recording. 이전 테이크는 `takes`에 보관되고 새 테이크 종료 시 `status:'replaced'`, `replacedByIndex`로 교체 표시.
   - 잘못된 전이는 `invalid-state`, 시간 역행은 `time-went-backwards`, 비정상 `atMs`는 `invalid-time`.
3. **타이머/카운트다운 표시**: `getCountdownDisplay(state,{atMs})` → `{ active, remainingMs, remainingSec, label }`. 녹음 경과는 `getElapsedMs(state,{atMs})`(일시정지 제외).
4. **입력 레벨 판정**: 마이크 프레임의 피크 dB 배열을 `classifyInputLevels(levels, { clipDb?, warningDb?, silenceDb?, sampleIntervalMs? })`에 전달.
   - 기본 임계값: `clipDb=0`, `warningDb=-3`, `silenceDb=-40`.
   - 분류: `clip`(>=0) / `warning`(-3~0) / `good`(-40~-3) / `silence`(<=-40) / `invalid`(NaN·비수치). `-Infinity`는 silence, `+Infinity`는 clip.
   - 반환: `samples[]`, 연속 동일 구간 `segments[]`(start/end/count/min/max/avg, `sampleIntervalMs` 지정 시 ms 범위), `summary`(카운트·비율·peak/min/max/avg·`flags`: `hasClipping/hasWarning/hasSilence/hasInvalid/isTooQuiet/isClipped`).
   - 오디오 믹서 미터 UI와 겹치지 않도록 이 모듈은 녹음 세션의 레벨 요약만 다루고, 실시간 미터 표시는 기존 믹서 미터 API를 그대로 사용.
5. **종료 시 배치 산출**: `endRecording`이 내부적으로 `computeClipPlacement`를 호출해 `placement`를 테이크에 저장.
   - `placement`: `{ mode, trackId, targetTrackId, onNewTrack, overlap, conflicts[], startFrame, endFrame, durationFrames, durationMs, empty, clip }`.
   - `durationFrames = round(durationMs * fps / 1000)`, `endFrame = startFrame + durationFrames`(half-open). 0초 녹음은 `empty:true`, 시작=종료 프레임, 겹침 없음.
   - 대상 트랙 기존 클립과 겹치면 `onNewTrack:true` + 새 트랙 ID(`newTrackId` 또는 `${targetTrackId}-vo-N`, 기존 트랙/클립 ID 회피).
   - 기존 클립 형식: `{ id?, trackId, startFrame, endFrame }`. 잘못된 클립은 `invalid-clips`로 상태 변경 없이 실패.
   - 취소 시 새 클립 없음. `resolveSessionOutput(state)`로 `{ status, cancelled, hasOutput, clip, placement, activeTakeIndex, takes }` 조회.
6. **프롬프트 대본 제어**: `setSentenceIndex(state, index)`, `nextSentence(state)`, `prevSentence(state)`로 현재 문장 인덱스 갱신. 빈 대본은 `sentences:[]`, `getCurrentSentence`는 `null`, `next/prev`는 안전한 no-op.
7. **AI/API 툴**: UI와 동일하게 JSON state와 `{ atMs, ... }` 인자를 그대로 전달. 반환된 `state`를 저장하고 `ok/reason/event/placement/clip/summary`를 노출하면 UI와 동일한 세션 동작 재현 가능. `atMs`는 반드시 호출부 시계(ms)를 주입.

## 상수/API 요약
- 상태: `SESSION_STATUS`, `TAKE_STATUS`, `PLACEMENT_MODES`, `LEVEL_CATEGORIES`, `REASONS`.
- 기본값: `DEFAULT_SAMPLE_RATE=48000`, `DEFAULT_CHANNELS=1`, `DEFAULT_COUNTDOWN_SEC=3`, `DEFAULT_FPS=30`, `DEFAULT_LEVEL_THRESHOLDS`.
- 세션: `createSession`, `startCountdown`, `tick`, `beginRecording`, `pauseRecording`, `resumeRecording`, `endRecording`, `cancelSession`, `startRerecord`.
- 조회/대본: `getElapsedMs`, `getCountdownRemainingMs`, `getCountdownDisplay`, `getCurrentSentence`, `setSentenceIndex`, `nextSentence`, `prevSentence`, `resolveSessionOutput`.
- 레벨/배치: `classifyInputLevels`, `computeClipPlacement`.

## 주의점
- 모든 함수 불변: 반환 `state`를 반드시 스토어에 반영하고, 오류 시 `state`는 원본 그대로.
- 시간 인자 `atMs`는 ms 단위 유한수(>=0), 이전 `updatedAtMs`보다 작으면 `time-went-backwards`. 카운트다운/일시정지 계산이 모두 호출부 시계 기반이므로 재생/녹음 타이머와 동일 시계를 넘길 것.
- `endRecording`은 recording과 paused 모두 허용. paused에서 종료하면 마지막 일시정지 구간도 `totalPausedMs`에 포함되고 녹음 길이에서는 제외.
- 재녹음 중 취소하면 진행 중 테이크만 버려지고 이전 완료 테이크가 active로 유지된다(초기 세션 취소는 `clip:null`).
- `placement`의 프레임은 반올림(`Math.round`)되며 half-open 구간이므로 맞닿은 클립은 겹치지 않는다. 0프레임 클립은 겹침 판정에서 제외.
- `classifyInputLevels`에서 NaN·비수치는 `invalid`로 격리되고 통계에서 제외된다. `-Infinity`/`+Infinity`는 각각 silence/clip으로 처리.
- 외부 의존성 없음, Node >= 20 ESM. 테스트: `node --test voiceover-record-ui.test.mjs`.
