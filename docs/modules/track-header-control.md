# 통합 지점 (monta-track-header-control)

## 모듈
- `track-header-control.mjs` — DOM 의존 없는 순수 함수 모음. 상태는 `{ tracks: Track[] }` JSON 직렬화 가능.
- `track-header-control.test.mjs` — `node --test track-header-control.test.mjs`.

## 본체 연결 지점
1. **트랙 상태 소스**: 타임라인 스토어의 트랙 배열을 `createState(tracks)`로 감싸거나 동일 shape(`id, kind, locked, muted, hidden, solo, height, collapsed, expandedHeight`)을 유지.
2. **헤더 버튼 핸들러**: `toggleLocked / toggleMuted / toggleHidden / toggleSolo` → 반환된 `state`로 스토어 교체, `ok=false`면 무시.
3. **재생/믹서 판정**: `resolveEffectiveMute(state)` 또는 `isEffectivelyMuted(state, id)` 사용. 솔로는 같은 `kind`(audio/video)끼리만 상호 음소거.
4. **편집 명령 가드**: 클립 move/delete/trim 실행 전 `checkEditCommand(state, trackId, command)` 호출. `allowed=false`면 `reason` 코드(`track-locked`, `track-not-found`, `unsupported-command`)를 토스트/로그에 매핑.
5. **높이/접기**: `setTrackHeight`, `toggleCollapsed`, `setCollapsed`, `totalTrackHeight(state, { visibleOnly })`. 클램프 상수 `MIN_TRACK_HEIGHT=48`, `MAX_TRACK_HEIGHT=240`.
6. **순서 변경**: `moveTrack(state, trackId, delta)`의 `changed`(`{id, from, to}[]`)로 스크롤/애니메이션 대상 식별. `reason`이 `boundary`/`invalid-delta`/`track-not-found`면 no-op.
7. **AI/API 툴**: 동일 함수에 JSON state를 넘기고 반환 `state`를 그대로 저장. DOM 접근 없음.

## 주의점
- 모든 함수는 불변: 원본 state를 수정하지 않으므로 반환된 `state`를 반드시 반영해야 함.
- 알 수 없는 flag/command/id, NaN 높이·delta는 상태를 바꾸지 않고 `reason` 코드를 반환.
- `hidden`은 음소거와 별개이며, `totalTrackHeight` 기본값은 숨김 트랙도 포함(`visibleOnly: true`로 제외).
- 접기 상태에서 펼치면 `expandedHeight`(마지막 확장 높이)로 복원, 값은 항상 클램프됨.
