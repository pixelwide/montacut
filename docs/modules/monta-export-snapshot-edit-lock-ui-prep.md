# export-snapshot-edit-lock 통합 노트

DOM·fs·타이머·플랫폼 API 의존 없는 순수 ESM 모듈(`src/modules/export-snapshot-edit-lock/`).
내보내기(MP4 등) 시작 시점의 프로젝트 스냅샷을 고정하고, 렌더 중에도 타임라인 편집을 계속할 수 있게 하며,
편집 변경이 렌더 결과에 섞이지 않음을 `'출력은 시작 시점 기준'` 안내로 표시하는 상태 모델이다.
실제 인코딩·파일 쓰기·삭제·타임라인 편집 커밋은 하지 않는다(호스트/본체 몫).

- 테스트: `tests/export-snapshot-edit-lock.test.mjs` (`node --test`)
- 실행 증거: `support/node-test-output.txt` (49 tests, 49 pass, 0 fail)
- 본체 `main` 수정·병합·push 없음. 모듈·테스트·문서만 산출.

## 1. 파일 구성

| 파일 | 역할 |
| --- | --- |
| `constants.mjs` | 상태/포맷/안내 코드·문구/차이 카테고리/휘발성 키/오류 코드/버전 상수 |
| `errors.mjs` | `ExportSnapshotError`, `isExportSnapshotError`, `failExportSnapshot` |
| `platform.mjs` | 맥 기준 플랫폼 경계(경로·인코더·단축키 교체 어댑터, 맥 전용 목록) |
| `project-shape.mjs` | 프로젝트에서 클립/트랙/자막/미디어/잠금/시퀀스/마커 추출(내부 헬퍼) |
| `snapshot.mjs` | 스냅샷 캡처(버전·시작 시각·딥클론·지문·통계), 시각 정규화, 검증 |
| `diff.mjs` | 현재 프로젝트와 스냅샷의 차이 요약(결정적, 입력 불변) |
| `state.mjs` | 순수 상태 전이(`start`/`edit`/`complete`/`cancel`/`dismiss`), UI 모델, 직렬화 |
| `recipe.mjs` | AI API·레시피(`describe`/`applyCommand`/`applyRecipe`/`runRecipe`) |
| `index.mjs` | 배럴 export (공개 이름 53개, 전부 `ExportSnapshot`/`EXPORT_SNAPSHOT_` 접두사) |

## 2. 본체 연결 지점

기준 본체: `~/montacut-publish` (읽기만 함). 아래는 연결 시 수정할 위치와 호출 API다.

| 본체 영역 | 파일 | 호출 API / 연결 방법 |
| --- | --- | --- |
| 출력 시작(스냅샷 고정) | `src/components/editor/ExportModal.svelte` `runLocalRender()` | `triggerLocalRender(...)` 직전에 `startExportSnapshot(exportState, { project: boot.project, exportId, now, format: exportFormat, outputPath: outDir, options: { preset, compareMode, ... } })`. 반환 `state.snapshot.project`(딥클론)를 렌더 요청에 실어 보낸다. |
| 렌더 요청 타입 | `src/lib/editor/types.ts` `LocalRenderRequest` | `project_snapshot?: JsonProject`(또는 `snapshot_id`+`snapshot_project`) 필드 추가. `triggerLocalRender`(`src/lib/editor/api.ts`)는 그대로 `POST /api/render/local`. |
| 서버 렌더 입력 고정 | `desktop/src/server.rs` `api_render_local` | 현재 `state.host.lock().session.project().clone()`을 요청 시점에 복사한다. `req.project_snapshot`이 있으면 그 스냅샷을 렌더 입력으로 사용하도록 분기하면, 요청 이후의 세션 편집이 렌더 결과에 섞이지 않는다. (또는 요청 접수 시점에 서버가 스냅샷을 고정 보관) |
| 렌더 중 편집 감지 | `src/components/editor/EditorShell.svelte` (`commitManualCommand`/`commitKeyboardIntent`/`commitPointerIntent` 성공 후, `boot.project` 갱신 지점) | 편집 성공 후 `noteExportSnapshotEdit(exportState, { project: boot.project, now, description })` 호출. 반환 `state.diff`/`state.editDuringRender`로 안내 상태 갱신. 스냅샷은 절대 덮어쓰지 않는다. |
| 편집 계속 허용 UI | `ExportModal.svelte` `running` / 닫기 버튼 | 현재 모달이 `running` 중 `닫기` 비활성 + 배경 오버레이로 타임라인을 가린다. 렌더 중 편집을 계속하려면 (a) 모달을 최소화/비모달 진행 배너로 전환하거나 (b) 닫아도 렌더가 백그라운드에서 계속되게 하고, 진행 상태는 `getExportSnapshotUi(state, { now })`로 표시한다. `editAllowed: true`, `snapshotLocked: true`가 UI 계약이다. |
| 안내 배너/뱃지 | `ExportModal.svelte` (또는 `EditorShell.svelte` 상태 배너) | `ui.notice.active === true`이면 `ui.notice.title`(`'출력은 시작 시점 기준'`), `ui.notice.message`, `ui.notice.detail`(차이 요약)을 표시. `ui.diffSummary`, `ui.snapshot.stats`, `ui.elapsedMs`를 함께 표시. |
| 취소 | `ExportModal.svelte` 취소 버튼(추가 필요) | `cancelExportSnapshot(state, { now, reason })` → `snapshot: null`, `snapshotDiscarded: true`. 서버 렌더 취소/정리(`monta-render-cancel-cleanup-ui-prep` 모듈)와 별개로, 이 모듈은 스냅샷 폐기 상태만 기록한다. |
| 완료/차이 요약 | `ExportModal.svelte` `onRendered(res)` / `result` 표시 | `completeExportSnapshot(state, { currentProject: boot.project, now, ok: res.ok, outputPath: res.run_a_mp4 })`. 반환 `state.result.diff`(=`ui.diff`)의 `summaryText`/`summaryLines`/`changes`를 완료 화면에 표시. `ui.notice.code === 'EXPORT_SNAPSHOT_DIFF_SUMMARY'`이면 완료 후 프로젝트가 스냅샷과 다름을 안내. |
| 저장/재개 | `EditorShell.svelte` `handleSave()` / `saveProjectSnapshot()` | `serializeExportSnapshotState(state)` 결과를 프로젝트/세션 저장 페이로드에 선택 필드로 저장하고, 재개 시 `deserializeExportSnapshotState(json)`로 복원. 저장 시점의 현재 프로젝트는 스냅샷과 별개로 저장된다. |
| AI API·레시피 | 기존 `/api/*` 및 AI 호출 경로 | `describeExportSnapshotOperations()`로 op 스키마를 노출하고, `applyExportSnapshotCommand(state, cmd)`/`applyExportSnapshotRecipe(state, cmds)`/`runExportSnapshotRecipe({ action, ... })`로 같은 전이·조회를 실행. `runExportSnapshotRecipe({ action: 'query', state, now, currentProject })`는 `getExportSnapshotUi(state, { now, currentProject })`와 완전히 같은 뷰를 반환한다. |

### 최소 연결 예시 (macOS)

```js
import {
  createExportSnapshotState,
  startExportSnapshot,
  noteExportSnapshotEdit,
  completeExportSnapshot,
  cancelExportSnapshot,
  getExportSnapshotUi,
  serializeExportSnapshotState,
  deserializeExportSnapshotState,
} from './src/modules/export-snapshot-edit-lock/index.mjs';

// 1) 출력 시작: 시작 시점 스냅샷 고정
let state = startExportSnapshot(createExportSnapshotState(), {
  project: boot.project,
  exportId: `sunday-${Date.now()}`,
  now: Date.now(),
  format: 'mp4',
  outputPath: '/Users/me/Movies/monta-demo/renders/sunday.mp4',
});

// 2) 렌더 요청에는 state.snapshot.project(또는 fingerprint/snapshotId)를 실어 보낸다.
const renderReq = { ...renderReqBase, project_snapshot: state.snapshot.project };
const renderPromise = triggerLocalRender(renderReq);

// 3) 렌더 중 타임라인 편집이 계속 가능. 편집 커밋마다 스냅샷 대비 차이만 갱신.
state = noteExportSnapshotEdit(state, {
  project: boot.project,
  now: Date.now(),
  description: '클립 이동 · 사운드 위치 정렬',
});
const ui = getExportSnapshotUi(state, { now: Date.now() });
// ui.notice.active === true, ui.notice.title === '출력은 시작 시점 기준'

// 4) 완료: 현재 프로젝트와 스냅샷 차이 요약
const res = await renderPromise;
state = completeExportSnapshot(state, {
  currentProject: boot.project,
  now: Date.now(),
  ok: res.ok,
  outputPath: res.run_a_mp4,
});
// state.result.diff.summaryText / state.result.diff.changes → 완료 화면 차이 요약

// 5) 취소 시: 스냅샷 폐기
// state = cancelExportSnapshot(state, { now: Date.now(), reason: '사용자 취소' });

// 6) 저장/재개
const saved = serializeExportSnapshotState(state);
const restored = deserializeExportSnapshotState(saved);
```

## 3. 상태 모델

### 상태 (`status`)

| 상태 | 의미 | 스냅샷 |
| --- | --- | --- |
| `idle` | 진행 중 내보내기 없음 | `null` |
| `rendering` | 스냅샷 고정 후 렌더 중. 타임라인 편집 계속 가능 | 유지(불변) |
| `completed` | 렌더 완료. 현재 프로젝트와 스냅샷 차이 요약 보관 | 유지(차이 조회용) |
| `cancelled` | 렌더 취소. 스냅샷 폐기 | `null`, `snapshotDiscarded: true` |

전이: `start`(idle/completed/cancelled → rendering), `edit`(rendering → rendering),
`complete`(rendering → completed), `cancel`(rendering → cancelled), `dismiss`(idle/completed/cancelled → idle).
`rendering` 중 중복 `start`, `idle`에서 `cancel`/`complete` 등은 `INVALID_TRANSITION`.

### 스냅샷 레코드 (`state.snapshot`)

```js
{
  snapshotVersion: 1,              // 스냅샷 스키마 버전
  snapshotId, exportId,            // 예: snap-exp-1
  startedAt, startedAtMs,          // ISO 문자열 + epoch ms (시작 시각 기록)
  projectId, projectRevision,      // 프로젝트 메타
  fingerprint,                     // 'fnv1a64:...' (휘발성 키 제외 내용 지문)
  stats: { clips, tracks, subtitles, assets, locks, markers, markerGroups, durationFrames, revision },
  project,                         // 시작 시점 프로젝트 딥클론(렌더 입력)
}
```

- `now`는 `Date`/epoch ms/ISO 문자열을 모두 받아 `{ atMs, iso }`로 정규화한다(테스트 결정성).
- 지문·차이 비교는 `current_rev`, `audit_seq`, `updated_at`, `saved_at`, `last_saved_at`, `last_opened_at`, `dirty`
  같은 휘발성 키를 제외한다. 개정 번호만 바뀐 커밋은 "편집 발생"으로 세지 않고 `diff.revision.delta`로만 기록한다.

### 렌더 중 편집 추적 (`state.editDuringRender`)

```js
{
  occurred,          // 렌더 중 편집이 한 번이라도 발생했는지(안내 활성 조건)
  detected,          // 현재 프로젝트가 스냅샷과 다른지
  count,             // 편집 감지 횟수
  lastEditedAt, lastEditedAtMs, lastDescription,
  lastDiff,          // 마지막 스냅샷 대비 차이 요약
}
```

### UI 모델 (`getExportSnapshotUi` / `queryExportSnapshotState`)

- `isRendering`/`isCompleted`/`isCancelled`/`isIdle`, `hasSnapshot`, `snapshotLocked`, `editAllowed: true`, `timelineEditable: true`
- `snapshot`: 버전·시작 시각·통계·지문(프로젝트 본문은 UI 모델에 노출하지 않음)
- `elapsedMs`: 렌더 중 `now - startedAtMs`, 완료 후 `result.elapsedMs`
- `editDuringRender`: `{ occurred, detected, count, lastEditedAt, lastEditedAtMs, lastDescription }`
- `notice`: `{ active, code, tone, title, message, detail }`
  - 렌더 중 편집 발생: `active: true`, `code: 'EXPORT_SNAPSHOT_BASELINE_NOTICE'`, `title: '출력은 시작 시점 기준'`, `detail: diff.summaryText`
  - 렌더 중 편집 전: `active: false`, `code: 'EXPORT_SNAPSHOT_LOCKED'`
  - 완료 후 차이 있음: `active: true`, `code: 'EXPORT_SNAPSHOT_DIFF_SUMMARY'`, `title: '완료 후 프로젝트 차이'`
  - 완료 후 차이 없음: `active: false`, `code: 'EXPORT_SNAPSHOT_COMPLETED'`, `detail: '변경 없음'`
  - 취소: `active: false`, `code: 'EXPORT_SNAPSHOT_CANCELLED'` (스냅샷 폐기 안내)
- `diff`/`diffSummary`: 현재 프로젝트(`currentProject`)를 넘기면 상태를 바꾸지 않고 실시간 재계산
- `result`: 완료 결과 메타 + `diff`
- `shortcuts`/`platform`: 맥 기본 단축키·플랫폼 경계·맥 전용 목록

### 차이 요약 (`summarizeExportSnapshotDiff`)

```js
{
  changed, totalChanges,
  counts: {
    clips/tracks/subtitles/assets/locks: { added, removed, changed, reordered },
    sequence: { changed }, markers: { changed }, other: { changed },
  },
  changes: [{ category, kind: 'added'|'removed'|'changed'|'reordered', id, label, changedFields, changedPaths }],
  summaryLines, summaryText,      // 예: '클립: 변경 1 · 자막: 추가 1', 없으면 '변경 없음'
  revision: { snapshot, current, delta },
  fingerprints: { snapshot, current },
}
```

- 몬타컷 프로젝트(`timeline.clips/tracks/subtitles`, `assets`, `lock_table`, `timeline.sequence`, `timeline.markers`)와
  일반 픽스처(최상위 `clips`/`media` 등)를 모두 지원한다.
- 클립 이동/트림은 `tl_range`, 사운드 위치 정렬·게인은 `audio_link.*` 하위 경로로 바뀐 필드를 남긴다.
- 모든 연산은 입력을 변경하지 않으며 같은 입력에 같은 결과를 반환한다(결정적).

## 4. AI API·레시피

`EXPORT_SNAPSHOT_OPERATIONS` / `describeExportSnapshotOperations()`가 노출하는 op:

| op | from → to | 주요 파라미터 |
| --- | --- | --- |
| `start` | idle/completed/cancelled → rendering | `project`, `exportId?`, `now?`, `format?`, `outputPath?`, `options?`, `pathStyle?`, `encoderProfile?`, `shortcutProfile?` |
| `edit` | rendering → rendering | `project`, `now?`, `description?` |
| `complete` | rendering → completed | `currentProject?`, `now?`, `ok?`, `outputPath?` |
| `cancel` | rendering → cancelled | `now?`, `reason?` |
| `dismiss` | idle/completed/cancelled → idle | `now?` |
| `query` | 변경 없음 | `now?`, `currentProject?` |

- `applyExportSnapshotCommand(state, command)` / `applyExportSnapshotRecipe(state, commands)`는 직접 함수와 동일한 순수 전이를 수행한다.
- `runExportSnapshotRecipe(recipe)`의 `action`: `start | edit | complete | cancel | dismiss | command | recipe | query | serialize | deserialize | diff | operations | platform`.
  `state`는 상태 객체 또는 `serializeExportSnapshotState` 문자열을 받는다.
- AI가 `action:'query'`로 조회한 결과는 UI의 `getExportSnapshotUi` 결과와 완전히 동일하다(테스트로 검증).

## 5. 플랫폼 경계 (2026-12-18 원칙)

- **개발 기준: 맥(darwin)**. Windows/Linux 빌드·테스트는 하지 않는다.
- 플랫폼 의존 코드는 `platform.mjs` 한 곳에 모았다.
  - 경로: `createExportSnapshotPathAdapter('posix'|'win32')`, `normalizeExportSnapshotPath`
  - 인코더: `createExportSnapshotEncoderAdapter('macos'|'neutral')` (기본 `h264_videotoolbox`)
  - 단축키: `createExportSnapshotShortcutAdapter('macos'|'neutral')` (기본 `Cmd+E`, `Escape`, `Cmd+Shift+D`)
- **맥 전용 표시·목록**: `EXPORT_SNAPSHOT_MAC_ONLY`와 `getExportSnapshotPlatformInfo().macOnly`에
  기본 posix 경로(`/Volumes/<name>`), VideoToolbox 인코더, ⌘ 단축키 표기, darwin 단일 빌드 대상을 나열한다.
  UI는 이 목록을 설정/정보 패널에 그대로 표시할 수 있다.
- 내부 상태의 출력 경로는 `/` 구분자로 정규화해 저장한다. 실제 파일시스템 호출 시 어댑터를 거치면 차이를 흡수할 수 있다.
- 범위 밖: 실제 ffmpeg/VideoToolbox 실행, Windows/Linux 빌드·테스트, 경로 유니코드 정규화.

## 6. export 이름 충돌 확인

- 공개 export 53개 전부가 `ExportSnapshot` 포함 또는 `EXPORT_SNAPSHOT_` 접두사다.
- `cb-work`의 모든 `monta-*` 형제 모듈(`export-*`, `project-snapshot`, `render-cancel-cleanup`, `export-queue*`, `export-history`, `export-disk-space-preflight`, `export-filename-*` 등) 공개 export와 비교 결과 **충돌 0건**.
- 테스트 `export 이름 충돌 확인` 2건이 고유성·접두사 규칙과 형제 모듈 대표 이름(`STATES`, `applyCommand`, `serializeState`, `normalizePath`, `createSession` 등)과의 비충돌을 검증한다.

## 7. 주의점 / 한계

- 모든 전이는 새 객체를 반환한다(입력 상태 불변). 반환 상태를 반드시 재대입할 것.
- 스냅샷은 시작 시점 프로젝트 딥클론을 보관한다. 큰 프로젝트에서는 완료 후 `dismissExportSnapshot`으로 정리할 것.
- `cancel`은 스냅샷만 폐기한다. 실제 렌더 프로세스 취소·임시 파일 정리는 `monta-render-cancel-cleanup-ui-prep` 등 호스트 몫이다.
- 서버가 요청 시점에 프로젝트를 복사하는 현재 구조만으로도 짧은 요청에서는 분리되지만, 렌더 중 편집이 섞이지 않음을 보장하려면 `LocalRenderRequest.project_snapshot`(또는 서버측 스냅샷 고정) 연결이 필요하다.
- `ExportModal.svelte`의 현재 모달 오버레이는 렌더 중 타임라인 편집을 가리므로, 비모달/최소화 진행 UI 전환이 함께 필요하다.
- 개인 절대경로는 문서·테스트에서 `/Users/me/...`, `/Users/tester/...` 일반 경로만 사용한다.
