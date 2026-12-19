# 몬타컷 AI 자율 편집 계획 미리보기·단계별 승인 UI 상태 모듈 통합 메모

작업 위치: `cb-work/monta-ai-edit-plan-preview-ui-prep` (독립 작업, 본체 `main` 수정·병합·push 없음)

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈. 실제 렌더·미디어 처리는 하지 않고
AI 레시피·MCP가 제안한 편집 계획의 단계 상태 전이·의존성 판정·실행 순서 추출·체크포인트 요청·
미리보기 표시 데이터까지만 다룬다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/ai-edit-plan-preview-ui.mjs` | AI 편집 계획 미리보기·단계별 승인 UI 상태 모듈 + AI 레시피/MCP 순수 경계 (공개 export 43개) |
| `tests/ai-edit-plan-preview-ui.test.mjs` | `node --test` 단위 테스트 23개 |
| `tests/node-test.log` | `node --test` 전원 통과 실행 증거 (23 pass / 0 fail) |
| `src/modules/history-panel.mjs` | 기존 undo 히스토리 모듈 재사용 스냅샷 (본체 `scripts/history-panel/history-panel.mjs`와 바이트 동일) |
| `package.json` | `type: module`, `npm test` = `node --test tests/*.test.mjs` |

## 기존 모듈 재사용 (중복 구현 없음)

- **undo 히스토리 `history-panel.mjs`**
  - 실행 전 체크포인트 요청의 `historyCommand`를 기존 `pushCommand`/`createHistoryState`로 검증해
    `history-panel` 명령 계약(`label`, `kind`, JSON-safe `meta`)과 호환됨을 보장한다.
  - 기본 `kind`는 `history-panel`의 `DEFAULT_KIND`를 그대로 사용한다. 히스토리 스택·포인터·redo 절단·
    상한 정리·직렬화는 새로 구현하지 않고 본체 `history-panel`이 소유한다.
  - 테스트에서 실제로 `createHistoryState` → `pushCommand(historyCommand)` 경로를 통과시켜 호환성을 검증한다.
- **역할 경계**
  - `history-panel`: 실제 undo/redo 스택·포인터·패널 행·저장/복원 담당. 이 모듈은 실행 직전
    "체크포인트 생성 요청 액션"만 만들고 스택을 직접 변경하지 않는다.
  - `src/lib/editor/effectPlan.ts`(효과 레시피): 효과 파라미터 정규화·미리보기 CSS·렌더 필터 계획 담당.
    이 모듈은 효과 단계의 승인 상태와 예상 변경 요약 표시만 다루며 레시피 계산을 복제하지 않는다.
  - `scripts/ai-candidate-review-ui/ai-candidate-review-ui.mjs`: 컷 후보 선택·승인 리뷰 전용.
    이 모듈은 편집 단계 목록의 승인/제외·의존성·실행 순서 전용이다.
  - 두 스냅샷은 본체 누적 모듈 트리의 동일 경로 파일과 `cmp` 바이트 동일이다. 본체 반영 시
    상대 import(`./history-panel.mjs`)가 그대로 동작한다.

## 데이터 계약

```js
// 계획 상태 (불변, 모든 변경 함수는 새 frozen 객체 반환, 변경 없으면 동일 참조)
{
  version: 1,
  kind: 'ai-edit-plan',
  planId: 'plan-1',
  title: '쇼츠 자동 편집',
  source: 'ai-recipe' | 'mcp' | 'manual' | string,
  createdAt: 1000,          // 유한 숫자, 기본 0
  revision: 0,              // 상태 변경마다 +1
  steps: [Step, ...],       // 배열 순서 = 실행 순서 (order는 1-based)
}

// Step (frozen)
{
  id: 'trim-1',             // 고유 비어 있지 않은 문자열
  order: 1,                 // 1-based 실행 순서
  type: 'trim' | 'move' | 'sound-align' | 'subtitle' | 'effect',
  clipId: 'clip-a',         // 대상 클립 id (targetClipId/clip_id 별칭 허용)
  clipLabel: 'clip-a',      // 대상 클립 표시명 (clipLabel/clipName, 없으면 clipId)
  description: '오프닝 불필요 구간 제거', // description/label, 없으면 타입+클립 기본 문구
  params: { start: 10, end: 40 },         // JSON-safe 객체, 기본 {}
  changes: [                              // 예상 변경 요약용, 선택
    { field: 'duration', label: '길이', before: 120, after: 90, hasBefore: true, hasAfter: true }
  ],
  dependsOn: ['trim-1'],    // 이전 순서 단계 id만 허용(순환/미존재/후순서 거부)
  status: 'pending' | 'approved' | 'excluded' | 'executed' | 'failed',
  exclusionReason: null | 'manual' | 'dependency',
  excludedBy: null | 'trim-1', // dependency 제외를 유발한 직접 의존 단계
  executedAt: null | 1100,
  failedAt: null | 1200,
  error: null | 'render timeout',
}
```

- 단계 타입 별칭 허용: `자르기/cut/trim` → `trim`, `이동` → `move`,
  `사운드 위치 정렬/사운드 정렬/audio-align` → `sound-align`, `자막/sub` → `subtitle`,
  `효과/fx` → `effect`.
- 모든 params/changes 값은 JSON-safe(유한 숫자·문자열·불리언·null·배열·객체)만 허용한다.
- `dependsOn`은 반드시 계획 배열에서 **앞선 단계**만 참조할 수 있다(실행 순서 보장, 순환 불가).

## 상태 전이

```
createEditPlan (모든 단계 pending)
  ├─ approveEditPlanStep(id) ──────────────▶ pending/excluded/failed → approved
  │    ├─ 의존 단계가 excluded면 DEPENDENCY_EXCLUDED로 거부
  │    └─ 의존 단계가 다시 approved되면 자동 제외된 후속 단계는 pending으로 복원
  ├─ excludeEditPlanStep(id) ──────────────▶ pending/approved/failed → excluded (manual)
  │    └─ 후속 단계(직접·전이) 자동 excluded (dependency, excludedBy=직접 원인)
  ├─ resetEditPlanStep(id) ────────────────▶ pending/approved/excluded/failed → pending
  ├─ approveAllEditPlanSteps ──────────────▶ executed 제외 전 단계 approved (수동 제외 해제)
  ├─ excludeAllEditPlanSteps ──────────────▶ executed 제외 전 단계 excluded (manual)
  ├─ markEditPlanStepExecuted(id, {at}) ───▶ approved → executed
  │    └─ 모든 의존 단계가 executed가 아니면 DEPENDENCY_NOT_EXECUTED
  ├─ markEditPlanStepFailed(id, {at,error}) ▶ approved → failed
  └─ retryFailedEditPlanStep(id) ──────────▶ failed → approved (의존 제외 시 거부)
```

- `executed`는 종단 상태다. approve/exclude/reset은 `STEP_ALREADY_EXECUTED`로 거부한다.
- 수동 제외(`manual`)는 의존 단계가 복원되어도 유지된다. 자동 제외(`dependency`)만 pending으로 복원된다.
- 모든 전이는 불변·깊은 freeze이며, 변경이 없으면 **동일 state 참조**를 반환한다(UI 리렌더 생략 가능).
- 잘못된 전이는 `AiEditPlanError.code`로 분기한다(`INVALID_TRANSITION`, `DEPENDENCY_EXCLUDED`,
  `DEPENDENCY_NOT_EXECUTED`, `STEP_ALREADY_EXECUTED`, `UNKNOWN_STEP`, `INVALID_OPTIONS` 등).

## 본체 연결 지점

1. **AI API·MCP·레시피 → 계획 생성**
   - 응답의 단계 목록을 `createEditPlan({ planId, title, source, createdAt, steps })`에 매핑한다.
   - 타입 별칭을 허용하므로 레시피/MCP가 한국어 타입을 보내도 정규화된다.
   - 검증 실패는 `err instanceof AiEditPlanError` 및 `err.code`로 분기한다.
2. **미리보기 패널 렌더링**
   - `buildEditPlanView(plan)` 결과를 그대로 바인딩한다.
     - `summary`: `total/pending/approved/excluded/executed/failed/executable/canExecute/isComplete/allApproved/allExcluded`
     - `executableStepIds`: 실행 가능한 승인 단계 id(실행 순서)
     - `steps[]`: `order/type/typeLabel/icon/status/statusLabel/statusIcon/description/targetClip/expectedChange/params/dependsOn/dependencyStates/excludedReason/excludedBy/canApprove/canExclude/canReset/canExecute/canRetry/executable/reason`
   - 아이콘 중심 UI 원칙에 맞춰 각 단계·상태에 `icon`/`statusIcon`과 짧은 `typeLabel`/`statusLabel`을 제공한다.
   - `expectedChange.fields[]`의 `text`는 `before → after` 또는 파라미터 요약을 사람이 읽는 문자열로 제공한다.
3. **단계별 조작 버튼**
   - 승인: `approveEditPlanStep(plan, id)`, 제외: `excludeEditPlanStep(plan, id)`,
     되돌리기: `resetEditPlanStep(plan, id)`, 재시도: `retryFailedEditPlanStep(plan, id)`.
   - 버튼 활성/비활성은 뷰의 `canApprove/canExclude/canReset/canRetry` 또는
     `evaluateEditPlanStep(plan, id)`로 판정한다.
4. **전체 승인·전체 제외 버튼**
   - `approveAllEditPlanSteps(plan)` / `excludeAllEditPlanSteps(plan)`.
   - 이미 실행된 단계는 유지하고 실행 전 단계만 일괄 변경한다.
5. **실행 순서 추출·실행 결과 반영**
   - 승인된 단계만 실행 순서로: `getExecutableEditPlanSteps(plan)` (또는 `...StepIds`).
   - 실행 전 체크포인트 요청: `createEditPlanCheckpointRequest(plan, { now, label?, kind? })`.
     - 반환 액션: `{ type: 'history.checkpoint', planId, requestedAt, stepIds, stepCount, historyCommand }`
     - 호스트는 `action.historyCommand`를 기존 `history-panel`의 `pushCommand(history, action.historyCommand)`에
       그대로 전달해 되돌리기 지점을 만든다.
   - 각 단계 실행 성공 시 `markEditPlanStepExecuted(plan, id, { at })`, 실패 시
     `markEditPlanStepFailed(plan, id, { at, error })`로 상태를 반영한다.
   - 의존 단계가 실행 완료되지 않으면 다음 의존 단계는 `getExecutableEditPlanSteps`에서 자동으로 제외된다.
6. **AI·MCP 순수 경계**
   - 조회: `queryEditPlan(plan, { stepId?, status?, type?, clipId?, executableOnly? })` — JSON-safe 뷰 반환.
   - 승인 판정: `evaluateEditPlanStep(plan, id)` / `evaluateEditPlanApproval(plan)`.
   - 명령: `executeEditPlanCommand(plan, command)` — `approve/exclude/reset/approveAll/excludeAll/
     markExecuted/markFailed/retry/query/view/evaluate/execution/checkpoint/serialize/deserialize`.
     실패는 예외 대신 `{ ok:false, status:'blocked', reason, error, state }`로 반환하고 원본 state 유지.
   - 레시피: `runEditPlanRecipe(plan, commands | { commands } | { steps } | JSON)` — 순차 적용,
     `optional:true` 단계는 실패해도 계속, 실패 시 `failedStepIndex` 반환.
   - 의도 라우팅: `runEditPlanIntent(intent, payload)` + `AI_EDIT_PLAN_API` 메타데이터.
7. **저장/복원**
   - `serializeEditPlan(plan)` → 버전 1 JSON 문자열, `deserializeEditPlan(jsonOrObject)` → 검증·정규화·깊은 freeze.
   - 라운드트립 `deepEqual(deserializeEditPlan(serializeEditPlan(p)), p)` 보장.
   - 의존성과 상태가 불일치하는 저장본은 결정적으로 보정한다(제외 의존을 가진 승인 단계 → dependency 제외).

## 플랫폼 원칙

- 플랫폼 의존 코드 없음(순수 ESM, Node 20+). 파일 경로·인코더·단축키·OS API 없음.
- 개발 기준은 맥이며 맥 환경에서만 `node --test`로 검증했다. Windows·Linux 빌드·테스트는 하지 않는다.
- 경로는 개인 절대 경로 없이 일반 경로(`cb-work/...`, `scripts/...`, `src/modules/...`)로만 표기한다.

## Export 이름 충돌 확인

- `src/modules/ai-edit-plan-preview-ui.mjs` 공개 export 43개, 내부 중복 0개.
- 재사용 스냅샷 `src/modules/history-panel.mjs` 공개 export 28개와 교집합 0개(`collisions: none`).
- 기존 export를 재수출하지 않으므로 본체에서 두 모듈을 함께 import해도 이름 충돌이 없다.

## 테스트 증거

```text
$ node --test tests/*.test.mjs
ℹ tests 23
ℹ pass 23
ℹ fail 0
```

전체 실행 로그는 `tests/node-test.log`에 저장되어 있다.

## GLM 사후 검수 대상 (OpenCode Go 경유 `opencode-go/glm-5.3-flash`)

> Z.AI GLM Coding Plan 경로는 사용하지 않는다. GLM 통과 전 `main` 병합·push 금지.

검수 시 아래 항목을 우선 확인한다.

1. **의존성 자동 제외/복원**: `excludeEditPlanStep`이 직접·전이 후속 단계를 `excluded/dependency`로 만들고
   `excludedBy`를 남기는지, 의존 단계 재승인 시 자동 제외만 `pending`으로 복원되고 수동 제외는 유지되는지.
2. **승인 판정 경계**: `approveEditPlanStep`이 제외 의존을 가진 단계를 `DEPENDENCY_EXCLUDED`로 거부하는지,
   `approveAll`/`excludeAll`이 `executed` 단계를 보존하는지.
3. **실행 순서 추출**: `getExecutableEditPlanSteps`가 승인 단계만 계획 순서대로 반환하고,
   미승인·제외·실패 의존을 가진 단계를 제외하는지.
4. **실행/실패 상태**: `markEditPlanStepExecuted`의 의존 실행 완료 검사(`DEPENDENCY_NOT_EXECUTED`),
   `executed` 종단 잠금, `markFailed`/`retry` 전이와 오류 필드 초기화.
5. **체크포인트 액션**: `createEditPlanCheckpointRequest`의 반환 `historyCommand`가 기존
   `history-panel.pushCommand`를 실제로 통과하는지(중복 undo 구현 없음).
6. **미리보기 표시 데이터**: `buildEditPlanView`의 설명·대상 클립·예상 변경 요약(`expectedChange`),
   아이콘/라벨/상태/비활성 사유(`can*`, `reason`)가 UI 바인딩에 충분한지.
7. **불변성·동일 참조**: 모든 반환이 깊은 freeze이고 무변경 전이가 동일 state 참조를 반환하는지.
8. **직렬화/복원**: 모든 상태·의존성 필드의 라운드트립 동등성, 불일치 저장본 보정, 버전/JSON 오류 코드.
9. **AI/MCP 경계**: `queryEditPlan`, `evaluateEditPlan*`, `executeEditPlanCommand`, `runEditPlanRecipe`,
   `runEditPlanIntent`가 동일한 순수 상태 전이를 공유하고 실패 시 원본 state를 보존하는지.
10. **경로·플랫폼**: 개인 절대 경로 없음, 플랫폼 의존 코드 없음, `history-panel.mjs` 스냅샷이 본체 원본과 바이트 동일.
11. **증거**: `tests/node-test.log`가 현재 테스트 파일과 일치하고 23 pass / 0 fail인지.
