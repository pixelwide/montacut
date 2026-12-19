# 오디오 미터 피크·클리핑 UI 모듈 통합 메모

파일: `audio-meter-peak-clip.mjs` (순수 ESM, DOM/타이머/오디오 API 의존 없음)
테스트: `node --test audio-meter-peak-clip.test.mjs`

## 본체 연결 지점

1. **모듈 배치·노출**
   - `src/modules/audio-meter-peak-clip.mjs`로 복사.
   - `src/index.mjs`에 `export * as audioMeterPeakClip from './modules/audio-meter-peak-clip.mjs';` 추가.
   - 기존 네임스페이스 `audioMeter`, `prep*`와 충돌 없음. 본체 통합 모듈(`src/modules/*.mjs`)과 동일 export 이름 충돌 없음 확인.
2. **재생 중 미터 프레임 (프리뷰/믹서)**
   - AnalyserNode 등에서 트랙별·마스터 버스 샘플 피크(dBFS)를 읽어 `processPeakClipFrame(state, frame)` 또는 `updatePeakClipState(state, frame, nowMs)` 호출.
   - `nowMs`는 호스트의 `performance.now()` 등 단조 증가 시각을 주입(맥 기준).
   - `view.tracks[i]` / `view.master`의 `levelPosition`(0..1)으로 좁은 세로 바 높이, `peakHoldPosition`으로 피크 홀드 마커, `clipping`(또는 `clipWarning`)으로 작은 경고 아이콘 표시.
   - `view.clippingTrackIds` / `view.masterClipping` / `view.anyClipping`으로 트랙 헤더·마스터의 경고 배지 분리 표시.
3. **경고 해제**
   - 자동 해제: `clipHoldMs` 경과 시 `read` 시점에 자동 해제(상태 갱신 불필요).
   - 수동 해제: `clearClipWarning(state, 'master' | trackId | 'all')` — 트랙별/마스터별 독립.
4. **표시 전용 상태**
   - `state`/`view`는 `displayOnly: true`, `undoable: false`. 문서 히스토리/되돌리기에 넣지 말 것.
5. **저장/복원**
   - 세션·레이아웃 스냅샷에 `serializePeakClipState(state)` 문자열 저장, 복원 시 `deserializePeakClipState(json)`.
   - 버전·트랙 중복·dB 범위·래치 일관성 검증 실패 시 `TypeError`/`RangeError`.
6. **AI/레시피**
   - UI와 같은 판정 함수를 `applyPeakClipRecipe(state, steps)`로 선언 실행.
   - `{ op:'update', atMs, master?, tracks?, peakDb? }`, `{ op:'clearClip', target? }`, `{ op:'ensureTrack', id }`, `{ op:'reset' }`.

## API 요약

- 설정/단위: `DEFAULT_PEAK_CLIP_CONFIG`, `normalizePeakClipConfig`, `sanitizePeakDb`, `dbToMeterPosition`
  - 기본값: `minDb -60`, `maxDb 0`, `clipThresholdDb -0.1`(0dBFS 근접), `peakHoldMs 1500`, `peakDecayDbPerSec 24`, `clipHoldMs 1500`.
  - `-Infinity`/`NaN`/비숫자 → `minDb`(무음), `+Infinity`/초과 → `maxDb`.
- 피크 홀드: `stepPeakHold(hold, currentDb, nowMs, config?)`, `readPeakHold(hold, currentDb, nowMs, config?)`
  - 절대 시각 앵커 저장으로 스파스 업데이트에서도 감쇠 중복 없음. 홀드 마커는 현재 레벨 아래로 내려가지 않음.
- 클리핑 경고: `stepClipWarning(latch, input, nowMs, config?)`, `readClipWarning(latch, nowMs, config?)`
  - `peakDb >= clipThresholdDb` 또는 `clipped: true`에서 래치, `clipHoldMs` 후 자동 해제, `clearClip`/`clearClipWarning`으로 즉시 해제.
- 상태: `createPeakClipState({ trackIds?, config? })`, `updatePeakClipState(state, frame, nowMs?)`, `getPeakClipView(state, nowMs | { nowMs })`, `processPeakClipFrame(state, frame, options?)`, `ensurePeakClipTrack`, `clearClipWarning`, `resetPeakClipState`
  - `frame`: `{ nowMs, master, tracks }` (`tracks`는 `{ [trackId]: peak }` 맵 또는 `[{ id, peakDb }]` 배열). 숫자/`null` 입력은 각각 피크/무음. 프레임에 없는 엔티티는 유지, 새 트랙 id는 자동 추가.
  - 상태 구조: `{ version, kind, displayOnly, undoable, config, updatedAtMs, tracks:[...], master }` — 트랙과 마스터 완전 분리.
- 뷰 필드: `levelDb`, `levelPosition`, `levelPercent`, `silent`, `peakHoldDb`, `peakHoldPosition`, `peakHoldVisible`, `holdActive`, `holdRemainingMs`, `holdUntilMs`, `holdDecaying`, `clipping`, `clipWarning`, `clipPeakDb`, `clipRemainingMs`, `lastClipAtMs`
- 직렬화: `serializePeakClipState`, `deserializePeakClipState`

## 사용 예

```js
import {
  createPeakClipState,
  processPeakClipFrame,
  clearClipWarning,
  serializePeakClipState,
} from './audio-meter-peak-clip.mjs';

let state = createPeakClipState({ trackIds: ['voice', 'music'] });

const { state: next, view } = processPeakClipFrame(state, {
  nowMs: 1200,
  master: -0.05,
  tracks: { voice: -0.08, music: -9 },
});
// view.tracks[0].levelPosition -> 세로 바, .peakHoldPosition -> 홀드 마커, .clipping -> 경고 배지
state = clearClipWarning(next, 'voice');
const snapshot = serializePeakClipState(state);
```

## 플랫폼 경계

순수 JS(ESM)로 경로·인코더·단축키·타이머 의존 없음. 시간 주입만 호스트 어댑터(`performance.now()` 등, macOS 기준)가 담당하므로 다른 플랫폼 차이는 호스트 경계 뒤에 둔다.
