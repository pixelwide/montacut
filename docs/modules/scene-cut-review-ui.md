# scene-cut-review-ui 통합 가이드

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈. 감지 알고리즘·실제 클립 분할·렌더는 하지 않고,
후보 검토 상태 전이와 승인분 분할 적용 계획 산출만 담당한다. 본체 `main`은 수정·병합·push하지 않았다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/scene-cut-review-ui.mjs` | 장면 전환 후보 검토·승인/거부·분할 적용 계획·아이콘 뷰·AI 레시피/MCP 경계 |
| `src/modules/scene-detect-split-ui.mjs` | 기존 본체 모듈 재사용(통합 저장소에 이미 존재하는 파일과 바이트 동일, 중복 추가 없음) |
| `tests/scene-cut-review-ui.test.mjs` | `node --test` 단위 테스트 12개 전원 통과 |

## 기존 분할·마커 모듈 재사용 (중복 구현 없음)

- `src/modules/scene-detect-split-ui.mjs`를 그대로 import해 다음을 재사용한다.
  - 후보 정규화·동일 위치 중복 제거·최소 간격 미만 병합/제외: `createReviewState`(내부 `createCandidateModel`/`applyMinSceneLength`)
  - 신뢰도 임계값 필터·수동 결정 보존 재계산: `setReviewThreshold`
  - 승인/제외/토글·일괄 승인/제외·선택·되돌리기: `setDecision`, `acceptCandidate`, `excludeCandidate`, `toggleDecision`, `acceptAll`, `excludeAll`, `selectCandidate`, `undo`
  - 분할 지점 정렬·중복 제거·클립 구간 산출: `buildSplitPlan`
  - 후보 마커·신뢰도 등급·색상·개수: `getScreenState`
  - 스냅샷 복원·직렬화 기반: `snapshotState`, `restoreSnapshot`
- 이 모듈은 위 상태를 감싸는 얇은 래퍼(`{ version, kind, review, applied, revision }`)로
  승인/거부 UI 의미(`approved`/`rejected`), 적용 계획 스냅샷, 아이콘 중심 뷰, 레시피/MCP op, 직렬화만 추가한다.
- `marker-chapter-ui`는 타임라인 마커/챕터 전용이므로 중복 구현하지 않는다. 이 모듈의 `markers`는
  `scene-detect-split-ui`의 후보 마커 뷰다.
- `clip-split-merge-ui`의 실제 클립 분할 연산도 중복 구현하지 않는다. 적용 계획(`plan.cuts`/`plan.clips`)을
  호스트 분할 실행 계층에 넘기는 경계까지만 담당한다.
- 통합 저장소 `src/modules/`에 `scene-detect-split-ui.mjs`가 이미 있으므로 별도 스냅샷을 추가하지 않고 상대 import
  `./scene-detect-split-ui.mjs`를 그대로 사용한다(원본 준비 폴더 스냅샷과 바이트 동일 확인). import 경로 조정도 필요 없다.

## 상태 모델

```js
{
  version: 1,
  kind: 'scene-cut-review',
  review: { /* scene-detect-split-ui review state (불변 동결) */ },
  applied: null | {
    cutTimes: [5, 12],          // 승인분만, 시간 오름차순, 중복 제거
    cutIds: ['b', 'd'],
    cutCount: 2,
    clipCount: 3,
    sourceDuration: 20,
    sourceOffset: 0,
    sourceClipId: 'clip-1',
    fps: 30,
    duplicatesRemoved: 0,
    issues: []
  },
  revision: 0                    // 성공한 변경 전이마다 +1
}
```

- 모든 전이 함수는 입력을 변경하지 않고 동결된 새 상태를 반환한다.
- `review` 후보의 내부 결정값은 기존 모듈과 호환되도록 `accepted`/`excluded`를 유지하고,
  뷰/레시피 경계에서는 `approved`/`rejected` 별칭을 허용·노출한다.

## 상태 전이

| 함수 | 동작 |
| --- | --- |
| `createSceneCutReviewState(input, options?)` | planner 결과/후보 배열/기존 모델/기존 review state를 래핑. 옵션 `duration`, `fps`, `minSceneLength`, `threshold`, `idPrefix`, `selectedId` |
| `setSceneCutThreshold(state, threshold, options?)` | 신뢰도 임계값 변경. 자동 결정만 재계산하고 수동 결정은 기본 보존(`preserveManual`) |
| `setSceneCutDecision(state, id, decision)` | 단건 결정 설정(`approved`/`rejected` 및 기존 별칭) |
| `approveSceneCutCandidate` / `rejectSceneCutCandidate` | 단건 승인/거부 |
| `toggleSceneCutApproval(state, id)` | 단건 승인↔거부 토글 |
| `approveAllSceneCuts` / `rejectAllSceneCuts(state, { ids? })` | 일괄 승인/거부(대상 id 필터 가능, 1회 스냅샷으로 되돌리기) |
| `selectSceneCutCandidate(state, id \| null)` | 선택 강조(결정 변경 없음, 적용 계획 유지) |
| `undoSceneCutReview(state)` | 기존 review 히스토리에서 직전 스냅샷 복원, 적용 계획 초기화 |
| `buildSceneCutApplyPlan(state, options?)` | 승인분만 정렬·중복 제거한 분할 적용 계획 산출(`approvedOnly`, `sorted`, `deduped`, `cutTimes`, `cutIds`, `duplicatesRemoved`) |
| `applySceneCutReview(state, options?)` | 적용 계획을 `state.applied`에 기록. 승인분 없음(`no_approved_cuts`)·무효 계획(`invalid_apply_plan`) 거부, 동일 계획 재적용은 `changed:false` |
| `getSceneCutReviewView(state, options?)` | 아이콘 중심 뷰(마커, 승인/거부 개수, 적용/승인/거부/되돌리기/임계값 액션, 적용 미리보기) |
| `executeSceneCutReviewOp(state, op)` | 순수 op 1건 실행 |
| `runSceneCutReviewRecipe(state, recipe)` | op 배열 순차 실행. 실패 시 중단, `step.optional: true`만 건너뜀 |
| `serializeSceneCutReviewState` / `deserializeSceneCutReviewState` | `version`/`kind` 봉투 JSON 왕복, 손상·버전·리뷰·적용 스냅샷 검증 |

- `applySceneCutReview`는 실제 클립을 자르지 않고 승인분 분할 지점 계획만 상태에 확정한다.
- `state.applied`는 `buildSceneCutApplyPlan`과 동일한 정렬·중복 제거 결과를 담는다.
- 리뷰 결정/임계값/되돌리기가 바뀌면 `applied`는 `null`로 무효화된다(선택 변경은 유지).

### 오류/거부 코드

- 래퍼 오류 `SceneCutReviewError.code`: `invalid_state`, `invalid_json`, `unsupported_version`, `invalid_review`, `invalid_applied`
- 상태 전이 거부는 기존 `scene-detect-split-ui` 코드를 그대로 반환한다: `candidate_not_found`, `invalid_decision`, `invalid_ids`, `nothing_to_undo` 등
- 적용 거부: `no_approved_cuts`, `invalid_apply_plan`, 레시피: `invalid_op`, `unknown_op`, `invalid_recipe`
- 잘못된 임계값/최소 간격은 기존 모듈과 동일하게 `TypeError`/`RangeError`를 던진다.

## AI 레시피·MCP 경계

DOM 이벤트 없이 같은 순수 함수를 호출한다. MCP 도구는 상태를 `serializeSceneCutReviewState`로 JSON 문자열로 주고받고
`runSceneCutReviewRecipe`/`executeSceneCutReviewOp`를 호출하면 된다.

```js
import {
  createSceneCutReviewState,
  runSceneCutReviewRecipe,
  serializeSceneCutReviewState,
  deserializeSceneCutReviewState,
} from './src/modules/scene-cut-review-ui.mjs';

let state = createSceneCutReviewState(analysis, { fps: 30, threshold: 0.5, minSceneLength: 1.5 });
const result = runSceneCutReviewRecipe(state, {
  steps: [
    { op: 'setThreshold', threshold: 0.7 },
    { op: 'approve', id: 'cand-3' },
    { op: 'reject', id: 'cand-5' },
    { op: 'apply', sourceClipId: 'clip-1', fps: 30 },
    { op: 'view' },
  ],
});
if (result.ok) {
  const plan = result.results.find((r) => r.plan)?.plan;
  const saved = serializeSceneCutReviewState(result.state);
  const restored = deserializeSceneCutReviewState(saved);
}
```

지원 op: `setThreshold`(별칭 `threshold`), `approve`, `reject`, `toggle`, `setDecision`, `approveAll`, `rejectAll`,
`select`, `undo`, `buildPlan`, `apply`, `view`.

## 본체 연결 지점

1. **장면 감지 결과 수신 (`scripts/scene/planner.mjs`의 `analyzeMontage()` 등)**
   - `{ duration, candidates: [{ id, time, confidence, ... }] }`를 `createSceneCutReviewState(analysis, { fps, minSceneLength, threshold })`에 전달한다.
   - 최소 간격 미만 후보 병합/제외와 임계값 자동 승인/거부는 기존 모듈이 계산하므로 감지/병합 로직을 다시 구현하지 않는다.
2. **검토 패널·타임라인 마커 (`src/components/editor/` 장면 전환 패널)**
   - `getSceneCutReviewView(state)`의 `markers`를 타임라인 위 작은 아이콘(`markers[].icon`)으로, `actions`를 아이콘 버튼으로 바인딩한다.
   - 마커 클릭 → `selectSceneCutCandidate`, 승인/거부 토글 → `toggleSceneCutApproval`, 일괄 버튼 → `approveAllSceneCuts`/`rejectAllSceneCuts`,
     임계값 슬라이더 → `setSceneCutThreshold`, 되돌리기 → `undoSceneCutReview` 결과의 `state`를 저장한다.
   - 텍스트 위주 목록 대신 신뢰도 색상(`markers[].color`)·등급(`tier`)·아이콘과 개수 배지(`counts`)만 노출한다.
3. **분할 적용 (`clip-split-merge-ui`/타임라인 분할 실행 계층)**
   - `const applied = applySceneCutReview(state, { sourceClipId, sourceOffset, fps })` 후 `applied.plan.cuts`(시간·후보 id·타임코드)와
     `applied.plan.clips`(분할 후 구간)를 호스트 분할 실행 계층에 전달한다. 이 모듈은 실제 분할을 수행하지 않는다.
   - `applied.ok === false`이면 `reason`(`no_approved_cuts`/`invalid_apply_plan`)과 `plan.issues`를 배지로 표시한다.
   - 실제 클립 분할은 기존 `clip-split-merge-ui`의 `splitClip`을 승인된 컷 순서대로 호출하거나 호스트 타임라인 분할 커맨드에 위임한다.
4. **저장·복원**
   - 프로젝트/세션 저장 시 `serializeSceneCutReviewState(state)` 문자열을 저장하고, 복원 시 `deserializeSceneCutReviewState`를 사용한다.
   - 손상/버전 불일치 시 `SceneCutReviewError.code`로 구분해 빈 상태로 폴백한다.
5. **AI/API·MCP**
   - `runSceneCutReviewRecipe` 또는 `executeSceneCutReviewOp`로 UI와 동일한 순수 전이를 호출한다.
   - 결과 `plan`은 `buildSceneCutApplyPlan`과 동일하며, `view`로 UI와 같은 아이콘 중심 뷰를 얻는다.

## 플랫폼 원칙 (맥 기준)

- 경로·인코더·단축키·OS 분기 코드가 없다. 플랫폼 의존 코드는 0곳이며 맥 전용 부분도 없다.
- 상대 import `./scene-detect-split-ui.mjs` 1곳만 본체 `src/modules/` 배치와 동일하다.
- Windows·Linux 빌드·테스트는 이번 작업 범위에서 수행하지 않았다.

## export 이름 충돌 확인

- 이 모듈의 공개 export 23개:
  `SCENE_CUT_REVIEW_VERSION`, `SCENE_CUT_REVIEW_KIND`, `SCENE_CUT_REVIEW_ERROR_CODES`, `SCENE_CUT_REVIEW_ICONS`,
  `SCENE_CUT_REVIEW_OPS`, `SceneCutReviewError`, `createSceneCutReviewState`, `setSceneCutThreshold`,
  `setSceneCutDecision`, `approveSceneCutCandidate`, `rejectSceneCutCandidate`, `toggleSceneCutApproval`,
  `approveAllSceneCuts`, `rejectAllSceneCuts`, `selectSceneCutCandidate`, `undoSceneCutReview`,
  `buildSceneCutApplyPlan`, `applySceneCutReview`, `getSceneCutReviewView`, `executeSceneCutReviewOp`,
  `runSceneCutReviewRecipe`, `serializeSceneCutReviewState`, `deserializeSceneCutReviewState`.
- 본체 `src/modules/` 224개 `.mjs`의 선언·re-export와 겹침 0건(스크립트 대조).
- 기존 `scene-detect-split-ui.mjs`의 export는 재수출하지 않고 내부 import만 하므로 충돌 없다.

## 테스트 증거

- 실행: 통합 저장소 루트에서 `node --test` 및 `node --test tests/scene-cut-review-ui.test.mjs`
- 결과: 모듈 자체 테스트 12/12 통과, `tests/index.test.mjs` 네임스페이스 테스트 포함 전체 통과(`EXIT:0` 증거는 `INTEGRATION-REPORT.md` 참고)
- 범위: planner 입력 정규화·최소 간격 병합/제외·임계값 자동 결정, 기존 review state 래핑, 임계값 재계산·수동 결정 보존,
  단건 승인/거부/토글/선택·오류, 일괄 승인/거부·되돌리기, 승인분 전용 적용 계획 정렬·중복 제거, 적용 스냅샷·멱등·무효화,
  아이콘 중심 뷰·액션·카운트, 레시피 순차 실행·실패 중단·선택적 단계, 직렬화 왕복·손상/버전/리뷰/적용 오류, 입력 불변성.

## GLM 사후 검수 대상 표시

> **GLM 사후 검수 대상** — OpenCode Go 경유 `opencode-go/glm-5.3-flash`로 검수한다.
> Z.AI GLM Coding Plan 경로는 사용하지 않는다. GLM 통과 전 `main` 병합·push 금지.

검수 초점:
1. 기존 `scene-detect-split-ui` 재사용이 중복 구현 없이 이뤄졌는지(임계값·최소 간격 병합·승인 상태·분할 계획 재사용)
2. 신뢰도 임계값 필터와 최소 간격 미만 후보 병합/제외가 기존 모듈 경유로 일관되게 동작하는지
3. 승인 토글·일괄 승인/거부·되돌리기와 적용 계획(정렬·중복 제거·승인분 전용) 경계
4. `applied` 스냅샷의 멱등성·리뷰 변경 시 무효화, 실제 분할과의 분리
5. AI 레시피/MCP 순수 함수 경계와 직렬화 왕복·오류 코드 처리
6. 아이콘 중심 뷰 모델이 디자인 원칙(아이콘 중심 심플 UI)에 맞는지
7. export 이름 충돌 0건 및 `node --test` 12/12 통과 증거(`node-test.log`)
