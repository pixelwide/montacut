# 몬타컷 타임라인 건강 점검 경고 목록 UI 상태 모듈 통합 메모

작업 위치: `monta-timeline-health-warning-ui-prep` (독립 작업, 본체 `main` 수정·병합·push 없음)

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈. 실제 미디어 분석·렌더·파일 쓰기는 하지 않고
입력된 점검 결과의 경고 분류, 필터/집계, 클릭 시 플레이헤드 이동 요청, 무시/해결 표시와 재점검 유지,
내보내기 진행 가능 여부 판정까지의 상태 전이만 다룬다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/timeline-health-warning-ui.mjs` | 타임라인 건강 점검 경고 목록 UI 상태 모듈 + AI 레시피/MCP 순수 경계 |
| `tests/timeline-health-warning-ui.test.mjs` | `node --test` 단위 테스트 28개 |
| `tests/node-test.log` | `node --test` 전원 통과 실행 증거 |
| `src/modules/monta-timeline-gap-find-nav-ui-prep.mjs` | 기존 빈 구간 찾기 모듈 재사용 스냅샷(원본과 바이트 동일) |
| `src/modules/monta-export-preflight-missing-media-ui-prep.mjs` | 기존 내보내기 사전 점검(오프라인/누락 미디어) 모듈 재사용 스냅샷(원본과 바이트 동일) |
| `package.json` | `type: module`, `npm test` = `node --test` |

## 기존 모듈 재사용 (중복 구현 없음)

- **빈 구간 찾기 `monta-timeline-gap-find-nav-ui-prep.mjs`**
  - `findGaps(timeline, { minGapMs })`: 입력에 `timeline`만 있고 `gaps`가 없으면 이 함수로 빈 구간을 계산해
    `gap` 경고로 매핑한다. 클립 겹침/맞닿은 클립 병합 규칙을 다시 구현하지 않는다.
  - `formatTime(ms)`: 경고 행의 `startLabel`/`endLabel`/`durationLabel` 표시값에 재사용한다.
- **내보내기 사전 점검 `monta-export-preflight-missing-media-ui-prep.mjs`**
  - `evaluatePreflight(input)`: 입력에 `preflight`/`preflightResult`/`clips`가 있으면 이 함수(또는 이미 계산된 결과)의
    `blocking` 항목을 `offline-media`(기본 심각도 `blocking`) 경고로 매핑한다.
  - 공유 스냅샷은 클립의 선택 필드 `mediaId`가 `undefined`인 입력을 두 번째 정규화에서 거부하는 경계가 있어,
    이 모듈 어댑터가 `mediaId`가 없을 때 `sourcePath`(없으면 `clipId`)로 채워 호출한다. 원본 스냅샷은 수정하지 않는다.
- **역할 경계**
  - 빈 구간 모듈: 갭 검출/이동 전용. 이 모듈은 검출 결과를 경고 목록 상태로만 소비한다.
  - 사전 점검 모듈: 미디어 온라인/오프라인/누락 판정 전용. 이 모듈은 차단 항목을 경고 목록에 편입하고
    내보내기 가능 여부를 경고 목록 기준으로 다시 판정한다.
  - 검은 프레임·긴 무음·클립 겹침·자막 겹침은 호스트/점검기가 넘긴 결과를 그대로 매핑한다(새 검사기 없음).
  - 두 스냅샷은 본체 누적 모듈 트리의 동일 경로 파일과 `cmp` 바이트 동일이다. 본체 반영 시 상대 import
    (`./monta-timeline-gap-find-nav-ui-prep.mjs`, `./monta-export-preflight-missing-media-ui-prep.mjs`)가 그대로 동작한다.

## 데이터 계약

```js
// warning input (점검 결과 항목)
{
  id: 'optional-explicit-id',
  key: 'optional-stable-key',     // 재점검 시 무시/해결 유지 매칭 키(없으면 자동 생성)
  type: 'gap' | 'black-frame' | 'long-silence' | 'clip-overlap' | 'offline-media' | 'subtitle-overlap',
  severity: 'blocking' | 'warning' | 'info', // 생략 시 종류별 기본값
  trackId: 'v1' | null,
  start: 1000,                    // 타임라인 단위(>=0), 생략 시 0
  end: 1600,                      // >= start, 생략 시 start + duration 또는 start
  duration: 600,                  // end 생략 시 보조
  position: 1000,                 // 클릭 시 이동 위치(생략 시 start)
  title: '...',                   // 생략 시 종류 라벨
  message: '...',
  clipId / clipIds / conflictClipId / mediaId / mediaKey / sourcePath / subtitleId / subtitleIds / level / ...
}

// 점검 입력 조합 (모두 선택)
{
  warnings: [...],                // 이미 타입이 붙은 경고 결과
  timeline: { tracks: [{ id, clips: [{ start, end }] }] }, minGapMs: 0, // findGaps 재사용
  gaps: [...],                    // findGaps 결과 직접 전달
  blackFrames: [...],             // -> black-frame
  silences / longSilences: [...], // -> long-silence
  overlaps / clipOverlaps: [...], // -> clip-overlap
  subtitleOverlaps: [...],        // -> subtitle-overlap
  preflight / preflightResult / clips: [...], // evaluatePreflight 재사용 -> offline-media
  offlineMedia / missingMedia: [...],         // -> offline-media
  marks: { [key]: { ignored, resolved } },    // 초기 표시(선택)
  filter: { types, severities },              // 초기 필터(선택)
}

// state
{
  version: 1,
  kind: 'timeline-health-warning',
  warnings: [/* normalized + ignored/resolved/status */],
  marks: { [warningKey]: { ignored, resolved } }, // 재점검에도 유지되는 사용자 표시
  filter: { types: [...], severities: [...] },
  selectedWarningId: null | string,
  playheadRequest: null | {
    warningId, key, type, severity, trackId, start, end,
    position, seq, reason: 'warning-click'
  },
  playheadRequestSeq: 0,
  revision: 0,
}
```

### 경고 종류·기본 심각도·아이콘

| 종류(`type`) | 의미 | 기본 심각도 | 아이콘 |
| --- | --- | --- | --- |
| `gap` | 빈 구간 | `warning` | `square-dashed` |
| `black-frame` | 검은 프레임 | `warning` | `square` |
| `long-silence` | 긴 무음 | `info` | `volume-x` |
| `clip-overlap` | 클립 겹침 | `warning` | `layers` |
| `offline-media` | 오프라인 미디어 | `blocking` | `cloud-off` |
| `subtitle-overlap` | 자막 겹침 | `warning` | `captions` |

- 심각도는 `blocking`(차단) / `warning`(경고) / `info`(참고), 순위는 `blocking > warning > info`.
- 종류·심각도 별칭(예: `offline`, `missing-media`, `block`, `error`, `참고`)을 정규화한다.
- 경고 키는 명시 `key`가 없으면 `type|trackId|start|end|ref`(동일 키 중복 시 `#2` 접미)로 결정적 생성한다.
- 모든 상태/경고/필터/마크는 동결된 새 객체이며 입력을 변경하지 않는다. JSON 직렬화 가능.

## 상태 전이

```
createTimelineHealthWarningState(input)
  ├─ setWarningFilter / resetWarningFilter / toggleWarningFilterType / toggleWarningFilterSeverity
  │      └─ 필터 변경 시 선택 경고가 숨겨지면 selectedWarningId 해제
  ├─ selectWarning(id|null) ──────────────────────▶ 선택만 변경
  ├─ requestPlayheadMove(id, { position? }) ──────▶ playheadRequest 생성 + seq/revision 증가 + 선택
  │    └─ clearPlayheadRequest ───────────────────▶ playheadRequest null
  ├─ ignoreWarning / resolveWarning / unignoreWarning / unresolveWarning / clearWarningMark
  │  toggleIgnoreWarning / toggleResolveWarning / setWarningMark
  │      └─ ignored/resolved 상호 배타, marks 갱신, revision 증가
  ├─ recheckTimelineHealthWarnings(state, input)
  │      └─ 새 점검 결과로 warnings 교체, 같은 key의 marks 유지,
  │         사라진 경고의 선택/플레이헤드 요청 해제, marks는 재등장 시에도 유지
  ├─ getVisibleWarnings / countWarnings / summarizeTimelineHealthWarnings
  ├─ evaluateTimelineHealthExport ────────────────▶ canExport/status/blockingCount/...
  ├─ buildTimelineHealthWarningView ──────────────▶ 아이콘 중심 필터 칩·행·내보내기 상태
  └─ serialize / deserialize (손상·버전/kind 불일치·중복 key·잘못된 요청 시 null)
```

### 필터·집계 규칙

- `filter.types`/`filter.severities`는 허용 목록 부분집합이며 빈 배열은 "해당 없음", `'all'`/생략은 전체다.
- `getVisibleWarnings`는 필터 통과 경고를 `severity` 우선(기본) 또는 `timeline` 순으로 정렬한다.
- `countWarnings`는 전체/표시 대상에 대해 `total`, `active`, `ignored`, `resolved`,
  `activeBlocking`/`activeWarning`/`activeInfo`, `byType`, `bySeverity`, `activeByType`, `activeBySeverity`,
  `visibleTotal`, `visibleByType`, `visibleBySeverity`를 집계한다.
- `summarizeTimelineHealthWarnings`는 집계 + 현재 필터 + `canExport` 요약을 반환한다.

### 무시/해결 표시와 재점검 유지 규칙

- `ignored`와 `resolved`는 상호 배타다. 한쪽을 켜면 다른 쪽은 꺼지고, 상태는 `active`/`ignored`/`resolved`로 파생된다.
- `marks`는 경고 키 기준으로 저장되며 `recheckTimelineHealthWarnings` 후에도 같은 키의 경고에 그대로 적용된다.
- 재점검 결과에서 사라진 경고는 목록에서 제거되지만 `marks`는 보존되어, 이후 같은 키로 재등장하면 표시가 복원된다.
- 재점검 시 기존 `playheadRequest`/`selectedWarningId`는 해당 경고가 새 결과에 남아 있을 때만 유지한다.

### 내보내기 진행 가능 여부

- `activeBlocking = severity === 'blocking' && !ignored && !resolved`.
- `canExport = activeBlocking.length === 0`.
- `status`/`verdict`: 활성 차단 있음 → `blocked`, 없고 활성 경고 있음 → `warning`, 그 외 → `ok`.
- 무시·해결된 차단 경고는 내보내기를 막지 않으며 `ignoredBlockingCount`/`resolvedBlockingCount`로 따로 집계한다.
- `blockingWarningIds`로 차단 중인 경고 id 목록을 제공한다.

## 공개 API 요약

- 상수/분류: `TIMELINE_HEALTH_WARNING_VERSION`, `TIMELINE_HEALTH_WARNING_KIND`, `TIMELINE_HEALTH_WARNING_VIEW_KIND`,
  `TIMELINE_HEALTH_WARNING_OPERATION_ID`, `TIMELINE_HEALTH_WARNING_TYPES`, `TIMELINE_HEALTH_WARNING_SEVERITIES`,
  `TIMELINE_HEALTH_DEFAULT_SEVERITY`, `TIMELINE_HEALTH_SEVERITY_RANK`, `TIMELINE_HEALTH_TYPE_LABELS`,
  `TIMELINE_HEALTH_SEVERITY_LABELS`, `TIMELINE_HEALTH_WARNING_ICONS`, `TIMELINE_HEALTH_SEVERITY_ICONS`,
  `TIMELINE_HEALTH_STATUS_ICONS`, `TIMELINE_HEALTH_EXPORT_STATUS_ICONS`, `TIMELINE_HEALTH_BLOCK_REASONS`,
  `TIMELINE_HEALTH_WARNING_OPERATION`, `TimelineHealthWarningError`, `classifyWarning`
- 정규화/생성: `normalizeWarningFilter`, `buildTimelineHealthWarnings`, `createTimelineHealthWarningState`
- 필터/정렬/집계: `setWarningFilter`, `resetWarningFilter`, `toggleWarningFilterType`, `toggleWarningFilterSeverity`,
  `getVisibleWarnings`, `countWarnings`, `summarizeTimelineHealthWarnings`
- 표시/선택/플레이헤드: `setWarningMark`, `ignoreWarning`, `resolveWarning`, `unignoreWarning`, `unresolveWarning`,
  `clearWarningMark`, `toggleIgnoreWarning`, `toggleResolveWarning`, `selectWarning`, `requestPlayheadMove`,
  `clearPlayheadRequest`, `recheckTimelineHealthWarnings`
- 판정/뷰/직렬화: `evaluateTimelineHealthExport`, `buildTimelineHealthWarningView`,
  `serializeTimelineHealthWarningState`, `deserializeTimelineHealthWarningState`
- AI/API·MCP 경계: `getTimelineHealthWarningOperation`, `queryTimelineHealthWarnings`,
  `executeTimelineHealthCommand`, `runTimelineHealthRecipe`, `runTimelineHealthOperation`
  - command: `recheck`/`refresh`, `setFilter`, `resetFilter`, `toggleFilterType`, `toggleFilterSeverity`,
    `selectWarning`/`select`, `clickWarning`/`focusWarning`/`requestPlayhead`/`jump`, `clearPlayhead`,
    `ignoreWarning`, `resolveWarning`, `unignoreWarning`, `unresolveWarning`, `clearWarningMark`/`clearMark`,
    `toggleIgnoreWarning`, `toggleResolveWarning`, `setMark`, `listWarnings`/`visibleWarnings`/`list`,
    `counts`/`summary`, `evaluateExport`/`readiness`/`canExport`/`judge`, `classify`, `view`, `serialize`, `deserialize`
  - 결과: `{ ok, status:'ok'|'blocked', state, blocked, reason, result }`. 차단 시 원본 state 참조 유지.
  - recipe: command 배열 / `{ steps }` / JSON 문자열. `step.optional === true`만 건너뛰고 첫 실패에서 중단.

## 아이콘 중심 뷰 (디자인 원칙)

`buildTimelineHealthWarningView(state)`는 텍스트 목록 위주 화면 대신 아이콘·배지 중심으로 렌더할 데이터를 반환한다.

- `typeFilters`: 종류별 아이콘·라벨·활성 여부·전체/활성 개수
- `severityFilters`: 심각도별 아이콘·라벨·활성 여부·전체/활성 개수
- `rows[]`: `typeIcon`, `severityIcon`, `statusIcon`, `startLabel`/`endLabel`/`durationLabel`, `selected`,
  `playheadTarget`, `ignored`, `resolved`
- `export`: `canExport`, `status`, `icon`(`octagon-x`/`triangle-alert`/`circle-check`), 차단/경고/참고/무시·해결 차단 개수
- `counts`, `filter`, `selectedWarningId`, `playheadRequest`, `empty`

## 본체 연결 지점

1. **타임라인/경고 목록 UI (`TimelineDom.svelte`, `EditorShell.svelte`)**
   - 점검 결과를 `createTimelineHealthWarningState(input)`에 전달하거나, 재점검 시 `recheckTimelineHealthWarnings(state, input)` 호출.
   - 경고 목록 렌더는 `buildTimelineHealthWarningView(state).rows`의 아이콘/배지/시간 라벨 사용.
   - 행 클릭 → `requestPlayheadMove(state, warningId)`; 반환된 `playheadRequest.position`/`trackId`로 플레이헤드 이동,
     처리 후 `clearPlayheadRequest(state)`.
2. **필터/집계 바 (`TimelineDom.svelte`, `InspectorPanel.svelte`)**
   - 종류/심각도 칩 클릭 → `toggleWarningFilterType`/`toggleWarningFilterSeverity` 또는 `setWarningFilter`.
   - 칩 배지 개수는 `view.typeFilters[].count`/`activeCount`, `view.severityFilters[]` 사용.
3. **경고 행 표시/무시/해결 (`TimelineDom.svelte`, `EditorShell.svelte`)**
   - 무시/해결 아이콘 토글 → `ignoreWarning`/`resolveWarning`/`unignoreWarning`/`unresolveWarning`/`clearWarningMark`.
   - 상태 아이콘은 `view.rows[].statusIcon`, 선택 표시는 `selected` 사용.
4. **내보내기 모달 (`ExportModal.svelte`, `u08Export.ts`)**
   - 내보내기 버튼 활성/차단 표시는 `evaluateTimelineHealthExport(state)`의 `canExport`/`status`/`icon`/`blockingWarningIds` 사용.
   - 차단 시 차단 경고 id 목록을 경고 목록 필터(`setWarningFilter`)와 연결해 바로 보여준다.
   - `offline-media`는 기존 사전 점검 모듈 결과를 그대로 전달하면 같은 `blocking` 경고로 합쳐진다.
5. **저장/복원·실행 취소**
   - 세션/프로젝트 상태에 `serializeTimelineHealthWarningState(state)` 저장, 복원 시 `deserializeTimelineHealthWarningState`.
   - 상태 전이는 모두 새 객체를 반환하므로 호스트 실행 취소 스택에 이전 state 참조를 push할 수 있다.
6. **AI/API·MCP (`api.ts`, AI 레시피)**
   - `runTimelineHealthOperation({ operation: 'montacut.timeline.healthWarnings', input|state, command|recipe|query })` 또는
     `executeTimelineHealthCommand`/`runTimelineHealthRecipe`/`queryTimelineHealthWarnings` 호출.
   - 조회는 `queryTimelineHealthWarnings(state, { types, severities, status, sortBy })`, 판정은
     `evaluateTimelineHealthExport(state)`로 UI와 동일한 순수 경계를 공유한다.
   - `TIMELINE_HEALTH_WARNING_OPERATION`에 명령 목록·입출력 설명·예시를 노출한다.

## 플랫폼 경계 (맥 기준)

- OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없음. 순수 ESM.
- 맥 전용 코드 없음. 경로 표시/파일 접근/플레이어 이동/단축키는 호스트 어댑터로 위임한다.
- 개발 기준은 맥이며 Windows·Linux 빌드/테스트는 이번 범위에서 수행하지 않는다.

## export 이름 충돌 확인

- 본체 `montacut-publish`의 `src/`, `scripts/`, `engine/`, `desktop/`와 누적 모듈 트리
  (`monta-integrate-batch-dx/src/modules`) 전체 1,246개 파일에서 추출한 기존 export 식별자 5,150개와
  이 모듈의 공개 export 49개를 대조했다.
- 결과: **충돌 0건** (`our exports: 49, collisions: 0`).
- 재사용 스냅샷 2개는 원본과 `cmp` 바이트 동일이며, 기존 export는 import 별칭 없이 내부 사용만 하고 재-export하지 않는다.
- `INTEGRATION.md`/테스트/모듈/package.json에 개인 절대 경로 없음.

## 테스트 증거

- 실행: `node --test` (작업 루트; `npm test` 동일)
- 결과: `tests 28`, `pass 28`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`, exit code 0
- 로그: `tests/node-test.log`
- 범위: 상수/분류·별칭·기본 심각도, 명시 결과 정규화·구간/키/ID 검증·입력 불변성, 기존 `findGaps` 재사용,
  기존 `evaluatePreflight` 재사용·relink·mediaId 생략 보정, 6종 결과 매핑, 종류/심각도 필터·토글·정렬·집계,
  무시/해결 상호 배타·토글·해제, 클릭 플레이헤드 이동 요청·seq·해제, 재점검 시 marks 유지·소멸/재등장·
  선택/요청 정리, 차단 경고 기준 내보내기 가능 판정, 아이콘 중심 뷰, 직렬화 왕복·손상 입력 방어,
  명령/레시피(JSON·optional·중단)·차단 시 상태 불변성, MCP 조회/판정 경계, 상태 불변성·결정성.

## [GLM 사후 검수 대상]

- 경로: **OpenCode Go 경유 GLM `opencode-go/glm-5.3-flash`** (Z.AI GLM Coding Plan 경로 사용 금지).
- 검수 대상 파일:
  - `src/modules/timeline-health-warning-ui.mjs`
  - `tests/timeline-health-warning-ui.test.mjs`
  - `INTEGRATION.md`
- 중점 검수 항목:
  1. 경고 6종(빈 구간·검은 프레임·긴 무음·클립 겹침·오프라인 미디어·자막 겹침)과 심각도 3종 분류·기본값·별칭
  2. 기존 빈 구간 찾기(`findGaps`)·내보내기 사전 점검(`evaluatePreflight`) 재사용과 중복 구현 여부
  3. 구간·트랙 위치, 경고 키 안정성, 클릭 시 플레이헤드 이동 요청 상태(`position`/`seq`/해제)
  4. 종류·심각도 필터(부분집합/빈 배열/초기화/토글)와 전체·표시 대상 개수 집계 정확성
  5. 무시/해결 상호 배타, 재점검 시 같은 키 유지 및 소멸 후 재등장 시 `marks` 유지 규칙
  6. 차단 경고 존재 시 내보내기 진행 가능 여부(무시/해결 차단 경고 처리 포함) 판정
  7. 직렬화 왕복과 손상·버전/kind 불일치·중복 키·잘못된 플레이헤드 요청 방어
  8. AI 레시피/MCP 명령·레시피·조회 경계의 차단 시 상태 불변성과 `optional` 처리
- GLM 통과 전 본체 `main` 병합·push 금지.
