# 통합 지점 (track-lock-mute-solo-bulk-ui)

DOM/프레임워크 의존 없는 순수 모듈. 상태는 `{ version, tracks: [{ id, kind, locked, muted, solo, ... }] }`.

## 본체 연결 지점

- **트랙 상태 저장소**: 기존 트랙 목록을 `createState(tracks)`로 감싸 단일 상태로 보관. `kind`는 기본 `'audio'`이며 비오디오(`video` 등)는 솔로/음소거 제외 대상에서 빠짐.
- **트랙 헤더/툴바 일괄 버튼**: 선택 id 배열로 `setLocked/setMuted/setSolo(ids, bool)` 또는 `toggleLocked/toggleMuted/toggleSolo(ids)` 호출. 반환된 `{ state, undo }`에서 `state`를 저장소에 반영하고 `undo`를 히스토리 스택에 push.
- **버튼 표시 상태**: `mixedDisplay(state, ids)`의 `'all' | 'none' | 'mixed' | 'empty'`로 체크/인디터미네이트 표시.
- **재생/렌더러**: `playbackState(state)`의 `audibleIds`/`excludedIds`(사유: `not-solo`, `muted`)를 사용. 솔로 해제 시 별도 복원 없이 상태 재계산만으로 원복됨.
- **편집 가드**: 트랙 이름·색상 등 편집 액션 진입 시 `canEditTrack(state, id)`로 거부(토스트/비활성화), 필요 시 `assertEditable`로 예외 처리.
- **실행 취소/되돌리기**: `applyUndo(state, undo)`로 해당 필드의 트랙별 이전 값만 복원. 다중 명령은 `applyCommands(state, commands)`의 `undos`를 역순 적용.
- **AI/레시피 연동**: `applyCommand(state, { action, ids })`, action 목록은 `COMMAND_NAMES`(lock/unlock/mute/unmute/solo/unsolo/toggleLock/toggleMute/toggleSolo).
- **저장/불러오기**: `serialize(state)` → `deserialize(text)`. 버전 불일치/중복 id/알 수 없는 id는 예외.

## 주의점

- 모든 변경 함수는 입력 상태를 변형하지 않음(불변). 반드시 반환된 `state`를 사용.
- `toggle*`는 "대상이 전부 켜짐이면 전체 끄기, 아니면(혼합 포함) 전체 켜기" 규칙.
- `undo`는 대상 트랙별 이전 값을 담으므로 다른 필드 변경과 섞지 말고 필드 단위로 스택 관리.
- 직렬화 포맷은 `STATE_VERSION` 기준이며 확장 필드는 보존되지만 필드 순서는 정규화됨.
- 테스트: `node --test` (9개 통과).
