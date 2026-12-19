# 몬타컷 완료 모듈 브랜치 통합 배치 EH 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-eh` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: EG (`cb/integrate-20261220-eg`, HEAD `3914d0a7302893c9f62d290c36509a491a309c68`, EG 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-eh`
- 기준선 준비 커밋: `39595ba7bf6120c806ad196669c45750f452ab9e` (`chore: prepare batch EH baseline (no new modules)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (`docs: record batch EH integration report`, 최종 HEAD, 해시는 `git log`와 `~/cb-work/logs/monta-integrate-batch-eh.log`에 기재)
- 본체 main 수정·병합·push 없음 (EG 로컬 저장소 복제 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**EG(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **0개**
- 누적 구조(EH): `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·export 대상 파일 누락 0·런타임 export 키 264개 고유), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 전체 테스트: `node --test` **6666/6666 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **243/243 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 EH 절을 추가해 신규 모듈 0개·EG 승계 본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 EG 보고서 커밋 `3914d0a` 2026-12-20 08:03:09 (+0900), EG 독립 검수 완료 08:05.
- 탐색 대상: `~/cb-work/` 전체에서 EG 보고서 커밋(08:03:09) 이후 실행 시점(2026-12-20 08:08~08:10)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- EG 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(07:58:14, EG 탐색 기준) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → **0개**.
  - 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ef/`(EF 독립 검수, 모듈 아님), `monta-review-batch-eg/`(EG 독립 검수, 모듈 아님), `monta-integrate-batch-eh/`(본 배치)뿐이다.
  - `logs/`에서 07:58:14 이후 갱신된 로그는 `monta-integrate-batch-ef.log`(07:58), `monta-review-batch-ef.log`(08:00, EF 독립 검수, 말미 `EXIT:0`), `monta-integrate-batch-eg.log`(08:03, EG 통합, 말미 `EXIT:0`), `monta-review-batch-eg.log`(08:05, EG 독립 검수, 말미 `EXIT:0`), `monta-integrate-batch-eh.log`(08:07, 본 배치)뿐이다.
  - EG 이후 신규 모듈 완료 로그(`*ui-prep*.log` 등)는 없다.
- EG 저장소(`monta-integrate-batch-eg`) 최신 커밋은 EG 보고서 커밋 `3914d0a`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-eg` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 4건(탐색 로그 목록·디렉토리 mtime 표기·보고서 커밋 해시 미기재·`docs/modules` 파일명 불일치 승계 및 커밋 author 메타데이터)이며 조치 불요이므로 EG 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 없음).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| EG 이후 신규 완료 모듈 | 없음 | 기준 시각(07:58:14) 이후 수정된 모듈 소스·테스트·문서 파일 0개, 신규 모듈 완료 로그 0개 | 신규 통합 0개 |
| `aiEditPlanPreview` (EE) | 기통합 | `src/modules/ai-edit-plan-preview-ui.mjs` 존재, EG 기준선 `3914d0a`에 포함 | 재통합 안 함 |
| A~EG 누적 264개 모듈 | 기통합 | EG 기준선 `3914d0a`에 포함 | 재통합 안 함 |
| 미완료 신규 모듈 | 없음 | EG 이후 신규 모듈 디렉토리·소스 파일 0개 | 제외 사유 없음 |
| 기존 빈 디렉토리 3건 (`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`) | 미완료/산출물 없음 | 각 디렉토리 빈 상태(0 엔트리), 완료 모듈 산출물 없음(EG 보고서 승계) | 제외 사유: 산출물 없음 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `3914d0a` 대비 기준선 준비 커밋 `39595ba` 변경: `package.json`(작업 이름 `monta-integrate-batch-eg` → `monta-integrate-batch-eh`) 1줄, `INTEGRATION.md` 최상단 배치 EH 절 24줄 추가. 기존 모듈 소스·테스트·문서·`src/index.mjs`·`tests/index.test.mjs` 변경 없음.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **264**개·고유 네임스페이스 264개·고유 대상 경로 264개·export 대상 파일 누락 0개, 런타임 export 키 264개 고유(누락 0·초과 0).
  - `tests/index.test.mjs` 네임스페이스 목록 264개와 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 0개(기존 EG 기준선 파일 그대로).
- 플랫폼·디자인 원칙: 기존 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙에 따라 기존 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/eh-full-test.log`, 말미 `EXIT:0` 기록)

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

- `node --test tests/index.test.mjs` → **243/243 통과, 실패 0, EXIT:0** (로그 `/tmp/eh-index-test.log`)
- 구조 검증: `src/modules/` 264개 엔트리, `src/index.mjs` `export * as` 264개, 런타임 export 키 264 고유, export 대상 파일 누락 0, `tests/` 266개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 264개.

## 2. 누적 구조

| 항목 | EH 값 | EG 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 264 | 264 | 0 |
| `src/index.mjs` export | 264 | 264 | 0 |
| `tests/` 엔트리 | 266 | 266 | 0 |
| `docs/modules/` 문서 | 264 | 264 | 0 |
| 전체 테스트 | 6666/6666 통과 | 6666/6666 통과 | 0 |
| `tests/index.test.mjs` | 243/243 통과 | 243/243 통과 | 0 |

## 3. 제외 사유 요약

- **미완료 모듈**: EG 이후 미완료로 남은 신규 모듈 후보 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **`failed` 표시 후 완료 취급**: 해당 신규 단위 없음(신규 후보 자체가 없음).
- **중복 제외**: A~EG 누적 264개 모듈(`aiEditPlanPreview` 포함)은 재통합하지 않는다.
- **EG 검수 지적 수정 커밋 없음**: EG HEAD `3914d0a` 이후 추가 커밋 없음, `monta-review-batch-eg` 판정 통과(수정 필요 0·차단 0·비차단 참고 4건, 조치 불요).

## 4. 본체 연결 지점

- `INTEGRATION.md` 최상단 `배치 EH` 절에 신규 모듈 0개와 EG 승계 본체 연결 지점을 명시했다. 신규 모듈이 없으므로 EG·EF·EE 절의 `aiEditPlanPreview` 연결 지점을 그대로 유지한다:
  1. AI API·MCP·레시피 응답을 `createEditPlan({ planId, title, source, createdAt, steps })`에 매핑, 검증 실패는 `AiEditPlanError.code`로 분기.
  2. 미리보기 패널은 `buildEditPlanView(plan)`의 `summary`·`executableStepIds`·`steps[]`를 그대로 바인딩(단계별 `icon`/`statusIcon`·`typeLabel`/`statusLabel`·`description`·`targetClip`·`expectedChange`·`reason`).
  3. 단계별 버튼은 `approveEditPlanStep`/`excludeEditPlanStep`/`resetEditPlanStep`/`retryFailedEditPlanStep`에 연결하고 활성 판정은 뷰의 `can*` 또는 `evaluateEditPlanStep` 사용.
  4. 전체 버튼은 `approveAllEditPlanSteps`/`excludeAllEditPlanSteps`에 연결(`executed` 단계 보존).
  5. 실행 순서는 `getExecutableEditPlanSteps`/`getExecutableEditPlanStepIds`, 체크포인트는 `createEditPlanCheckpointRequest` 결과를 기존 `history-panel`의 `pushCommand`에 전달, 실행 결과는 `markEditPlanStepExecuted`/`markEditPlanStepFailed`로 반영.
  6. 저장·복원은 `serializeEditPlan`/`deserializeEditPlan`, 순수 경계는 `queryEditPlan`/`evaluateEditPlanStep`/`evaluateEditPlanApproval`/`executeEditPlanCommand`/`runEditPlanRecipe`/`runEditPlanIntent` + `AI_EDIT_PLAN_API` 사용.

## 5. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**: 본 EH 통합 결과(`cb/integrate-20261220-eh`, 기준선 준비 커밋 `39595ba`, 보고서 커밋 본 문서 포함 docs 커밋)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` EH 절·기준선 준비 커밋(`39595ba`) 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **GLM 통과 전 main 병합·push 금지.**
