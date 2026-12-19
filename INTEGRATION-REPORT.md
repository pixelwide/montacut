# 몬타컷 완료 모듈 브랜치 통합 배치 EE 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ee` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: ED (`cb/integrate-20261220-ed`, HEAD `53b75d74cf3a2202ab49db03a5c1a75aa974a3e2`, ED 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-ee`
- 통합 커밋: `b9bc5462e56761e62a5609d4879c7310cdbf2255` (`feat: integrate batch EE ai edit plan preview UI module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (`docs: record batch EE integration report`, 최종 HEAD)
- 본체 main 수정·병합·push 없음 (ED 로컬 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**ED(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(AI 자율 편집 계획 미리보기·단계별 승인 UI 상태)를 중복 없이 통합했다.** 부적합한 새 모듈을 만들지 않았고, 미완료·기통합 모듈은 제외 사유와 함께 기록했다.

- 신규 통합 모듈: **1개** — 네임스페이스 `aiEditPlanPreview` (`src/modules/ai-edit-plan-preview-ui.mjs`, 공개 export 43개)
- 누적 구조(EE): `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·export 대상 파일 누락 0·런타임 export 키 264개 고유), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 전체 테스트: `node --test` **6666/6666 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **243/243 통과, 실패 0, EXIT:0**.
- 신규 모듈 단독 테스트: **23/23 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 EE 절을 추가해 신규 모듈 1개·본체 연결 지점·기존 모듈 재사용·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 ED 보고서 커밋 `53b75d7` 2026-12-20 07:38:33 (+0900).
- 탐색 대상: `~/cb-work/` 전체에서 ED 보고서 커밋(07:38:33) 이후 실행 시점(2026-12-20 07:52)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- ED 이후 갱신된 최상위 디렉토리는 `monta-ai-edit-plan-preview-ui-prep/`(신규 완료 모듈 1개), `logs/`, `prompts/`, `monta-review-batch-ed/`(ED 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-ee/`(본 배치)뿐이다.
- `logs/`에서 07:38:33 이후 갱신된 로그는 `monta-review-batch-ed.log`(07:40, ED 독립 검수, 말미 `EXIT:0`), `monta-ai-edit-plan-preview-ui-prep.log`(07:50, 신규 모듈 완료, 말미 `EXIT:0`), `monta-integrate-batch-ee.log`(본 배치)뿐이다.
- ED 저장소(`monta-integrate-batch-ed`) 최신 커밋은 ED 보고서 커밋 `53b75d7`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-ed` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 2건(보고서 커밋 해시 표기·`docs/modules` 파일명 불일치 승계)이며 조치 불요이므로 ED 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 정상 완료).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| `monta-ai-edit-plan-preview-ui-prep` | 완료 | 원본 로그 말미 `EXIT:0`, `tests/node-test.log` 23/23 통과, 소스·테스트·문서 산출 | 신규 통합 1개(`aiEditPlanPreview`) |
| `ai-edit-plan-preview-ui.mjs` | 신규 | `src/modules/ai-edit-plan-preview-ui.mjs`(1507줄), 공개 export 43개 | `src/modules/`에 복사·`src/index.mjs` export 추가 |
| `history-panel.mjs` | 기존 재사용 | 신규 모듈 원본 스냅샷이 ED 기준선 `src/modules/history-panel.mjs`와 `cmp` 바이트 동일 | 중복 추가 안 함, 상대 import 재사용 |
| A~ED 누적 263개 모듈 | 기통합 | ED 기준선 `53b75d7`에 포함 | 재통합 안 함 |
| 기존 빈 디렉토리 3건 (`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`) | 미완료/산출물 없음 | 각 디렉토리 빈 상태(0 엔트리), 완료 모듈 산출물 없음(ED 보고서 승계) | 제외 사유: 산출물 없음 |
| 미완료 신규 모듈 | 없음 | ED 이후 신규 모듈 디렉토리 중 완료 산출물 없는 신규 후보 0개 | 제외 사유 없음 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `53b75d7` 대비 통합 커밋 `b9bc546` 변경: 7파일(`INTEGRATION.md`, `package.json`, `src/index.mjs`, `tests/index.test.mjs`, `docs/modules/ai-edit-plan-preview-ui.md`, `src/modules/ai-edit-plan-preview-ui.mjs`, `tests/ai-edit-plan-preview-ui.test.mjs`).
- `docs/modules/ai-edit-plan-preview-ui.md`는 원본 `INTEGRATION.md`와 `cmp` 바이트 동일하다.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **264**개·고유 네임스페이스 264개·고유 대상 경로 264개·export 대상 파일 누락 0개, 런타임 export 키 264개 고유(누락 0·초과 0).
  - `tests/index.test.mjs` 네임스페이스 목록 264개와 런타임 export 목록 일치(누락 0·초과 0).
  - 신규 모듈 공개 export 43개·내부 중복 0개, 재사용 `history-panel.mjs` 공개 export 28개와 교집합 0개.
- 파일명 충돌 없음: 신규 파일 3개(`ai-edit-plan-preview-ui.mjs`, `ai-edit-plan-preview-ui.test.mjs`, `ai-edit-plan-preview-ui.md`) 모두 기존 파일과 충돌 없음.
- 플랫폼·디자인 원칙: 신규 모듈은 OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 아이콘 중심 심플 UI 원칙에 따라 단계별 `icon`/`statusIcon`·짧은 `typeLabel`/`statusLabel`·`can*`/`reason` 판정 사유를 제공하고 승인→실행 순서→체크포인트 흐름으로 구성한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/ee-full-test.log`, 말미 `EXIT:0` 기록)

```
ℹ tests 6666
ℹ suites 0
ℹ pass 6666
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **243/243 통과, 실패 0, EXIT:0** (로그 `/tmp/ee-index-test.log`)
- `node --test tests/ai-edit-plan-preview-ui.test.mjs` → **23/23 통과, 실패 0, EXIT:0** (로그 `/tmp/ee-module-test.log`)
- 구조 검증: `src/modules/` 264개 엔트리, `src/index.mjs` `export * as` 264개, 런타임 export 키 264 고유, export 대상 파일 누락 0, `tests/` 266개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 264개.

## 2. 누적 구조

| 항목 | EE 값 | ED 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 264 | 263 | +1 |
| `src/index.mjs` export | 264 | 263 | +1 |
| `tests/` 엔트리 | 266 | 265 | +1 |
| `docs/modules/` 문서 | 264 | 263 | +1 |
| 전체 테스트 | 6666/6666 통과 | 6642/6642 통과 | +24 |
| `tests/index.test.mjs` | 243/243 통과 | 242/242 통과 | +1 |

## 3. 제외 사유 요약

- **미완료 모듈**: ED 이후 미완료로 남은 신규 모듈 후보 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **`failed` 표시 후 완료 취급**: 해당 신규 단위 없음(`monta-ai-edit-plan-preview-ui-prep`는 정상 완료 로그 `EXIT:0`·23/23 통과).
- **중복 제외**: A~ED 누적 263개 모듈과 기존 `history-panel.mjs`는 재통합하지 않는다.
- **ED 검수 지적 수정 커밋 없음**: ED HEAD `53b75d7` 이후 추가 커밋 없음, `monta-review-batch-ed` 판정 통과(수정 필요 0·차단 0·비차단 참고 2건, 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 EE` 절에 신규 모듈 본체 연결 지점을 명시했다:
  1. AI API·MCP·레시피 응답을 `createEditPlan({ planId, title, source, createdAt, steps })`에 매핑, 검증 실패는 `AiEditPlanError.code`로 분기.
  2. 미리보기 패널은 `buildEditPlanView(plan)`의 `summary`·`executableStepIds`·`steps[]`를 그대로 바인딩(단계별 `icon`/`statusIcon`·`typeLabel`/`statusLabel`·`description`·`targetClip`·`expectedChange`·`reason`).
  3. 단계별 버튼은 `approveEditPlanStep`/`excludeEditPlanStep`/`resetEditPlanStep`/`retryFailedEditPlanStep`에 연결하고 활성 판정은 뷰의 `can*` 또는 `evaluateEditPlanStep` 사용.
  4. 전체 버튼은 `approveAllEditPlanSteps`/`excludeAllEditPlanSteps`에 연결(`executed` 단계 보존).
  5. 실행 순서는 `getExecutableEditPlanSteps`/`getExecutableEditPlanStepIds`, 실행 전 `createEditPlanCheckpointRequest`의 `historyCommand`를 기존 `history-panel.pushCommand`에 전달, 실행 결과는 `markEditPlanStepExecuted`/`markEditPlanStepFailed`로 반영.
  6. AI·MCP 경계는 `queryEditPlan`/`evaluateEditPlanStep`/`evaluateEditPlanApproval`/`executeEditPlanCommand`/`runEditPlanRecipe`/`runEditPlanIntent`/`AI_EDIT_PLAN_API`, 저장·복원은 `serializeEditPlan`/`deserializeEditPlan`.
  7. 기존 `src/modules/history-panel.mjs`를 상대 import로 재사용(ED 기준선과 바이트 동일, 재수출 없음). 플랫폼 의존 코드 없음(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- 상세 계약은 `docs/modules/ai-edit-plan-preview-ui.md`에 원본 `INTEGRATION.md`를 바이트 동일하게 보존했다.

## 5. GLM 사후 검수 대상

- 이 EE 통합 결과(`cb/integrate-20261220-ee`, 통합 커밋 `b9bc546`, 보고서 커밋 최종 HEAD)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` EE 절·통합 커밋(`b9bc546`) 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다(Z.AI GLM Coding Plan 경로 미사용).
- **GLM 통과 전 main 병합·push 금지.**
