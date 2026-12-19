# 연동 메모 — media-pool-unused-indicator

## 파일
- `src/modules/media-pool-unused-indicator.mjs` — DOM·I/O·플랫폼 의존 없는 순수 ESM 모듈
- `src/modules/media-pool-unused-indicator.test.mjs` — `node --test` 테스트 17개 전원 통과
- `node-test.log` — `node --test` 실행 증거 로그

모든 함수는 입력을 변경하지 않으며, 반환값은 동결된 JSON 직렬화 가능 객체다.
UI와 AI/API가 같은 판정 함수를 공유한다.

## 판정 규칙
- 미디어 id별로 타임라인 클립 수(`clipCount`), 클립 id 집합(`clipIds`), 사용 트랙 집합(`trackIds`)을 집계한다.
- 상태는 `used`(사용 중) / `unused`(미사용) / `offline`(파일 없음) 3종이며 배지 상태(`badge`)는 `offline` 우선.
  - 오프라인 항목도 `used`/`unused` 불리언과 `clipCount`는 실제 사용 여부를 유지한다.
- `id`/`asset_id`/`media_id`, 클립의 `asset_id`/`media_id`/`track_id`/`clip_id` 별칭을 허용한다.
- 중복 미디어 id는 첫 항목을 유지하고 `duplicateMediaIds`·경고로 보고한다.
- 풀에 없는 미디어를 참조하는 클립은 `missingClipReferences`·`missingMediaIds`로 보고한다.
- 정리 안내는 `deletionPerformed: false`인 안내 전용이며 실제 삭제는 하지 않는다.
  선택 대상에 사용 중 항목이 섞이면 `selectableIds`에서 제외하고 `status: 'mixed'` + 경고(`warning.active`)로 구분한다.

## API
- 상수: `MEDIA_POOL_UNUSED_INDICATOR_VERSION`, `MEDIA_USAGE_STATES`, `MEDIA_USAGE_STATE_LIST`,
  `MEDIA_USAGE_BADGE_SPECS`(아이콘 키: `timeline` / `cleanup` / `offline`),
  `CLEANUP_STATUSES`, `CLEANUP_WARNING_CODES`, `MEDIA_POOL_WARNING_CODES`
- `normalizeMediaIdKey(value)` — 미디어 id 정규화
- `isMediaItemOffline(item)` — 오프라인 판정(`offline`, `exists:false`, `status:'offline'`, `online:false` 등)
- `buildMediaUsageBadge(entryOrState)` — 아이콘 중심 배지 표시 상태(`icon`, `label`, `tone`, `countLabel`, `trackLabel`, `ariaLabel`)
- `computeMediaPoolUsage(items, clips)` — 사용 집계 + 상태/배지 + 중복/누락/잘못된 입력 방어
- `planUnusedCleanup({ items, clips, selectedIds? })` — 미사용 정리 안내 상태
  - 반환: `status`(`ready`|`mixed`|`all-used`|`empty`), `selectableIds`, `excludedUsedIds`,
    `offlineSelectableIds`, `unknownSelectedIds`, `canSelectAllUnused`, `selectAllUnused`(아이콘 버튼),
    `cleanupAction`, `notice`, `warning`, `summary`, `warnings`
  - `selectedIds` 생략 시 풀 전체를 대상으로 판정하고, 배열이 아니면 경고 후 풀 전체로 폴백한다.
- `evaluateMediaPoolIndicator({ items, clips, selectedIds? })` — `{ usage, cleanup }` 한 번에 계산
- `runMediaPoolIndicatorRecipe(recipe)` — AI/API 레시피 실행
  - `recipe = { action: 'usage' | 'cleanup' | 'analyze', items, clips, selectedIds? }`
  - 별칭: `mediaItems`, `timelineClips`, `selectionIds`
  - 반환: `{ ok, action, error, result }` (잘못된 레시피/알 수 없는 action도 예외 없이 방어)

## 본체 연결 지점
1. **사용 집계 (EditorShell / MediaBin)**
   - `project.assets`(또는 `MediaManagerItem`)를 `items`로, `project.timeline.clips`를 `clips`로 넘겨
     `evaluateMediaPoolIndicator({ items, clips, selectedIds })`를 계산한다.
   - 오프라인 여부는 `/api/media/info`의 `offline`/`exists` 또는 `asset.status === 'offline'` 값을 항목에 그대로 두면
     `isMediaItemOffline`이 판정한다.
   - 결과 `usage.usageById[asset_id].badge`를 미디어 풀 각 항목 배지에 그대로 연결한다
     (`badge.icon` → 아이콘, `badge.label` → 접근성 라벨, `badge.tone` → 색상 토큰, `badge.countLabel`/`trackLabel` → 보조 표시).
2. **정리 안내 아이콘 버튼 (MediaBin)**
   - `cleanup.selectAllUnused`(`icon: 'check'`, `enabled`, `ids`)를 "미사용 전체 선택" 아이콘 버튼에 연결한다.
   - `cleanup.cleanupAction`(`icon: 'cleanup'`, `enabled`, `warning`)와 `cleanup.notice`를 정리 안내 버튼/토스트에 연결한다.
   - `cleanup.warning.active`이면 경고 톤으로 표시하고 `cleanup.excludedUsedIds`를 제외 사유로 보여준다.
   - `cleanup.deletionPerformed`는 항상 `false`이므로 실제 삭제 UI/명령은 호스트에서 별도로 호출한다.
3. **기존 모듈과 병행**
   - `scripts/media-pool-ui/media-pool-ui.mjs`의 `computeMediaUsage`/`findUnusedMediaCandidates`는 그대로 유지해도 된다.
   - 이 모듈은 3상태 구분·오프라인 우선 배지·혼합 선택 경고·아이콘 액션 상태를 추가로 제공한다.
   - `monta-media-manager`의 `src/lib/editor/mediaManager.ts`에서 필요 시 `computeMediaPoolUsage`를 재노출해
     미디어 관리기 목록/필터와 같은 판정을 공유할 수 있다.
4. **AI/API**
   - DOM 없이 `runMediaPoolIndicatorRecipe({ action: 'analyze', items, clips, selectedIds })`를 직접 호출한다.

## export 이름 충돌 확인
- 본체 후보 `monta-media-manager`의 `src/`, `scripts/`, `desktop/` 전체에서 이 모듈의 export 식별자와
  겹치는 기존 선언이 없음을 확인했다(`MEDIA_USAGE_STATES`, `computeMediaPoolUsage`, `planUnusedCleanup`,
  `buildMediaUsageBadge`, `evaluateMediaPoolIndicator`, `runMediaPoolIndicatorRecipe`, `normalizeMediaIdKey`,
  `isMediaItemOffline` 등).
- 관련 기존 미디어 풀 모듈(`scripts/media-pool-ui/media-pool-ui.mjs`, `monta-media-pool-ui-prep`,
  `monta-media-pool-unused-cleanup-ui-prep`)의 export와도 충돌하지 않는다.

## 플랫폼 경계
- 경로·인코더·단축키·OS 분기 없음. 맥 전용 부분 없음. 순수 JS이므로 macOS/Windows/Linux 어댑터에서 동일하게 동작한다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 17`, `pass 17`, `fail 0`
- 범위: 상태/배지 스펙, id 정규화, 오프라인 판정, 사용 집계(클립 수·트랙 집합), 오프라인 우선 배지,
  DTO 별칭, 중복 id, 없는 클립 참조, 잘못된 입력 방어, 불변성/직렬화, 정리 안내(ready/mixed/all-used/empty),
  알 수 없는 선택 id, 통합 평가, AI 레시피 실행.
