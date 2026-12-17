# timeline-ruler-grid-ui 연결 메모

DOM 의존 없는 순수 모듈. 본체 타임라인의 **눈금자·격자 간격 계산에만** 사용하고, 자석 스냅·줌/스크롤 상태는 본체가 소유한다.

## 본체 연결 지점
- **타임라인 눈금자 렌더러**: `buildTicks(state, { startSeconds, endSeconds, maxTicks })` 결과의 `ticks`를 그대로 그린다. `kind`(major/minor), `pixel`, `label`, `emphasis` 사용.
- **격자 레이어**: `gridVisible === true`일 때 `ticks` 중 `emphasis` 또는 `kind === 'major'`만 세로선으로 그린다. 표시 토글/강조 간격은 각각 `setGridVisible`, `setGridEmphasis`로 상태를 갱신한다.
- **줌 컨트롤러**: 본체 zoom(px/sec)을 `setZoom(state, pps)`로 전달하고, 반환된 `state.pps`를 기준으로 눈금·격자를 다시 계산한다. min/max 클램프는 모듈이 수행한다.
- **플레이헤드/마커 좌표**: `timeToPixel(time, state.pps)` / `pixelToTime(px, state.pps)`만 사용한다.
- **저장/복원 및 AI 레시피**: `serializeState` 문자열을 프로젝트 설정에 저장하고 `deserializeState`로 복원. AI 액션은 `{ pps, gridVisible, emphasisEvery }` 같은 원시 값만 전달해 동일 API를 호출하게 한다.

## 공개 API 요약
- 상태: `DEFAULT_STATE`, `STATE_VERSION`, `createState(partial)`, `clampPps(pps, state)`, `setZoom(state, pps)`
- 간격: `rulerCandidates(fps)`, `chooseMajorInterval(pps, state)`, `computeSubdivisions(majorSeconds, pps, state)`, `labelsFit(intervalSeconds, pps, minLabelPx)`
- 좌표/눈금: `timeToPixel(time, pps)`, `pixelToTime(pixel, pps)`, `formatTime(seconds, fps)`, `buildTicks(state, range)`
- 격자: `setGridVisible(state, visible)`, `setGridEmphasis(state, every)`
- 직렬화: `serializeState(state)`, `deserializeState(jsonOrObject)`

## 주의점
- 모든 상태 갱신 함수는 **새 객체를 반환**한다. 원본 state를 직접 변형하지 않는다.
- `buildTicks`는 `endSeconds <= startSeconds`(0 길이·역구간)에서 빈 `ticks`를 반환하며, `maxTicks`로 상한을 둔다. 음수 시간은 그대로 지원하고 라벨에 `-`가 붙는다.
- `state.pps`는 px/sec 단위다. 본체 줌이 배율(1.0 등)이라면 `pps = basePps * zoom`으로 변환해 전달한다.
- `grid.emphasisEvery`는 "주 눈금 몇 개마다 강조할지"의 정수(1..64)다. 초 단위 강조가 필요하면 `emphasisIntervalSeconds` 메타값을 사용한다.
- 스냅 판정과 스크롤 오프셋은 이 모듈 범위 밖이다. 픽셀 좌표는 시간 0 기준이므로 뷰포트 오프셋은 렌더러에서 더한다.
