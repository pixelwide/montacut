# 통합 지점 (monta-audio-mixer-panel)

## 파일
- `audio-mixer-panel.mjs` — DOM 의존 없는 순수 ESM 모듈. 상태는 JSON 직렬화 가능(`{ tracks, masterVolumeDb }`), 모든 함수 불변.
- `audio-mixer-panel.test.mjs` — `node --test audio-mixer-panel.test.mjs` (76 tests).

## 본체 연결 지점
1. **믹서 상태 소스**: 트랙 배열을 `createMixerState({ tracks, masterVolumeDb })`로 정규화하거나 동일 shape(`id, name, volumeDb, pan, muted, solo`) 유지. 트랙 추가/삭제는 호스트 스토어가 담당.
2. **페이더/팬 핸들러**: `setVolumeDb / setPan / setMasterVolumeDb` → 반환된 `state`로 스토어 교체, `ok=false`면 무시(`reason`: `track-not-found`, `invalid-value`).
3. **뮤트·솔로 버튼**: `toggleMuted / setMuted / toggleSolo / setSolo`. 재생·렌더 측 믹스 산출은 `resolveMix(state)` 또는 `resolveTrackOutput(state, id)` 사용.
   - `resolveMix` 결과: `tracks[]`(트랙별 `left/right`, `silent`, `reason`, `volumeDb`, `pan`, `panGains`, `masterLinear`), `soloTrackIds`, `silentTrackIds`, `audibleTrackIds`, `master`.
   - 규칙: 뮤트가 솔로보다 우선(솔로+뮤트 트랙은 무음), 솔로가 하나라도 있으면 비솔로 트랙 전부 무음, 마스터 페이더는 모든 트랙 출력에 곱해짐(`{ includeMaster: false }`로 제외 가능).
4. **레벨미터**: 트랙/마스터 미터 상태를 `createMeterState()`로 시작해 프레임마다 `updateMeter(prev, { peakDb | peakLinear, nowMs })`, 표시는 `meterDisplay(state)` 사용.
   - `meterDisplay`: `{ levelDb, peakDb, clipped, levelZone, peakZone, levelColor, peakColor, levelPosition, peakPosition, clipThresholdDb }`.
   - 구간: `safe`(< -18dB, `#2ecc71`) / `caution`(-18~-6, `#f1c40f`) / `hot`(-6~0, `#e67e22`) / `clip`(>= 0, `#e74c3c`). `clipped`는 0dB 도달 시 `CLIP_HOLD_MS`(1200ms) 유지, 피크 홀드는 `PEAK_HOLD_MS`(1500ms) 후 `PEAK_DECAY_DB_PER_SEC`(20dB/s)로 감쇠, 레벨은 `LEVEL_DECAY_DB_PER_SEC`(60dB/s)로 감쇠. `nowMs`는 반드시 호출부 시계(performance.now 등)를 넘길 것.
5. **페이더 드래그**: `pointerdown`에서 `createFaderDragSession({ trackId, startDb, startPointerY, pixelsPerDb? })`, `pointermove`마다 `planFaderDrag(session, { pointerY, shiftKey, altKey })` → `plan.nextDb`를 `setVolumeDb`로 반영(또는 `applyFaderPlan(state, plan)`). 실행/이벤트 등록은 호스트 몫.
6. **키보드 미세조정**: `keydown`에서 `planKeyboardFader({ trackId, currentDb, key, shiftKey, altKey })`.
   - ArrowUp/Down ±1dB, Shift+Arrow ±0.1dB, PageUp/Down ±3dB, Alt+지원키 → 0dB 리셋. `plan.ok=false`/`handled=false`면 기본 동작에 맡김.
7. **AI/API 툴**: 동일 함수에 JSON state/plan 입력을 그대로 전달. 반환된 `state`를 저장하고, 플랜은 `nextDb`/`deltaDb`/`reset`/`snapped`/`clamped` 필드를 그대로 노출하면 UI와 동일 동작.

## 상수/API 요약
- 페이더: `MIN_DB=-60`, `MAX_DB=12`, `ZERO_SNAP_DB=0.5`. `clampDb`, `dbToLinear`, `linearToDb`, `dbToPosition`, `positionToDb`.
- 팬: `clampPan`(-1..1, 중심 ±0.02 스냅), `panToGains`(equal-power, 센터 0.7071).
- 플랜: `createFaderDragSession`, `planFaderDrag`, `planKeyboardFader`, `applyFaderPlan`.
- 미터: `createMeterState`, `updateMeter`, `meterDisplay`, `zoneForDb`, `meterPosition`, `resetMeter`, `METER_ZONES`.
- 공통: `REASONS`, `MUTE_REASONS`, `FADER_KEYS`.

## 주의점
- 모든 함수 불변: 원본 state를 수정하지 않으므로 반환 `state`를 반드시 스토어에 반영.
- `volumeDb = -60`은 무음이 아니라 선형 `0.001`(10^(-60/20))이다. 완전 무음은 `muted` 또는 솔로 마스킹으로만 산출된다.
- dB/팬 값은 각각 0.01dB/0.001 단위로 반올림되며, 0dB·중심 근처는 스냅된다(스냅 끄기: `{ snap: false }`).
- 잘못된 입력(비유한 수, 없는 트랙/키)은 상태를 바꾸지 않고 `ok:false` + `reason` 코드를 반환.
- 미터 `updateMeter`는 이전 `updatedAtMs` 기준으로 감쇠하므로 첫 프레임은 감쇠 없음, 시간 역행 시 dt=0 처리. `peakLinear`는 1.0 초과 시 클리핑으로 판정.
- 플랜은 DOM 이벤트를 등록하지 않는다. 드래그 좌표는 클라이언트 Y(아래로 갈수록 증가), 위로 끌면 dB 상승.
- 테스트 실행: `node --test` (외부 의존성 없음, Node >= 20 ESM).
