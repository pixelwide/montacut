# media-pool-ui 통합 가이드

`media-pool-ui.mjs`는 DOM/프레임워크에 의존하지 않는 순수 모듈입니다. UI 핸들러와 AI/API 호출이 같은 함수를 공유합니다. 반환되는 풀/아이템/선택 state는 모두 동결(frozen)되어 있으며 입력은 변경되지 않습니다.

## 데이터 계약

```js
// 정규화된 미디어 아이템
{
  id: 'asset-1',            // string | number
  name: 'Interview A.mov',  // 표시 이름
  path: 'media/interview.mov', // 정규화된 경로
  kind: 'video',            // 'video' | 'audio' | 'image'
  durationMs: 12500,        // 정수 ms | null
  width: 1920, height: 1080, // 양의 정수 | null
  hash: 'abcdef...',        // 소문자 해시 | null
}

// 선택 state (불변)
{ selectedIds: ['asset-1'], anchorId: 'asset-1' }
```

- `normalizeMediaItem(raw)`는 본체 `JsonMediaAsset` 별칭을 그대로 받습니다: `asset_id`, `rel_path`, `content_sha256`, `media_kind`, `durationSeconds`/`duration`(초), `resolution`("1920x1080" 또는 `{width,height}`).
- 본체의 `duration`은 rational time이므로 호출부에서 ms/초로 변환해 `durationMs` 또는 `durationSeconds`로 넘기세요.
- 정규화 아이템에는 `role`, `pool_status`, `status` 등 본체 전용 필드는 보존되지 않습니다. 필요하면 `asset_id` 키로 원본 `JsonMediaAsset`을 별도 보관하거나 UI 래퍼에서 합치세요.

## 연결 지점

1. **가져오기 (`src/components/editor/MediaBin.svelte` / import 커맨드)**
   - 파일 선택 결과를 `importMediaItems(pool, incoming, { policy })`로 전달합니다.
   - `policy`: `'skip'`(기본) | `'replace'` | `'keep-both'`.
   - 중복 판정은 정규화 경로 동일 또는 비어 있지 않은 해시 동일입니다.
   - `replace`는 기존 아이템의 `id`를 유지하므로 타임라인 클립 참조가 깨지지 않습니다.
   - `keep-both`는 id 충돌 시 `m1~2`, `m1~3` 형태의 새 id를 만들고 `remapped`에 기록합니다.
   - 잘못된 항목은 `rejected`(`{ index, raw, errors }`)로 돌려주므로 UI에서 사유 표시에 사용하세요.
2. **정렬·필터·검색**
   - `filterMediaItems(items, { kind, kinds, search, searchFields, usage }, { usageIndex | clips })`
   - `search`는 기본적으로 `name` 부분일치(대소문자 무시)입니다. 경로 검색이 필요하면 `searchFields: ['name', 'path']`.
   - `usage: 'used' | 'unused'`는 `usageIndex` 또는 `clips`가 필요합니다.
   - `sortMediaItems(items, { key, direction })` — `key`: `name|kind|duration|resolution|path|hash|id`, null 값은 항상 마지막.
   - `queryMediaItems(items, { filter, sort, usageIndex, clips })`로 필터+정렬을 한 번에 호출할 수 있습니다.
3. **선택 상태 (풀 그리드/리스트)**
   - `createMediaSelection()`으로 시작해 각 명령의 `result.state`로 교체합니다.
   - `selectMediaItem(state, visibleItems, id, modifiers)` — 단일/토글(`ctrl`/`meta`)/범위(`shift`)/추가(`additive`)/제거(`subtractive`).
   - **범위 선택은 전달한 `visibleItems` 순서를 따릅니다.** 필터·정렬된 현재 화면 목록을 그대로 넘기세요.
   - `pruneMediaSelection(state, items)`로 삭제/필터 변경 후 사라진 id를 정리합니다.
   - 결과는 `{ state, changes: { added, removed }, changed, selectionChanged }` 형태입니다.
4. **타임라인 사용 집계·미사용 후보**
   - `computeMediaUsage(clips)`는 `asset_id`/`clip_id`/`track_id`를 읽어 `{ [assetId]: { assetId, clipIds, clipCount, trackIds } }`를 만듭니다.
   - `findUnusedMediaCandidates(items, clipsOrUsage)`는 `{ candidates, unusedIds, usedIds, missingAssetIds }`를 반환합니다. **삭제는 수행하지 않습니다.**
   - `missingAssetIds`는 클립이 참조하지만 풀에 없는 asset id이므로 relink/경고 UI에 사용하세요.
5. **이름 변경**
   - `validateMediaName(name, { items, ignoreId })` — 빈 이름, 금지 문자(`\ / : * ? " < > |`, 제어문자), 길이(120), 풀 내 중복(대소문자 무시).
   - `renameMediaItem(items, id, newName)` — 단건 검증+적용+패치 반환.
   - `planBatchRename(items, changes)` — 배열 `[{id,name}]` 또는 맵 `{ [id]: name }`을 원자적으로 검증하고 `patches: [{ id, from, to }]`를 생성합니다. 이름 맞바꾸기(swap) 허용, 최종 이름 기준 중복 검사.
   - `planNumberedRename(items, ids, { prefix, suffix, start, step, padding, keepExtension })` — 선택 항목 일괄 번호 매기기 패치 생성.
   - `applyRenamePatches(items, patches)` — 이미 검증된 패치 적용.
   - 이 모듈의 이름 변경은 표시 이름(`name`)만 바꿉니다. 실제 파일명/`rel_path` 변경이나 디스크 작업은 호출부에서 수행하세요.

## AI/API 경로

DOM 이벤트 없이 동일 함수를 직접 호출합니다.

```js
import {
  importMediaItems, queryMediaItems, computeMediaUsage,
  findUnusedMediaCandidates, createMediaSelection, selectMediaItem,
  planBatchRename, applyRenamePatches,
} from './media-pool-ui.mjs';

let pool = [];
const imported = importMediaItems(pool, rawFiles, { policy: 'skip' });
pool = imported.pool;

const usage = computeMediaUsage(project.timeline.clips);
const visible = queryMediaItems(pool, {
  filter: { kind: 'video', search: 'beach', usage: 'unused' },
  sort: { key: 'name', direction: 'asc' },
  usageIndex: usage,
});

let selection = createMediaSelection();
selection = selectMediaItem(selection, visible, visible[0].id).state;
selection = selectMediaItem(selection, visible, visible[2].id, 'shift').state;

const unused = findUnusedMediaCandidates(pool, usage);
const plan = planBatchRename(pool, [{ id: visible[0].id, name: 'Beach 01' }]);
if (plan.ok) pool = applyRenamePatches(pool, plan.patches);
```

## API 요약

| 함수 | 용도 |
| --- | --- |
| `normalizeMediaItem / parseMediaItem / normalizeImportItems` | 항목 정규화·검증 |
| `normalizeMediaPath / resolutionLabel` | 경로 정규화 / 해상도 라벨 |
| `findDuplicateMatch / findDuplicateGroups` | 경로·해시 중복 판정 |
| `importMediaItems` | 중복 정책(skip/replace/keep-both) 적용 가져오기 |
| `sortMediaItems / compareMediaItems` | 결정적 정렬 |
| `filterMediaItems / queryMediaItems` | 종류·이름 검색·사용 여부 필터 |
| `computeMediaUsage / getMediaUsage / isMediaUsed` | 타임라인 참조 집계 |
| `findUnusedMediaCandidates` | 미사용 정리 후보 산출 |
| `createMediaSelection / selectMediaItem / toggleMediaItem / selectMediaRange` | 선택 전이(단일·토글·범위·추가·제거) |
| `clickEmptyMedia / selectAllMedia / clearMediaSelection` | 빈 영역/전체/해제 |
| `setMediaSelection / pruneMediaSelection / normalizeMediaSelection` | API 지정/정리/정규화 |
| `getSelectedMediaItems / getSelectedMediaIds / isMediaSelected / diffMediaSelection` | 선택 조회/비교 |
| `validateMediaName / renameMediaItem` | 이름 검증/단건 변경 |
| `planBatchRename / planNumberedRename / applyRenamePatches` | 일괄 이름 변경 패치 생성/적용 |

## 주의점

- `importMediaItems`의 `pool` 인자는 이미 정규화된 아이템 배열을 기대합니다(최초 가져오기는 `[]`에서 시작). `incoming`은 raw/정규화 모두 허용됩니다.
- `planBatchRename`은 원자적입니다. `ok === false`이면 `pool`은 입력 그대로이며 `patches`는 미리보기용입니다. 반드시 `ok` 확인 후 적용하세요.
- `planNumberedRename`은 기본적으로 확장자를 유지합니다(`keepExtension: true`). 표시 이름에 확장자가 없는 항목은 그대로 번호만 붙습니다.
- 정렬은 로케일 비의존(소문자 코드포인트 비교)이라 환경 간 결과가 동일합니다.
- `usage` 필터는 `usageIndex`/`clips` 없이 호출하면 예외를 던집니다.
- 모든 명령은 새 state를 반환하므로 `result.state`를 반드시 저장하세요. `selectionChanged === false`여도 anchor만 바뀔 수 있습니다(`changed === true`).
