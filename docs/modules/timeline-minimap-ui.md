# Timeline Minimap UI 통합 메모

DOM/프레임워크 의존 없는 순수 모듈(`timeline-minimap-ui.mjs`). 시간 단위는 ms, 좌표 단위는 미니맵 픽셀(`width`)이다.

## 본체 연결 지점

- **맵 생성**: 타임라인 전체 길이 `duration`, 미니맵 렌더 폭 `width`, 최소 뷰포트 폭 `minViewportMs`로 `createMinimapMap()`을 만든다. 타임라인 길이/리사이즈 시 재생성한다.
- **뷰포트 동기화**: 본체의 줌/스크롤 상태(시작·끝 ms)를 `clampViewport()`에 넣고, 미니맵 박스는 `viewportToBox()`로 그린다.
- **클릭**: 미니맵 `x` → `clickToViewport(x, 현재span, map)`으로 중앙 정렬된 새 뷰포트를 얻어 본체 스크롤에 반영한다. 시간 값만 필요하면 `xToTime()`.
- **드래그**: 포인터 이동량 `deltaX`(px) → `dragViewport(viewport, deltaX, map)`. span 유지·경계 클램프는 함수가 보장한다.
- **재생헤드**: 재생 틱마다 `shouldFollowPlayhead()`가 true면 `followPlayhead()` 결과로 뷰포트를 옮긴다. 재생헤드 표시는 `timeToX()`.
- **클립 밀도 막대**: `summarizeClips(clips, map)`에 `{track, start, end}` 배열을 넘겨 트랙별 겹침 병합 구간(`{track, start, end, count, x, width}`)을 받아 막대로 렌더한다.
- **저장/복원**: `{map, viewport, playhead}` 상태를 `serializeMinimapState()`/`parseMinimapState()`로 JSON 왕복한다. 파싱 시 범위 보정 및 음수·NaN 거부.
- **AI/레시피**: `applyMinimapAction(state, {type:'drag'|'click'|'seek'|'follow', ...})`로 DOM 없이 상태 전이를 지시할 수 있다.

## API 요약

- 검증: `assertNonNegative`, `assertPositive`, `createMinimapMap`
- 좌표: `timeToX`, `xToTime`, `viewportToBox`, `boxToViewport`
- 뷰포트: `clampViewport`, `dragViewport`, `centerViewportAt`, `clickToViewport`, `shouldFollowPlayhead`, `followPlayhead`
- 요약/상태: `summarizeClips`, `applyMinimapAction`, `serializeMinimapState`, `parseMinimapState`

## 주의점

- 모든 입력은 음수·NaN·Infinity를 거부한다(드래그 `deltaX`만 음수 허용). `duration === 0`은 0 좌표/0 뷰포트로 안전 처리된다.
- `width`는 0보다 커야 하며, 뷰포트가 전체 길이보다 크면 `{0, duration}`으로 클램프된다.
- `minViewportMs`는 `duration`을 넘지 않는 범위에서 적용된다. `boxToViewport`도 최소 폭을 보장하므로 클릭 전용으로는 `clickToViewport`를 쓸 것.
- `followPlayhead`는 재생헤드를 뷰포트 가장자리에 붙이고 span을 유지한다. 부드러운 스크롤이 필요하면 본체에서 보간한다.
- `summarizeClips`는 트랙 첫 등장 순서를 유지하며, 인접(맞닿은) 구간도 병합한다. 길이 0 클립은 `width: 0` 막대로 남는다.
- 상태 JSON에는 함수/렌더 정보가 없으므로 프로젝트 파일에는 순수 데이터만 저장하고, 렌더 시 본체에서 다시 매핑한다.
