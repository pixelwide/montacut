# 타임라인 자동 스크롤(플레이헤드 따라가기) UI 통합 메모

DOM·타이머 의존 없는 순수 모듈(`monta-timeline-scroll-follow-playhead-ui-prep.mjs`).
시간 단위 ms, `zoom`은 px/ms, `marginPx`는 가장자리 여백(px), `resumeAfterMs`는 수동 스크롤 후 자동 재개 지연(ms).
플랫폼 의존 코드 없음.

## 본체 연결 지점

- **상태 생성**: 타임라인 `duration`, 현재 뷰포트 `{start,end}`, 모드(`off|page|continuous`), `zoom`, `marginPx`, `resumeAfterMs`, `loop`으로 `createFollowState()`.
- **재생 틱**: 매 프레임 `tickFollow(state, {playhead, now})` 호출. 반환 `{state, viewport, scrolled, paused}` 중 `scrolled === true`일 때만 본체 스크롤에 `viewport`를 반영하고 상태를 교체한다.
- **모드**: `off`(안 따라감), `continuous`(가장자리 안전영역 유지 최소 스크롤), `page`(안전영역 이탈 시 페이지 점프, 플레이헤드를 왼쪽 여백 위치로). 안전영역은 `marginPx / zoom` ms.
- **수동 스크롤**: 사용자가 스크롤하면 `manualScroll(state, {viewport, at})`로 뷰포트와 시각을 기록. `tickFollow`는 `resumeAfterMs` 동안 `paused: true`로 멈추고 이후 자동 재개한다. 즉시 재개는 `resumeFollow(state)`.
- **루프**: `loop {start,end}`가 있으면 목표 뷰포트를 루프 시작~`end - viewportWidth`로 클램프한다.
- **설정 변경**: `setFollowMode`, `setZoom`, `setMarginPx`, `setLoop`. 모두 새 상태를 반환하며 실패 시 `TypeError`/`RangeError`.
- **AI/레시피**: `applyFollowAction(state, action)`으로 `setMode | setMargin | setZoom | setLoop | manualScroll | resume | tick` 액션을 순서대로 지시. `tick`은 `tickFollow` 결과 객체, 나머지는 새 상태를 반환한다.
- **저장/복원**: `serializeFollowState(state)` → JSON 문자열(version 1), `parseFollowState(json)` → 상태. 버전 불일치·잘못된 입력은 거부한다.

## API 요약

- 검증: `assertFinite`, `assertRange`, `assertPositive`, `FOLLOW_MODES`, `FOLLOW_STATE_VERSION`
- 상태/틱: `createFollowState`, `tickFollow`, `manualScroll`, `resumeFollow`
- 설정/레시피: `setFollowMode`, `setZoom`, `setMarginPx`, `setLoop`, `applyFollowAction`
- 직렬화: `serializeFollowState`, `parseFollowState`

## 주의점

- `viewport`는 `0 <= start <= end <= duration` (duration > 0이면 양수 폭)이어야 한다.
- `playhead`는 `[0, duration]`, `now >= manualPausedAt >= 0`이어야 한다.
- 부드러운 스크롤 보간·렌더링은 본체 책임이며 모듈은 목표 뷰포트만 계산한다.
