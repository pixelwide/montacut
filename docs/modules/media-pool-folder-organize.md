# 연동 메모 — media-pool-folder-organize

## 파일
- `src/modules/media-pool-folder-organize.mjs` — DOM·I/O·플랫폼 의존 없는 순수 ESM 모듈
- `src/modules/media-pool-folder-organize.test.mjs` — `node --test` 테스트 17개 전원 통과
- `node-test.log` — `node --test` 실행 증거 로그

모든 함수는 입력을 변경하지 않으며, 반환값은 동결된 JSON 직렬화 가능 객체다.
UI와 AI/API 레시피가 같은 판정 함수를 공유한다.

## 상태 모델
`{ version: 1, folders: [{ id, name, parentId, icon }], items: [{ id, folderId, used, clipCount }] }`
- `folderId === null`은 내장 `미분류` 버킷. 폴더 id는 고유 문자열, `parentId === null`이 최상위.
- 폴더 이름은 `FOLDER_NAME_MAX_LENGTH = 20`자 이하로 정규화(공백 정리 포함). 아이콘 중심 UI 전제.
- `used`는 `used`/`inUse`/`usage.used`/`clipCount > 0`/`usageCount > 0`에서 판정한다.
- 존재하지 않는 폴더를 가리키는 항목은 정규화 시 `미분류`로 복구한다.

## 판정 규칙
- **폴더 생성/이름 변경**: `createFolder`, `renameFolder`. 이름 길이·중복 id·없는 부모 검증.
- **폴더 삭제** (`deleteFolder(state, folderId, { includeChildren })`):
  - 기본 `includeChildren: false`: 직계 하위 폴더는 삭제 폴더의 부모로 재배치, 하위 폴더 항목은 유지.
  - `includeChildren: true`: 폴더+모든 하위 폴더 삭제, 삭제된 폴더들의 모든 항목은 `미분류`로 이동.
  - 삭제 폴더에 직접 속한 항목은 항상 `미분류`로 이동.
- **항목 이동** (`moveItemsToFolder(state, itemIds, folderId)`):
  - 다중 선택 id 배열 처리(중복 id 무시). 이미 대상 폴더인 항목은 `alreadyInFolderItemIds`로 제외,
    없는 항목은 `unknownItemIds`로 보고. `skipped`에 `ALREADY_IN_FOLDER` / `UNKNOWN_ITEM` 사유 기록.
  - `folderId: null`이면 미분류로 이동.
- **순환 이동 차단**: `canMoveFolder(state, folderId, newParentId)`가 `{ ok, code, changed }` 반환.
  자기 자신 또는 하위 폴더로 이동 시 `FOLDER_CYCLE`. `moveFolder`는 같은 판정 후 적용.
- **집계** (`computeFolderCounts`): 폴더별 직접 항목 수/사용 중 수/미사용 수 + `uncategorized` + `totals`.
- **빈 폴더 표시 규칙** (`buildFolderTree(state, { emptyFolderRule })`):
  - `show`(기본, 정리 화면): 빈 폴더도 `folder-empty` 아이콘과 `0개` 표시로 남아 드롭 대상 유지.
  - `hide`(폴더 선택 화면): 항목이 하나도 없는 하위 트리를 상향식으로 숨김.
  - `uncategorized`는 별도 노드(`inbox` 아이콘, `selectable: false`, `dropTarget: true`).
- **직렬화**: `serializeFolderState`(결정적 JSON 문자열) ↔ `deserializeFolderState`(라운드트립 검증).

## API
- 상수: `MEDIA_POOL_FOLDER_ORGANIZE_VERSION`, `ROOT_FOLDER_ID`, `UNCATEGORIZED_FOLDER_ID`,
  `FOLDER_NAME_MAX_LENGTH`, `FOLDER_ICONS`, `FOLDER_DISPLAY_SPECS`, `EMPTY_FOLDER_RULES`,
  `ERROR_CODES`, `MOVE_SKIP_REASONS`
- `normalizeFolderName`, `isItemUsed`, `normalizeFolderState`
- `createFolder`, `renameFolder`, `deleteFolder`
- `canMoveFolder`, `moveFolder`, `moveItemsToFolder`
- `computeFolderCounts`, `buildFolderTree`
- `serializeFolderState`, `deserializeFolderState`
- `runFolderOrganizeRecipe(recipe)` — AI/API 레시피 실행(예외 없이 `{ ok, action, state, result, error }` 반환)
  - action: `create-folder`, `rename-folder`, `delete-folder`, `move-folder`, `move-items`,
    `can-move-folder`, `summary`, `analyze`, `serialize`, `deserialize`
  - `state`는 정규화 객체 또는 직렬화 문자열 모두 허용. 별칭(`folderId`/`folder_id`, `itemIds`/`selectedItemIds` 등) 지원.

## 본체 연결 지점
1. **미디어 풀 폴더 트리 (MediaBin)**
   - `project.assets`를 `items`(`id`, `folderId`, `used`/`clipCount`)로 매핑하고 폴더 목록을 `folders`로 구성해
     `buildFolderTree(state, { emptyFolderRule })` 결과를 사이드바 트리에 바인딩한다.
   - 각 노드의 `display.icon` → 아이콘, `display.name` → 짧은 이름, `display.countLabel`/`usedLabel` → 배지·보조 표시,
     `display.ariaLabel` → 접근성 라벨에 그대로 연결한다.
2. **폴더 생성·이름 변경·삭제 (컨텍스트 메뉴/아이콘 버튼)**
   - 생성/이름 변경은 `createFolder`/`renameFolder` 결과 `state`를 저장.
   - 삭제 확인 시트에서 "하위 폴더 포함" 토글을 `includeChildren`으로 전달하고,
     결과의 `movedItemIds`/`reparentedChildFolderIds`로 토스트·실행 취소 스냅샷을 만든다.
3. **다중 선택 이동 (드래그·드롭 / 이동 메뉴)**
   - 선택된 항목 id 배열을 `moveItemsToFolder(state, selectedIds, targetFolderId)`에 전달.
   - `alreadyInFolderItemIds`는 이동 완료 토스트에서 제외하고, `unknownItemIds`는 경고로 표시.
   - 폴더를 폴더 위로 드래그할 때는 `canMoveFolder`로 사전 판정해 `FOLDER_CYCLE`이면 드롭 표시를 막는다.
4. **AI/API·레시피**
   - 외부 요청은 `runFolderOrganizeRecipe({ action, state, ...params })`로 통일.
   - 실패 시 `error.code`(`ERROR_CODES`)로 분기해 UI 문구를 매핑한다.
   - 저장/복원은 `serializeFolderState`/`deserializeFolderState`를 사용하고, 버전 불일치는 `UNSUPPORTED_VERSION`.
