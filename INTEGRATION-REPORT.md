# 몬타컷 완료 모듈 브랜치 통합 배치 EI 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-ei` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: EH (`cb/integrate-20261220-eh`, HEAD `be50d4358e30f06f04347349df20c19b776d0944`, EH 독립 검수 통과·수정 필요 0·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261220-ei`
- 기준선 준비 커밋: `f347f58c1dbd46617b3cf621a3f9a4bd32ff2b9e` (`chore: prepare batch EI baseline (no new modules)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋 (`docs: record batch EI integration report`, 최종 HEAD, 해시는 `git log`와 `~/cb-work/logs/monta-integrate-batch-ei.log`에 기재)
- 본체 main 수정·병합·push 없음 (EH 로컬 저장소 복제 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음(신규·변경 파일 기준, 일반 경로 `~/cb-work/...` 표기)

## 0. 결론

**EH(검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.** 미완료 신규 모듈은 없으며, 부적합한 새 모듈을 만들지 않았다.

- 신규 통합 모듈: **0개**
- 누적 구조(EI): `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·export 대상 파일 누락 0·런타임 export 키 264개 고유), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 전체 테스트: `node --test` **6666/6666 통과, 실패 0, EXIT:0**.
- `tests/index.test.mjs` 단독: **243/243 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 EI 절을 추가해 신규 모듈 0개·EH 승계 본체 연결 지점·제외 사유를 명시했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 EH 보고서 커밋 `be50d43` 2026-12-20 08:09:39 (+0900), EH 독립 검수 완료 08:11.
- 탐색 대상: `~/cb-work/` 전체에서 EH 보고서 커밋(08:09:39) 이후 실행 시점(2026-12-20 08:12~08:13)까지 생성·갱신된 디렉토리·파일과 `logs/` (prompts 제외, `.git` 제외, 통합/검수 저장소 클론 제외, `node_modules` 제외).
- EH 이후 갱신된 모듈 소스·테스트·데이터 전수 확인:
  - `~/cb-work/`에서 기준 시각(08:09:39) 이후 수정된 `*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`를 통합/검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 조건으로 스캔 → 모듈 관련 파일 **0개**(갱신 파일은 EH 독립 검수 보고서 `monta-review-batch-eh/REVIEW-REPORT.md`뿐).
  - 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-eh/`(EH 독립 검수, 모듈 아님), `monta-integrate-batch-ei/`(본 배치)뿐이다.
  - `logs/`에서 08:09:39 이후 갱신된 로그는 `monta-review-batch-eh.log`(08:12, EH 독립 검수, 말미 `EXIT:0`), `monta-integrate-batch-ei.log`(08:12, 본 배치)뿐이다. EH 이후 신규 모듈 완료 로그(`*ui-prep*.log` 등)는 없다.
- EH 저장소(`monta-integrate-batch-eh`) 최신 커밋은 EH 보고서 커밋 `be50d43`이며 이후 수정 커밋 없음. 작업 트리 clean.
- `monta-review-batch-eh` 검수 저장소 판정은 **통과**, 수정 필요 0·차단 0·비차단 참고 4건(탐색 로그 시각 표기·갱신 디렉토리 목록·보고서 커밋 해시 미기재·`docs/modules` 파일명 불일치 승계 및 커밋 author 메타데이터)이며 조치 불요이므로 EH 검수 지적 수정 커밋은 없다.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 후보 자체가 없음).

### 1-2. 통합·제외·중복 상세

| 단위 | 상태 | 증거 | 처리 |
|---|---|---|---|
| EH 이후 신규 완료 모듈 | 없음 | 기준 시각(08:09:39) 이후 수정된 모듈 소스·테스트·문서 파일 0개, 신규 모듈 완료 로그 0개 | 신규 통합 0개 |
| `aiEditPlanPreview` (EE) | 기통합 | `src/modules/ai-edit-plan-preview-ui.mjs` 존재, EH 기준선 `be50d43`에 포함 | 재통합 안 함 |
| A~EH 누적 264개 모듈 | 기통합 | EH 기준선 `be50d43`에 포함 | 재통합 안 함 |
| 미완료 신규 모듈 | 없음 | EH 이후 신규 모듈 디렉토리·소스 파일 0개 | 제외 사유 없음 |
| 기존 빈 디렉토리 3건 (`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`) | 미완료/산출물 없음 | 각 디렉토리 빈 상태(0 엔트리), 완료 모듈 산출물 없음(EH 보고서 승계) | 제외 사유: 산출물 없음 |

### 1-3. 기준선 대조·export 충돌 확인

- 기준선 `be50d43` 대비 기준선 준비 커밋 `f347f58` 변경: `package.json`(작업 이름 `monta-integrate-batch-eh` → `monta-integrate-batch-ei`) 1줄, `INTEGRATION.md` 최상단 배치 EI 절 24줄 추가. 기존 모듈 소스·테스트·문서·`src/index.mjs`·`tests/index.test.mjs` 변경 없음.
- export 이름 충돌 없음:
  - `src/index.mjs` `export * as` **264**개·고유 네임스페이스 264개·고유 대상 경로 264개·export 대상 파일 누락 0개, 런타임 export 키 264개 고유(누락 0·초과 0).
  - `tests/index.test.mjs` 네임스페이스 목록 264개와 런타임 export 목록 일치(누락 0·초과 0).
- 파일명 충돌 없음: 신규 파일 0개(기존 EH 기준선 파일 그대로).
- 플랫폼·디자인 원칙: 기존 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행). 아이콘 중심 심플 UI 원칙에 따라 기존 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

### 1-4. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/ei-full-test.log`, 말미 `EXIT:0` 기록)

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

- `node --test tests/index.test.mjs` → **243/243 통과, 실패 0, EXIT:0** (로그 `/tmp/ei-index-test.log`)
- 구조 검증: `src/modules/` 264개 엔트리, `src/index.mjs` `export * as` 264개, 런타임 export 키 264 고유, export 대상 파일 누락 0, `tests/` 266개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` 264개.

## 2. 누적 구조

| 항목 | EI 값 | EH 값 | 변화 |
|---|---|---|---|
| `src/modules/` 엔트리 | 264 | 264 | 0 |
| `src/index.mjs` export | 264 | 264 | 0 |
| `tests/` 엔트리 | 266 | 266 | 0 |
| `docs/modules/` 문서 | 264 | 264 | 0 |
| 전체 테스트 통과 | 6666/6666 | 6666/6666 | 0 |
| `tests/index.test.mjs` 통과 | 243/243 | 243/243 | 0 |

## 3. 제외 사유

- EH 이후 미완료 신규 모듈: 없음(신규 모듈 후보·완료 로그 0개).
- 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`): 산출물 없음으로 제외.
- A~EH 누적 264개 모듈(`aiEditPlanPreview` 포함): 이미 통합되어 중복 통합 제외.
- `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음.

## 4. 본체 연결 지점

- 신규 모듈이 없어 EH까지의 연결 지점을 그대로 유지한다. 대표 흐름: `aiEditPlanPreview`의 `createEditPlan` → `buildEditPlanView` → 승인/제외 → `getExecutableEditPlanSteps` → `createEditPlanCheckpointRequest` → `history-panel`의 `pushCommand` → `markEditPlanStepExecuted`/`markEditPlanStepFailed`.
- 세부 계약은 `INTEGRATION.md` 최상단 배치 EI 절과 배치 EH·EG·EE 절, `docs/modules/ai-edit-plan-preview-ui.md`를 따른다.
- 브랜치 `cb/integrate-20261220-ei`, 기준선 준비 커밋 `f347f58`, 보고서 커밋은 최종 HEAD.

## 5. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상**: 이 EI 통합 결과(`cb/integrate-20261220-ei`, 기준선 준비 커밋 `f347f58`, 보고서 커밋 최종 HEAD)와 `INTEGRATION-REPORT.md`·`INTEGRATION.md` EI 절 변경분은 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **GLM 통과 전 main 병합·push 금지.**
