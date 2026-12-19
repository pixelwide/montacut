# 타임라인 썸네일·파형 캐시 무효화·재생성 모듈 통합 안내

## 파일
- `src/modules/thumbnail-cache-regen.mjs` — DOM·Node API·플랫폼 의존 없는 순수 ESM 모듈
- `src/modules/thumbnail-cache-regen.test.mjs` — `node --test` 테스트 (24개 통과)
- `package.json` — `type: module`, `npm test` = `node --test`

본체 `src/modules/`에 두 파일을 그대로 복사해 사용한다. 현재 본체 `src/modules/`에는 동일 파일·동일 export 이름이 없음을 확인했다(`createCacheKey`, `planCacheRegen`, `detectCacheInvalidation`, `serializeRegenState` 등 미사용).

## 본체 연결 지점

1. **캐시 조회/생성 (썸네일·파형 렌더러)**
   - 원본 파일 메타데이터(`sourcePath`, `mtimeMs`, `sizeBytes`)와 표시 구간(`range: {startSec, endSec}`), 해상도 단계(`resolutionTier: 'low'|'medium'|'high'`)로 `createCacheKey(spec)` 생성.
   - 캐시 레코드는 `createCacheEntry(spec)` 형태로 저장(`key`, 스펙 필드, `status: 'ready'`).
   - 렌더 직전 `detectCacheInvalidation({ requests, cachedEntries })` 호출:
     - `hits` → 기존 캐시 사용
     - `stale` / `misses` → `regenRequests`(키 중복 제거됨)를 재생성 큐로
     - `orphaned` → 교체·삭제된 원본의 옛 캐시 정리 대상
   - 원본 파일 감시 이벤트에서는 `invalidateOnSourceChange({ entry, source })`로 `invalidated`, `reasons`, `nextKey` 확인.

2. **새로고침 아이콘 하나로 재생성 흐름**
   - 아이콘 클릭 시 `planCacheRegen({ requests, cachedEntries, viewport, playheadSec, concurrency, maxAttempts })` 호출 → 무효화 판정 + 중복 방지 + 화면 우선순위 큐를 한 번에 생성.
   - `applyRegenAction(state, { type: 'start' })`로 동시 상한 내 작업 시작 → 실제 생성기 완료/실패 시 `complete` / `fail` 액션.
   - 실패 작업은 `retry` 액션(`maxAttempts`까지), 취소는 `cancel` 액션. 취소된 키는 다시 enqueue하면 같은 키 슬롯을 재사용한다.
   - 스크롤·줌·재생 위치 변경 시 `setViewport` 액션으로 큐 우선순위만 갱신(작업 상태 유지).
   - UI 표시는 `getRegenQueueSnapshot(state)`의 `counts`, `queuedKeys`, `activeKeys`, `failed`를 사용.

3. **우선순위 규칙 (`prioritizeRegenTasks`)**
   - 1순위: 뷰포트 `[startSec, endSec]`와 겹치는 구간(경계만 닿는 구간은 제외)
   - 2순위: 보이는 구간은 `playheadSec`과의 거리, 화면 밖 구간은 뷰포트와의 거리
   - 3순위: 겹침 길이, 종류(`thumbnail` → `waveform`), 시작 시각, 키 순.
   - 동일 키는 `queued`/`running`/`succeeded`/`failed` 동안 중복 enqueue되지 않는다(`duplicateKeys`로 보고). `canceled`는 재큐잉, `failed`는 `retryFailed` 옵션 또는 `retry` 액션으로만 재시도.

4. **AI/API·레시피 소비자**
   - 단일 호출: `planCacheRegen(...)` → `{ ok, invalidation, state, addedKeys, queueOrder, snapshot, issues }`.
   - 단계 호출: `applyRegenAction(state, action)` (액션: `enqueue`, `start`, `complete`, `fail`, `retry`, `cancel`, `setViewport`).
   - 상태 저장/복원: `serializeRegenState(state)` / `deserializeRegenState(json)`. 버전 1, 키-스펙 일치, 중복 키·seq, 상태/시도 횟수, 실패 오류를 엄격히 검증한다.

## API 요약

- 키/레코드: `createCacheKey`, `parseCacheKey`, `createCacheEntry`
- 무효화: `checkCacheEntry`, `detectCacheInvalidation`, `invalidateOnSourceChange`
- 우선순위: `computeRangeVisibility`, `prioritizeRegenTasks`
- 큐 상태: `createRegenQueueState`, `enqueueRegenTasks`, `startReadyRegenTasks`, `completeRegenTask`, `failRegenTask`, `retryFailedRegenTasks`, `cancelRegenTask`, `cancelRegenTasks`, `setRegenViewport`, `getRegenQueueSnapshot`
- 레시피/직렬화: `applyRegenAction`, `planCacheRegen`, `serializeRegenState`, `deserializeRegenState`
- 상수: `CACHE_REGEN_VERSION`, `CACHE_KINDS`, `RESOLUTION_TIERS`, `TASK_STATES`, `INVALIDATION_REASONS`, `ISSUE_CODES`, `DEFAULT_QUEUE_OPTIONS`, `MAC_PATH_ADAPTER`, `DEFAULT_PATH_ADAPTER`

### 입력 형태
```js
const request = {
  kind: 'thumbnail',                 // 'thumbnail' | 'waveform'
  sourcePath: '/media/clips/a.mp4',
  mtimeMs: 1700000000000,
  sizeBytes: 4096,
  range: { startSec: 0, endSec: 5 },
  resolutionTier: 'medium',          // 'low' | 'medium' | 'high'
};
```

## 플랫폼 경계 (Mac 기준)
- 경로 정규화는 `createPathAdapter` 뒤에 모여 있다. 기본값 `MAC_PATH_ADAPTER`는 POSIX `/`, 대소문자 구분, Unicode NFC.
- macOS APFS 대소문자 무시 환경이 필요하면 `createPathAdapter({ id: 'mac-casefold', caseSensitive: false })`를 `adapter` 옵션으로 전달.
- Windows/Linux 경로 규칙은 같은 팩토리(`separator: '\\'`, `caseSensitive: false`)로 교체 가능하며, 현재는 Mac 기준만 검증한다.
- 파일 시스템 접근·디코더·단축키는 모듈 밖에 두고, 모듈은 순수 판정/상태 전이만 담당한다.

## 주의점
- 모든 전이 함수는 입력 state를 변경하지 않고 새 state를 반환한다.
- 잘못된 요청은 예외 대신 `issues`(`severity: 'error'`)에 누적되고, 유효하지 않은 키 컴포넌트는 `createCacheKey`에서 `TypeError`/`RangeError`를 던진다.
- `deserializeRegenState`는 알 수 없는 키·버전·중복 키를 거부한다. 저장·복원에는 항상 `serializeRegenState` 결과를 사용한다.
