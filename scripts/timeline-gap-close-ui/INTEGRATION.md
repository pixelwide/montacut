# timeline-gap-close-ui 통합 노트

DOM 의존 없는 순수 모듈(`timeline-gap-close-ui.mjs`)입니다. 타임라인 데이터는
`{ tracks: [{ id, locked?, clips: [{ id, start, duration }] }] }` 형태이며, 시간 단위는
호스트 타임라인 단위를 그대로 사용합니다(내부 변환 없음).

## 연결 지점

- 갭 목록 UI: `createGapCloseState(timeline, options)`로 상태를 만들고 `state.gaps`를
  렌더링합니다. 각 갭은 `{ id, trackId, start, end, length, afterClipId, beforeClipId }`이며
  `start` 오름차순 → 트랙 순서로 정렬됩니다.
- 갭 선택: `selectGap(state, gapId)` (또는 `selectGap(state, null)`로 해제). 없는 id는
  `GAP_NOT_FOUND` 예외를 던집니다.
- 닫기 버튼: `closeGap(state, { gapId?, syncOtherTracks? })` → `{ state, plan }`.
  `plan.ok === false`이면 `plan.code`/`plan.reasons`로 거부 사유를 표시하고 상태는 그대로 둡니다.
- 되돌리기: `undoLastClose(state)` → `{ state, undone }`. `state.history`에 역연산
  (`inverse`)이 쌓입니다.
- AI/레시피: `runGapCommand(state, command)`로 `detect`/`select`/`planClose`/`close`/`undo`
  명령을 직렬 실행합니다. 저장·복원은 `serializeState`/`deserializeState`.

## 동작 규칙과 주의점

- 갭은 트랙별로 앞 클립 끝(또는 0)과 다음 클립 시작 사이의 빈 구간만 탐지합니다.
  **마지막 클립 뒤의 꼬리 빈 공간은 갭으로 보지 않습니다.**
- 잠긴 트랙은 탐지에서 제외되며, 동기화 이동에서도 움직이지 않습니다.
- `syncOtherTracks`(기본 `true`)는 대상 갭의 `end` 이상에서 시작하는 다른 잠금 해제 트랙
  클립도 같은 양만큼 왼쪽으로 이동합니다. 이동 후 같은 트랙에서 겹침이 생기면
  `code: 'OVERLAP'`과 `{ trackId, clipId, conflictClipId, overlap }` 사유로 거부합니다.
- `minGapLength`(기본 0)는 `length >= minGapLength`인 갭만 포함하며, 0 이하 길이와
  겹친 클립은 갭으로 만들지 않습니다. 음수 시작은 0으로, 0 이하 길이 클립은 제외합니다.
- 갭 닫기 후 `gaps`는 재계산되고 `selectedGapId`는 초기화됩니다. 클립 id는 유지되므로
  호스트의 선택/편집 상태 매핑에 그대로 쓸 수 있습니다.
- 거부 코드: `NO_GAP_SELECTED`, `GAP_NOT_FOUND`, `TRACK_NOT_FOUND`, `GAP_LOCKED`,
  `INVALID_GAP`, `NEGATIVE_TIME`, `OVERLAP`, `INVALID_STATE`, `UNKNOWN_COMMAND`.
- 클립 트림·리플 편집·범위 추출은 이 모듈 범위 밖이며, 클립 `start`만 이동합니다.
