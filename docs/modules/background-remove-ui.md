# 몬타컷 배경 제거(인물/피사체 분리) UI 상태 모듈 통합 메모

작업 위치: `monta-background-remove-ui-prep` (독립 작업, 본체 `main` 수정·병합·push 없음)

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈. 실제 추론·마스크 생성·렌더·파일 쓰기는 하지 않고
대상 클립·구간 선택부터 분리 모드/가장자리 다듬기, 배경 대체, 미리보기, 처리 큐, 적용/되돌리기까지의 상태 전이만 다룬다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/background-remove-ui.mjs` | 배경 제거 UI 상태 모듈 + AI 레시피/MCP 순수 경계 |
| `tests/background-remove-ui.test.mjs` | `node --test` 단위 테스트 33개 |
| `tests/node-test.log` | `node --test` 전원 통과 실행 증거 |
| `src/modules/mask-edit-ui.mjs` | 기존 마스크 모듈 재사용 스냅샷(원본과 바이트 동일) |
| `src/modules/chroma-key-plan.mjs` | 기존 크로마키 계획 모듈 재사용 스냅샷(원본과 바이트 동일) |
| `package.json` | `type: module`, `npm test` = `node --test tests/*.test.mjs` |

## 기존 모듈 재사용 (중복 구현 없음)

- **마스크 모듈 `mask-edit-ui.mjs`**
  - `DEFAULT_FEATHER_MAX`(0.5): 배경 제거 페더 최대치를 마스크 페더와 동일 기준으로 공유한다.
  - `clamp01`: 미리보기 비교 위치, 배경 흐림 강도 정규화에 재사용한다.
  - `computeFeatherBoundary`: 페더 정규화 폭 → 프레임 최소 변 기준 px 폭/표시 여부 계산을 재사용한다.
    배경 제거 모듈은 자체 페더 px 계산식을 새로 만들지 않는다.
- **크로마키 모듈 `chroma-key-plan.mjs`**
  - `parseHexColor`: 단색 배경 `#RRGGBB` 파싱/대문자 정규화를 재사용한다.
  - `validateIntensity`: 스필 억제 0..1 강도 범위/유한값 검증을 재사용한다.
  - `clamp`: 수축/확장·페더·스필 파라미터 클램프에 재사용한다.
- **역할 경계**
  - `mask-edit-ui`: 마스크 도형/점/핸들 편집 전용. 이 모듈은 분리 결과 마스크 자체를 편집하지 않고
    페더 경계 표시 계산만 빌린다.
  - `chroma-key-plan`: 크로마키 키컬러/필터 계획 전용. 이 모듈은 단색 배경 hex 파싱과 0..1 강도 검증만 빌린다.
  - 두 스냅샷은 본체 누적 모듈 트리의 동일 경로 파일과 `cmp` 바이트 동일이다. 본체 반영 시 상대 import
    (`./mask-edit-ui.mjs`, `./chroma-key-plan.mjs`)가 그대로 동작한다.

## 데이터 계약

```js
// clip: 호스트 어댑터에서 프로젝트 클립을 변환해 전달
{
  id: 'c1',
  trackId: 'v1',
  start: 100,          // 타임라인 시작 프레임
  duration: 120,       // 클립 길이 프레임 (> 0)
  sourceId: 'asset-a', // assetId/asset_id 별칭 허용
  sourceIn: 10,        // 소스 인 프레임
  sourceOut: 130,      // 소스 아웃 프레임 (> sourceIn)
  locked: false,       // 선택: 클립 잠금
  trackLocked: false,  // 선택: 트랙 잠금
  backgroundRemove: null, // 적용 시 비파괴 효과 메타데이터로 채워짐
}

// state
{
  version: 1,
  kind: 'background-remove',
  project: { locked: false, readOnly: false },
  clips: [/* normalized clip */],
  selectedClipId: 'c1' | null,
  selectedRange: null | { start: 10, end: 50 }, // 선택 클립 기준 클립 로컬 프레임
  params: {
    mode: 'auto' | 'person' | 'subject',
    feather: 0.02,          // 0 .. DEFAULT_FEATHER_MAX(0.5)
    shrinkExpand: 0,        // -0.1(수축) .. 0.1(확장)
    spillSuppression: 0.5,  // 0 .. 1
  },
  background: {
    type: 'transparent' | 'solid' | 'image' | 'blur',
    color: '#000000',       // solid일 때 hex 정규화
    imagePath: null,        // image일 때 필수
    blurStrength: 0.5,      // 0 .. 1
  },
  preview: {
    enabled: true,
    mode: 'composite' | 'original' | 'split' | 'matte',
    showEdges: false,
    comparePosition: 0.5,   // 0 .. 1 (split 비교선)
  },
  queue: [/* normalized job */],
  queueSeq: 0,
  applied: null | { clipId, effect, appliedRevision, jobId },
  undo: null | { version, kind: 'background-remove-undo', entries: [{ id, clip }], jobId },
  revision: 0,
}
```

- 구간은 선택 클립 기준 `0 <= start < end <= clip.duration` 이며, `selectedRange === null` 이면 클립 전체 구간을 사용한다.
- 큐 작업은 등록 시점의 `clipId`/`range`/`params`/`background` 스냅샷을 보관한다.
- 모든 상태/효과/뷰는 동결(frozen)된 새 객체이며 입력을 변경하지 않는다. JSON 직렬화 가능.

## 상태 전이

```
createBackgroundRemoveState
  ├─ selectBackgroundRemoveClip(clipId|null) ──────▶ 클립 변경 시 selectedRange 초기화
  ├─ setBackgroundRemoveRange / clearRange ────────▶ 클립 로컬 구간 설정/해제
  ├─ setBackgroundRemoveParams(patch) ─────────────▶ 모드·페더·수축/확장·스필 검증/클램프
  ├─ setBackgroundRemoveBackground(patch) ─────────▶ 투명/단색/이미지/흐림 검증/정규화
  ├─ setBackgroundRemovePreview(patch) ────────────▶ 미리보기 모드·비교선·가장자리 표시
  ├─ enqueueBackgroundRemoveJob ───────────────────▶ status 'queued' (attempts 0)
  │    ├─ startBackgroundRemoveJob ────────────────▶ 'processing' (attempts + 1)
  │    │    ├─ completeBackgroundRemoveJob ────────▶ 'done' (result 저장)
  │    │    └─ failBackgroundRemoveJob ────────────▶ 'failed' (error 저장)
  │    ├─ retryBackgroundRemoveJob ────────────────▶ failed → 'queued' (retries + 1, error 해제)
  │    └─ cancelBackgroundRemoveJob ───────────────▶ queued/processing/failed → 'cancelled'
  ├─ applyBackgroundRemove ────────────────────────▶ 클립에 비파괴 effect 부착 + undo 스냅샷
  └─ undoBackgroundRemove ─────────────────────────▶ 최초 원본 스냅샷 복원, applied/undo 해제
```

- 큐는 FIFO이며 `getNextBackgroundRemoveJob`이 첫 `queued` 작업을 반환한다.
- 재시도는 `failed` 상태에서만 가능하고 `attempts < maxAttempts`(기본 3)일 때만 허용한다.
  한도 도달 시 `retry-limit-reached`.
- 완료된 작업은 `applyBackgroundRemove(state, { jobId })`로 적용할 수 있다. 이때 현재 state 파라미터가 아니라
  작업 등록 시점 스냅샷을 사용한다. `done`이 아닌 작업은 `job-not-done`.
- `applyBackgroundRemove`는 적용 대상 클립의 `sourceId`/`sourceIn`/`sourceOut`/`start`/`duration`/`trackId`를
  변경하지 않고 `clip.backgroundRemove`에 효과 메타데이터만 추가한다(원본 보존).
- 같은 클립에 재적용해도 `undo` 스냅샷은 최초 원본 클립을 유지하므로 되돌리기 한 번으로 배경 제거 이전 상태로 복귀한다.
- 미리보기 `dirty`는 현재 파라미터/배경/구간과 적용된 효과의 내용이 다르면 `true`, 같으면 `false`다.
  상태 문자열은 `idle`/`stale`/`queued`/`processing`/`applied` 중 하나로 파생된다.

### 차단/오류 코드

- 대상·권한: `no-target`, `clip-not-found`, `target-locked`, `project-locked`, `project-read-only`
- 입력 검증: `invalid-range`, `invalid-params`, `invalid-background`, `invalid-preview`,
  `invalid-job-request`, `invalid-apply`
- 큐: `job-not-found`, `job-not-queued`, `job-not-processing`, `job-not-failed`, `job-not-done`,
  `job-not-cancellable`, `retry-limit-reached`
- 적용/되돌리기: `nothing-to-undo`, `invalid-state`
- 명령/레시피: `invalid-command`, `unknown-command`, `invalid-recipe`
- 상태 전이 함수는 잘못된 입력에 `TypeError`/`RangeError`를 던지고, 명령 경계(`executeBackgroundRemoveCommand`)는
  차단 결과(`{ ok:false, status:'blocked', state, blocked:true, reason }`)로 변환해 원본 state를 유지한다.

## 공개 API 요약

- 상수: `BACKGROUND_REMOVE_VERSION`, `BACKGROUND_REMOVE_KIND`, `BACKGROUND_REMOVE_EFFECT_KIND`,
  `BACKGROUND_REMOVE_UNDO_KIND`, `BACKGROUND_REMOVE_PREVIEW_KIND`, `BACKGROUND_REMOVE_VIEW_KIND`,
  `BACKGROUND_REMOVE_SEPARATION_MODES`, `BACKGROUND_REMOVE_BACKGROUND_TYPES`,
  `BACKGROUND_REMOVE_PREVIEW_MODES`, `BACKGROUND_REMOVE_QUEUE_STATUSES`,
  `BACKGROUND_REMOVE_PARAM_RANGES`, `BACKGROUND_REMOVE_DEFAULT_PARAMS`,
  `BACKGROUND_REMOVE_DEFAULT_BACKGROUND`, `BACKGROUND_REMOVE_DEFAULT_PREVIEW`,
  `BACKGROUND_REMOVE_DEFAULT_MAX_ATTEMPTS`, `BACKGROUND_REMOVE_BLOCK_REASONS`
- 정규화/검증: `normalizeBackgroundRemoveClip`, `normalizeBackgroundRemoveRange`,
  `normalizeBackgroundRemoveParams`, `validateBackgroundRemoveParams`,
  `normalizeBackgroundRemoveBackground`, `validateBackgroundRemoveBackground`,
  `normalizeBackgroundRemovePreview`, `normalizeBackgroundRemoveQueueJob`,
  `normalizeBackgroundRemoveState`
- 생성/선택/설정: `createBackgroundRemoveState`, `selectBackgroundRemoveClip`,
  `setBackgroundRemoveRange`, `clearBackgroundRemoveRange`, `resolveBackgroundRemoveRange`,
  `setBackgroundRemoveParams`, `setBackgroundRemoveBackground`, `setBackgroundRemovePreview`
- 가장자리/효과/미리보기: `describeBackgroundRemoveEdgeRefinement`,
  `buildBackgroundRemoveEffect`, `buildBackgroundRemovePreview`
- 큐: `enqueueBackgroundRemoveJob`, `startBackgroundRemoveJob`, `completeBackgroundRemoveJob`,
  `failBackgroundRemoveJob`, `cancelBackgroundRemoveJob`, `retryBackgroundRemoveJob`,
  `getNextBackgroundRemoveJob`, `findBackgroundRemoveJob`
- 적용/되돌리기: `applyBackgroundRemove`, `undoBackgroundRemove`
- 아이콘 중심 뷰: `buildBackgroundRemoveView`
- 저장/복원: `serializeBackgroundRemoveState`, `deserializeBackgroundRemoveState`
  (손상 JSON·버전·kind·중복 job id·undo 형식 불일치 시 `null`)
- AI 레시피/MCP: `executeBackgroundRemoveCommand(state, command)`,
  `runBackgroundRemoveRecipe(state, recipeOrJson)`
  - command: `selectClip`, `setRange`, `clearRange`, `setParams`/`setParam`, `setBackground`,
    `setPreview`, `enqueue`, `startJob`, `completeJob`, `failJob`, `cancelJob`, `retryJob`,
    `nextJob`, `apply`, `undo`, `preview`, `view`, `serialize`, `deserialize`
  - `setBackground`는 `background: { type, color, imagePath, blurStrength }` 또는
    `backgroundType`/`color`/`imagePath`/`blurStrength` 필드를 받는다.
  - 결과: `{ ok, status:'ok'|'blocked', state, blocked, reason, result }`.
  - recipe: command 배열 / `{ steps }` / JSON 문자열. `step.optional === true`만 건너뛰고 첫 실패에서 중단.

## 아이콘 중심 뷰 (디자인 원칙)

`buildBackgroundRemoveView(state)`는 텍스트 목록 위주 화면 없이 아이콘·배지 중심으로 렌더할 수 있는 데이터를 반환한다.

- `modeTabs`: `person`=`user`, `subject`=`box`, `auto`=`sparkles`
- `edgeControls`: `feather`=`feather`, `shrinkExpand`=음수 `shrink`/양수 `expand`/0 `move-horizontal`,
  `spillSuppression`=`droplet`
- `backgroundOptions`: `transparent`=`checkerboard`, `solid`=`palette`, `image`=`image`, `blur`=`blur`
- `previewModes`: `composite`=`layers`, `original`=`eye`, `split`=`columns`, `matte`=`contrast`
- `queueRows[].icon`: `queued`=`clock`, `processing`=`loader`, `done`=`check`/`failed`=`alert`/`cancelled`=`ban`
- `iconActions`: `enqueue`=`plus`, `apply`=`wand`, `undo`=`undo`, `previewToggle`=`eye`/`eye-off`,
  `edgesToggle`=`scan`
- `summary`: 큐 상태별 개수, `canEnqueue`, `canApply`, `canUndo`, `dirty`, `statusIcon`, `nextJobId`

## 본체 연결 지점

1. **타임라인/클립 선택 (`TimelineDom.svelte`, `EditorShell.svelte`)**
   - 클립 선택 → `selectBackgroundRemoveClip(clipId)`, 구간 드래그/인·아웃 → `setBackgroundRemoveRange(range)`.
   - 선택 해제/구간 초기화는 `selectBackgroundRemoveClip(null)`/`clearBackgroundRemoveRange()`.
2. **배경 제거 패널/아이콘 툴바 (`InspectorPanel.svelte`, `EffectsPanel.svelte`)**
   - 분리 모드 탭 → `setBackgroundRemoveParams({ mode })`.
   - 페더·수축/확장·스필 슬라이더 → `setBackgroundRemoveParams({ feather | shrinkExpand | spillSuppression })`.
   - 배경 대체 옵션 → `setBackgroundRemoveBackground({ type, color, imagePath, blurStrength })`.
   - 표시는 `buildBackgroundRemoveView(state)`의 `modeTabs`/`edgeControls`/`backgroundOptions`/`iconActions` 사용.
3. **뷰어/미리보기 (`ViewerPanel.svelte`)**
   - `buildBackgroundRemovePreview(state, { frame })`의 `mode`/`showOriginal`/`showComposite`/`showMatte`/
     `split`/`overlay.edges`/`edge.featherBoundary`/`dirty`/`statusIcon`으로 미리보기 오버레이를 그린다.
   - 미리보기 모드·비교선·가장자리 표시는 `setBackgroundRemovePreview({ mode, comparePosition, showEdges, enabled })`.
4. **처리 큐/진행 상태 (렌더 큐·작업 패널)**
   - 등록 → `enqueueBackgroundRemoveJob()`, 워커 시작 → `startBackgroundRemoveJob(jobId)`,
     성공 → `completeBackgroundRemoveJob(jobId, result)`, 실패 → `failBackgroundRemoveJob(jobId, error)`.
   - 사용자 취소/재시도 → `cancelBackgroundRemoveJob(jobId)`/`retryBackgroundRemoveJob(jobId)`.
   - 큐 목록은 `buildBackgroundRemoveView(state).queueRows`의 상태 아이콘/`canRetry`/`canCancel`으로 표시한다.
5. **적용/되돌리기 (프로젝트 명령·히스토리 계층)**
   - 완료 작업 적용은 `applyBackgroundRemove(state, { jobId })`, 현재 설정 직접 적용은 `applyBackgroundRemove(state)`.
   - 결과 `effect`를 프로젝트 효과 데이터에 반영하고, 되돌리기는 `undoBackgroundRemove(state)`의 `restored`를 반영한다.
   - 원본 미디어/소스 구간은 건드리지 않는다(비파괴 메타데이터). 실제 추론·마스크 렌더·합성은 호스트/렌더 파이프라인 책임.
6. **AI/API·MCP**
   - UI와 같은 순수 함수를 호출한다. MCP 도구는 `serializeBackgroundRemoveState` JSON 문자열을 주고받고
     `executeBackgroundRemoveCommand`/`runBackgroundRemoveRecipe`로 상태 전이를 실행하면 된다.
   - 실제 추론은 하지 않으므로 모델/워커 어댑터는 `queue` 작업 스냅샷을 입력으로 받아 결과만 완료 처리한다.

## 플랫폼 경계 (맥 기준)

- OS 분기·경로 API·타이머·파일 시스템·인코더 의존 없음. 순수 ESM.
- 맥 전용 코드 없음. 경로 표시/파일 접근/단축키/GPU 워커는 호스트 어댑터로 위임한다.
- 개발 기준은 맥이며 Windows·Linux 빌드/테스트는 이번 범위에서 수행하지 않는다.

## export 이름 충돌 확인

- 본체 `montacut-publish`의 `src/`, `scripts/`, `engine/`, `desktop/src/`와 누적 모듈 트리
  `src/modules/` 전체(1,230개 파일)에서 추출한 기존 export 식별자 4,846개와 이 모듈의 공개 export 51개를 대조했다.
- 결과: **충돌 0건** (`our exports: 51, collisions: 0`).
- 재사용 스냅샷 2개(`mask-edit-ui.mjs`, `chroma-key-plan.mjs`)는 원본과 `cmp` 바이트 동일이며,
  기존 export는 import 별칭 없이 내부 사용만 하고 재-export하지 않는다.
- `INTEGRATION.md`/테스트/모듈에 개인 절대 경로 없음.

## 테스트 증거

- 실행: `node --test tests/*.test.mjs` (작업 루트; `npm test` 동일), `node --test` (자동 탐색)
- 결과: `tests 33`, `pass 33`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`, exit code 0
- 로그: `tests/node-test.log`
- 범위: 상수/기본값·마스크/크로마키 재사용 경계, 클립/구간 선택·검증, 파라미터 3종 범위 검증·클램프,
  페더 px/수축·확장 px 계산, 배경 4종 검증/정규화, 미리보기 4종·dirty·상태 아이콘, 큐 등록→시작→완료/실패→재시도→취소
  및 FIFO, 최대 시도 제한, 비파괴 적용·원본 보존·최초 원본 되돌리기, 잠금/권한/잘못된 입력 차단,
  직렬화 왕복·손상 입력 방어, 명령/레시피(JSON·optional·중단), 아이콘 중심 뷰, 입력 불변성·결정성.

## [GLM 사후 검수 대상]

- 경로: **OpenCode Go 경유 GLM `opencode-go/glm-5.3-flash`** (Z.AI GLM Coding Plan 경로 사용 금지).
- 검수 대상 파일:
  - `src/modules/background-remove-ui.mjs`
  - `tests/background-remove-ui.test.mjs`
  - `INTEGRATION.md`
- 중점 검수 항목:
  1. 클립 로컬 구간(`selectedRange`) 경계와 클립 전체 fallback 규칙
  2. 분리 모드(인물/피사체/자동)와 페더·수축/확장·스필 억제 범위 검증/클램프 일관성
  3. 배경 대체 4종(투명/단색/이미지/흐림) 검증 및 미리보기 `dirty`/모드 파생 정확성
  4. 큐 상태 전이(등록·시작·완료·실패·재시도·취소), FIFO, `maxAttempts` 제한과 차단 사유
  5. 적용 시 원본 클립 소스 필드 보존, 재적용 시 최초 원본 스냅샷 유지, 되돌리기 복원 정확성
  6. 직렬화 왕복과 손상 입력/중복 job id 방어
  7. AI 레시피/MCP 명령 경계의 차단 시 상태 불변성
  8. 기존 `mask-edit-ui`/`chroma-key-plan` 재사용 및 중복 구현 여부
- GLM 통과 전 본체 `main` 병합·push 금지.
