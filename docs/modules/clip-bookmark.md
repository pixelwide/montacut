# clip-bookmark — 구돌이 클립 북마크

독립 모듈. 기존 파일을 수정하지 않으며, 병합 시 이 폴더만 추가하면 된다.
순수 ESM이며 DOM·프레임워크·파일시스템·네트워크에 의존하지 않는다.

## 파일

- `clip-bookmark.mjs` — 모듈 본체
- `clip-bookmark.test.mjs` — `node --test` 테스트
- `INTEGRATION.md` — 이 문서

## 본체 연결 지점

- **상태 보관**: 타임라인/프로젝트 상태에 `createBookmarkState()` 결과를 `clipBookmarks` 슬롯으로 보관하고, 모든 변경 함수가 반환한 새 state로 교체한다.
- **클립 아이콘 토글**: 클립 모서리 북마크 아이콘은 `isBookmarked(state, clipId)`로 표시하고, 클릭 시 `toggleBookmark(state, clip)`를 호출한다. 툴바/목록은 `getBookmarkUiModel(state)`의 `count`·`bookmarkedIds`·`bookmarks[].icon`·`ariaLabel`을 그대로 매핑한다.
- **색상·메모·라벨**: 북마크 편집 팝오버에서 `setBookmarkColor`·`setBookmarkNote`·`renameBookmark` 또는 `updateBookmark` 결과를 반영한다. 색상 프리셋은 `BOOKMARK_COLOR_PRESETS`를 사용한다.
- **탐색**: 다음/이전 북마크 이동 단축키는 `findNextBookmark(state, playheadMs)` / `findPreviousBookmark(state, playheadMs)`가 반환한 북마크의 `startMs`로 플레이헤드를 이동한다. 타임라인 순서는 `startMs` 기준으로 정렬된다.
- **저장/복원**: 프로젝트 저장은 `serializeBookmarks(state)`, 복원은 `deserializeBookmarks(jsonOrObject)`(schema version 1)를 사용한다. 손상된 입력은 빈 상태로 복구하고 중복 `clipId`는 첫 항목만 유지한다.
- **AI/API**: `executeBookmarkCommand(state, command)` / `runBookmarkRecipe(state, stepsOrRecipe)`로 UI와 동일한 순수 전이를 실행한다. 명령 타입은 `CLIP_BOOKMARK_COMMAND_TYPES`를 따른다.

## API 요약

- 상수: `SCHEMA_VERSION(1)`, `MAX_NOTE_LENGTH(200)`, `MAX_LABEL_LENGTH(120)`, `BOOKMARK_COLOR_PRESETS`, `BOOKMARK_COLORS`, `DEFAULT_BOOKMARK_COLOR('yellow')`
- 상태/조회: `createBookmarkState`, `listBookmarks`, `isBookmarked`, `getBookmark`, `getBookmarkUiModel`
- 변경: `addBookmark`, `removeBookmark`, `toggleBookmark`, `updateBookmark`, `renameBookmark`, `setBookmarkColor`, `setBookmarkNote`, `clearBookmarks`
- 탐색: `findNextBookmark`, `findPreviousBookmark`
- 저장/복원: `serializeBookmarks`, `deserializeBookmarks`
- AI/레시피: `executeBookmarkCommand`, `runBookmarkRecipe`

## 주의점

- 모든 변경 함수는 입력 state를 바꾸지 않고 새 state를 반환한다.
- `addBookmark`는 같은 `clipId`가 있으면 중복 추가 대신 옵션으로 준 필드만 갱신한다.
- 잘못된 색상은 기본값 `yellow`로 폴백하고, 메모는 trim 후 200자로 자른다.
- `startMs`가 유한한 북마크는 타임라인 순서로 정렬되며, 없는 북마크는 뒤쪽에 유지된다.
- 플랫폼 의존 코드 없음(플레인 JSON·숫자 ms). 아이콘 에셋·단축키 매핑은 호스트 어댑터 경계에 둔다.
