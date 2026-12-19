# 몬타컷 완료 모듈 브랜치 통합 배치 EJ 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ej` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: EI (`cb/integrate-20261220-ei`, HEAD `3e334b10440f88a4b5ed53baf66cdc54391f2a2a`, EI 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-ej`
- 기준선 준비 커밋: `bf7d764f39e371e553fec84051b9cbc820762c2d` (`chore: prepare batch EJ baseline (no new modules)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (`docs: record batch EJ integration report`, 최종 HEAD, 해시는 `git log`와 `~/cb-work/logs/monta-integrate-batch-ej.log`에 기재)
- 본체 main 수정·병합·push 없음 (EI 로컬 저장소 복제 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**EI(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **0개**
- 누적 구조(EJ): `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·export 대상 파일 누락 0·런타임 export 키 264개 고유), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 전체 테스트: `node --test` **6666/6666 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **243/243 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 EJ 절을 추가해 신규 모듈 0개·EI 승계 본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 EI 보고서 커밋 `3e334b1` 2026-12-20 08:13:49 (+0900), EI 독립 검수 완료 08:15.
- 탐색 대상: `~/cb-work/` 전체에서 EI 보고서 커밋(08:13:49) 이후 실행 시점(2026-12-20 08:16)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- EI 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(08:13:49) 이후 수정된 파일은 `logs/monta-integrate-batch-ei.log`·`logs/monta-integrate-batch-ej.log`·`logs/monta-review-batch-ei.log`, `prompts/`, `monta-integrate-batch-ej/`(본 배치)뿐이며 모듈 관련 파일 **0개**다.
  - 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ei/`(EI 독립 검수, 모듈 아님), `monta-integrate-batch-ej/`(본 배치)뿐이다.
  - `logs/`에서 08:13:49 이후 갱신된 로그는 `monta-review-batch-ei.log`(08:15, EI 독립 검수, 말미 `EXIT:0`), `monta-integrate-batch-ej.log`(08:16, 본 배치)뿐이다. EI 이후 신규 모듈 완료 로그(`*ui-prep*.log` 등)는 없다.
- EI 저장소(`monta-integrate-batch-ei`) 최신 커밋은 EI 보고서 커밋 `3e334b1`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-ei` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 3건(보고서 커밋 해시 미기재·`docs/modules` 파일명 불일치 승계·커밋 author 메타데이터)이며 조치 불요이므로 EI 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 없음).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| EI 이후 신규 완료 모듈 | 없음 | 기준 시각(08:13:49) 이후 수정된 모듈 소스·테스트·문서 파일 0개, 신규 모듈 완료 로그 0개 | 신규 통합 0개 |
| `aiEditPlanPreview` (EE) | 기통합 | `src/modules/ai-edit-plan-preview-ui.mjs` 존재, EI 기준선 `3e334b1`에 포함 | 재통합 안 함 |
| A~EI 누적 264개 모듈 | 기통합 | EI 기준선 `3e334b1`에 포함 | 재통합 안 함 |
| 미완료 신규 모듈 | 없음 | EI 이후 신규 모듈 디렉토리·소스 파일 0개 | 제외 사유 없음 |
| 기존 빈 디렉토리 3건 (`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`) | 미완료/산출물 없음 | 각 디렉토리 빈 상태(0 엔트리), 완료 모듈 산출물 없음(EI 보고서 승계) | 제외 사유: 산출물 없음 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `3e334b1` 대비 기준선 준비 커밋 `bf7d764` 변경: `package.json`(작업 이름 `monta-integrate-batch-ei` → `monta-integrate-batch-ej`) 1줄, `INTEGRATION.md` 최상단 배치 EJ 절 24줄 추가. 기존 모듈 소스·테스트·문서·`src/index.mjs`·`tests/index.test.mjs` 변경 없음.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **264**개·고유 네임스페이스 264개·고유 대상 경로 264개·export 대상 파일 누락 0개, 런타임 export 키 264개 고유(누락 0·초과 0).
  - `tests/index.test.mjs` 네임스페이스 목록 264개와 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 0개(기존 EI 기준선 파일 그대로).
- 플랫폼·디자인 원칙: 기존 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙에 따라 기존 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/ej-full-test.log`, 말미 `EXIT:0` 기록)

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

- `node --test tests/index.test.mjs` → **243/243 통과, 실패 0, EXIT:0** (로그 `/tmp/ej-index-test.log`)
- 구조 검증: `src/modules/` 264개 엔트리, `src/index.mjs` `export * as` 264개, 런타임 export 키 264 고유, export 대상 파일 누락 0, `tests/` 266개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 264개.

## 2. 누적 구조

| 항목 | EJ 값 | EI 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 264 | 264 | 0 |
| `src/index.mjs` export | 264 | 264 | 0 |
| `tests/` 엔트리 | 266 | 266 | 0 |
| `docs/modules/` 문서 | 264 | 264 | 0 |
| 전체 테스트 통과 | 6666/6666 | 6666/6666 | 0 |
| `tests/index.test.mjs` 통과 | 243/243 | 243/243 | 0 |

## 3. 제외 사유

- EI 이후 미완료 신규 모듈: 없음(신규 모듈 후보·완료 로그 0개).
- 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`): 산출물 없음으로 제외.
- A~EI 누적 264개 모듈(`aiEditPlanPreview` 포함): 이미 통합되어 중복 통합 제외.
- `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음.

## 4. 본체 연결 지점

- 신규 모듈이 없어 EI까지의 연결 지점을 그대로 유지한다. 대표 흐름: `aiEditPlanPreview`의 `createEditPlan` → `buildEditPlanView` → 승인/제외 → `getExecutableEditPlanSteps` → `createEditPlanCheckpointRequest` → `history-panel`의 `pushCommand` → `markEditPlanStepExecuted`/`markEditPlanStepFailed`.
- 세부 계약은 `INTEGRATION.md` 최상단 배치 EJ 절과 배치 EI·EH·EE 절, `docs/modules/ai-edit-plan-preview-ui.md`를 따른다.
- 브랜치 `cb/integrate-20261220-ej`, 기준선 준비 커밋 `bf7d764`, 보고서 커밋은 최종 HEAD.

## 5. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**: 이 EJ 통합 결과(`cb/integrate-20261220-ej`, 기준선 준비 커밋 `bf7d764`, 보고서 커밋 최종 HEAD)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` EJ 절 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **GLM 통과 전 main 병합·push 금지.**
