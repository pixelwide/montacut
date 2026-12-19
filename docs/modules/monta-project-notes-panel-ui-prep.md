# Integration

## 연결 지점
- 프로젝트 메모 패널 UI(목록·검색·해결 토글): `filterNotes` / `sortNotes` 결과를 렌더링만 한다. DOM 의존 없음.
- 패널 편집 액션(추가·수정·삭제·해결): `applyOperation(notes, op)` 하나로 통일.
- 프로젝트 저장/불러오기: `serializeNotes` / `deserializeNotes` (version 1 JSON, 왕복 보장).
- AI API·레시피: `OPERATIONS` 목록과 `applyOperation` 스키마(`{op:'add'|'update'|'delete'|'resolve'|'filter'|'serialize'|'deserialize', ...}`)을 그대로 노출.

## API 요약
- `parseTimecode(input) -> ms`, `formatTimecode(ms) -> "HH:MM:SS.mmm"` (입력: 문자열 `MM:SS`/`HH:MM:SS(.mmm)` 또는 ms 정수)
- `createNote({id,text,start,end,resolved?,createdAt?}) -> Note` (end > start 필수, 위반 시 throw)
- `updateNote(note, patch)` — patch 키: `text`, `start`, `end`, `resolved`
- `deleteNote(notes, id)`
- `filterNotes(notes, {status:'all'|'resolved'|'unresolved', query})`
- `sortNotes(notes)` — start, end, createdAt, id 오름차순
- `serializeNotes(notes) / deserializeNotes(json)` — 잘못된 JSON·버전·중복 id·구간 오류 거부
- `applyOperation(notes, op) -> {notes, result}` — 순수 함수, 입력 배열 불변

## 경계
- 시간 표시 포맷은 `formatTimecode` 한 곳에만 둔다. 타임라인 fps/프레임 단위 변환은 이후 이 모듈 밖 어댑터에서 ms로 변환해 전달한다.
- 오류는 `TypeError`(타입) / `RangeError`(값)로 구분해 UI가 메시지만 표시하면 된다.
