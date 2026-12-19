# 몬타컷 통합 배치 EJ — 본체 연결 지점

기준: 배치 EI(`cb/integrate-20261220-ei`, HEAD `3e334b10440f88a4b5ed53baf66cdc54391f2a2a`, EI 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.
- `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 본체 연결 지점은 아래 배치 EI·EH·EG·EF·EE·ED·EC·EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EI 검수(`monta-review-batch-ei`, 2026-12-20 08:15) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3)이라 EI 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 EJ 신규 모듈 (0개)

- EI 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 264개와 `tests/index.test.mjs` 네임스페이스 목록 264개를 그대로 유지한다.

### 배치 EJ 확인 사항

- **신규 통합 0개**: EI 보고서 커밋(`3e334b1`, 2026-12-20 08:13:49 +0900) 이후 실행 시점(2026-12-20 08:16)까지 `~/cb-work/`에서 수정된 모듈 소스·테스트·데이터 파일(`*.mjs`/`*.js`/`*.json`/`*.md`/`*.py`, 통합·검수 저장소·프롬프트·로그 제외)은 0개다. 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ei/`(EI 독립 검수, 모듈 아님), `monta-integrate-batch-ej/`(본 배치)뿐이다.
- **EI 검수 지적 수정 커밋 없음**: `monta-review-batch-ei` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 3건은 조치 불요)이라 EI 기준선 이후 추가 수정 커밋이 없다. EI 브랜치 HEAD는 `3e334b1`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~EI 누적 264개 모듈(`aiEditPlanPreview` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음.
- **본체 연결 지점**: 신규 모듈이 없어 EI까지의 연결 지점(특히 `aiEditPlanPreview`의 `createEditPlan` → `buildEditPlanView` → 승인/제외 → `getExecutableEditPlanSteps` → `createEditPlanCheckpointRequest` → `history-panel`의 `pushCommand` → `markEditPlanStepExecuted`/`markEditPlanStepFailed`)을 그대로 유지한다. 자세한 계약은 아래 배치 EI·EH·EE 절과 `docs/modules/ai-edit-plan-preview-ui.md`를 따른다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EI — 본체 연결 지점

기준: 배치 EH(`cb/integrate-20261220-eh`, HEAD `be50d4358e30f06f04347349df20c19b776d0944`, EH 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.
- `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 본체 연결 지점은 아래 배치 EH·EG·EF·EE·ED·EC·EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EH 검수(`monta-review-batch-eh`, 2026-12-20 08:11) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 4)이라 EH 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 EI 신규 모듈 (0개)

- EH 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 264개와 `tests/index.test.mjs` 네임스페이스 목록 264개를 그대로 유지한다.

### 배치 EI 확인 사항

- **신규 통합 0개**: EH 보고서 커밋(`be50d43`, 2026-12-20 08:09:39 +0900) 이후 실행 시점(2026-12-20 08:12)까지 `~/cb-work/`에서 수정된 모듈 소스·테스트·데이터 파일(`*.mjs`/`*.js`/`*.json`/`*.md`/`*.py`, 통합·검수 저장소·프롬프트·로그 제외)은 0개다. 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-eh/`(EH 독립 검수, 모듈 아님), `monta-integrate-batch-ei/`(본 배치)뿐이다.
- **EH 검수 지적 수정 커밋 없음**: `monta-review-batch-eh` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 4건은 조치 불요)이라 EH 기준선 이후 추가 수정 커밋이 없다. EH 브랜치 HEAD는 `be50d43`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~EH 누적 264개 모듈(`aiEditPlanPreview` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음.
- **본체 연결 지점**: 신규 모듈이 없어 EH까지의 연결 지점(특히 `aiEditPlanPreview`의 `createEditPlan` → `buildEditPlanView` → 승인/제외 → `getExecutableEditPlanSteps` → `createEditPlanCheckpointRequest` → `history-panel`의 `pushCommand` → `markEditPlanStepExecuted`/`markEditPlanStepFailed`)을 그대로 유지한다. 자세한 계약은 아래 배치 EH·EG·EE 절과 `docs/modules/ai-edit-plan-preview-ui.md`를 따른다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EH — 본체 연결 지점

기준: 배치 EG(`cb/integrate-20261220-eg`, HEAD `3914d0a7302893c9f62d290c36509a491a309c68`, EG 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.
- `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 본체 연결 지점은 아래 배치 EG·EF·EE·ED·EC·EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EG 검수(`monta-review-batch-eg`, 2026-12-20 08:05) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 4)이라 EG 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 EH 신규 모듈 (0개)

- EG 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 264개와 `tests/index.test.mjs` 네임스페이스 목록 264개를 그대로 유지한다.

### 배치 EH 확인 사항

- **신규 통합 0개**: EG 보고서 커밋(`3914d0a`, 2026-12-20 08:03:09 +0900) 이후 실행 시점(2026-12-20 08:08~08:10)까지 `~/cb-work/`에서 수정된 모듈 소스·테스트·데이터 파일(`*.mjs`/`*.js`/`*.json`/`*.md`/`*.py`, 통합·검수 저장소·프롬프트·로그 제외)은 0개다. 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ef/`·`monta-review-batch-eg/`(독립 검수, 모듈 아님), `monta-integrate-batch-eh/`(본 배치)뿐이다.
- **EG 검수 지적 수정 커밋 없음**: `monta-review-batch-eg` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 4건은 조치 불요)이라 EG 기준선 이후 추가 수정 커밋이 없다. EG 브랜치 HEAD는 `3914d0a`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~EG 누적 264개 모듈(`aiEditPlanPreview` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음.
- **본체 연결 지점**: 신규 모듈이 없어 EG까지의 연결 지점(특히 `aiEditPlanPreview`의 `createEditPlan` → `buildEditPlanView` → 승인/제외 → `getExecutableEditPlanSteps` → `createEditPlanCheckpointRequest` → `history-panel`의 `pushCommand` → `markEditPlanStepExecuted`/`markEditPlanStepFailed`)을 그대로 유지한다. 자세한 계약은 아래 배치 EG·EF·EE 절과 `docs/modules/ai-edit-plan-preview-ui.md`를 따른다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EG — 본체 연결 지점

기준: 배치 EF(`cb/integrate-20261220-ef`, HEAD `9e11cf4835eb2bb533cdd4ab65f0d02a3c1b2758`, EF 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.
- `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 본체 연결 지점은 아래 배치 EF·EE·ED·EC·EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EF 검수(`monta-review-batch-ef`, 2026-12-20 08:00) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 4)이라 EF 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 EG 신규 모듈 (0개)

- EF 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 264개와 `tests/index.test.mjs` 네임스페이스 목록 264개를 그대로 유지한다.

### 배치 EG 확인 사항

- **신규 통합 0개**: EF 보고서 커밋(`9e11cf4`, 2026-12-20 07:58:14 +0900) 이후 실행 시점(2026-12-20 08:01~08:03)까지 `~/cb-work/`에서 수정된 모듈 소스·테스트·데이터 파일(`*.mjs`/`*.js`/`*.json`/`*.md`/`*.py`, 통합·검수 저장소·프롬프트·로그 제외)은 0개다. 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ef/`(EF 독립 검수, 모듈 아님), `monta-integrate-batch-eg/`(본 배치)뿐이다.
- **EF 검수 지적 수정 커밋 없음**: `monta-review-batch-ef` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 4건은 조치 불요)이라 EF 기준선 이후 추가 수정 커밋이 없다. EF 브랜치 HEAD는 `9e11cf4`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~EF 누적 264개 모듈(`aiEditPlanPreview` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음.
- **본체 연결 지점**: 신규 모듈이 없어 EF까지의 연결 지점(특히 `aiEditPlanPreview`의 `createEditPlan` → `buildEditPlanView` → 승인/제외 → `getExecutableEditPlanSteps` → `createEditPlanCheckpointRequest` → `history-panel`의 `pushCommand` → `markEditPlanStepExecuted`/`markEditPlanStepFailed`)을 그대로 유지한다. 자세한 계약은 아래 배치 EF·EE 절과 `docs/modules/ai-edit-plan-preview-ui.md`를 따른다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EF — 본체 연결 지점

기준: 배치 EE(`cb/integrate-20261220-ee`, HEAD `ab67ee1c7f4a10e7e537a975085d6aeca4e61f22`, EE 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 264개 구조를 그대로 승계했다.
- `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 본체 연결 지점은 아래 배치 EE·ED·EC·EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EE 검수(`monta-review-batch-ee`, 2026-12-20 07:56) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3)이라 EE 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 EF 신규 모듈 (0개)

- EE 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 264개와 `tests/index.test.mjs` 네임스페이스 목록 264개를 그대로 유지한다.

### 배치 EF 확인 사항

- **신규 통합 0개**: EE 보고서 커밋(`ab67ee1`, 2026-12-20 07:54:12 +0900) 이후 실행 시점(2026-12-20 07:57)까지 `~/cb-work/`에서 수정된 모듈 소스·테스트·데이터 파일(`*.mjs`/`*.js`/`*.json`/`*.md`/`*.py`, 통합·검수 저장소·프롬프트·로그 제외)은 0개다. 같은 기간 갱신된 최상위 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ee/`(EE 독립 검수, 모듈 아님), `monta-integrate-batch-ef/`(본 배치)뿐이다.
- **EE 검수 지적 수정 커밋 없음**: `monta-review-batch-ee` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 3건은 조치 불요)이라 EE 기준선 이후 추가 수정 커밋이 없다. EE 브랜치 HEAD는 `ab67ee1`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~EE 누적 264개 모듈(`aiEditPlanPreview` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음.
- **본체 연결 지점**: 신규 모듈이 없어 EE까지의 연결 지점(특히 `aiEditPlanPreview`의 `createEditPlan` → `buildEditPlanView` → 승인/제외 → `getExecutableEditPlanSteps` → `createEditPlanCheckpointRequest` → `history-panel`의 `pushCommand` → `markEditPlanStepExecuted`/`markEditPlanStepFailed`)을 그대로 유지한다. 자세한 계약은 아래 배치 EE 절과 `docs/modules/ai-edit-plan-preview-ui.md`를 따른다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EE — 본체 연결 지점

기준: 배치 ED(`cb/integrate-20261220-ed`, HEAD `53b75d74cf3a2202ab49db03a5c1a75aa974a3e2`, ED 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(AI 자율 편집 계획 미리보기·단계별 승인 UI 상태)를 중복 없이 통합했다.
- `src/modules/` **264**개 엔트리, `src/index.mjs` **264**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **266**개 엔트리(`*.test.mjs` 239개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **264**개 문서.
- 본체 연결 지점은 아래 배치 EE 표와 `docs/modules/ai-edit-plan-preview-ui.md`의 원본 계약, 이어지는 배치 ED·EC·EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- ED 검수(`monta-review-batch-ed`, 2026-12-20 07:39) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 ED 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 신규 모듈은 단계별 `icon`/`statusIcon`, 짧은 `typeLabel`/`statusLabel`, `can*`/`reason` 판정 사유를 제공하고, 메뉴·작업 흐름은 승인→실행 순서→체크포인트 흐름으로 한눈에 보이게 구성한다.

## 배치 EE 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `aiEditPlanPreview` | `src/modules/ai-edit-plan-preview-ui.mjs` (단일 파일, 공개 export 43개) | `docs/modules/ai-edit-plan-preview-ui.md` |

### 배치 EE 신규 모듈 본체 연결 지점

1. **AI API·MCP·레시피 → 계획 생성**
   - 응답의 단계 목록을 `createEditPlan({ planId, title, source, createdAt, steps })`에 매핑한다. 한국어 타입 별칭은 정규화되고, 검증 실패는 `AiEditPlanError.code`로 분기한다.
2. **미리보기 패널 렌더링**
   - `buildEditPlanView(plan)`의 `summary`·`executableStepIds`·`steps[]`를 그대로 바인딩한다. 각 단계는 `icon`/`statusIcon`·짧은 `typeLabel`/`statusLabel`·`description`·`targetClip`·`expectedChange`·`reason`을 제공한다.
3. **단계별 조작 버튼**
   - 승인 `approveEditPlanStep(plan, id)`, 제외 `excludeEditPlanStep(plan, id)`, 되돌리기 `resetEditPlanStep(plan, id)`, 재시도 `retryFailedEditPlanStep(plan, id)`를 연결하고 버튼 활성 상태는 뷰의 `canApprove/canExclude/canReset/canRetry` 또는 `evaluateEditPlanStep(plan, id)`로 판정한다.
4. **전체 승인·전체 제외 버튼**
   - `approveAllEditPlanSteps(plan)` / `excludeAllEditPlanSteps(plan)`을 연결한다. 이미 `executed`인 단계는 유지하고 실행 전 단계만 일괄 변경한다.
5. **실행 순서 추출·체크포인트·실행 결과 반영**
   - 승인 단계만 실행 순서로 `getExecutableEditPlanSteps(plan)` / `getExecutableEditPlanStepIds(plan)`을 사용한다.
   - 실행 전 `createEditPlanCheckpointRequest(plan, { now, label?, kind? })`로 만든 `historyCommand`를 기존 `history-panel`의 `pushCommand(history, historyCommand)`에 그대로 전달해 되돌리기 지점을 만든다(중복 undo 구현 없음).
   - 실행 성공 `markEditPlanStepExecuted(plan, id, { at })`, 실패 `markEditPlanStepFailed(plan, id, { at, error })`로 상태를 반영한다.
6. **AI·MCP 순수 경계 / 저장·복원**
   - 조회 `queryEditPlan`, 판정 `evaluateEditPlanStep`/`evaluateEditPlanApproval`, 명령 `executeEditPlanCommand`, 레시피 `runEditPlanRecipe`, 의도 라우팅 `runEditPlanIntent` + `AI_EDIT_PLAN_API`를 사용한다.
   - `serializeEditPlan(plan)` / `deserializeEditPlan(input)`으로 버전 1 JSON을 저장·복원하며 의존성 불일치 저장본을 결정적으로 보정한다.
7. **기존 모듈 재사용 (중복 구현 없음) / 플랫폼 경계**
   - `src/modules/history-panel.mjs`(`DEFAULT_KIND`, `createHistoryState`, `pushCommand`)를 상대 import로 재사용한다. 기존 ED 기준선 스냅샷과 바이트 동일하며 재수출하지 않는다.
   - OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 EE 확인 사항

- **신규 통합 1개**: ED 보고서 커밋(`53b75d7`, 2026-12-20 07:38:33 +0900) 이후 실행 시점까지 `~/cb-work/`에서 완료된 신규 모듈은 `monta-ai-edit-plan-preview-ui-prep`(완료 07:50, 원본 로그 말미 `EXIT:0`, `tests/node-test.log` 23/23 통과) 1개다. 다른 신규 모듈 디렉토리·소스 파일은 없다.
- **ED 검수 지적 수정 커밋 없음**: `monta-review-batch-ed` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 ED 기준선 이후 추가 수정 커밋이 없다. ED 브랜치 HEAD는 `53b75d7`이며 작업 트리 clean이다.
- **중복 구현 없음**: 신규 모듈은 기존 `history-panel.mjs`를 재사용하고 재수출하지 않는다. `src/index.mjs` export 이름·파일명 충돌 0건, export 대상 파일 누락 0건, 런타임 export 키 264개 고유, `tests/index.test.mjs` 네임스페이스 목록 264개와 일치한다.
- **기존 통합분 재통합 제외**: A~ED 누적 263개 모듈은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 ED — 본체 연결 지점

기준: 배치 EC(`cb/integrate-20261220-ec`, HEAD `ff92682164cb2d40091ef09caf2340b2605e2387`, EC 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 263개 구조를 그대로 승계했다.
- `src/modules/` **263**개 엔트리, `src/index.mjs` **263**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **265**개 엔트리(`*.test.mjs` 238개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **263**개 문서.
- 본체 연결 지점은 아래 배치 EC·EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EC 검수(`monta-review-batch-ec`, 2026-12-20 07:36) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 EC 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 ED 신규 모듈 (0개)

- EC 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 263개와 `tests/index.test.mjs` 네임스페이스 목록 263개를 그대로 유지한다.

### 배치 ED 본체 연결 지점 (EC 승계)

1. **트랙 헤더 `contextmenu` 핸들러 (`TimelineDom.svelte` 등)**
   - EC 기준 `timelineTrackHeaderContextMenu`(`src/modules/timeline-track-header-context-menu-ui.mjs`, 공개 export 31개)의 연결 지점을 그대로 승계한다: `openTrackHeaderMenu({ track, tracks, x, y })` 호출·`items[].enabled/reasonText/icon/checked` 렌더, `activeIndex` 활성 표시.
2. **키보드 핸들러**
   - `ArrowUp/ArrowDown/Enter/Esc`를 `handleTrackHeaderMenuKey(state, key)`로 전달한다. `handled:true`일 때 `result.state`를 스토어에 커밋하고 `result.action`을 액션 디스패처로 전달한다.
3. **액션 디스패처 / 편집 스토어**
   - `track.rename`/`track.duplicate`/`track.deleteRequest`/`track.moveUp|Down`/`track.toggleLock|Mute|Solo`/`track.setHeight`를 기존 트랙 편집 연산에 연결한다.
4. **조회/AI·MCP 도구**
   - `queryTrackHeaderMenu(input)`/`getTrackHeaderMenuModel(input)`/`runTrackHeaderMenuIntent(intent, payload)`/`TRACK_HEADER_MENU_API` 계약을 사용한다.
5. **저장/복원**
   - `serializeTrackHeaderMenuState(state)` 저장, 복원 시 `deserializeTrackHeaderMenuState(text)`(프로젝트 저장 필수 아님, 세션 복원용 선택).
6. **기존 모듈 재사용 (중복 구현 없음)**
   - `track-header-ui.mjs`(`ALLOWED_FLAGS`)·`track-height-collapse-ui.mjs`(`STAGE_ORDER`/`DEFAULT_STAGE_HEIGHTS`)를 상대 import로 재사용한다(재수출 없음). 두 모듈은 EC 기준선과 바이트 동일하다.
7. **플랫폼 경계**
   - EC 기준 모듈은 OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 맥 전용 단축키 표기(F2/Delete)는 문자열로만 노출하고 실제 매핑은 호스트 어댑터에 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 ED 확인 사항

- **신규 통합 0개**: EC 보고서 커밋(`ff92682`, 2026-12-20 07:34:54 +0900) 이후 실행 시점(2026-12-20 07:37)까지 `~/cb-work/`에서 생성·갱신된 모듈 소스·테스트·문서 파일은 0개다. 최상위 갱신 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-ec/`(EC 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-ed/`(본 배치)뿐이다.
- **EC 검수 지적 수정 커밋 없음**: `monta-review-batch-ec` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 보고서 커밋 해시 표기·`docs/modules` 파일명 불일치 8건 승계로 조치 불요)이라 EC 기준선 이후 추가 수정 커밋이 없다. EC 브랜치 HEAD는 `ff92682`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~EC 누적 263개 모듈(`timelineTrackHeaderContextMenu` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 없음).
- **본체 연결 지점**: `src/index.mjs` export 263개·`tests/index.test.mjs` 네임스페이스 목록 263개를 변경 없이 유지한다. 본체는 각 `docs/modules/<문서>` 계약과 위 EC 승계 연결 지점을 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EC — 본체 연결 지점

기준: 배치 EB(`cb/integrate-20261220-eb`, HEAD `1a6c9735fa57c754dfceb3d13ad9ac3136791d03`, EB 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 263개 구조를 그대로 승계했다.
- `src/modules/` **263**개 엔트리, `src/index.mjs` **263**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **265**개 엔트리(`*.test.mjs` 238개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **263**개 문서.
- 본체 연결 지점은 아래 배치 EB·EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EB 검수(`monta-review-batch-eb`, 2026-12-20 07:32) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 EB 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 EC 신규 모듈 (0개)

- EB 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 263개와 `tests/index.test.mjs` 네임스페이스 목록 263개를 그대로 유지한다.

### 배치 EC 본체 연결 지점 (EB 승계)

1. **트랙 헤더 `contextmenu` 핸들러 (`TimelineDom.svelte` 등)**
   - EB 기준 `timelineTrackHeaderContextMenu`(`src/modules/timeline-track-header-context-menu-ui.mjs`, 공개 export 31개)의 연결 지점을 그대로 승계한다: `openTrackHeaderMenu({ track, tracks, x, y })` 호출·`items[].enabled/reasonText/icon/checked` 렌더, `activeIndex` 활성 표시.
2. **키보드 핸들러**
   - `ArrowUp/ArrowDown/Enter/Esc`를 `handleTrackHeaderMenuKey(state, key)`로 전달한다. `handled:true`일 때 `result.state`를 스토어에 커밋하고 `result.action`을 액션 디스패처로 전달한다.
3. **액션 디스패처 / 편집 스토어**
   - `track.rename`/`track.duplicate`/`track.deleteRequest`/`track.moveUp|Down`/`track.toggleLock|Mute|Solo`/`track.setHeight`를 기존 트랙 편집 연산에 연결한다.
4. **조회/AI·MCP 도구**
   - `queryTrackHeaderMenu(input)`/`getTrackHeaderMenuModel(input)`/`runTrackHeaderMenuIntent(intent, payload)`/`TRACK_HEADER_MENU_API` 계약을 사용한다.
5. **저장/복원**
   - `serializeTrackHeaderMenuState(state)` 저장, 복원 시 `deserializeTrackHeaderMenuState(text)`(프로젝트 저장 필수 아님, 세션 복원용 선택).
6. **기존 모듈 재사용 (중복 구현 없음)**
   - `track-header-ui.mjs`(`ALLOWED_FLAGS`)·`track-height-collapse-ui.mjs`(`STAGE_ORDER`/`DEFAULT_STAGE_HEIGHTS`)를 상대 import로 재사용한다(재수출 없음). 두 모듈은 EB 기준선과 바이트 동일하다.
7. **플랫폼 경계**
   - EB 기준 모듈은 OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 맥 전용 단축키 표기(F2/Delete)는 문자열로만 노출하고 실제 매핑은 호스트 어댑터에 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 EC 확인 사항

- **신규 통합 0개**: EB 보고서 커밋(`1a6c973`, 2026-12-20 07:30:34 +0900) 이후 실행 시점(2026-12-20 07:33)까지 `~/cb-work/`에서 생성·갱신된 모듈 소스·테스트·문서 파일은 0개다. 최상위 갱신 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-eb/`(EB 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-ec/`(본 배치)뿐이다.
- **EB 검수 지적 수정 커밋 없음**: `monta-review-batch-eb` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 보고서 커밋 해시 표기·`docs/modules` 파일명 불일치 8건 승계로 조치 불요)이라 EB 기준선 이후 추가 수정 커밋이 없다. EB 브랜치 HEAD는 `1a6c973`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~EB 누적 263개 모듈(`timelineTrackHeaderContextMenu` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 없음).
- **본체 연결 지점**: `src/index.mjs` export 263개·`tests/index.test.mjs` 네임스페이스 목록 263개를 변경 없이 유지한다. 본체는 각 `docs/modules/<문서>` 계약과 위 EB 승계 연결 지점을 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EB — 본체 연결 지점

기준: 배치 EA(`cb/integrate-20261220-ea`, HEAD `15ab5607125570386cf13c1eea6f9b53acd710d2`, EA 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(타임라인 트랙 헤더 우클릭 메뉴 UI 상태)를 중복 없이 통합했다.
- `src/modules/` **263**개 엔트리, `src/index.mjs` **263**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **265**개 엔트리(`*.test.mjs` 238개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **263**개 문서.
- 본체 연결 지점은 아래 배치 EB 표와 `docs/modules/timeline-track-header-context-menu-ui.md`의 원본 계약, 이어지는 배치 EA·DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- EA 검수(`monta-review-batch-ea`, 2026-12-20 07:18) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 EA 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 신규 모듈은 항목을 아이콘·짧은 한국어 라벨·그룹(`edit`/`order`/`flags`/`height`)으로 노출하는 `buildTrackHeaderMenuView(state)`(`iconOnly: true`)를 제공한다.

## 배치 EB 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `timelineTrackHeaderContextMenu` | `src/modules/timeline-track-header-context-menu-ui.mjs` (단일 파일, 공개 export 31개) | `docs/modules/timeline-track-header-context-menu-ui.md` |

### 배치 EB 신규 모듈 본체 연결 지점

1. **트랙 헤더 `contextmenu` 핸들러 (`TimelineDom.svelte` 등)**
   - 우클릭한 트랙과 전체 트랙 순서를 모아 `openTrackHeaderMenu({ track, tracks, x, y })` 호출. 반환 state의 `items[].enabled/reasonText/icon/checked`로 항목을 렌더하고 `activeIndex`로 활성 항목을 표시한다.
2. **키보드 핸들러**
   - `ArrowUp/ArrowDown/Enter/Esc`를 `handleTrackHeaderMenuKey(state, key)`로 전달한다. `handled:true`일 때 `result.state`를 스토어에 커밋하고, `result.action`이 있으면 액션 디스패처로 전달한다.
3. **액션 디스패처 / 편집 스토어**
   - `action.type`·`action.payload`로 기존 트랙 편집 연산에 연결한다: `track.rename`(이름 편집기), `track.duplicate`(아래 위치 복제), `track.deleteRequest`(`requiresConfirmation`이면 확인 모달), `track.moveUp/Down`(기존 `track-header-control.moveTrack`), `track.toggleLock/Mute/Solo`(기존 `track-header-ui.toggleFlag`/`track-header-control.toggleTrackFlag`), `track.setHeight`(기존 `track-height-collapse-ui.setStage`/`track-header-ui.setHeight`).
4. **조회/AI·MCP 도구**
   - `queryTrackHeaderMenu(input)`/`getTrackHeaderMenuModel(input)`으로 메뉴를 열지 않고 구성·활성 항목·비활성 사유를 조회하고, `runTrackHeaderMenuIntent(intent, payload)`와 `TRACK_HEADER_MENU_API`로 인텐트 계약을 노출한다.
5. **저장/복원**
   - `serializeTrackHeaderMenuState(state)` 저장, 복원 시 `deserializeTrackHeaderMenuState(text)`. 메뉴 상태는 호스트 스토어의 일시 UI 상태이며 프로젝트 저장에는 필수 아님(세션 복원용 선택).
6. **기존 모듈 재사용 (중복 구현 없음)**
   - `src/modules/track-header-ui.mjs`의 `ALLOWED_FLAGS`로 트랙 종류별 플래그 지원을 판정하고, `src/modules/track-height-collapse-ui.mjs`의 `STAGE_ORDER`/`DEFAULT_STAGE_HEIGHTS`로 높이 프리셋과 현재 단계를 계산한다. 두 기존 모듈은 EA 기준선과 바이트 동일하며 상대 import가 그대로 동작한다(재수출 없음).
7. **플랫폼 경계**
   - OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 맥 전용 단축키 표기(F2/Delete)는 항목 `shortcut`/`ariaLabel` 문자열로만 노출하고 실제 단축키 매핑은 호스트 어댑터에 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 EB 확인 사항

- **신규 통합 1개**: EA 보고서 커밋(`15ab560`, 2026-12-20 07:16:43 +0900) 이후 실행 시점까지 `~/cb-work/`에서 완료된 신규 모듈은 `monta-timeline-track-header-context-menu-ui-prep`(완료 07:27, 원본 로그 말미 `EXIT:0`, `tests/node-test.log` 26/26 통과) 1개다. 다른 신규 모듈 디렉토리·소스 파일은 없다.
- **EA 검수 지적 수정 커밋 없음**: `monta-review-batch-ea` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 EA 기준선 이후 추가 수정 커밋이 없다. EA 브랜치 HEAD는 `15ab560`이며 작업 트리 clean이다.
- **중복 구현 없음**: 신규 모듈은 기존 `trackHeader`·`trackHeightCollapse` 계산을 재사용하고 재수출하지 않는다. `src/index.mjs` export 이름·파일명 충돌 0건, export 대상 파일 누락 0건, 런타임 export 키 263개 고유.
- **기존 통합분 재통합 제외**: A~EA 누적 262개 모듈은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 `EXIT:0` 완료). 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **본체 연결 지점 추가**: `src/index.mjs`에 `timelineTrackHeaderContextMenu` 네임스페이스 1개를 추가하고 `tests/index.test.mjs` 네임스페이스 목록·통합 테스트를 맞췄다. 나머지 기존 export 262개는 그대로 유지한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 EA — 본체 연결 지점

기준: 배치 DZ(`cb/integrate-20261220-dz`, HEAD `5abdaf75a1bf960890137fc96d09219a6bc83d15`, DZ 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 262개 구조를 그대로 승계했다.
- `src/modules/` **262**개 엔트리, `src/index.mjs` **262**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **264**개 엔트리(`*.test.mjs` 237개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **262**개 문서.
- 본체 연결 지점은 아래 배치 DZ·DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DZ 검수(`monta-review-batch-dz`, 2026-12-20 07:14) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DZ 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 EA 신규 모듈 (0개)

- DZ 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 262개와 `tests/index.test.mjs` 네임스페이스 목록 262개를 그대로 유지한다.

### 배치 EA 본체 연결 지점 (DZ 승계)

1. **타임라인/경고 목록 UI (`TimelineDom.svelte`, `EditorShell.svelte`)**
   - DZ 기준 `timelineHealthWarning`(`src/modules/timeline-health-warning-ui.mjs`, 공개 export 49개)의 연결 지점을 그대로 승계한다: `createTimelineHealthWarningState(input)`·`recheckTimelineHealthWarnings(state, input)`, `buildTimelineHealthWarningView(state).rows` 렌더, `requestPlayheadMove(state, warningId)` 후 `clearPlayheadRequest(state)`.
2. **필터/집계 바 (`TimelineDom.svelte`, `InspectorPanel.svelte`)**
   - `toggleWarningFilterType`/`toggleWarningFilterSeverity`/`setWarningFilter`, 칩 배지 개수는 `view.typeFilters[].count`/`activeCount`, `view.severityFilters[]`.
3. **경고 행 표시/무시/해결**
   - `ignoreWarning`/`resolveWarning`/`unignoreWarning`/`unresolveWarning`/`clearWarningMark`, 상태 아이콘 `view.rows[].statusIcon`, 선택 표시 `selected`.
4. **내보내기 모달 (`ExportModal.svelte`, `u08Export.ts`)**
   - `evaluateTimelineHealthExport(state)`의 `canExport`/`status`/`icon`/`blockingWarningIds` 사용, 차단 시 경고 목록 필터(`setWarningFilter`)와 연결.
5. **저장/복원·실행 취소**
   - `serializeTimelineHealthWarningState(state)` 저장, 복원 시 `deserializeTimelineHealthWarningState`. 상태 전이는 새 객체 반환.
6. **AI/API·MCP**
   - `runTimelineHealthOperation({ operation: 'montacut.timeline.healthWarnings', input|state, command|recipe|query })` 또는 `executeTimelineHealthCommand`/`runTimelineHealthRecipe`/`queryTimelineHealthWarnings`. 조회는 `queryTimelineHealthWarnings(state, { types, severities, status, sortBy })`, 판정은 `evaluateTimelineHealthExport(state)`.
7. **기존 모듈 재사용 (중복 구현 없음)**
   - `monta-timeline-gap-find-nav-ui-prep.mjs`의 `findGaps`/`formatTime`, `monta-export-preflight-missing-media-ui-prep.mjs`의 `evaluatePreflight`를 상대 import로 재사용(재수출 없음). DZ 기준선과 바이트 동일.
8. **플랫폼 경계**
   - DZ 기준 모듈은 OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 경로 표시·파일 접근·플레이어 이동·단축키는 호스트 어댑터로 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 EA 확인 사항

- **신규 통합 0개**: DZ 보고서 커밋(`5abdaf7`, 2026-12-20 07:00:00 +0900) 이후 실행 시점(2026-12-20 07:15)까지 `~/cb-work/`에서 생성·갱신된 모듈 소스·테스트·문서 파일은 0개다. 최상위 갱신 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-dz/`(DZ 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-ea/`(본 배치)뿐이다.
- **DZ 검수 지적 수정 커밋 없음**: `monta-review-batch-dz` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 보고서 커밋 해시 표기·prep 모듈 수치 표기로 조치 불요)이라 DZ 기준선 이후 추가 수정 커밋이 없다. DZ 브랜치 HEAD는 `5abdaf7`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~DZ 누적 262개 모듈(`timelineHealthWarning` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 없음). `~/cb-work/`의 모든 모듈 소스(통합/검수/수정 클론 제외 고유 파일명 84개, `monta-*-ui-prep*` 소스 고유 파일명 49개 포함)는 이미 DZ `src/modules/`에 포함되어 중복 통합 대상이 없다.
- **본체 연결 지점**: `src/index.mjs` export 262개·`tests/index.test.mjs` 네임스페이스 목록 262개를 변경 없이 유지한다. 본체는 각 `docs/modules/<문서>` 계약과 위 DZ 승계 연결 지점을 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DZ — 본체 연결 지점

기준: 배치 DY(`cb/integrate-20261220-dy`, HEAD `56e6b5128d49ff381c3336c6ee5d90b6addafb3e`, DY 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 262개 구조를 그대로 승계했다.
- `src/modules/` **262**개 엔트리, `src/index.mjs` **262**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **264**개 엔트리(`*.test.mjs` 237개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **262**개 문서.
- 본체 연결 지점은 아래 배치 DY·DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표와 각 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DY 검수(`monta-review-batch-dy`, 2026-12-20 06:53) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 1)이라 DY 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DZ 신규 모듈 (0개)

- DY 이후 완료된 신규 모듈이 없어 추가 모듈·네임스페이스·문서가 없다. `src/index.mjs` export 262개와 `tests/index.test.mjs` 네임스페이스 목록 262개를 그대로 유지한다.

### 배치 DZ 본체 연결 지점 (DY 승계)

1. **타임라인/경고 목록 UI (`TimelineDom.svelte`, `EditorShell.svelte`)**
   - DY 신규 모듈 `timelineHealthWarning`(`src/modules/timeline-health-warning-ui.mjs`, 공개 export 49개)의 연결 지점을 그대로 승계한다: `createTimelineHealthWarningState(input)`·`recheckTimelineHealthWarnings(state, input)`, `buildTimelineHealthWarningView(state).rows` 렌더, `requestPlayheadMove(state, warningId)` 후 `clearPlayheadRequest(state)`.
2. **필터/집계 바 (`TimelineDom.svelte`, `InspectorPanel.svelte`)**
   - `toggleWarningFilterType`/`toggleWarningFilterSeverity`/`setWarningFilter`, 칩 배지 개수는 `view.typeFilters[].count`/`activeCount`, `view.severityFilters[]`.
3. **경고 행 표시/무시/해결**
   - `ignoreWarning`/`resolveWarning`/`unignoreWarning`/`unresolveWarning`/`clearWarningMark`, 상태 아이콘 `view.rows[].statusIcon`, 선택 표시 `selected`.
4. **내보내기 모달 (`ExportModal.svelte`, `u08Export.ts`)**
   - `evaluateTimelineHealthExport(state)`의 `canExport`/`status`/`icon`/`blockingWarningIds` 사용, 차단 시 경고 목록 필터(`setWarningFilter`)와 연결.
5. **저장/복원·실행 취소**
   - `serializeTimelineHealthWarningState(state)` 저장, 복원 시 `deserializeTimelineHealthWarningState`. 상태 전이는 새 객체 반환.
6. **AI/API·MCP**
   - `runTimelineHealthOperation({ operation: 'montacut.timeline.healthWarnings', input|state, command|recipe|query })` 또는 `executeTimelineHealthCommand`/`runTimelineHealthRecipe`/`queryTimelineHealthWarnings`. 조회는 `queryTimelineHealthWarnings(state, { types, severities, status, sortBy })`, 판정은 `evaluateTimelineHealthExport(state)`.
7. **기존 모듈 재사용 (중복 구현 없음)**
   - `monta-timeline-gap-find-nav-ui-prep.mjs`의 `findGaps`/`formatTime`, `monta-export-preflight-missing-media-ui-prep.mjs`의 `evaluatePreflight`를 상대 import로 재사용(재수출 없음). DY 기준선과 바이트 동일.
8. **플랫폼 경계**
   - DY 신규 모듈은 OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 경로 표시·파일 접근·플레이어 이동·단축키는 호스트 어댑터로 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 DZ 확인 사항

- **신규 통합 0개**: DY 보고서 커밋(`56e6b51`, 2026-12-20 06:50:27) 이후 실행 시점까지 `~/cb-work/`에서 생성·갱신된 모듈 소스·테스트·문서 파일은 0개다. 최상위 갱신 디렉토리는 `logs/`, `prompts/`, `monta-review-batch-dy/`(DY 독립 검수 저장소, 모듈 아님), `monta-integrate-batch-dz/`(본 배치)뿐이다.
- **DY 검수 지적 수정 커밋 없음**: `monta-review-batch-dy` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 1건은 export 집계 수치 표기로 조치 불요)이라 DY 기준선 이후 추가 수정 커밋이 없다. DY 브랜치 HEAD는 `56e6b51`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: A~DY 누적 262개 모듈(`timelineHealthWarning` 포함)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 없음). `~/cb-work/`의 모든 `monta-*-prep*` 모듈 소스 49개는 이미 DY `src/modules/`에 포함되어 중복 통합 대상이 없다.
- **본체 연결 지점**: `src/index.mjs` export 262개·`tests/index.test.mjs` 네임스페이스 목록 262개를 변경 없이 유지한다. 본체는 각 `docs/modules/<문서>` 계약과 위 DY 승계 연결 지점을 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DY — 본체 연결 지점

기준: 배치 DX(`cb/integrate-20261220-dx`, HEAD `3c5e7e3`, DX 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(타임라인 건강 점검 경고 목록 UI)를 중복 없이 통합했다.
- `src/modules/` **262**개 엔트리, `src/index.mjs` **262**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **264**개 엔트리(`*.test.mjs` 237개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **262**개 문서.
- 본체 연결 지점은 아래 배치 DY 표와 `docs/modules/timeline-health-warning-ui.md`의 원본 계약, 이어지는 배치 DX·DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DX 검수(`monta-review-batch-dx`, 2026-12-20 06:18) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DX 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 신규 모듈도 경고 종류·심각도·상태·내보내기 판정을 아이콘·배지·짧은 시간 라벨 중심 뷰(`buildTimelineHealthWarningView`)로 노출한다.

## 배치 DY 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `timelineHealthWarning` | `src/modules/timeline-health-warning-ui.mjs` (단일 파일, 공개 export 49개) | `docs/modules/timeline-health-warning-ui.md` |

### 배치 DY 신규 모듈 본체 연결 지점

1. **타임라인/경고 목록 UI (`TimelineDom.svelte`, `EditorShell.svelte`)**
   - 점검 결과를 `createTimelineHealthWarningState(input)`에 전달하거나 재점검 시 `recheckTimelineHealthWarnings(state, input)` 호출.
   - 경고 목록 렌더는 `buildTimelineHealthWarningView(state).rows`의 아이콘·배지·시간 라벨 사용. 행 클릭 → `requestPlayheadMove(state, warningId)` 후 `playheadRequest.position`/`trackId`로 플레이헤드 이동, 처리 후 `clearPlayheadRequest(state)`.
2. **필터/집계 바 (`TimelineDom.svelte`, `InspectorPanel.svelte`)**
   - 종류/심각도 칩 클릭 → `toggleWarningFilterType`/`toggleWarningFilterSeverity` 또는 `setWarningFilter`. 칩 배지 개수는 `view.typeFilters[].count`/`activeCount`, `view.severityFilters[]` 사용.
3. **경고 행 표시/무시/해결**
   - 무시/해결 아이콘 토글 → `ignoreWarning`/`resolveWarning`/`unignoreWarning`/`unresolveWarning`/`clearWarningMark`. 상태 아이콘은 `view.rows[].statusIcon`, 선택 표시는 `selected` 사용. 무시/해결은 상호 배타이며 재점검 시 같은 `key`의 `marks`를 유지한다.
4. **내보내기 모달 (`ExportModal.svelte`, `u08Export.ts`)**
   - 내보내기 버튼 활성/차단 표시는 `evaluateTimelineHealthExport(state)`의 `canExport`/`status`/`icon`/`blockingWarningIds` 사용. 차단 시 차단 경고 id 목록을 경고 목록 필터(`setWarningFilter`)와 연결해 바로 보여준다.
5. **저장/복원·실행 취소**
   - `serializeTimelineHealthWarningState(state)` 저장, 복원 시 `deserializeTimelineHealthWarningState`. 상태 전이는 모두 새 객체를 반환하므로 호스트 실행 취소 스택에 이전 state 참조를 push할 수 있다.
6. **AI/API·MCP**
   - `runTimelineHealthOperation({ operation: 'montacut.timeline.healthWarnings', input|state, command|recipe|query })` 또는 `executeTimelineHealthCommand`/`runTimelineHealthRecipe`/`queryTimelineHealthWarnings` 호출. 조회는 `queryTimelineHealthWarnings(state, { types, severities, status, sortBy })`, 판정은 `evaluateTimelineHealthExport(state)`로 UI와 동일한 순수 경계를 공유한다.
7. **기존 모듈 재사용 (중복 구현 없음)**
   - 빈 구간 찾기 `monta-timeline-gap-find-nav-ui-prep.mjs`의 `findGaps`/`formatTime`을 재사용한다(갭 검출 규칙을 다시 구현하지 않음).
   - 내보내기 사전 점검 `monta-export-preflight-missing-media-ui-prep.mjs`의 `evaluatePreflight`를 재사용한다(오프라인/누락 미디어 판정을 다시 구현하지 않음).
   - 두 기존 모듈은 통합 저장소의 `src/modules/monta-timeline-gap-find-nav-ui-prep.mjs`·`src/modules/monta-export-preflight-missing-media-ui-prep.mjs`와 바이트 동일하며 상대 import가 그대로 동작한다. 기존 export를 재수출하지 않는다.
8. **플랫폼 경계**
   - OS 분기·경로 API·타이머·파일 시스템·인코더·DOM 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 경로 표시·파일 접근·플레이어 이동·단축키는 호스트 어댑터로 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 DY 확인 사항

- **신규 통합 1개**: DX 보고서 커밋(`3c5e7e3`, 2026-12-20 06:03:55) 이후 실행 시점까지 `~/cb-work/`에서 완료된 신규 모듈은 `monta-timeline-health-warning-ui-prep`(완료 06:37, 원본 로그 말미 `EXIT:0`, `tests/node-test.log` 28/28 통과) 1개다. 다른 신규 모듈 디렉토리·소스 파일은 없다.
- **DX 검수 지적 수정 커밋 없음**: `monta-review-batch-dx` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DX 기준선 이후 추가 수정 커밋이 없다. DX 브랜치 HEAD는 `3c5e7e3`이며 작업 트리 clean이다.
- **중복 구현 없음**: 신규 모듈은 기존 `timelineGapFindNav`·`exportPreflightMissingMedia`의 계산·검증을 재사용하고 재수출하지 않는다. `src/index.mjs` export 이름·파일명 충돌 0건.
- **기존 통합분 재통합 제외**: A~DX 누적 261개 모듈과 기존 통합분(`backgroundRemove`, `audioStemExport`, `transcriptTextEditRipple`, `clipReplaceTake`, `clipReplace`, `sceneCutReview`, `sceneDetectSplit`, `effectFavoritesRecent`, `textClipInlineEdit`, `clipColorLabelBatch`, `thumbnailCacheRegen`, `clipRename`, `timelineLoopPlayback`, `timelineAbLoopRange`, `timelineThumbWave2`)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 `EXIT:0` 완료). 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **본체 연결 지점 추가**: `src/index.mjs`에 `timelineHealthWarning` 네임스페이스 1개를 추가하고 `tests/index.test.mjs` 네임스페이스 목록·통합 테스트를 맞췄다. 나머지 기존 export 261개는 그대로 유지한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DX — 본체 연결 지점

기준: 배치 DW(`cb/integrate-20261220-dw`, HEAD `c73d456`, DW 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 261개 구조를 그대로 승계했다.
- `src/modules/` **261**개 엔트리, `src/index.mjs` **261**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **263**개 엔트리(`*.test.mjs` 236개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **261**개 문서.
- 본체 연결 지점은 아래 배치 DW 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DW·DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DW 검수(`monta-review-batch-dw`, 2026-12-20 05:55) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DW 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DX 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 261개 그대로 | 기존 261개 그대로 |

### 배치 DX 확인 사항

- **신규 통합 0개**: DW 보고서 커밋(`c73d456`, 2026-12-20 05:53:57) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DW 독립 검수 저장소(`monta-review-batch-dw/`, 모듈 아님)뿐이다.
- **DW 검수 지적 수정 커밋 없음**: `monta-review-batch-dw` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DW 기준선 이후 추가 수정 커밋이 없다. DW 브랜치 HEAD는 `c73d456`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: `backgroundRemove`(DU 기통합), `audioStemExport`(DT 기통합), `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DW 누적 261개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 261개 export와 `tests/index.test.mjs` 261개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DW — 본체 연결 지점

기준: 배치 DV(`cb/integrate-20261220-dv`, HEAD `dc41d96`, DV 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 261개 구조를 그대로 승계했다.
- `src/modules/` **261**개 엔트리, `src/index.mjs` **261**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **263**개 엔트리(`*.test.mjs` 236개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **261**개 문서.
- 본체 연결 지점은 아래 배치 DV 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DV·DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DV 검수(`monta-review-batch-dv`, 2026-12-20 05:49) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DV 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DW 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 261개 그대로 | 기존 261개 그대로 |

### 배치 DW 확인 사항

- **신규 통합 0개**: DV 보고서 커밋(`dc41d96`, 2026-12-20 05:34:40) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DV 독립 검수 저장소(`monta-review-batch-dv/`, 모듈 아님)뿐이다.
- **DV 검수 지적 수정 커밋 없음**: `monta-review-batch-dv` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DV 기준선 이후 추가 수정 커밋이 없다. DV 브랜치 HEAD는 `dc41d96`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: `backgroundRemove`(DU 기통합), `audioStemExport`(DT 기통합), `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DV 누적 261개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 261개 export와 `tests/index.test.mjs` 261개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DV — 본체 연결 지점

기준: 배치 DU(`cb/integrate-20261220-du`, HEAD `ab3af33`, DU 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 261개 구조를 그대로 승계했다.
- `src/modules/` **261**개 엔트리, `src/index.mjs` **261**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **263**개 엔트리(`*.test.mjs` 236개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **261**개 문서.
- 본체 연결 지점은 아래 배치 DU 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DU·DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DU 검수(`monta-review-batch-du`, 2026-12-20 05:29) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3)이라 DU 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DV 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 261개 그대로 | 기존 261개 그대로 |

### 배치 DV 확인 사항

- **신규 통합 0개**: DU 보고서 커밋(`ab3af33`, 2026-12-20 05:21:28) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.md`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DU 독립 검수 저장소(`monta-review-batch-du/`, 모듈 아님)뿐이다.
- **DU 검수 지적 수정 커밋 없음**: `monta-review-batch-du` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 3건은 조치 불요)이라 DU 기준선 이후 추가 수정 커밋이 없다. DU 브랜치 HEAD는 `ab3af33`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: `backgroundRemove`(DU 기통합), `audioStemExport`(DT 기통합), `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DU 누적 261개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 261개 export와 `tests/index.test.mjs` 261개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DU — 본체 연결 지점

기준: 배치 DT(`cb/integrate-20261220-dt`, HEAD `088217a`, DT 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(배경 제거 UI)를 중복 없이 통합했다.
- `src/modules/` **261**개 엔트리, `src/index.mjs` **261**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **263**개 엔트리(`*.test.mjs` 236개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **261**개 문서.
- 본체 연결 지점은 아래 배치 DU 표와 `docs/modules/background-remove-ui.md`의 원본 계약, 이어지는 배치 DT·DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DT 검수(`monta-review-batch-dt`, 2026-12-20 04:59) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3)이라 DT 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 신규 모듈도 모드 탭·가장자리 컨트롤·배경 옵션·미리보기 모드·큐 상태 아이콘과 짧은 배지 중심 뷰 모델(`buildBackgroundRemoveView`)만 노출한다.

## 배치 DU 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `backgroundRemove` | `src/modules/background-remove-ui.mjs` (단일 파일, 공개 export 51개) | `docs/modules/background-remove-ui.md` |

### 배치 DU 신규 모듈 본체 연결 지점

1. **타임라인/클립 선택 (`TimelineDom.svelte`, `EditorShell.svelte` 등)**
   - 클립 선택 → `selectBackgroundRemoveClip(clipId)`, 구간 드래그/인·아웃 → `setBackgroundRemoveRange(range)`. 선택 해제/구간 초기화는 `selectBackgroundRemoveClip(null)`/`clearBackgroundRemoveRange()`.
   - 클립은 `{ id, trackId, start, duration, sourceId, sourceIn, sourceOut, locked?, trackLocked? }`로 전달하며 `assetId`/`asset_id` 별칭을 허용한다. 구간은 선택 클립 기준 클립 로컬 프레임(`0 <= start < end <= duration`)이며 `null`이면 클립 전체 구간을 사용한다.
2. **배경 제거 패널/아이콘 툴바 (`InspectorPanel.svelte`, `EffectsPanel.svelte`)**
   - 분리 모드(인물/피사체/자동) → `setBackgroundRemoveParams({ mode })`.
   - 페더·수축/확장·스필 억제 슬라이더 → `setBackgroundRemoveParams({ feather | shrinkExpand | spillSuppression })`. 페더 최대치는 기존 `mask-edit-ui`의 `DEFAULT_FEATHER_MAX`(0.5)를 공유한다.
   - 배경 대체(투명/단색/이미지/흐림) → `setBackgroundRemoveBackground({ type, color, imagePath, blurStrength })`. 단색 hex 파싱·강도 검증·클램프는 기존 `chroma-key-plan`을 재사용한다.
   - 표시는 `buildBackgroundRemoveView(state)`의 `modeTabs`/`edgeControls`/`backgroundOptions`/`previewModes`/`iconActions`/`queueRows`를 사용한다.
3. **뷰어/미리보기 (`ViewerPanel.svelte`)**
   - `buildBackgroundRemovePreview(state, { frame })`의 `mode`/`showOriginal`/`showComposite`/`showMatte`/`split`/`overlay.edges`/`edge.featherBoundary`/`dirty`/`statusIcon`으로 미리보기 오버레이를 그린다.
   - 미리보기 모드·비교선·가장자리 표시는 `setBackgroundRemovePreview({ mode, comparePosition, showEdges, enabled })`.
4. **처리 큐/진행 상태 (렌더 큐·작업 패널)**
   - 등록 → `enqueueBackgroundRemoveJob()`, 워커 시작 → `startBackgroundRemoveJob(jobId)`, 성공 → `completeBackgroundRemoveJob(jobId, result)`, 실패 → `failBackgroundRemoveJob(jobId, error)`.
   - 사용자 취소/재시도 → `cancelBackgroundRemoveJob(jobId)`/`retryBackgroundRemoveJob(jobId)`. 큐는 FIFO이며 `getNextBackgroundRemoveJob`이 첫 `queued` 작업을 반환한다.
   - 큐 목록은 `buildBackgroundRemoveView(state).queueRows`의 상태 아이콘/`canRetry`/`canCancel`으로 표시한다.
5. **적용/되돌리기 (프로젝트 명령·히스토리 계층)**
   - 완료 작업 적용은 `applyBackgroundRemove(state, { jobId })`, 현재 설정 직접 적용은 `applyBackgroundRemove(state)`. 완료 작업 적용 시 현재 state 파라미터가 아니라 작업 등록 시점 스냅샷을 사용한다.
   - `clip.backgroundRemove`에 비파괴 효과 메타데이터만 부착하고 `sourceId`/`sourceIn`/`sourceOut`/`start`/`duration`/`trackId`는 보존한다. 되돌리기는 `undoBackgroundRemove(state)`의 `restored`를 반영하며 재적용해도 최초 원본 스냅샷을 유지한다.
   - 실제 추론·마스크 생성·렌더·합성·파일 쓰기는 호스트/렌더 파이프라인 책임이다.
6. **저장/복원·AI 레시피/MCP**
   - `serializeBackgroundRemoveState`/`deserializeBackgroundRemoveState`로 JSON 문자열을 주고받는다(손상 JSON·버전·kind·중복 job id·undo 형식 불일치 시 `null`).
   - UI와 같은 순수 함수를 `executeBackgroundRemoveCommand(state, command)`/`runBackgroundRemoveRecipe(state, recipeOrJson)`로 호출한다. 지원 command는 `selectClip`, `setRange`, `clearRange`, `setParams`/`setParam`, `setBackground`, `setPreview`, `enqueue`, `startJob`, `completeJob`, `failJob`, `cancelJob`, `retryJob`, `nextJob`, `apply`, `undo`, `preview`, `view`, `serialize`, `deserialize`다.
7. **기존 모듈 재사용 (중복 구현 없음)**
   - `mask-edit-ui`의 `DEFAULT_FEATHER_MAX`/`clamp01`/`computeFeatherBoundary`로 페더 경계 계산을 재사용하고 자체 페더 px 계산식을 새로 만들지 않는다.
   - `chroma-key-plan`의 `parseHexColor`/`validateIntensity`/`clamp`로 단색 배경 파싱·강도 검증·클램프를 재사용한다.
   - 두 모듈은 통합 저장소의 `src/modules/mask-edit-ui.mjs`·`src/modules/chroma-key-plan.mjs`와 바이트 동일하며 상대 import(`./mask-edit-ui.mjs`, `./chroma-key-plan.mjs`)가 그대로 동작한다. 기존 export를 재수출하지 않는다.
8. **플랫폼 경계**
   - OS 분기·경로 API·타이머·파일 시스템·인코더 의존 없는 순수 ESM이며 맥 전용 코드가 없다. 경로 표시·파일 접근·단축키·GPU 워커는 호스트 어댑터로 위임한다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

### 배치 DU 확인 사항

- **신규 통합 1개**: DT 보고서 커밋(`088217a`, 2026-12-20 04:56:52) 이후 실행 시점까지 `~/cb-work/`에서 완료된 신규 모듈은 `monta-background-remove-ui-prep`(완료 05:11, 원본 로그 말미 `EXIT:0`, `tests/node-test.log` 33/33 통과) 1개다. 다른 신규 모듈 디렉토리·소스 파일은 없다.
- **DT 검수 지적 수정 커밋 없음**: `monta-review-batch-dt` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 3건은 조치 불요)이라 DT 기준선 이후 추가 수정 커밋이 없다. DT 브랜치 HEAD는 `088217a`이며 작업 트리 clean이다.
- **중복 구현 없음**: 신규 모듈은 기존 `mask-edit-ui`·`chroma-key-plan`의 계산·검증을 재사용하고 재수출하지 않는다. `src/index.mjs` export 이름·파일명 충돌 0건.
- **기존 통합분 재통합 제외**: A~DT 누적 260개 모듈과 기존 통합분(`audioStemExport`, `transcriptTextEditRipple`, `clipReplaceTake`, `clipReplace`, `sceneCutReview`, `sceneDetectSplit`, `effectFavoritesRecent`, `textClipInlineEdit`, `clipColorLabelBatch`, `thumbnailCacheRegen`, `clipRename`, `timelineLoopPlayback`, `timelineAbLoopRange`, `timelineThumbWave2`)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 `EXIT:0` 완료). 기존 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **본체 연결 지점 추가**: `src/index.mjs`에 `backgroundRemove` 네임스페이스 1개를 추가하고 `tests/index.test.mjs` 네임스페이스 목록·통합 테스트를 맞췄다. 나머지 기존 export 260개는 그대로 유지한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DT — 본체 연결 지점

기준: 배치 DS(`cb/integrate-20261220-ds`, HEAD `9bd2790`, DS 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(오디오 스템 내보내기 UI)를 중복 없이 통합했다.
- `src/modules/` **260**개 엔트리, `src/index.mjs` **260**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **262**개 엔트리(`*.test.mjs` 235개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **260**개 문서.
- 본체 연결 지점은 아래 배치 DT 표와 `docs/modules/audio-stem-export.md`의 원본 계약, 이어지는 배치 DS·DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DS 검수(`monta-review-batch-ds`, 2026-12-20 04:53) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DS 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 신규 모듈도 그룹/트랙/툴바/경고/충돌 아이콘과 짧은 배지 중심 뷰 모델(`getStemExportUi`)만 노출한다.

## 배치 DT 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `audioStemExport` | `src/modules/audio-stem-export/index.mjs` (디렉토리 모듈, 배럴 export 82개) | `docs/modules/audio-stem-export.md` |

### 배치 DT 신규 모듈 본체 연결 지점

1. **타임라인 오디오 트랙 → 스템 상태 (`src/components/editor/TimelinePanel.svelte` 등)**
   - 본체 트랙 데이터를 `createStemExportState({ projectName, timelineDurationMs, tracks, assignments, loudness })`로 주입한다. `track_id`→`id`, `export_enabled`→`exportEnabled` 별칭을 지원하며 `volumeDb`/`pan`/`muted`를 그대로 전달한다.
   - 기본 그룹 3종(`dialogue`/`music`/`effects`)이 자동 생성되고, `defineStemExportGroup`/`updateStemExportGroup`/`removeStemExportGroup`로 같은 역할의 추가 그룹을 정의한다.
2. **트랙 배정 UI**
   - `assignStemExportTrack`/`unassignStemExportTrack`/`setStemExportTrackGroups`로 배정하고 `analyzeStemExportAssignments`로 중복 배정(`DUPLICATE_ASSIGNMENT`)·미배정(`UNASSIGNED_TRACK`)·빈 그룹(`EMPTY_GROUP`) 경고를 아이콘 배지로 표시한다. 경고는 계획을 차단하지 않는다.
3. **그룹 음소거/솔로·믹스 승계·타이밍**
   - `setStemExportGroupMuted`/`setStemExportGroupSolo`/`setStemExportGroupMix`로 그룹 상태를 바꾼다. `inheritVolume`/`inheritPan`이 `true`면 트랙 값을 승계하고 `false`면 그룹 `volumeDb`/`pan`을 사용한다.
   - `setStemExportTiming({ startOffsetMs?, tailMs? })`·`setStemExportTimelineDuration`으로 시작 오프셋과 리버브 테일을 설정하고 계획의 `timing.startMs/endMs/durationMs`를 사용한다.
4. **파일명 규칙·충돌 판정**
   - `setStemExportFilenameRule`/`setStemExportExistingFiles`/`setStemExportFormat`으로 템플릿 토큰 `{project}` `{role}` `{group}` `{name}` `{index}`·확장자(`wav`/`mp3`)·충돌 정책(`suffix`/`overwrite`/`cancel`)을 설정한다. macOS 기본 NFC+대소문자 비구분이며 `resolveStemExportFilenames`로 사유(`EXISTS`/`BATCH_DUPLICATE`/`SUFFIX_LIMIT`)를 판정한다.
5. **내보내기 계획·UI 렌더**
   - `buildStemExportPlan(state)`로 스템별 `includedTracks`·`excludedTracks`·`blockedReasons`·`collision`·`filename`·`queueItems`를 산출하고 `canExport`로 실행 가능 여부를 판단한다. 차단 코드는 `GROUP_MUTED`/`NOT_SOLO`/`NO_TRACKS`/`NO_AUDIBLE_TRACKS`/`FILENAME_COLLISION`.
   - `getStemExportUi(state)`의 `toolbar`(내보내기/되돌리기) → `groups`(아이콘·음소거/솔로/믹스/배정) → `tracks`(경고 아이콘) → `warnings`/`collisions`/`summary` 순서로 렌더한다.
6. **기존 모듈 재사용 (중복 구현 없음)**
   - `toStemExportQueueItems(stateOrPlan)`가 기존 `export-queue-ui`(`src/modules/export-queue-ui.mjs`)의 `createQueue`/`addItem` 입력 형태 `{ id, presetName, outputFileName, weight }`만 산출한다. 큐 상태 전이는 기존 모듈이 담당한다.
   - `createStemExportLoudnessHandoff(stateOrPlan)`가 라우드니스 설정(`preset`/`target`/`scope`)만 인계한다. 게인/LUFS 계산은 기존 `loudness-normalize-ui`(`src/modules/loudness-normalize-ui.mjs`)가 담당한다.
7. **되돌리기·저장/복원**
   - 각 전이가 이전 스냅샷을 `state.undo`에 1단계 보관한다. `undoStemExportState`/`canUndoStemExport`/`clearStemExportUndo`, 다단계 스택은 `takeStemExportSnapshot`/`restoreStemExportSnapshot`으로 호스트가 관리한다.
   - `serializeStemExportState`/`deserializeStemExportState`로 JSON 문자열을 주고받는다(`schema: "monta.audioStemExport.v1"`, `version: 1`).
8. **AI 레시피·MCP**
   - UI와 같은 순수 함수를 `executeStemExportCommand`/`applyStemExportRecipe`/`runStemExportRecipe({ action, ... })`/`describeStemExportOperations`로 호출한다. 지원 액션은 `create`, `command`, `recipe`, `plan`, `query`, `assignments`, `filenames`, `serialize`, `deserialize`, `snapshot`, `restore`, `undo`, `queueItems`, `loudnessHandoff`, `operations`, `platform`이다.
9. **플랫폼 경계**
   - 플랫폼 의존 코드는 `src/modules/audio-stem-export/platform.mjs` 한 곳에 모은다. `STEM_EXPORT_PLATFORM`/`STEM_EXPORT_MAC_ONLY`/`getStemExportPlatformInfo`/`createStemExportPathAdapter`가 맥 기준 POSIX 경로와 맥 전용 목록(APFS/HFS+ 대소문자 비구분·NFC, `~/Movies/MontaCut/Stems`, `/Volumes/<name>`, darwin 단일 빌드)을 표시한다. Windows·Linux 빌드·테스트는 수행하지 않았다.

### 배치 DT 확인 사항

- **신규 통합 1개**: DS 보고서 커밋(`9bd2790`, 2026-12-20 04:28:48) 이후 실행 시점까지 `~/cb-work/`에서 완료된 신규 모듈은 `monta-audio-stem-export-ui-prep`(완료 04:50, 원본 로그 `EXIT:0`, 단위 테스트 28/28 통과) 1개다. 다른 신규 모듈 디렉토리·소스 파일은 없다.
- **DS 검수 지적 수정 커밋 없음**: `monta-review-batch-ds` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DS 기준선 이후 추가 수정 커밋이 없다. DS 브랜치 HEAD는 `9bd2790`이며 작업 트리 clean이다.
- **중복 구현 없음**: 신규 모듈은 출력 큐(`export-queue-ui`)와 라우드니스(`loudness-normalize-ui`)에 상태 전이·게인 계산을 중복 구현하지 않고 인계 데이터만 생성한다. `src/index.mjs` export 이름·파일명 충돌 0건.
- **기존 통합분 재통합 제외**: A~DS 누적 259개 모듈과 기존 통합분(`transcriptTextEditRipple`, `clipReplaceTake`, `clipReplace`, `sceneCutReview`, `sceneDetectSplit`, `effectFavoritesRecent`, `textClipInlineEdit`, `clipColorLabelBatch`, `thumbnailCacheRegen`, `clipRename`, `timelineLoopPlayback`, `timelineAbLoopRange`, `timelineThumbWave2`)은 재통합하지 않는다.
- **제외 사유**: 미완료 신규 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음(신규 후보 자체가 `EXIT:0` 완료). 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다.
- **본체 연결 지점 추가**: `src/index.mjs`에 `audioStemExport` 네임스페이스 1개를 추가하고 `tests/index.test.mjs` 네임스페이스 목록·통합 테스트를 맞췄다. 나머지 기존 export 259개는 그대로 유지한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DS — 본체 연결 지점

기준: 배치 DR(`cb/integrate-20261220-dr`, HEAD `f080675`, DR 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 259개 구조를 그대로 승계했다.
- `src/modules/` **259**개 엔트리, `src/index.mjs` **259**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **261**개 엔트리(`*.test.mjs` 234개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **259**개 문서.
- 본체 연결 지점은 아래 배치 DR 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DR·DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DR 검수(`monta-review-batch-dr`, 2026-12-20 04:26) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DR 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DS 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 259개 그대로 | 기존 259개 그대로 |

### 배치 DS 확인 사항

- **신규 통합 0개**: DR 보고서 커밋(`f080675`, 2026-12-20 04:23:47) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DR 독립 검수 저장소(`monta-review-batch-dr/`, 모듈 아님)뿐이다.
- **DR 검수 지적 수정 커밋 없음**: `monta-review-batch-dr` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DR 기준선 이후 추가 수정 커밋이 없다. DR 브랜치 HEAD는 `f080675`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DR 누적 259개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 259개 export와 `tests/index.test.mjs` 259개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DR — 본체 연결 지점

기준: 배치 DQ(`cb/integrate-20261220-dq`, HEAD `dd8e086`, DQ 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 259개 구조를 그대로 승계했다.
- `src/modules/` **259**개 엔트리, `src/index.mjs` **259**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **261**개 엔트리(`*.test.mjs` 234개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **259**개 문서.
- 본체 연결 지점은 아래 배치 DQ 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DQ·DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DQ 검수(`monta-review-batch-dq`, 2026-12-20 04:20) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DQ 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DR 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 259개 그대로 | 기존 259개 그대로 |

### 배치 DR 확인 사항

- **신규 통합 0개**: DQ 보고서 커밋(`dd8e086`, 2026-12-20 04:16:59) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DQ 독립 검수 저장소(`monta-review-batch-dq/`, 모듈 아님)뿐이다.
- **DQ 검수 지적 수정 커밋 없음**: `monta-review-batch-dq` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DQ 기준선 이후 추가 수정 커밋이 없다. DQ 브랜치 HEAD는 `dd8e086`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: `transcriptTextEditRipple`(DQ 기통합), `clipReplaceTake`(DP 기통합), `clipReplace`, `sceneCutReview`(DL 기통합), `sceneDetectSplit`, `effectFavoritesRecent`(DH 기통합), `textClipInlineEdit`(CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DQ 누적 259개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 259개 export와 `tests/index.test.mjs` 259개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DQ — 본체 연결 지점

기준: 배치 DP(`cb/integrate-20261220-dp`, HEAD `1527dcc`, DP 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(대본 텍스트 기반 편집·문장 삭제 리플 UI)를 중복 없이 통합했다.
- `src/modules/` **259**개 엔트리, `src/index.mjs` **259**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **261**개 엔트리(`*.test.mjs` 234개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **259**개 문서.
- 본체 연결 지점은 아래 배치 DQ 표와 `docs/modules/transcript-text-edit-ripple-ui.md`의 원본 계약, 이어지는 배치 DP·DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DP 검수(`monta-review-batch-dp`, 2026-12-20 04:13) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 4)이라 DP 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 신규 모듈도 아이콘 액션·정책 아이콘·배지 중심 뷰 모델(`buildTranscriptEditView`)만 노출한다.

## 배치 DQ 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `transcriptTextEditRipple` | `src/modules/transcript-text-edit-ripple-ui.mjs` (기존 `src/modules/silence-trim-ui.mjs`·`src/modules/range-lift-extract-ui.mjs`·`src/modules/subtitle-edit-ui.mjs` 재사용) | `docs/modules/transcript-text-edit-ripple-ui.md` |

### 배치 DQ 신규 모듈 본체 연결 지점

1. **전사/정렬 어댑터 → 상태 생성 (`src/components/editor/TranscriptPanel.svelte` 등)**
   - 호스트 전사 결과를 `createTranscriptEditState({ sentences, tracks, subtitles, markers, keyframes, policies })`로 주입한다. 문장/단어 토큰과 타임라인 클립은 정수 ms 반열린 구간 `[start, end)`으로 변환해 넘긴다.
   - `tracks[].clips` 또는 flat `clips` 입력을 지원하며 클립의 기존 메타 필드는 보존된다.
2. **대본 패널 렌더링**
   - `mapTranscriptTokensToClips(state)`로 토큰별 겹침 클립을 하이라이트하고, `buildTranscriptEditView(state)`의 `tokenRows`·`selection`·`deletionRows`·`plan`·`iconActions`·`policyIcons`·`summary`·`shortcuts`만 그린다.
3. **선택 UI**
   - 문장/단어 클릭은 `selectTranscriptToken`/`selectTranscriptSentence`, 드래그 연속 선택은 `selectTranscriptRange`, Ctrl/Shift 비연속 선택은 `selectTranscriptTokens(state, ids, { mode })`, 해제는 `clearTranscriptSelection`으로 연결한다.
4. **삭제 버튼/미리보기/적용**
   - `planTranscriptDelete(state)`로 잘릴 클립(`clips[].cutRanges`), 남는 조각, 리플 이동량(`ripple.shifts`), 동반 요소 변경(`companions`), 차단 사유(`blockedReasons`)를 미리 표시한다. `plan.ok === false`면 상태를 바꾸지 않고 `plan.code`/`blockedReasons`로 잠금 차단 토스트·아이콘 배지를 표시한다.
   - 적용은 `applyTranscriptDelete(state)` 결과의 `state.tracks`·`tokens`·`subtitles`·`markers`·`keyframes`·`duration`을 각 스토어에 반영하고, `deletion` 기록을 기존 히스토리 패널(`kind: 'transcript-delete'`)에 전달한다. 입력 상태는 변형하지 않는다.
5. **되돌리기/삭제 목록 개별 복원**
   - 마지막 삭제 되돌리기는 `undoTranscriptDelete(state)`, 삭제 목록에서 특정 항목 복원은 `restoreTranscriptDeletion(state, deletionId)`. 호스트 전체 Undo/Redo 스택 연동은 `createTranscriptSnapshot`/`restoreTranscriptSnapshot`을 사용한다.
6. **저장/복원**
   - `serializeTranscriptEditState`/`deserializeTranscriptEditState`로 JSON 문자열을 주고받는다.
7. **AI/API·MCP**
   - UI와 같은 순수 함수를 호출한다. `runTranscriptEditRecipe`, `executeTranscriptEditCommand`, `handleTranscriptMcpCall`과 `TRANSCRIPT_MCP_TOOL_NAMES`(`transcript.select_tokens`, `transcript.select_range`, `transcript.plan_delete`, `transcript.delete_selection`, `transcript.undo_delete`, `transcript.restore_deletion`, `transcript.set_policies`, `transcript.get_view`, `transcript.command`)를 그대로 사용한다.
8. **플랫폼 경계**
   - 맥 단축키 라벨(`⌫`, `⌘Z`, `⇧⌘Z`, `⇧클릭`)은 `TRANSCRIPT_PLATFORM_BOUNDARY`/`getTranscriptPlatformAdapter` 한곳에 모은다. Windows·Linux 빌드·테스트는 수행하지 않았다.

### 배치 DQ 확인 사항

- **신규 통합 1개**: DP 보고서 커밋(`1527dcc`, 2026-12-20 03:47:44) 이후 실행 시점까지 `~/cb-work/`에서 완료된 신규 모듈은 `monta-transcript-text-edit-ripple-ui-prep`(완료 04:09, 원본 로그 `EXIT:0`, 단위 테스트 29/29 통과) 1개다. 다른 신규 모듈 디렉토리·소스 파일은 없다.
- **DP 검수 지적 수정 커밋 없음**: `monta-review-batch-dp` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 4건은 조치 불요)이라 DP 기준선 이후 추가 수정 커밋이 없다. DP 브랜치 HEAD는 `1527dcc`이며 작업 트리 clean이다.
- **중복 구현 없음**: 신규 모듈은 기존 `silence-trim-ui.mjs`의 `createState`/`setSelected`/`applyTrim`, `range-lift-extract-ui.mjs`의 `extractRange`, `subtitle-edit-ui.mjs`의 `createCue`를 상대 import로 재사용한다. 세 파일은 통합 저장소에 이미 존재하며 원본 스냅샷과 `cmp` 바이트 동일하므로 별도 추가하지 않는다.
- **기존 통합분 재통합 제외**: A~DP 누적 258개 모듈과 기존 통합분(`clipReplaceTake`, `clipReplace`, `sceneCutReview`, `sceneDetectSplit`, `effectFavoritesRecent`, `textClipInlineEdit`, `clipColorLabelBatch`, `thumbnailCacheRegen`, `clipRename`, `timelineLoopPlayback`, `timelineAbLoopRange`, `timelineThumbWave2`)은 재통합하지 않는다.
- **제외 사유**: 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위는 없으며(신규 후보 자체가 `EXIT:0` 완료), 미완료 신규 모듈 후보도 없다.
- **본체 연결 지점 추가**: `src/index.mjs`에 `transcriptTextEditRipple` 네임스페이스 1개를 추가하고 `tests/index.test.mjs` 네임스페이스 목록·통합 테스트를 맞췄다. 나머지 기존 export 258개는 그대로 유지한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DP — 본체 연결 지점

기준: 배치 DO(`cb/integrate-20261220-do`, HEAD `9bc7d8e`, DO 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(클립 일괄 교체·테이크 교체 UI)를 중복 없이 통합했다.
- `src/modules/` **258**개 엔트리, `src/index.mjs` **258**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **260**개 엔트리(`*.test.mjs` 233개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **258**개 문서.
- 본체 연결 지점은 아래 배치 DP 표와 `docs/modules/clip-replace-take-ui.md`의 원본 계약, 이어지는 배치 DO·DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DO 검수(`monta-review-batch-do`, 2026-12-20 03:29) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DO 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 신규 모듈도 아이콘·배지 중심 뷰 모델(`buildClipReplaceTakeView`)만 노출한다.

## 배치 DP 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `clipReplaceTake` | `src/modules/clip-replace-take-ui.mjs` (기존 `src/modules/clip-duplicate-array-ui.mjs`·`src/modules/media-relink-ui.mjs` 재사용) | `docs/modules/clip-replace-take-ui.md` |

### 배치 DP 신규 모듈 본체 연결 지점

1. **타임라인 클립 선택/컨텍스트 메뉴 (`src/components/editor/TimelineDom.svelte`, `EditorShell.svelte`)**
   - 단일 교체: 클립 선택 → `selectClipReplaceTarget(clipId)`.
   - 같은 소스 일괄 교체: `selectSameSourceClipReplaceTargets(clipId)`로 같은 `asset_id` 클립을 한 번에 선택.
   - 기존 `ACT-16`(동일길이 교체)은 단일 대상 빠른 실행으로 유지하고, 일괄 교체는 같은 계획 결과를 순회해 대상별 `ReplaceSelectedSameLength` intent를 생성하는 호스트 어댑터로 연결한다.
2. **미디어 빈/테이크 목록 (`MediaBin.svelte`, 소스 모니터)**
   - 후보는 `setClipReplaceCandidates(candidates)`로 전달. `evaluateTakeCandidateList`/`buildClipReplaceTakeView`의 `candidateRows[].badgeIcon`으로 길이 부족·초과·차단을 아이콘 배지로 표시한다.
   - 후보 선택은 `selectClipReplaceCandidate(candidateId)`.
3. **교체 정책·승계 토글 (InspectorPanel 또는 아이콘 툴바)**
   - 짧은 테이크 정책은 `setClipReplacePolicies({ shortPolicy })`(아이콘: `snowflake`/`scissors`/`ban`), 효과·키프레임·자막 승계는 `toggleClipReplaceInherit(key)`로 연결한다.
4. **적용/되돌리기**
   - `applyClipReplacePlan(state)` 결과의 `replacements`(교체된 클립)와 `skipped`(차단 사유)를 기존 프로젝트 명령/히스토리 계층에 전달한다. 적용 전 스냅샷은 `state.undo`에 있으므로 UI 되돌리기는 `undoClipReplace(state)`를 호출하고 복원된 `restored` 클립을 프로젝트에 반영한다.
   - 실제 렌더/디코딩/파일 쓰기는 하지 않는다.
5. **호스트 어댑터 (프레임 변환)**
   - `JsonClip.tl_range`/`src_range` → `start`/`duration`/`sourceIn`/`sourceOut` 프레임 변환은 기존 `src/lib/editor/sourceEditIntents.ts`의 `rationalTimeToFrame` 경로를 재사용한다(새 시간 변환 구현 없음).
   - `asset_id` → `sourceId`, `clip_id` → `id`, `track_id` → `trackId`로 매핑한다.
6. **AI/API·MCP**
   - UI와 같은 순수 함수를 호출한다. MCP 도구는 `serializeClipReplaceState` JSON 문자열을 주고받고 `executeClipReplaceCommand`/`runClipReplaceRecipe`로 상태 전이를 실행하면 된다.

### 배치 DP 확인 사항

- **신규 통합 1개**: DO 보고서 커밋(`9bc7d8e`, 2026-12-20 03:25:54) 이후 실행 시점까지 `~/cb-work/`에서 완료된 신규 모듈은 `monta-clip-replace-take-ui-prep`(완료 03:42, 원본 로그 `EXIT:0`, 단위 테스트 30/30 통과) 1개다. 다른 신규 모듈 디렉토리·소스 파일은 없다.
- **DO 검수 지적 수정 커밋 없음**: `monta-review-batch-do` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DO 기준선 이후 추가 수정 커밋이 없다. DO 브랜치 HEAD는 `9bc7d8e`이며 작업 트리 clean이다.
- **중복 구현 없음**: 신규 모듈은 기존 `clip-duplicate-array-ui.mjs`의 `validateClip`, `media-relink-ui.mjs`의 `getBlockedReason`/`normalizePath`/`basenameOf`를 상대 import로 재사용한다. 두 파일은 통합 저장소에 이미 존재하며 원본 스냅샷과 `cmp` 바이트 동일하므로 별도 추가하지 않는다.
- **기존 통합분 재통합 제외**: A~DO 누적 257개 모듈과 기존 통합분(`sceneCutReview`, `sceneDetectSplit`, `effectFavoritesRecent`, `textClipInlineEdit`, `clipColorLabelBatch`, `thumbnailCacheRegen`, `clipRename`, `timelineLoopPlayback`, `timelineAbLoopRange`, `timelineThumbWave2`)은 재통합하지 않는다.
- **제외 사유**: 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 제외한다. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위는 없으며(신규 후보 자체가 `EXIT:0` 완료), 미완료 신규 모듈 후보도 없다.
- **본체 연결 지점 추가**: `src/index.mjs`에 `clipReplaceTake` 네임스페이스 1개를 추가하고 `tests/index.test.mjs` 네임스페이스 목록·통합 테스트를 맞췄다. 나머지 기존 export 257개는 그대로 유지한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DO — 본체 연결 지점

기준: 배치 DN(`cb/integrate-20261220-dn`, HEAD `2466cb1`, DN 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 257개 구조를 그대로 승계했다.
- `src/modules/` **257**개 엔트리, `src/index.mjs` **257**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **259**개 엔트리(`*.test.mjs` 232개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **257**개 문서.
- 본체 연결 지점은 아래 배치 DN 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DN·DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DN 검수(`monta-review-batch-dn`, 2026-12-20 03:22) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DN 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DO 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 257개 그대로 | 기존 257개 그대로 |

### 배치 DO 확인 사항

- **신규 통합 0개**: DN 보고서 커밋(`2466cb1`, 2026-12-20 03:19:41) 이후 실행 시점(2026-12-20 03:24)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DN 독립 검수 저장소(`monta-review-batch-dn/`, 모듈 아님)뿐이다.
- **DN 검수 지적 수정 커밋 없음**: `monta-review-batch-dn` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DN 기준선 이후 추가 수정 커밋이 없다. DN 브랜치 HEAD는 `2466cb1`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 장면 전환 감지 결과 검토·분할 적용 UI(`sceneCutReview`, DL 기통합), 효과 즐겨찾기·최근 사용 UI(`effectFavoritesRecent`, DH 기통합), 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DN 누적 257개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 257개 export와 `tests/index.test.mjs` 257개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DN — 본체 연결 지점

기준: 배치 DM(`cb/integrate-20261220-dm`, HEAD `e8c3d75`, DM 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 257개 구조를 그대로 승계했다.
- `src/modules/` **257**개 엔트리, `src/index.mjs` **257**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **259**개 엔트리(`*.test.mjs` 232개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **257**개 문서.
- 본체 연결 지점은 아래 배치 DM 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DM·DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DM 검수(`monta-review-batch-dm`, 2026-12-20 03:01) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DM 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DN 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 257개 그대로 | 기존 257개 그대로 |

### 배치 DN 확인 사항

- **신규 통합 0개**: DM 보고서 커밋(`e8c3d75`, 2026-12-20 02:58:16) 이후 실행 시점(2026-12-20 03:18)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DM 독립 검수 저장소(`monta-review-batch-dm/`, 모듈 아님)뿐이다.
- **DM 검수 지적 수정 커밋 없음**: `monta-review-batch-dm` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DM 기준선 이후 추가 수정 커밋이 없다. DM 브랜치 HEAD는 `e8c3d75`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 장면 전환 감지 결과 검토·분할 적용 UI(`sceneCutReview`, DL 기통합), 효과 즐겨찾기·최근 사용 UI(`effectFavoritesRecent`, DH 기통합), 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DM 누적 257개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 257개 export와 `tests/index.test.mjs` 257개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DM — 본체 연결 지점

기준: 배치 DL(`cb/integrate-20261220-dl`, HEAD `8793026`, DL 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 257개 구조를 그대로 승계했다.
- `src/modules/` **257**개 엔트리, `src/index.mjs` **257**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **259**개 엔트리(`*.test.mjs` 232개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **257**개 문서.
- 본체 연결 지점은 아래 배치 DL 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DL·DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DL 검수(`monta-review-batch-dl`, 2026-12-20 02:51) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DL 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DM 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 257개 그대로 | 기존 257개 그대로 |

### 배치 DM 확인 사항

- **신규 통합 0개**: DL 보고서 커밋(`8793026`, 2026-12-20 02:49:34) 이후 실행 시점(2026-12-20 02:57)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DL 독립 검수 저장소(`monta-review-batch-dl/`, 모듈 아님)뿐이다.
- **DL 검수 지적 수정 커밋 없음**: `monta-review-batch-dl` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DL 기준선 이후 추가 수정 커밋이 없다. DL 브랜치 HEAD는 `8793026`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 장면 전환 감지 결과 검토·분할 적용 UI(`sceneCutReview`, DL 기통합), 효과 즐겨찾기·최근 사용 UI(`effectFavoritesRecent`, DH 기통합), 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DL 누적 257개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 257개 export와 `tests/index.test.mjs` 257개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DL — 본체 연결 지점

기준: 배치 DK(`cb/integrate-20261220-dk`, HEAD `53d53d2`, DK 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(장면 전환 감지 결과 검토·분할 적용 UI)를 중복 없이 통합했다.
- `src/modules/` **257**개 엔트리, `src/index.mjs` **257**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **259**개 엔트리(`*.test.mjs` 232개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **257**개 문서.
- 본체 연결 지점은 아래 배치 DL 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DK·DJ·DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DK 검수(`monta-review-batch-dk`, 2026-12-20 02:38) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DK 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지하고, 신규 모듈도 아이콘 중심 뷰 모델만 노출한다.

## 배치 DL 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `sceneCutReview` | `src/modules/scene-cut-review-ui.mjs` (기존 `src/modules/scene-detect-split-ui.mjs` 재사용) | `docs/modules/scene-cut-review-ui.md` |

### 배치 DL 신규 모듈 본체 연결 지점

1. **장면 감지 결과 수신 (`scripts/scene/planner.mjs`의 `analyzeMontage()` 등)**
   - `{ duration, candidates: [{ id, time, confidence, ... }] }`를 `createSceneCutReviewState(analysis, { fps, minSceneLength, threshold })`에 전달한다.
   - 최소 간격 미만 후보 병합/제외와 임계값 자동 승인/거부는 기존 `scene-detect-split-ui`가 계산하므로 감지/병합 로직을 중복 구현하지 않는다.
2. **검토 패널·타임라인 마커 (`src/components/editor/` 장면 전환 패널)**
   - `getSceneCutReviewView(state)`의 `markers`를 타임라인 위 작은 아이콘(`markers[].icon`)으로, `actions`를 아이콘 버튼으로 바인딩한다.
   - 마커 클릭 → `selectSceneCutCandidate`, 승인/거부 토글 → `toggleSceneCutApproval`, 일괄 버튼 → `approveAllSceneCuts`/`rejectAllSceneCuts`, 임계값 슬라이더 → `setSceneCutThreshold`, 되돌리기 → `undoSceneCutReview` 결과의 `state`를 저장한다.
   - 텍스트 위주 목록 대신 신뢰도 색상(`markers[].color`)·등급(`tier`)·아이콘과 개수 배지(`counts`)만 노출한다.
3. **분할 적용 (`clip-split-merge-ui`/타임라인 분할 실행 계층)**
   - `applySceneCutReview(state, { sourceClipId, sourceOffset, fps })` 후 `applied.plan.cuts`와 `applied.plan.clips`를 호스트 분할 실행 계층에 전달한다. 이 모듈은 실제 분할을 수행하지 않는다.
   - `applied.ok === false`이면 `reason`(`no_approved_cuts`/`invalid_apply_plan`)과 `plan.issues`를 배지로 표시한다.
4. **저장·복원**
   - 프로젝트/세션 저장 시 `serializeSceneCutReviewState(state)` 문자열을 저장하고, 복원 시 `deserializeSceneCutReviewState`를 사용한다.
   - 손상/버전 불일치 시 `SceneCutReviewError.code`로 구분해 빈 상태로 폴백한다.
5. **AI/API·MCP**
   - `runSceneCutReviewRecipe` 또는 `executeSceneCutReviewOp`로 UI와 동일한 순수 전이를 호출한다.

### 배치 DL 확인 사항

- **신규 통합 1개**: DK 보고서 커밋(`53d53d2`, 2026-12-20 02:36:15) 이후 실행 시점(2026-12-20 02:46)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리는 `monta-scene-cut-review-ui-prep` 1개다. 자체 `node --test` 12/12 통과·fail 0, `node-test.log` 및 `~/cb-work/logs/monta-scene-cut-review-ui-prep.log` `EXIT:0`.
- **DK 검수 지적 수정 커밋 없음**: `monta-review-batch-dk` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DK 기준선 이후 추가 수정 커밋이 없다.
- **기존 `scene-detect-split-ui` 재사용**: 신규 모듈이 import하는 `src/modules/scene-detect-split-ui.mjs`는 DK에 이미 존재하며 원본 준비 폴더 스냅샷과 바이트 동일하다. 파일 중복 추가 없이 기존 모듈을 그대로 사용한다.
- **기존 통합분 재통합 제외**: 효과 즐겨찾기·최근 사용 UI(`effectFavoritesRecent`, DH), 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DK 누적 256개는 중복 통합하지 않는다.
- **제외 사유**: DK 이후 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DK — 본체 연결 지점

기준: 배치 DJ(`cb/integrate-20261220-dj`, HEAD `dabd08a`, DJ 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 256개 구조를 그대로 승계했다.
- `src/modules/` **256**개 엔트리, `src/index.mjs` **256**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **258**개 엔트리(`*.test.mjs` 231개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **256**개 문서.
- 본체 연결 지점은 아래 배치 DJ 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DI·DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DJ 검수(`monta-review-batch-dj`, 2026-12-20 02:33) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DJ 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DK 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 256개 그대로 | 기존 256개 그대로 |

### 배치 DK 확인 사항

- **신규 통합 0개**: DJ 보고서 커밋(`dabd08a`, 2026-12-20 02:32:06) 이후 실행 시점(2026-12-20 02:34)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DJ 독립 검수 저장소(`monta-review-batch-dj/`, 모듈 아님)뿐이다.
- **DJ 검수 지적 수정 커밋 없음**: `monta-review-batch-dj` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DJ 기준선 이후 추가 수정 커밋이 없다. DJ 브랜치 HEAD는 `dabd08a`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 효과 즐겨찾기·최근 사용 UI(`effectFavoritesRecent`, DH 기통합), 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DJ 누적 256개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 256개 export와 `tests/index.test.mjs` 256개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DJ — 본체 연결 지점

기준: 배치 DI(`cb/integrate-20261220-di`, HEAD `00ffbd1`, DI 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 256개 구조를 그대로 승계했다.
- `src/modules/` **256**개 엔트리, `src/index.mjs` **256**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **258**개 엔트리(`*.test.mjs` 231개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **256**개 문서.
- 본체 연결 지점은 아래 배치 DI 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DH·DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DI 검수(`monta-review-batch-di`, 2026-12-20 02:29) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DI 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DJ 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 256개 그대로 | 기존 256개 그대로 |

### 배치 DJ 확인 사항

- **신규 통합 0개**: DI 보고서 커밋(`00ffbd1`, 2026-12-20 02:26:22) 이후 실행 시점(2026-12-20 02:30)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DI 독립 검수 저장소(`monta-review-batch-di/`, 모듈 아님)뿐이다.
- **DI 검수 지적 수정 커밋 없음**: `monta-review-batch-di` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DI 기준선 이후 추가 수정 커밋이 없다. DI 브랜치 HEAD는 `00ffbd1`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 효과 즐겨찾기·최근 사용 UI(`effectFavoritesRecent`, DH 기통합), 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DI 누적 256개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 256개 export와 `tests/index.test.mjs` 256개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DI — 본체 연결 지점

기준: 배치 DH(`cb/integrate-20261220-dh`, HEAD `6bab70f`, DH 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 256개 구조를 그대로 승계했다.
- `src/modules/` **256**개 엔트리, `src/index.mjs` **256**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **258**개 엔트리(`*.test.mjs` 231개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **256**개 문서.
- 본체 연결 지점은 아래 배치 DH 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DH 검수(`monta-review-batch-dh`, 2026-12-20 02:22) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DH 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DI 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 256개 그대로 | 기존 256개 그대로 |

### 배치 DI 확인 사항

- **신규 통합 0개**: DH 보고서 커밋(`6bab70f`, 2026-12-20 02:20:09) 이후 실행 시점(2026-12-20 02:25)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DH 독립 검수 저장소(`monta-review-batch-dh/`, 모듈 아님)뿐이다.
- **DH 검수 지적 수정 커밋 없음**: `monta-review-batch-dh` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DH 기준선 이후 추가 수정 커밋이 없다. DH 브랜치 HEAD는 `6bab70f`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 효과 즐겨찾기·최근 사용 UI(`effectFavoritesRecent`, DH 기통합), 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DH 누적 256개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- **본체 연결 지점 변화 없음**: 기존 `src/index.mjs` 256개 export와 `tests/index.test.mjs` 256개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DH — 본체 연결 지점

기준: 배치 DG(`cb/integrate-20261220-dg`, HEAD `3cdca03`, DG 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 완료된 신규 모듈 1개(효과 즐겨찾기·최근 사용 UI)를 중복 없이 합쳤다.
- `src/modules/` **256**개 엔트리, `src/index.mjs` **256**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **258**개 엔트리(`*.test.mjs` 231개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **256**개 문서.
- 본체 연결 지점은 아래 배치 DH 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 DG·DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DG 검수(`monta-review-batch-dg`, 2026-12-20 02:12) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3)이라 DG 검수 지적 수정 커밋은 없다. 비차단 참고 3의 다음 배치(DH) 인계 후보 `monta-effect-favorites-recent-ui-prep`를 이번 배치에서 통합했다.
- 아이콘 중심 심플 UI 원칙에 따라 효과 패널의 즐겨찾기·최근 사용·즐겨찾기만 보기 필터는 `star`/`star-filled`/`clock`/`star-filter` 아이콘과 짧은 라벨·뱃지로 연결한다.

## 배치 DH 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `effectFavoritesRecent` | `src/modules/effect-favorites-recent-ui.mjs` | `docs/modules/effect-favorites-recent-ui.md` |

### 효과 즐겨찾기·최근 사용 UI (`effectFavoritesRecent`)

- **상태 계약**: `createEffectPanelState(initial?)`가 `{ version: 1, favorites, recent, recentLimit, favoritesOnly, usage }`를 정규화·동결 반환한다. `recentLimit` 기본 8, 0~50 정수. 모든 전이는 입력을 변경하지 않고 동결된 새 상태를 반환한다.
- **즐겨찾기**: `toggleEffectFavorite(state, id)`, `setEffectFavorite(state, id, bool)`, `isEffectFavorite(state, id)`. 빈/비문자열 id는 `EffectPanelStateError` `INVALID_EFFECT_ID`.
- **최근 사용**: `recordRecentEffect(state, id)`는 최신 사용을 index 0으로 올리고 중복 제거·`recentLimit` 상한 적용, `clearRecentEffects(state)`는 최근만 비운다. `resolveRecentEffects(state, effects)`는 없는 id를 `missingIds`로 보고한다.
- **필터·조회**: `setFavoritesOnlyFilter`/`toggleFavoritesOnlyFilter`로 즐겨찾기만 보기 상태를 전환하고, `queryEffectPanelEffects(presets, state, opts)`가 기존 프리셋 카탈로그의 검색·카테고리·종류·정렬을 그대로 재사용한다.
- **아이콘 중심 뷰**: `buildEffectPanelView(presets, state, opts)`가 `favoritesOnlyToggle`(아이콘/aria), `recentSection`(clock), `favoritesSection`(star), `visible`, `counts`, `isEmpty`를 반환한다. 텍스트 위주 목록 대신 아이콘 섹션·짧은 라벨·카운트로 패널을 구성한다.
- **저장/복원·AI**: `serializeEffectPanelState`/`deserializeEffectPanelState`(v1, 손상/버전 오류 코드), `applyEffectPanelRecipe(state, recipe)`(`favorite.toggle`, `favorite.set`, `recent.record`, `recent.clear`, `filter.favoritesOnly.set`, `filter.favoritesOnly.toggle`).
- **기존 모듈 재사용·의존 스크립트**: 기존 `monta-effect-preset-favorites-ui`의 `createPresetCatalog`·`normalizeState`를 재사용한다. 본체 원본 `scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`와 바이트 동일한 파일을 통합 저장소 `scripts/monta-effect-preset-favorites-ui/`에 복사하고 모듈의 상대 import 경로 1곳만 `../../scripts/monta-effect-preset-favorites-ui/monta-effect-preset-favorites-ui.mjs`로 조정했다. 의존 스크립트 테스트 8개도 `tests/monta-effect-preset-favorites-ui.test.mjs`로 함께 검증한다. 기존 `effectStackPanel`(이펙트 스택 파라미터/히스토리)과 역할이 겹치지 않는다.
- **플랫폼 경계**: 모듈 본문에 경로·인코더·단축키·OS 분기 코드가 없다(플랫폼 의존 0, 맥 전용 부분 0). 상대 import 경로 1곳만 저장소 구조에 맞춘다. Windows·Linux 빌드·테스트는 수행하지 않았다.
- **본체 연결 지점**: `src/components/editor/EffectsPanel.svelte`에서 패널 상태를 `createEffectPanelState(saved)`로 초기화하고 `buildEffectPanelView`의 아이콘 섹션·토글을 렌더한다. 실제 효과 적용 성공 시 `recordRecentEffect(state, id)`만 반영하고, 패널 UI 상태 전용 저장 키(예: `montacut-effect-panel-ui`)에 `serializeEffectPanelState` 문자열을 저장/복원한다. AI/API는 `applyEffectPanelRecipe`로 일괄 지시한다. 상세 매핑은 `docs/modules/effect-favorites-recent-ui.md`의 "본체 연결 지점" 절을 따른다.

### 배치 DH 확인 사항

- **신규 통합 1개**: DG 보고서 커밋(`3cdca03`, 2026-12-20 02:03:08) 이후 완료된 `monta-effect-favorites-recent-ui-prep`(02:08~02:10 생성, 자체 테스트 19/19 통과·로그 `EXIT:0`)을 `effectFavoritesRecent`로 통합했다. 원본 모듈·테스트는 import 경로 외 바이트 동일하다.
- **DG 검수 인계 후보**: DG 독립 검수 보고서 비차단 참고 3에서 다음 배치(DH) 인계 후보로 명시된 단위다.
- **중복 확인**: 기존 `effectStackPanel`은 이펙트 스택 파라미터/히스토리, `monta-effect-preset-favorites-ui`는 프리셋 카탈로그·사용 빈도·정렬을 소유한다. 이 모듈은 효과 패널 목록의 즐겨찾기 토글·최근 사용·즐겨찾기만 보기 UI 상태만 담당해 직접 겹치지 않는다. export 이름 `effectFavoritesRecent`·파일 경로 충돌 없음, 공개 export 20개는 다른 모듈 선언과 겹침 0.
- **제외 사유**: DG 이후 맥2 `~/cb-work/`에서 새로 완료된 다른 모듈 후보는 없다. 미완료로 남은 신규 모듈 후보도 없다. 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리돼 있다. A~DG 누적 255개 모듈은 재통합하지 않는다.
- **본체 연결 지점 변화**: 기존 255개 export·테스트 목록을 유지하고 `effectFavoritesRecent` 1개를 추가했다(`src/index.mjs`, `tests/index.test.mjs`). 의존 스크립트 1개와 그 테스트를 추가했다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DG — 본체 연결 지점

기준: 배치 DF(`cb/integrate-20261220-df`, HEAD `a646f53`, DF 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 DF·DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DF 검수(`monta-review-batch-df`, 2026-12-20 01:56) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DF 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DG 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 DG 확인 사항

- **신규 통합 0개**: DF 보고서 커밋(`a646f53`, 2026-12-20 01:53:58) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DF 독립 검수 저장소(`monta-review-batch-df/`, 모듈 아님)뿐이다.
- **DF 검수 지적 수정 커밋 없음**: `monta-review-batch-df` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DF 기준선 이후 추가 수정 커밋이 없다. DF 브랜치 HEAD는 `a646f53`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DF 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.
- **GLM 사후 검수 대상**: 이 통합 결과와 보고서는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상이다(Z.AI GLM Coding Plan 경로 미사용). GLM 통과 전 main 병합·push 금지.

---

# 몬타컷 통합 배치 DF — 본체 연결 지점

기준: 배치 DE(`cb/integrate-20261220-de`, HEAD `90870cf`, DE 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 DE·DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DE 검수(`monta-review-batch-de`, 2026-12-20 01:50) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 2)이라 DE 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DF 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 DF 확인 사항

- **신규 통합 0개**: DE 보고서 커밋(`90870cf`, 2026-12-20 01:48:08) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DE 독립 검수 저장소(`monta-review-batch-de/`, 모듈 아님)뿐이다.
- **DE 검수 지적 수정 커밋 없음**: `monta-review-batch-de` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 2건은 조치 불요)이라 DE 기준선 이후 추가 수정 커밋이 없다. DE 브랜치 HEAD는 `90870cf`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DE 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 DE — 본체 연결 지점

기준: 배치 DD(`cb/integrate-20261220-dd`, HEAD `8bc42c4`, DD 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 DD·DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DD 검수(`monta-review-batch-dd`, 2026-12-20 01:44) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3)이라 DD 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DE 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 DE 확인 사항

- **신규 통합 0개**: DD 보고서 커밋(`8bc42c4`, 2026-12-20 01:41:50) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DD 독립 검수 저장소(`monta-review-batch-dd/`, 모듈 아님)뿐이다.
- **DD 검수 지적 수정 커밋 없음**: `monta-review-batch-dd` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 3건은 조치 불요)이라 DD 기준선 이후 추가 수정 커밋이 없다. DD 브랜치 HEAD는 `8bc42c4`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DD 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 DD — 본체 연결 지점

기준: 배치 DC(`cb/integrate-20261220-dc`, HEAD `d26c108`, DC 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 DC·DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DC 검수(`monta-review-batch-dc`, 2026-12-20 01:38) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3)이라 DC 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DD 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 DD 확인 사항

- **신규 통합 0개**: DC 보고서 커밋(`d26c108`, 2026-12-20 01:33:12) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DC 독립 검수 저장소(`monta-review-batch-dc/`, 모듈 아님)뿐이다.
- **DC 검수 지적 수정 커밋 없음**: `monta-review-batch-dc` 판정은 통과, 수정 필요 0·차단 0(비차단 참고 3건은 조치 불요)이라 DC 기준선 이후 추가 수정 커밋이 없다. DC 브랜치 HEAD는 `d26c108`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DC 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 DC — 본체 연결 지점

기준: 배치 DB(`cb/integrate-20261220-db`, HEAD `2445bec`, DB 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 DB·DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DB 검수(`monta-review-batch-db`, 2026-12-20 01:30) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 DB 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DC 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 DC 확인 사항

- **신규 통합 0개**: DB 보고서 커밋(`2445bec`, 2026-12-20 01:27:55) 이후 실행 시점(2026-12-20 01:31)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DB 독립 검수 저장소(`monta-review-batch-db/`, 모듈 아님)뿐이다.
- **DB 검수 지적 수정 커밋 없음**: `monta-review-batch-db` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 DB 기준선 이후 추가 수정 커밋이 없다. DB 브랜치 HEAD는 `2445bec`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DB 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 DB — 본체 연결 지점

기준: 배치 DA(`cb/integrate-20261220-da`, HEAD `cb55017`, DA 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 DA·CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- DA 검수(`monta-review-batch-da`, 2026-12-20 01:24) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 DA 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DB 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 DB 확인 사항

- **신규 통합 0개**: DA 보고서 커밋(`cb55017`, 2026-12-20 01:21:51) 이후 실행 시점(2026-12-20 01:26)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 DA 독립 검수 저장소(`monta-review-batch-da/`, 모듈 아님)뿐이다.
- **DA 검수 지적 수정 커밋 없음**: `monta-review-batch-da` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 DA 기준선 이후 추가 수정 커밋이 없다. DA 브랜치 HEAD는 `cb55017`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~DA 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 DA — 본체 연결 지점

기준: 배치 CZ(`cb/integrate-20261220-cz`, HEAD `9a0a481`, CZ 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CZ·CY·CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CZ 검수(`monta-review-batch-cz`, 2026-12-20 01:18) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CZ 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 DA 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 DA 확인 사항

- **신규 통합 0개**: CZ 보고서 커밋(`9a0a481`, 2026-12-20 01:09:36) 이후 실행 시점(2026-12-20 01:19)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CZ 독립 검수 저장소(`monta-review-batch-cz/`, 모듈 아님)뿐이다.
- **CZ 검수 지적 수정 커밋 없음**: `monta-review-batch-cz` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CZ 기준선 이후 추가 수정 커밋이 없다. CZ 브랜치 HEAD는 `9a0a481`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CZ 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CZ — 본체 연결 지점

기준: 배치 CY(`cb/integrate-20261220-cy`, HEAD `3b6b1a9`, CY 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CY 절과 배치 CX·CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CY 검수(`monta-review-batch-cy`, 2026-12-20 01:04) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CY 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CZ 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CZ 확인 사항

- **신규 통합 0개**: CY 보고서 커밋(`3b6b1a9`, 2026-12-20 01:02:34) 이후 실행 시점(2026-12-20 01:08)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CY 독립 검수 저장소(`monta-review-batch-cy/`, 모듈 아님)뿐이다.
- **CY 검수 지적 수정 커밋 없음**: `monta-review-batch-cy` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CY 기준선 이후 추가 수정 커밋이 없다. CY 브랜치 HEAD는 `3b6b1a9`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CY 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CY — 본체 연결 지점

기준: 배치 CX(`cb/integrate-20261220-cx`, HEAD `81a5ba7`, CX 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CX 절과 배치 CW·CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CX 검수(`monta-review-batch-cx`, 2026-12-20 01:00) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CX 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CY 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CY 확인 사항

- **신규 통합 0개**: CX 보고서 커밋(`81a5ba7`, 2026-12-20 00:58:26) 이후 실행 시점(2026-12-20 01:00)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CX 독립 검수 저장소(`monta-review-batch-cx/`, 모듈 아님)뿐이다.
- **CX 검수 지적 수정 커밋 없음**: `monta-review-batch-cx` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CX 기준선 이후 추가 수정 커밋이 없다. CX 브랜치 HEAD는 `81a5ba7`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CX 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CX — 본체 연결 지점

기준: 배치 CW(`cb/integrate-20261220-cw`, HEAD `87e1861`, CW 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CW 절과 배치 CV·CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CW 검수(`monta-review-batch-cw`, 2026-12-20 00:56) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CW 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CX 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CX 확인 사항

- **신규 통합 0개**: CW 보고서 커밋(`87e1861`, 2026-12-20 00:54:48) 이후 실행 시점(2026-12-20 00:57)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CW 독립 검수 저장소(`monta-review-batch-cw/`, 모듈 아님)뿐이다.
- **CW 검수 지적 수정 커밋 없음**: `monta-review-batch-cw` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 0)이라 CW 기준선 이후 추가 수정 커밋이 없다. CW 브랜치 HEAD는 `87e1861`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CW 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CW — 본체 연결 지점

기준: 배치 CV(`cb/integrate-20261220-cv`, HEAD `4cf14aa`, CV 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CV 절과 배치 CU·CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CV 검수(`monta-review-batch-cv`, 2026-12-20 00:52) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 1건)이라 CV 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CW 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CW 확인 사항

- **신규 통합 0개**: CV 보고서 커밋(`4cf14aa`, 2026-12-20 00:50:31) 이후 실행 시점(2026-12-20 00:53)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CV 독립 검수 저장소(`monta-review-batch-cv/`, 모듈 아님)뿐이다.
- **CV 검수 지적 수정 커밋 없음**: `monta-review-batch-cv` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 1건)이라 CV 기준선 이후 추가 수정 커밋이 없다. CV 브랜치 HEAD는 `4cf14aa`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CV 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CV — 본체 연결 지점

기준: 배치 CU(`cb/integrate-20261220-cu`, HEAD `5cad48b`, CU 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CU 절과 배치 CT·CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CU 검수(`monta-review-batch-cu`, 2026-12-20 00:47) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 1건)이라 CU 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CV 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CV 확인 사항

- **신규 통합 0개**: CU 보고서 커밋(`5cad48b`, 2026-12-20 00:45:28) 이후 실행 시점(2026-12-20 00:48)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CU 독립 검수 저장소(`monta-review-batch-cu/`, 모듈 아님)뿐이다.
- **CU 검수 지적 수정 커밋 없음**: `monta-review-batch-cu` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 1건)이라 CU 기준선 이후 추가 수정 커밋이 없다. CU 브랜치 HEAD는 `5cad48b`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CU 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CU — 본체 연결 지점

기준: 배치 CT(`cb/integrate-20261220-ct`, HEAD `318c02e`, CT 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CT 절과 배치 CS·CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CT 검수(`monta-review-batch-ct`, 2026-12-20 00:40) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 1건)이라 CT 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CU 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CU 확인 사항

- **신규 통합 0개**: CT 보고서 커밋(`318c02e`, 2026-12-20 00:38:29) 이후 실행 시점(2026-12-20 00:44)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CT 독립 검수 저장소(`monta-review-batch-ct/`, 모듈 아님)뿐이다.
- **CT 검수 지적 수정 커밋 없음**: `monta-review-batch-ct` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 1건)이라 CT 기준선 이후 추가 수정 커밋이 없다. CT 브랜치 HEAD는 `318c02e`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CT 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CT — 본체 연결 지점

기준: 배치 CS(`cb/integrate-20261220-cs`, HEAD `91de2c3`, CS 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CS 절과 배치 CR·CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CS 검수(`monta-review-batch-cs`, 2026-12-20 00:34) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CS 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CT 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CT 확인 사항

- **신규 통합 0개**: CS 보고서 커밋(`91de2c3`, 2026-12-20 00:32:08) 이후 실행 시점(2026-12-20 00:34)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CS 독립 검수 저장소(`monta-review-batch-cs/`, 모듈 아님)뿐이다.
- **CS 검수 지적 수정 커밋 없음**: `monta-review-batch-cs` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CS 기준선 이후 추가 수정 커밋이 없다. CS 브랜치 HEAD는 `91de2c3`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CS 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CS — 본체 연결 지점

기준: 배치 CR(`cb/integrate-20261220-cr`, HEAD `f0e133a`, CR 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CR 절과 배치 CQ·CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CR 검수(`monta-review-batch-cr`, 2026-12-20 00:29) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CR 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CS 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CS 확인 사항

- **신규 통합 0개**: CR 보고서 커밋(`f0e133a`, 2026-12-20 00:27:05) 이후 실행 시점(2026-12-20 00:31)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CR 독립 검수 저장소(`monta-review-batch-cr/`, 모듈 아님)뿐이다.
- **CR 검수 지적 수정 커밋 없음**: `monta-review-batch-cr` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CR 기준선 이후 추가 수정 커밋이 없다. CR 브랜치 HEAD는 `f0e133a`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CR 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CR — 본체 연결 지점

기준: 배치 CQ(`cb/integrate-20261220-cq`, HEAD `ce3bf07`, CQ 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CQ 절과 배치 CP·CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CQ 검수(`monta-review-batch-cq`, 2026-12-20 00:25) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CQ 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CR 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CR 확인 사항

- **신규 통합 0개**: CQ 보고서 커밋(`ce3bf07`, 2026-12-20 00:23:06) 이후 실행 시점(2026-12-20 00:25)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`·`*.py`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CQ 독립 검수 저장소(`monta-review-batch-cq/`, 모듈 아님)뿐이다.
- **CQ 검수 지적 수정 커밋 없음**: `monta-review-batch-cq` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CQ 기준선 이후 추가 수정 커밋이 없다. CQ 브랜치 HEAD는 `ce3bf07`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CQ 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CQ — 본체 연결 지점

기준: 배치 CP(`cb/integrate-20261220-cp`, HEAD `86cc33b`, CP 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CP 절과 배치 CO·CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AY·AX·AW 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CP 검수(`monta-review-batch-cp`, 2026-12-20 00:20) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CP 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CQ 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CQ 확인 사항

- **신규 통합 0개**: CP 보고서 커밋(`86cc33b`, 2026-12-20 00:18:31) 이후 실행 시점(2026-12-20 00:21)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CP 독립 검수 저장소(`monta-review-batch-cp/`, 모듈 아님)뿐이다.
- **CP 검수 지적 수정 커밋 없음**: `monta-review-batch-cp` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CP 기준선 이후 추가 수정 커밋이 없다. CP 브랜치 HEAD는 `86cc33b`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CP 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CP — 본체 연결 지점

기준: 배치 CO(`cb/integrate-20261219-co`, HEAD `a37fd34`, CO 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CO 절과 배치 CN·CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CO 검수(`monta-review-batch-co`, 2026-12-20 00:16) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CO 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CP 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CP 확인 사항

- **신규 통합 0개**: CO 보고서 커밋(`a37fd34`, 2026-12-20 00:13:45) 이후 실행 시점(2026-12-20 00:16)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CO 독립 검수 저장소(`monta-review-batch-co/`, 모듈 아님)뿐이다.
- **CO 검수 지적 수정 커밋 없음**: `monta-review-batch-co` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CO 기준선 이후 추가 수정 커밋이 없다. CO 브랜치 HEAD는 `a37fd34`이며 작업 트리 clean이다.
- **기존 통합분 재통합 제외**: 텍스트 클립 인라인 편집 UI(`textClipInlineEdit`, CI 기통합), 구돌이 클립 색상 라벨(BZ 중복 판정·원본 맥2 미동기화), `thumbnailCacheRegen`(BW), 픽돌이 클립 이름 일괄 변경(`clipRename`, AW), 픽돌이 타임라인 루프(`timelineLoopPlayback` 겹침), `timeline-range-loop`(`timelineAbLoopRange` 겹침), `timelineThumbWave2`(AX), A~CO 누적 255개는 중복 통합하지 않는다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 빈 디렉토리 3건(`monta-project-sequence-settings-ui-prep`, `monta-sound-align-ui-prep`, `monta-workspace-dock-ui-prep`)은 산출물 없음으로 신규 후보에서 제외한다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CO — 본체 연결 지점

기준: 배치 CN(`cb/integrate-20261219-cn`, HEAD `08faf47`, CN 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + `*.test.js` 2개 + 하위 테스트 디렉토리 25개), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CN 절과 배치 CM·CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CN 검수(`monta-review-batch-cn`, 2026-12-20 00:10) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CN 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CO 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CO 확인 사항

- **신규 통합 0개**: CN 보고서 커밋(`08faf47`, 2026-12-20 00:08:44) 이후 실행 시점(2026-12-20 00:12)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CN 독립 검수 저장소(`monta-review-batch-cn/`, 모듈 아님)뿐이다.
- **CN 검수 지적 수정 커밋 없음**: `monta-review-batch-cn` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CN 기준선 이후 추가 수정 커밋이 없다. CN 브랜치 HEAD는 `08faf47`이며 작업 트리 clean이다.
- **텍스트 클립 인라인 편집 UI 기통합 확인**: 지시서 예시의 `monta-text-clip-inline-edit-ui-prep`는 CI에서 이미 `textClipInlineEdit`(`src/modules/monta-text-clip-inline-edit-ui.mjs`)로 통합됐고 CO의 `src/index.mjs`·`tests/index.test.mjs`·`docs/modules/`에 반영돼 있어 중복 통합하지 않는다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CO에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CN 누적 255개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CN — 본체 연결 지점

기준: 배치 CM(`cb/integrate-20261219-cm`, HEAD `5415565`, CM 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + 하위 테스트 디렉토리), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CM 절과 배치 CL·CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CM 검수(`monta-review-batch-cm`, 2026-12-20 00:05) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CM 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CN 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CN 확인 사항

- **신규 통합 0개**: CM 보고서 커밋(`5415565`, 2026-12-20 00:03:58) 이후 실행 시점(2026-12-20 00:07)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 `prompts/`·`logs/`와 CM 독립 검수 저장소(`monta-review-batch-cm/`, 모듈 아님)뿐이다.
- **CM 검수 지적 수정 커밋 없음**: `monta-review-batch-cm` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CM 기준선 이후 추가 수정 커밋이 없다. CM 브랜치 HEAD는 `5415565`이며 작업 트리 clean이다.
- **텍스트 클립 인라인 편집 UI 기통합 확인**: 지시서 예시의 `monta-text-clip-inline-edit-ui-prep`는 CI에서 이미 `textClipInlineEdit`(`src/modules/monta-text-clip-inline-edit-ui.mjs`)로 통합됐고 CN의 `src/index.mjs`·`tests/index.test.mjs`·`docs/modules/`에 반영돼 있어 중복 통합하지 않는다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CN에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CM 누적 255개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CM — 본체 연결 지점

기준: 배치 CL(`cb/integrate-20261219-cl`, HEAD `d2afb0a`, CL 검수 지적 수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리(`*.test.mjs` 229개 + 하위 테스트 디렉토리), `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CL 절과 배치 CK·CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CL 검수 지적 수정 커밋 없음: 실행 시점 CL HEAD는 `d2afb0a`이며 이후 추가 수정 커밋이 없고 `monta-review-batch-cl` 검수 디렉토리도 아직 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CM 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CM 확인 사항

- **신규 통합 0개**: CL 보고서 커밋(`d2afb0a`, 2026-12-19 23:59:48) 이후 실행 시점(2026-12-20 00:02)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다(통합·검수 저장소 클론, 프롬프트, 로그, 본 배치 저장소 제외 시 출력 0개). 갱신된 항목은 프롬프트·로그 디렉토리와 본 배치 작업 저장소뿐이다.
- **CL 검수 지적 수정 커밋 없음**: CL HEAD `d2afb0a` 이후 추가 커밋이 없고 `monta-review-batch-cl` 검수 저장소가 실행 시점에 없다. 따라서 CL 기준선 이후 별도 수정 커밋을 포함할 대상이 없다.
- **텍스트 클립 인라인 편집 UI 기통합 확인**: 지시서 예시의 `monta-text-clip-inline-edit-ui-prep`는 CI에서 이미 `textClipInlineEdit`(`src/modules/monta-text-clip-inline-edit-ui.mjs`)로 통합됐고 CL의 `src/index.mjs`·`tests/index.test.mjs`·`docs/modules/`에 반영돼 있어 중복 통합하지 않는다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CL에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CL 누적 255개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다. 본체는 각 `docs/modules/<문서>`의 계약과 이어지는 배치 표의 연결 지점을 그대로 사용한다.

---

# 몬타컷 통합 배치 CL — 본체 연결 지점

기준: 배치 CK(`cb/integrate-20261219-ck`, HEAD `5ae4228`, CK 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리, `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CK 절과 배치 CJ·CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CK 검수(`monta-review-batch-ck`, 2026-12-19 23:54) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CK 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CL 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CL 확인 사항

- **신규 통합 0개**: CK 보고서 커밋(`5ae4228`, 2026-12-19 23:53:17) 이후 실행 시점(2026-12-19 23:55~)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다(검수 저장소 클론·프롬프트·로그·본 배치 저장소 제외 시 출력 0개). 갱신된 산출물은 CK 독립 검수 보고서(`monta-review-batch-ck/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CK 검수 지적 수정 커밋 없음**: `monta-review-batch-ck` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CK 기준선 이후 추가 수정 커밋이 없다. 비차단 참고 3건은 커밋 작성자 메타데이터의 로컬 계정·호스트 문자열, `INTEGRATION.md` 배치 나열 순서의 사소 표기, `.mjs` 외 디렉토리·`.js` 엔트리 혼재이며 통합 결과·판정에는 영향이 없다.
- **텍스트 클립 인라인 편집 UI 기통합 확인**: 지시서 예시의 `monta-text-clip-inline-edit-ui-prep`는 CI에서 이미 `textClipInlineEdit`(`src/modules/monta-text-clip-inline-edit-ui.mjs`)로 통합됐고 CK의 `src/index.mjs`·`tests/index.test.mjs`·`docs/modules/`에 반영돼 있어 중복 통합하지 않는다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CK에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CK 누적 255개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CK — 본체 연결 지점

기준: 배치 CJ(`cb/integrate-20261219-cj`, HEAD `7229a8e`, CJ 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리, `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CJ 절과 배치 CI·CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CJ 검수(`monta-review-batch-cj`, 2026-12-19 23:47) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CJ 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CK 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CK 확인 사항

- **신규 통합 0개**: CJ 보고서 커밋(`7229a8e`, 2026-12-19 23:44:39) 이후 실행 시점(2026-12-19 23:51~)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다. 갱신된 산출물은 CJ 독립 검수 보고서(`monta-review-batch-cj/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CJ 검수 지적 수정 커밋 없음**: `monta-review-batch-cj` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CJ 기준선 이후 추가 수정 커밋이 없다. 비차단 참고 3건은 인용 `/tmp` 로그의 `EXIT:0` 문자열 미기재(검수자 재실행으로 확인), `INTEGRATION.md` 배치 나열 순서 사소 오류, 커밋 작성자 메타데이터의 로컬 호스트 문자열이며 통합 결과·판정에는 영향이 없다.
- **텍스트 클립 인라인 편집 UI 기통합 확인**: 지시서 예시의 `monta-text-clip-inline-edit-ui-prep`는 CI에서 이미 `textClipInlineEdit`(`src/modules/monta-text-clip-inline-edit-ui.mjs`)로 통합됐고 `src/index.mjs`·`tests/index.test.mjs`·`docs/modules/`에 반영돼 있어 중복 통합하지 않는다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CK에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CJ 누적 255개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CJ — 본체 연결 지점

기준: 배치 CI(`cb/integrate-20261219-ci`, HEAD `69e962d`, CI 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 255개 구조를 그대로 승계했다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리, `docs/modules/` **255**개 문서.
- 본체 연결 지점은 이어지는 배치 CI 절과 배치 CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CI 검수(`monta-review-batch-ci`, 2026-12-19 23:39) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 4건)이라 CI 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CJ 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 255개 그대로 | 기존 255개 그대로 |

### 배치 CJ 확인 사항

- **신규 통합 0개**: CI 보고서 커밋(`69e962d`, 2026-12-19 23:25:01) 이후 실행 시점(23:43)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`·`*.json`)가 없다. 갱신된 산출물은 CI 독립 검수 보고서(`monta-review-batch-ci/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CI 검수 지적 수정 커밋 없음**: `monta-review-batch-ci` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 4건)이라 CI 기준선 이후 추가 수정 커밋이 없다. 비차단 참고 4건은 문서 배치명 잔재·문서 1자 차이·보고서 커밋 해시 미기재(관례)·커밋 작성자 메타데이터의 로컬 호스트 문자열이며 통합 결과·판정에는 영향이 없다.
- **텍스트 클립 인라인 편집 UI 기통합 확인**: 지시서 예시의 `monta-text-clip-inline-edit-ui-prep`는 CI에서 이미 `textClipInlineEdit`(`src/modules/monta-text-clip-inline-edit-ui.mjs`)로 통합됐고 `src/index.mjs`·`tests/index.test.mjs`·`docs/modules/`에 반영돼 있어 중복 통합하지 않는다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CJ에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CI 누적 255개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 255개 export와 `tests/index.test.mjs` 255개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CI — 본체 연결 지점

기준: 배치 CH(`cb/integrate-20261219-ch`, HEAD `d85d74a`, CH 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 완료된 신규 모듈 1개(텍스트 클립 인라인 편집 UI)를 중복 없이 합쳤다.
- `src/modules/` **255**개 엔트리, `src/index.mjs` **255**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **256**개 엔트리, `docs/modules/` **255**개 문서.
- 본체 연결 지점은 아래 배치 CI 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 CH·CG·CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CH 검수(`monta-review-batch-ch`, 2026-12-19 23:19) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 4건)이라 CH 검수 지적 수정 커밋은 없다. 비차단 참고 2의 다음 배치(CI) 인계 후보 `monta-text-clip-inline-edit-ui-prep`를 이번 배치에서 통합했다.
- 아이콘 중심 심플 UI 원칙에 따라 인라인 편집 확정/취소/삭제 확인은 `getView().iconActions`의 아이콘 버튼(`check`/`x`/`trash`/`arrow-left`)과 짧은 배지·힌트로 연결한다.

## 배치 CI 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `textClipInlineEdit` | `src/modules/monta-text-clip-inline-edit-ui.mjs` | `docs/modules/monta-text-clip-inline-edit-ui.md` |

### 텍스트 클립 인라인 편집 UI (`textClipInlineEdit`)

- **상태 계약**: `createTextClipInlineEdit(options)`(default export 동일)는 `idle`/`editing`/`confirm-delete` 3단계의 인라인 편집 세션을 단일 진실원으로 제공한다. `getState()`/`getView()`는 동결된 스냅샷을 반환하며 입력 state를 변경하지 않는다.
- **시작**: 타임라인 텍스트 클립 더블클릭(`onClipDoubleClick(clip)`) 또는 Enter(`onClipKeyDown(clip, event)`)로 `editing`에 진입하고 원본 텍스트 스냅샷을 보존한다. `startFromGesture('double-click'|'enter', clip)`/`start({ clipId, text, kind?, caret? })`도 제공한다.
- **편집**: `insertText`, `replaceSelection`, `insertNewline`, `setText`, `deleteSelection`, `deleteBackward`, `deleteForward`, `setSelection`, `setCaret`, `selectAll`, `move`, `undo`, `redo`, `compositionStart/Update/End/Cancel`을 제공한다. 편집 엔진은 기존 `src/modules/text-edit-session.mjs`의 `createTextEditSession`·`normalizeText`를 import 재사용한다.
- **확정/취소**: Enter·`handleBlur()`·`commit()`은 비어있지 않으면 `{ action: 'commit', changed, clipId }`로 `idle` 복귀, 빈 텍스트(공백 포함)면 `{ action: 'confirm-delete' }`로 삭제 확인 상태 전이. Esc·`cancel()`은 원본 스냅샷을 복원하고 `idle`로 복귀한다.
- **삭제 확인**: `confirmDelete()` → `{ action: 'delete', deleted: true, clipId }`, `cancelDelete()` → 빈 초안 유지한 채 `editing` 복귀, 삭제 확인 중 Esc는 원본 복원 후 `idle`. `getView().showConfirmDelete`·`confirmDeleteMessage`·`confirmDeleteActions`를 확인 UI에 그대로 사용한다.
- **줄바꿈·제한**: `Shift+Enter`는 줄바꿈(`insertNewline`), `maxLength`(기본 500, UTF-16 서로게이트 안전 절단), `maxLines`(기본 4, 초과 시 `reason: 'max-lines'`·상태 불변)를 적용한다. `lengthLabel`·`remaining`·`maxLengthReached`·`maxLinesReached`를 카운터·경고 배지에 사용한다.
- **재생 단축키 차단**: 편집 중 `state.playbackShortcutsBlocked`가 참이며 `isPlaybackShortcutEvent(event)`·`isPlaybackShortcutBlocked(controllerOrState)`·`shouldBlockPlaybackShortcut(controllerOrState, event)`·`handleKey(event).blockPlayback`으로 재생 그룹 단축키(`PLAYBACK_SHORTCUT_CODES`: Space, J, K, L, I, O, Arrow*)를 차단한다. `handleKey(event).handled === true`일 때만 `preventDefault()`한다.
- **저장/복원·API/AI**: `serializeTextClipInlineEdit(controller)`/`deserializeTextClipInlineEdit(jsonOrObject)`(스키마 v1 엄격 검증, `Infinity`는 `null`), `executeInlineEditCommand(controller, command)`/`runInlineEditRecipe(controller, steps)`를 제공한다.
- **기존 모듈 재사용**: 편집 엔진은 `src/modules/text-edit-session.mjs`, 표시 폭 계산은 `src/modules/subtitle-linebreak-ui.mjs`의 `displayWidth`를 재사용한다. 두 파일은 CH 저장소에 이미 존재하는 파일과 바이트 동일해 신규 스냅샷을 추가하지 않았다. 스타일 프리셋(`monta-text-style-preset-apply-ui-prep.mjs`/`subtitle-style-preset-ui.mjs`)과 자막 큐 편집(`subtitle-edit-ui.mjs`)은 기존 모듈 소유를 유지한다.
- **플랫폼 경계**: 모듈 본문에 `node:`/`process`/`navigator`/`window`/`document`/경로/OS 분기 코드가 없다. 맥 전용 표시(`Cmd+Enter` 확정, `Cmd+Z`/`Shift+Cmd+Z` undo/redo, `Cmd+A` 전체 선택, IME 조합 가드)는 `TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY` 한 곳에 모아 `macOnly` 목록으로 표시하고, 키 핸들러는 `metaKey`/`ctrlKey`를 모두 허용해 프로필 교체로 확장 가능하게 두었다.
- **본체 연결 지점**: `src/components/editor/TimelineDom.svelte`(더블클릭/Enter 시작, 인라인 편집 오버레이 입력·blur 처리, 아이콘 액션 버튼), `src/components/editor/EditorShell.svelte`(편집 중 재생 단축키 차단) — 상세 매핑은 `docs/modules/monta-text-clip-inline-edit-ui.md`의 "본체 연결 지점" 절을 따른다.

### 배치 CI 확인 사항

- **신규 통합 1개**: CH 보고서 커밋(`d85d74a`, 2026-12-19 23:05:15) 이후 완료된 `monta-text-clip-inline-edit-ui-prep`(23:11~23:16 생성, 자체 테스트 21/21 통과·로그 `EXIT:0`)을 `textClipInlineEdit`로 통합했다. 원본 모듈·문서·테스트는 바이트 동일하며, 테스트 import 경로(`../src/modules/...`)도 저장소 구조상 그대로 동작한다.
- **CH 검수 인계 후보**: CH 독립 검수 보고서 비차단 참고 2에서 다음 배치(CI) 통합 후보로 인계된 단위다.
- **중복 확인**: 기존 `textEdit`(`src/modules/text-edit-session.mjs`)는 저수준 텍스트 편집 세션 엔진이고, `subtitleEdit`(`subtitle-edit-ui.mjs`)는 자막 큐 목록·타이밍 편집을 소유한다. 이 모듈은 타임라인 텍스트 클립의 인라인 편집 세션·삭제 확인·재생 단축키 차단 UI 상태만 담당해 직접 겹치지 않는다. export 이름 `textClipInlineEdit`·파일 경로 충돌 없음.
- **제외 사유**: CH 이후 맥2 `~/cb-work/`에서 새로 완료된 다른 모듈 후보는 없다. 미완료로 남은 신규 모듈 후보도 없다. 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리돼 있다. A~CH 누적 254개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화: 기존 254개 export·테스트 목록을 유지하고 `textClipInlineEdit` 1개를 추가했다(`src/index.mjs`, `tests/index.test.mjs`).

---

# 몬타컷 통합 배치 CH — 본체 연결 지점

기준: 배치 CG(`cb/integrate-20261219-cg`, HEAD `f66f6ce`, CG 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 254개 구조를 그대로 승계했다.
- `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 본체 연결 지점은 이어지는 배치 CG 절과 배치 CF·CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 의존 코드는 호스트 어댑터 경계에 두고 맥 전용 부분은 표시·목록화하며 경로·인코더·단축키 차이는 교체 가능한 경계 뒤에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CG 검수(`monta-review-batch-cg`, 2026-12-19 22:53) 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CG 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴와 작업 흐름을 그대로 유지한다.

## 배치 CH 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 254개 그대로 | 기존 254개 그대로 |

### 배치 CH 확인 사항

- **신규 통합 0개**: CG 보고서 커밋(`f66f6ce`, 2026-12-19 22:48:41) 이후 실행 시점(23:03)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`·`*.js`)가 없다. 갱신된 산출물은 CG 독립 검수 보고서(`monta-review-batch-cg/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CG 검수 지적 수정 커밋 없음**: `monta-review-batch-cg` 판정은 통과, 수정 필요 0(차단 0, 비차단 참고 3건)이라 CG 기준선 이후 추가 수정 커밋이 없다. 비차단 참고 3건은 보고서 커밋 해시 미기재(관례), CF 대비 보고서 절 일부 축약, 커밋 작성자 메타데이터의 로컬 호스트 문자열이며 통합 결과·판정에는 영향이 없다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CH에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CG 누적 254개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 254개 export와 `tests/index.test.mjs` 254개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CG — 본체 연결 지점

기준: 배치 CF(`cb/integrate-20261219-cf`, HEAD `9decc57`, CF 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 254개 구조를 그대로 승계했다.
- `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 본체 연결 지점은 이어지는 배치 CF 절과 배치 CE·CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CF 검수(`monta-review-batch-cf`, 2026-12-19 22:33) 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 CF 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴 흐름을 그대로 유지한다.

## 배치 CG 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 254개 그대로 | 기존 254개 그대로 |

### 배치 CG 확인 사항

- **신규 통합 0개**: CF 보고서 커밋(`9decc57`, 2026-12-19 22:19:37) 이후 실행 시점(22:47)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`)가 없다. 갱신된 산출물은 CF 독립 검수 보고서(`monta-review-batch-cf/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CF 검수 지적 수정 커밋 없음**: `monta-review-batch-cf` 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 CF 기준선 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CF에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CF 누적 254개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 254개 export와 `tests/index.test.mjs` 254개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CF — 본체 연결 지점

기준: 배치 CE(`cb/integrate-20261219-ce`, HEAD `cdb769c`, CE 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 254개 구조를 그대로 승계했다.
- `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 본체 연결 지점은 이어지는 배치 CE 절과 배치 CD·CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CE 검수(`monta-review-batch-ce`, 2026-12-19 22:07) 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 CE 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴 흐름을 그대로 유지한다.

## 배치 CF 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 254개 그대로 | 기존 254개 그대로 |

### 배치 CF 확인 사항

- **신규 통합 0개**: CE 보고서 커밋(`cdb769c`, 2026-12-19 21:13:42) 이후 실행 시점(22:12)까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`)가 없다. 갱신된 산출물은 CE 독립 검수 보고서(`monta-review-batch-ce/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CE 검수 지적 수정 커밋 없음**: `monta-review-batch-ce` 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 CE 기준선 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CE에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. 참고로 기존 `failed` 표시 단위는 모두 기통합·중복·빈 디렉토리로 정리됐다(`monta-timeline-thumb-wave-ui-prep2`는 AX에서 재실행 `EXIT:0`으로 통합, `monta-integrate-pikdori-rename`은 `clipRename`과 중복, `monta-project-sequence-settings-ui-prep`·`monta-sound-align-ui-prep`·`monta-workspace-dock-ui-prep`는 빈 디렉토리). A~CE 누적 254개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 254개 export와 `tests/index.test.mjs` 254개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CE — 본체 연결 지점

기준: 배치 CD(`cb/integrate-20261219-cd`, HEAD `9af0706`, CD 독립 검수 통과·수정 필요 0·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 254개 구조를 그대로 승계했다.
- `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 본체 연결 지점은 이어지는 배치 CD 절과 배치 CC·CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CD 검수(`monta-review-batch-cd`) 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 CD 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지·메뉴 흐름을 그대로 유지한다.

## 배치 CE 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 254개 그대로 | 기존 254개 그대로 |

### 배치 CE 확인 사항

- **신규 통합 0개**: CD 보고서 커밋(`9af0706`, 2026-12-19 21:08:32) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`)가 없다. 갱신된 산출물은 CD 독립 검수 보고서(`monta-review-batch-cd/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CD 검수 지적 수정 커밋 없음**: `monta-review-batch-cd` 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 CD 기준선 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CD에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 전용 통합 작업 `monta-integrate-pikdori-loop`(`6d10a5d`)에서 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. A~CD 누적 254개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 254개 export와 `tests/index.test.mjs` 254개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CD — 본체 연결 지점

기준: 배치 CC(`cb/integrate-20261219-cc`, HEAD `a7ecd5a`, CC 독립 검수 통과·수정 필요 0) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 254개 구조를 그대로 승계했다.
- `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 본체 연결 지점은 이어지는 배치 CC 절과 배치 CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CC 검수(`monta-review-batch-cc`) 판정은 통과, 수정 필요 0(비차단 참고 4건)이라 CC 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지 흐름을 그대로 유지한다.

## 배치 CD 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 254개 그대로 | 기존 254개 그대로 |

### 배치 CD 확인 사항

- **신규 통합 0개**: CC 보고서 커밋(`a7ecd5a`, 2026-12-19 20:58:25) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`)가 없다. 갱신된 산출물은 CC 독립 검수 보고서(`monta-review-batch-cc/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CC 검수 지적 수정 커밋 없음**: `monta-review-batch-cc` 판정은 통과, 수정 필요 0(비차단 참고 4건)이라 CC 기준선 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`(`src/modules/clip-color-label-batch.mjs`)와 중복 판정(BZ 보고서 커밋 `0c6376d`)되어 CC에도 별도 모듈로 없고, 원본 `scripts/clip-color-label/`·커밋 `0371808`이 맥2에 미동기화 상태라 재통합하지 않았다. `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합, 픽돌이 타임라인 루프는 BW 중복 판정, `timeline-range-loop`는 `timelineAbLoopRange`와 겹쳐 중복 제외한다.
- **제외 사유**: 미완료 모듈 없음. `failed` 표시 후 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위 없음. A~CC 누적 254개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 254개 export와 `tests/index.test.mjs` 254개 네임스페이스 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CC — 본체 연결 지점

기준: 배치 CB(`cb/integrate-20261219-cb`, HEAD `c23878d`, CB 독립 검수 통과·수정 필요 0) 이후 완료된 신규 모듈 1개(프록시 토글·화질 선택 UI)를 중복 없이 합쳤다.
- `src/modules/` **254**개 엔트리, `src/index.mjs` **254**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **255**개 엔트리, `docs/modules/` **254**개 문서.
- 본체 연결 지점은 아래 배치 CC 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 CB·CA·BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CB 검수(`monta-review-batch-cb`) 판정은 통과, 수정 필요 0이라 CB 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 프록시 토글은 아이콘 버튼, 화질은 `원본`/`1/2`/`1/4` 세그먼트, 생성 상태는 짧은 배지·진행 표시로 연결한다.

## 배치 CC 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `proxyToggleQuality` | `src/modules/monta-proxy-toggle-quality-ui.mjs` | `docs/modules/monta-proxy-toggle-quality-ui.md` |

### 프록시 토글·화질 선택·생성 상태 UI (`proxyToggleQuality`)

- **상태 계약**: `createState(options)`는 `{ version:1, useProxy, quality:'original'|'1/2'|'1/4', proxyStatus, proxyProgress, proxyError, source:{width,height} }`를 만든다. 실제 프록시 파일 생성·삭제는 하지 않고 상태 전이와 화면 산출값만 다룬다. 입력 state는 변경하지 않고 새 state를 반환한다.
- **프록시 사용 토글**: 편집기 미리보기/미디어 패널의 토글을 `setUseProxy(state, enabled)` / `toggleUseProxy(state)` / `toggleSource(state)`에 연결한다. `useProxy=false`이면 `quality` 선택값은 보존하되 유효 모드는 항상 `original`이다.
- **화질 선택(원본/1/2/1/4)**: `deriveView(state).qualityOptions`를 라디오/세그먼트 버튼에 매핑하고 선택 시 `setQuality(state, option.id)`를 호출한다. 허용 값은 `original`/`1/2`/`1/4`뿐이며 `1/8` 등은 `INVALID_QUALITY`로 거부한다. 각 옵션은 아이콘+짧은 라벨(툴팁/접근성 이름 포함)로 렌더한다.
- **생성 상태 표시**: `deriveView(state)`의 `statusLabel`·`statusToken`·`statusColor`·`statusStage`·`showProgress`·`statusProgressPercent`·`notice`·`badge`를 배지/진행 표시에 그대로 사용한다. 호스트는 생성 이벤트를 `setProxyStatus(state, 'pending'|'generating'|'done'|'failed'|'disconnected')`, 진행률을 `setProxyProgress(state, 0..1)`로 반영한다. 전이표·배지·프리셋은 기존 `scripts/proxy-media-ui/proxy-media-ui.mjs`를 import 재사용한다.
- **원본/프록시 재생 전환·크기**: `getEffectiveMode(state)`·`getEffectiveQuality(state)`·`deriveView(state)`의 `mode`·`width`·`height`·`sourceLabel`·`displayText`를 재생 소스 선택과 표시에 사용한다. 프록시 모드 조건은 `useProxy === true && proxyStatus === 'done' && quality !== 'original'`이며, 조건이 깨지면 자동으로 원본 모드로 파생된다.
- **저장/복원·API/AI**: 프로젝트/세션 저장은 `serialize(state)`, 복원은 `deserialize(text)`(스키마 v1 엄격 검증). UI와 동일하게 `applyDirective(state, directive)` / `applyRecipe(state, directives)`를 호출하며 레시피는 중간 실패 시 원자적으로 원본 상태를 반환한다.
- **플랫폼 경계**: 맥 전용 경로·단축키(`proxyCacheDir`, `toggleSourceShortcut`)는 `PLATFORM_BOUNDARY` 한 곳에만 두고 `macOnly` 목록으로 표시한다. 다른 OS는 이 객체 교체로 확장하며 Windows/Linux 빌드·테스트는 하지 않는다.
- **기존 모듈 재사용**: `scripts/proxy-media-ui/proxy-media-ui.mjs`(본체 기존 파일과 바이트 동일 스냅샷)에서 `PROXY_STATES`·`RESOLUTION_PRESETS`·`isValidState`·`transitionProxy`·`setProxyProgress`·`getProxyBadge`를 재사용해 중복 구현하지 않는다.

### 배치 CC 확인 사항

- **신규 통합 1개**: CB 보고서 커밋(`c23878d`, 2026-12-19 20:46) 이후 완료된 `monta-proxy-toggle-quality-ui-prep`(20:53, 원본 테스트 13/13 통과·로그 `EXIT:0`)을 `proxyToggleQuality`로 통합했다. 원본 모듈·문서·테스트는 바이트 동일이며, 테스트 import 경로(`../src/modules/...`)도 저장소 구조상 그대로 동작한다.
- **의존 스냅샷**: 모듈이 import하는 `scripts/proxy-media-ui/proxy-media-ui.mjs`를 원본 작업과 바이트 동일하게 `scripts/proxy-media-ui/`에 두었다(본체 `monta-media-manager/scripts/proxy-media-ui/proxy-media-ui.mjs`와 `cmp` 일치).
- **중복 확인**: 기존 `prepProxySync`는 프록시 오디오 채널·싱크·타임코드 정합 검사용이고 `importCodecSupport`는 가져오기 시 프록시 권장 판정용이라 토글·화질 선택·생성 상태 UI와 직접 겹치지 않는다. export 이름 `proxyToggleQuality` 충돌 없음.
- **제외 사유**: CB 이후 맥2 `~/cb-work/`에서 새로 완료된 다른 모듈 후보는 없다. 미완료로 남은 신규 모듈 후보도 없다. A~CB 누적 253개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화: 기존 253개 export·테스트 목록을 유지하고 `proxyToggleQuality` 1개를 추가했다(`src/index.mjs`, `tests/index.test.mjs`).

---

# 몬타컷 통합 배치 CB — 본체 연결 지점

기준: 배치 CA(`cb/integrate-20261219-ca`, HEAD `e4284ed`, CA 독립 검수 통과·수정 필요 0) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 253개 구조를 그대로 승계했다.
- `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 본체 연결 지점은 이어지는 배치 CA 절과 배치 BZ·BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- CA 검수(`monta-review-batch-ca`) 판정은 통과, 수정 필요 0이라 CA 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지 흐름을 그대로 유지한다.

## 배치 CB 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 253개 그대로 | 기존 253개 그대로 |

### 배치 CB 확인 사항

- **신규 통합 0개**: CA 보고서 커밋(`e4284ed`, 2026-12-19 20:42:11) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`)가 없다. 갱신된 산출물은 CA 독립 검수 보고서(`monta-review-batch-ca/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **CA 검수 지적 수정 커밋 없음**: `monta-review-batch-ca` 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 CA 기준선 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`와 중복 판정됐고, `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합되어 재통합하지 않는다.
- **제외 사유**: 픽돌이 타임라인 루프(`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`)는 전용 통합 작업 `monta-integrate-pikdori-loop`(보고서 커밋 `6d10a5d`, `EXIT:0`)에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역이 겹쳐 중복 판정됐고 원본 맥1 워크트리 소스가 맥2에 미동기화되어 파일 단위 대조가 불가능하므로 재통합하지 않았다. `timeline-range-loop`는 별도 모듈 디렉토리가 없고 기존 `timelineAbLoopRange`와 겹쳐 중복 제외한다. 미완료 모듈은 없다. A~CA 누적 253개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 253개 export와 `tests/index.test.mjs` 253개 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 CA — 본체 연결 지점

기준: 배치 BZ(`cb/integrate-20261219-bz`, HEAD `0c6376d`, 구돌이 클립 색상 라벨 중복 판정·모듈 추가 0개) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 253개 구조를 그대로 승계했다.
- `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 본체 연결 지점은 이어지는 배치 BZ 절과 배치 BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표, 그리고 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지 흐름을 그대로 유지한다.

## 배치 CA 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 253개 그대로 | 기존 253개 그대로 |

### 배치 CA 확인 사항

- **신규 통합 0개**: BZ 보고서 커밋(`0c6376d`, 2026-12-19 20:39:23) 이후 실행 시점까지 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트(`*.mjs`)가 없다. 갱신된 산출물은 본 배치 작업 저장소·로그·지시서뿐이다.
- **BZ 검수 지적 수정 커밋 없음**: BZ 저장소(`monta-integrate-gudori-color-label`)의 최신 커밋은 BZ 보고서 커밋 `0c6376d`이며 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: 구돌이 클립 색상 라벨(`scripts/clip-color-label/`, 커밋 `0371808`)은 BZ에서 기존 `clipColorLabelBatch`와 중복 판정됐고, `thumbnailCacheRegen`은 BW 기통합, 픽돌이 클립 이름 일괄 변경은 AW에 `clipRename`으로 기통합되어 재통합하지 않는다.
- **제외 사유**: 픽돌이 타임라인 루프(`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`)는 전용 통합 작업 `monta-integrate-pikdori-loop`(보고서 커밋 `6d10a5d`, `EXIT:0`)에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역이 겹쳐 중복 판정됐고 원본 맥1 워크트리 소스가 맥2에 미동기화되어 파일 단위 대조가 불가능하므로 재통합하지 않았다. `timeline-range-loop`는 별도 모듈 디렉토리가 없고 기존 `timelineAbLoopRange`와 겹쳐 중복 제외한다. 미완료 모듈은 없다. A~BZ 누적 253개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 253개 export와 `tests/index.test.mjs` 253개 목록을 그대로 유지한다.

---

# 몬타컷 구돌이 클립 색상 라벨 모듈 통합 — 본체 연결 지점

기준: 최신 통합 브랜치 `cb/integrate-20261219-by`(HEAD `e1515eb`)에 구돌이 클립 색상 라벨 모듈(`scripts/clip-color-label/`, 커밋 `0371808`)을 기존 모듈과 대조한 결과 **중복으로 판정해 모듈 추가 통합은 하지 않았다**.
- `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 본체 연결 지점은 아래 중복 판정 절과 이어지는 배치 BY·BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- 아이콘 중심 심플 UI 원칙에 따라 기존 색상 라벨 모듈의 작은 색 점·짧은 배지 흐름을 그대로 유지한다.

## 구돌이 클립 색상 라벨 중복 판정 (신규 통합 0개)

| 비교 대상 | 위치 | 판정 |
| --- | --- | --- |
| `clip-color-label-ui` | `scripts/clip-color-label-ui/clip-color-label-ui.mjs` (선행 원본) | 색상 라벨 팔레트·지정/해제·필터·직렬화 기능이 직접 겹침 |
| `clipColorLabelBatch` | `src/modules/clip-color-label-batch.mjs` (`docs/modules/clip-color-label-batch.md`) | 일괄 지정/해제·잠금 실패 분리·Undo·필터·집계·레시피·직렬화까지 이미 통합 |
| `clipMetadataTag` | `src/modules/clip-metadata-tag-ui.mjs` (`docs/modules/clip-metadata-tag-ui.md`) | 제목·태그·메모·평점·즐겨찾기 담당으로 색상 라벨 필드 없음, 직접 겹침 없음 |

- **중복 판정**: 대상 `scripts/clip-color-label/`(커밋 `0371808`)은 클립 색상 라벨 기능군이다. 기존 `clip-color-label-ui`가 팔레트(`DEFAULT_PALETTE` 7색), 라벨 생성·이름변경·삭제, 일괄 지정/해제(`applyLabel`/`clearLabel`), 되돌리기(`undo`), 라벨별 집계·필터(`countByLabel`/`filterClips`), 직렬화(`serializeState`/`deserializeState`), AI/API 액션·레시피(`applyAction`/`runRecipe`)를 이미 제공한다. 통합본 `clipColorLabelBatch`는 여기에 잠긴 트랙·비활성 클립 실패 분리, 스냅샷 복원, 라벨별 개수 행, 레시피 단계 실행까지 포함한다. 새 네임스페이스로 세 번째 색상 라벨 모듈을 추가하면 기능 중복이 커지므로 통합하지 않았다.
- **연결 지점**: 색상 라벨 UI·AI/API·저장/복원은 기존 `clipColorLabelBatch`(`applyClipColorLabelBatch`, `clearClipColorLabelBatch`, `filterClipIdsByColorLabel`, `countClipsByColorLabel`, `runClipColorLabelRecipe`, `serializeClipColorLabelState`/`deserializeClipColorLabelState`)를 그대로 사용한다. 메타데이터 편집은 `clipMetadataTag`를 그대로 사용한다.
- **원본 미동기화**: 대상 커밋 `0371808`과 `scripts/clip-color-label/` 원본이 맥2 로컬 저장소에 없어 파일 단위 바이트 대조는 수행하지 못했다. 원본 동기화 시 API 단위 재대조가 필요하다.

---

# 몬타컷 통합 배치 BY — 본체 연결 지점

기준: 배치 BX(`cb/integrate-20261219-bx`, HEAD `1ec7fbb`, BX 독립 검수 통과·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 253개 구조를 그대로 승계했다.
- `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 본체 연결 지점은 이어지는 배치 BX·BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BX 검수(`monta-review-batch-bx`) 판정은 통과, 수정 필요 0이라 BX 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지 흐름을 그대로 유지한다.

## 배치 BY 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 253개 그대로 | 기존 253개 그대로 |

### 배치 BY 확인 사항

- **신규 통합 0개**: BX 보고서 커밋(`1ec7fbb`, 20:28:25) 이후 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트가 없다. 20:28:30 이후 갱신된 비클론 산출물은 BX 독립 검수 보고서(`monta-review-batch-bx/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그·지시서뿐이다.
- **BX 검수 지적 수정 커밋 없음**: `monta-review-batch-bx` 판정은 통과, 수정 필요 0(비차단 참고 3건)이라 BX 기준선 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: 19:51(BV 보고서) 이후 맥2 `~/cb-work/`에서 갱신된 신규 모듈 소스는 `monta-thumbnail-cache-regen-ui-prep`의 `thumbnail-cache-regen.mjs`·테스트뿐이며 이미 배치 BW에 `thumbnailCacheRegen`으로 통합되어 있다(재통합 안 함).
- **제외 사유**: 픽돌이 타임라인 루프(`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`)는 전용 통합 작업 `monta-integrate-pikdori-loop`(보고서 커밋 `6d10a5d`, `EXIT:0`)에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역이 겹쳐 중복 판정됐고, 원본 맥1 워크트리 소스가 맥2에 미동기화되어 파일 단위 대조가 불가능하므로 재통합하지 않았다. `timeline-range-loop`는 별도 모듈 디렉토리가 없고 기존 `timelineAbLoopRange`와 겹쳐 중복 제외한다. A~BX 누적 253개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 253개 export와 `tests/index.test.mjs` 253개 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 BX — 본체 연결 지점

기준: 배치 BW(`cb/integrate-20261219-bw`, HEAD `ef1c577`, BW 독립 검수 통과·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 253개 구조를 그대로 승계했다.
- `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0·대상 파일 누락 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 본체 연결 지점은 이어지는 배치 BW·BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BW 검수(`monta-review-batch-bw`) 판정은 통과, 수정 필요 0이라 BW 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지 흐름을 그대로 유지한다.

## 배치 BX 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 253개 그대로 | 기존 253개 그대로 |

### 배치 BX 확인 사항

- **신규 통합 0개**: BW 보고서 커밋(`ef1c577`, 20:24:15) 이후 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트가 없다. 20:24:15 이후 갱신된 산출물은 BW 독립 검수 보고서(`monta-review-batch-bw/REVIEW-REPORT.md`, 모듈 아님)와 본 배치 작업 저장소·로그뿐이다.
- **BW 검수 지적 수정 커밋 없음**: `monta-review-batch-bw` 판정은 통과, 수정 필요 0(비차단 참고 2건)이라 BW 기준선 이후 추가 수정 커밋이 없다.
- **신규 모듈 후보 대조**: BV 보고서 시점(19:51) 이후 맥2 `~/cb-work/`에서 갱신된 신규 모듈 소스는 `monta-thumbnail-cache-regen-ui-prep/src/modules/thumbnail-cache-regen.mjs`·`thumbnail-cache-regen.test.mjs`뿐이며, 이미 배치 BW에 `thumbnailCacheRegen`으로 통합되어 있다(재통합 안 함).
- **제외 사유**: 픽돌이 타임라인 루프(`pikdori-timeline-loop`, `scripts/timeline-loop/`, 커밋 `29a97ab`)는 전용 통합 작업 `monta-integrate-pikdori-loop`(보고서 커밋 `6d10a5d`, `EXIT:0`)에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역이 겹쳐 중복 판정됐고, 원본 맥1 워크트리 소스가 맥2에 미동기화되어 파일 단위 대조가 불가능하므로 재통합하지 않았다. `timeline-range-loop`는 별도 모듈 디렉토리가 없고 기존 `timelineAbLoopRange`와 겹쳐 중복 제외한다. A~BW 누적 253개 모듈은 재통합하지 않는다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 253개 export와 `tests/index.test.mjs` 253개 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 BW — 본체 연결 지점

기준: 배치 BV(`cb/integrate-20261219-bv`, HEAD `852913b`, BV 독립 검수 통과·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈 1개(타임라인 썸네일·파형 캐시 무효화·재생성)를 중복 없이 합쳤다.
- `src/modules/` **253**개 엔트리, `src/index.mjs` **253**개 네임스페이스 export(중복 0), `tests/` **254**개 엔트리, `docs/modules/` **253**개 문서.
- 본체 연결 지점은 아래 배치 BW 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BV·BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BV 검수(`monta-review-batch-bv`) 판정은 통과, 수정 필요 0이라 BV 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 새로고침 아이콘 버튼 하나로 캐시 재생성 흐름을 실행하고 결과는 짧은 배지·개수로 표시한다.

## 배치 BW 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `thumbnailCacheRegen` | `src/modules/thumbnail-cache-regen.mjs` | `docs/modules/thumbnail-cache-regen.md` |

### 타임라인 썸네일·파형 캐시 무효화·재생성 (`thumbnailCacheRegen`)

- **데이터 계약**: 캐시 키는 원본 경로·수정 시각·크기·표시 구간(`{startSec, endSec}`)·해상도 단계(`low`/`medium`/`high`)·종류(`thumbnail`/`waveform`)로 `createCacheKey(spec)`가 생성한다(`tcr1:` 접두 키, `parseCacheKey`로 역파싱). 입력 state는 변경하지 않고 새 state를 반환하는 순수 함수 모음이다.
- **무효화 판정**: 캐시 레코드는 `createCacheEntry(spec)`로 만들고, 렌더 직전 `detectCacheInvalidation({ requests, cachedEntries })`가 `hits`·`stale`·`misses`·`orphaned`와 필드별 변경 사유(`reasons`)를 돌려준다. 원본 파일 감시 이벤트에서는 `invalidateOnSourceChange({ entry, source })`로 `invalidated`·`reasons`·`nextKey`를 확인한다.
- **재생성 큐·우선순위**: `planCacheRegen({ requests, cachedEntries, viewport, playheadSec, concurrency, maxAttempts })`가 무효화 판정·동일 키 중복 방지·화면 우선순위 큐를 한 번에 만든다. `prioritizeRegenTasks`는 1순위 뷰포트 겹침, 2순위 플레이헤드/뷰포트 거리, 3순위 겹침 길이·종류·시작 시각·키 순으로 정렬한다.
- **상태 전이**: `applyRegenAction(state, action)`의 `enqueue`·`start`·`complete`·`fail`·`retry`·`cancel`·`setViewport`로 동시 생성 상한(`concurrency`)과 재시도 횟수(`maxAttempts`)를 지킨다. 취소된 키는 재큐잉 시 같은 키 슬롯을 재사용하고, 실패 작업은 `retry` 또는 `retryFailedRegenTasks`로만 재시도한다. UI는 `getRegenQueueSnapshot(state)`의 `counts`·`queuedKeys`·`activeKeys`·`failed`를 그대로 표시한다.
- **저장·복원·AI/API**: `serializeRegenState(state)` / `deserializeRegenState(json)`이 버전 1 상태를 엄격 검증해 프로젝트 저장·복원에 쓴다. `planCacheRegen`·`applyRegenAction`이 UI 새로고침 아이콘과 AI/API 레시피의 공통 진입점이다.
- **플랫폼 경계**: 경로 정규화는 `createPathAdapter` 뒤에 모여 있다. 기본값 `MAC_PATH_ADAPTER`는 POSIX `/`, 대소문자 구분, Unicode NFC이며, macOS APFS 대소문자 무시 환경은 `createPathAdapter({ id: 'mac-casefold', caseSensitive: false })`로 교체한다. Windows/Linux 경로 규칙도 같은 팩토리로 교체 가능하지만 현재는 맥 기준만 검증한다. 파일 시스템 접근·디코더·단축키는 모듈 밖에 둔다.

### 배치 BW 확인 사항

- **신규 통합 1개**: BV 보고서 커밋(19:51) 이후 완료된 `monta-thumbnail-cache-regen-ui-prep`(20:18, 원본 테스트 24/24 통과·`EXIT:0`)을 `thumbnailCacheRegen`으로 통합했다. 원본 소스·문서는 바이트 동일, 테스트는 import 경로 1줄만 조정했다.
- **픽돌이 타임라인 루프(중복 제외)**: BV 보고서에서 미완료로 제외했던 픽돌이 타임라인 루프는 별도 통합 작업(`monta-integrate-pikdori-loop`, 보고서 커밋 `6d10a5d`, `EXIT:0`)에서 기존 `timelineLoopPlayback`(`loop-playback-ui.mjs`)과 기능 영역이 겹쳐 중복으로 판정했다. 원본 맥1 워크트리 소스가 맥2에 동기화되지 않아 파일 단위 대조는 미수행이며, 새 네임스페이스로 중복 통합하지 않았다.
- **타임라인 루프 겹침 제외**: `timeline-range-loop`는 별도 모듈 디렉토리가 없고 기존 `timelineAbLoopRange`(타임라인 선택 구간 A-B 반복)와 겹치므로 통합하지 않았다.
- **기존 통합분 유지**: A~BV 누적 252개 모듈은 재통합하지 않았고 export 이름·파일명 충돌은 없다(신규 1개 추가 후 253개 중복 0).

---

# 몬타컷 통합 배치 BV — 본체 연결 지점

기준: 배치 BU(`cb/integrate-20261219-bu`, HEAD `7d1069c`, BU 독립 검수 통과·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 252개 구조를 그대로 승계했다.
- `src/modules/` 252개 엔트리, `src/index.mjs` 252개 네임스페이스 export(중복 0), `tests/` 253개 엔트리, `docs/modules/` 252개.
- 본체 연결 지점은 이어지는 배치 BU·BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BU 검수(`monta-review-batch-bu`) 판정은 통과, 수정 필요 0이라 BU 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지 흐름을 그대로 유지한다.

## 배치 BV 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 252개 그대로 | 기존 252개 그대로 |

### 배치 BV 확인 사항

- **신규 통합 0개**: BU 보고서 커밋(19:45) 이후 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트가 없다.
- **픽돌이 타임라인 루프(미완료 제외)**: `monta-integrate-pikdori-loop`는 빈 디렉토리이고 로그가 0바이트(EXIT 표시 없음)이며, 대상 `pikdori-timeline-loop`(`scripts/timeline-loop/`, 커밋 `29a97ab`) 소스·테스트가 `~/cb-work/`와 마운트 볼륨에 없다. 완료 증거(EXIT:0·테스트 통과)가 없어 제외했다.
- **픽돌이 클립 이름 변경(중복 제외)**: `monta-integrate-pikdori-rename`은 원본 테스트 12/12 통과·EXIT:0 증거가 있으나 `clip-rename.mjs`가 BT의 `clipRename`(`src/modules/clip-rename.mjs`)과 바이트 동일하므로 중복 제외했다.
- **타임라인 루프 겹침 제외**: `timeline-range-loop` 별도 모듈은 `~/cb-work/`에 없고, 기존 `timelineAbLoopRange`(타임라인 선택 구간 A-B 반복)와 겹치므로 중복 통합하지 않았다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 252개 export와 `tests/index.test.mjs` 252개 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 BU — 본체 연결 지점

기준: 배치 BT(`cb/integrate-20261219-bt`, HEAD `bee9752`, BT 독립 검수 통과·수정 커밋 없음) 이후 실행 시점까지 완료된 신규 모듈이 없어 모듈 추가 없이 누적 252개 구조를 그대로 승계했다.
- `src/modules/` 252개 엔트리, `src/index.mjs` 252개 네임스페이스 export(중복 0), `tests/` 253개 엔트리, `docs/modules/` 252개.
- 본체 연결 지점은 이어지는 배치 BT·BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BT 검수(`monta-review-batch-bt`) 판정은 통과, 수정 필요 0이라 BT 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 기존 모듈의 아이콘 버튼·짧은 배지 흐름을 그대로 유지한다.

## 배치 BU 신규 모듈 (0개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| (신규 없음) | 기존 252개 그대로 | 기존 252개 그대로 |

### 배치 BU 확인 사항

- **신규 통합 0개**: BT 보고서 커밋(18:50) 이후 `~/cb-work/`에서 새로 완료된 모듈 디렉토리·소스·테스트가 없다.
- **픽돌이 타임라인 루프(미완료 제외)**: `monta-integrate-pikdori-loop`는 빈 디렉토리이고 로그가 0바이트(EXIT 표시 없음)이며, 대상 `pikdori-timeline-loop`(`scripts/timeline-loop/`, 커밋 `29a97ab`) 소스·테스트가 `~/cb-work/`와 마운트 볼륨에 없다. 완료 증거(EXIT:0·테스트 통과)가 없어 제외했다.
- **픽돌이 클립 이름 변경(중복 제외)**: `monta-integrate-pikdori-rename`은 통합 로그가 `EXIT:143`(failed 표시)이나 원본 테스트 12/12 통과·EXIT:0 증거가 있고, `clip-rename.mjs`가 BT의 `clipRename`(`src/modules/clip-rename.mjs`)과 바이트 동일하므로 중복 제외했다.
- **타임라인 루프 겹침 제외**: `timeline-range-loop` 별도 모듈은 `~/cb-work/`에 없고, 기존 `timelineAbLoopRange`(타임라인 선택 구간 A-B 반복)와 겹치므로 중복 통합하지 않았다.
- 본체 연결 지점 변화 없음: 기존 `src/index.mjs` 252개 export와 `tests/index.test.mjs` 252개 목록을 그대로 유지한다.

---

# 몬타컷 통합 배치 BT — 본체 연결 지점

기준: 배치 BS(`cb/integrate-20261219-bs`, HEAD `d3b27c1`, BS 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 1개(자막 자동 줄바꿈·분할)를 중복 없이 합쳤다.
- `src/modules/` 252개 엔트리, `src/index.mjs` 252개 네임스페이스 export(중복 0), `tests/` 253개 엔트리, `docs/modules/` 252개.
- 본체 연결 지점은 아래 배치 BT 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BS·BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BS 검수(`monta-review-batch-bs`) 판정은 통과, 수정 필요 0이라 BS 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 자동 정리 아이콘 버튼 1개로 줄바꿈·분할을 일괄 적용하는 흐름을 전제로 한다.

## 배치 BT 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `subtitleAutoLineSplit` | `src/modules/subtitle-auto-line-split.mjs` | `docs/modules/subtitle-auto-line-split.md` |

### 자막 자동 줄바꿈·분할 (`subtitleAutoLineSplit`)

- **데이터 계약**: 상태는 `{ schemaVersion, config, cues }` JSON 직렬화 가능. 기본 설정 `maxCharsPerLine 32`(한국어 가중 2·영어 가중 1), `maxLines 2`, `minDisplayMs 800`, `durationWeight 'chars'|'width'`, `allowExtendForMinDuration true`. 입력 불변.
- **줄바꿈·분할 판정**: `measureSubtitleWeight`·`wrapSubtitleText`(단어 경계 유지, 2줄 균형, 과도하게 긴 단어만 그래핌 강제 분할), `analyzeSubtitleLineSplit`/`findSubtitleSplitPoint`가 `keep`/`wrap`/`split`/`empty`와 분할안을 제시한다.
- **시간 배분**: `allocateSplitTiming`이 원래 구간을 글자 수/가중 폭 비례로 나누고 `minDisplayMs` 보장(앞뒤 빈 간격 확장) 및 인접 큐 겹침 방지까지 수행한다. `planAutoLineSplit`이 큐 배열 전체에 일괄 적용한다.
- **본체 연결**: 자막 편집 패널의 자동 정리 아이콘 버튼 1개에 `planAutoLineSplit({ config, cues })`를 연결해 결과 `cues`로 타임라인 자막 큐 목록을 교체한다. 미리보기·판정만 필요하면 `analyzeSubtitleLineSplit`을 사용한다. 상세는 `docs/modules/subtitle-auto-line-split.md`.
- **저장·복원·AI/API**: `serializeAutoLineSplitState`/`deserializeAutoLineSplitState`로 프로젝트에 저장·복원하고, `applyAutoLineSplitRecipe`/`planAutoLineSplitRecipe`(`default`/`shorts`/`longform`/`english-heavy`)와 `describeAutoLineSplitApi`로 UI 버튼과 AI 호출이 같은 순수 함수를 공유한다.
- **아이콘 중심 UI**: 자동 정리 아이콘 버튼 하나로 동작하고 결과는 큐별 `keep`/`wrap`/`split`/`empty` 아이콘·짧은 배지로 표시한다. 텍스트 위주 화면을 두지 않는다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음(맥/윈도우 공통). `Intl.Segmenter` 미지원 환경은 코드 포인트 분할로 폴백한다.

---

# 몬타컷 통합 배치 BS — 본체 연결 지점

기준: 배치 BR(`cb/integrate-20261219-br`, HEAD `ae27c34`, BR 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 2개(미리보기 프레임 캡처 저장, 오디오 미터 피크·클리핑)를 중복 없이 합쳤다.
- `src/modules/` 251개 엔트리, `src/index.mjs` 251개 네임스페이스 export(중복 0), `tests/` 252개 엔트리, `docs/modules/` 251개.
- 본체 연결 지점은 아래 배치 BS 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BR·BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BR 검수(`monta-review-batch-br`) 판정은 통과, 수정 필요 0이라 BR 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 두 모듈 모두 텍스트 목록 대신 아이콘 버튼·색 점·경고 배지·짧은 수치 표시 모델을 제공한다.

## 배치 BS 신규 모듈 (2개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `previewFrameCaptureSave` | `src/modules/preview-frame-capture-save.mjs` | `docs/modules/preview-frame-capture-save.md` |
| `audioMeterPeakClip` | `src/modules/audio-meter-peak-clip.mjs` | `docs/modules/audio-meter-peak-clip.md` |

### 미리보기 프레임 캡처 저장 (`previewFrameCaptureSave`)

- **데이터 계약**: 상태는 프로젝트명·fps·프레임/타임코드·형식(`png`/`jpg`)·품질(JPG 1..100, 기본 90)·캔버스·스케일(`full`/`half`/`quarter`/커스텀)·`maxEdge`·오버레이 토글(가이드·안전영역)·출력 폴더·기존 파일명·충돌 정책(`sequence`/`overwrite`)을 정규화한 동결 객체다. 계획은 파일명·출력 경로·형식/품질·위치·크기·오버레이·덮어쓰기 확인·인코더·플랫폼을 담아 반환한다. 입력 불변, 반환 동결.
- **미리보기 패널 연결**: `ViewerPanel.svelte`의 작은 카메라 아이콘 버튼에 `getCaptureSaveView(state)`의 `icon: "camera"`, `iconButton`, `toggles.guides`/`toggles.safeArea` 아이콘을 연결한다. `createCaptureSavePlan(input)`/`getCaptureSavePlan(state)`의 `fileName`·`outputPath`·`size`·`overlay`·`overwrite`·`encoder`를 받아 호스트가 실제 캔버스 캡처·합성·파일 쓰기를 수행한다.
- **파일명·충돌**: `createCaptureFileName`은 `프로젝트명_타임코드.ext`를 만들고 대소문자 무시·NFC·basename 기준 충돌 시 `_2`/`_3` 순번을 붙인다. `overwrite` 정책에서는 `overwriteRequired`/`requiresConfirmation`으로 저장 전 확인 다이얼로그를 띄운다. 타임코드는 파일명 안전 구분자 `-`, 표시용 `:`를 쓴다.
- **형식·크기·오버레이**: `normalizeCaptureFormat`·`validateCaptureQuality`·`resolveCaptureFormatOptions`로 형식/품질을 검증하고, `resolveOutputSize`가 캔버스 해상도·종횡비(`landscape`/`portrait`/`square`)·스케일·`maxEdge` 상한을 비율 유지 정수 픽셀로 계산한다. `resolveOverlayDecision`은 가이드·안전영역 토글에 따라 `clean-frame` 또는 `composited-with-overlay`를 판정한다.
- **저장·복원·AI/API**: `serializeCaptureSaveState`/`deserializeCaptureSaveState`로 프로젝트·세션에 저장·복원하고, `executeCaptureSaveCommand`(14종 set 명령)·`runCaptureSaveRecipe`(객체/JSON 문자열)로 UI와 동일한 순수 계산을 실행한다. 잘못된 입력은 `TypeError`/`RangeError` 계약으로 거부한다.
- **아이콘 중심 UI**: 카메라 아이콘 버튼, 가이드·안전영역 토글 아이콘, 짧은 `sizeLabel`/`orientationLabel`/`qualityLabel` 배지로 구성하고 텍스트 위주 화면을 두지 않는다.
- **플랫폼 경계**: 맥 전용 기본 저장 폴더(`~/Movies/MontaCut/Captures`), 단축키(`Cmd+Shift+C`), 인코더 id(`imageio-png`/`imageio-jpeg`), 경로 구분자(`/`)를 파일 하단 PLATFORM ADAPTER 구역(`getCapturePlatformAdapter`·`listMacOnlyCaptureFeatures`·`joinCapturePath`)에 분리·목록화했다. 현재 지원 플랫폼은 `mac`이며 Windows/Linux는 어댑터 추가로 교체한다.

### 오디오 미터 피크·클리핑 (`audioMeterPeakClip`)

- **데이터 계약**: 상태는 `{ version, kind, displayOnly: true, undoable: false, config, updatedAtMs, tracks: [...], master }`로 트랙별·마스터별 레벨·피크 홀드·클리핑 상태를 완전히 분리한다. 기본 설정은 `minDb -60`, `maxDb 0`, `clipThresholdDb -0.1`, `peakHoldMs 1500`, `peakDecayDbPerSec 24`, `clipHoldMs 1500`이며 입력 불변·표시 전용(문서 히스토리/Undo 제외)이다.
- **믹서·미터 연결**: 재생 중 `AnalyserNode` 등에서 읽은 트랙별·마스터 샘플 피크(dBFS)를 `processPeakClipFrame(state, frame)` 또는 `updatePeakClipState(state, frame, nowMs)`에 주입한다. `view.tracks[i]`/`view.master`의 `levelPosition`(0..1)을 좁은 세로 바 높이, `peakHoldPosition`을 피크 홀드 마커, `clipping`/`clipWarning`을 작은 경고 아이콘으로 표시하고 `clippingTrackIds`/`masterClipping`/`anyClipping`으로 경고 배지를 분리한다.
- **피크 홀드·클리핑 경고**: `stepPeakHold`/`readPeakHold`는 절대 시각 앵커로 홀드 만료 후 선형 감쇠하며 현재 레벨 아래로 내려가지 않는다. `stepClipWarning`/`readClipWarning`은 임계(`-0.1 dBFS`) 또는 `clipped: true`에서 래치하고 `clipHoldMs` 후 자동 해제하며, `clearClipWarning`으로 트랙별·마스터별·전체 수동 해제한다. `sanitizePeakDb`가 `-Infinity`/`NaN`을 무음으로, `+Infinity`/초과를 `maxDb`로 방어한다.
- **저장·복원·AI/API**: `serializePeakClipState`/`deserializePeakClipState`로 세션·레이아웃 스냅샷에 저장·복원하고(버전·범위·중복 트랙·래치 일관성 검증), `applyPeakClipRecipe`로 `update`/`clearClip`/`ensureTrack`/`reset` 단계를 UI와 동일하게 실행한다.
- **아이콘 중심 UI**: 좁은 세로 바·피크 홀드 마커·클리핑 경고 아이콘·트랙 헤더/마스터 경고 배지로 구성하고 텍스트 위주 미터를 두지 않는다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 시간 주입(`performance.now()` 등)과 오디오 샘플 읽기는 호스트 어댑터 계층에 둔다.

---

# 몬타컷 통합 배치 BR — 본체 연결 지점

기준: 배치 BQ(`cb/integrate-20261219-bq`, HEAD `bcdeb04`, BQ 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 3개(클립 길이 숫자 직접 입력, 클립 색상 라벨 일괄 지정, 미리보기 안전영역·가이드 오버레이)를 중복 없이 합쳤다.
- `src/modules/` 249개 엔트리, `src/index.mjs` 249개 네임스페이스 export(중복 0), `tests/` 250개 엔트리, `docs/modules/` 249개.
- 본체 연결 지점은 아래 배치 BR 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BQ·BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BQ 검수(`monta-review-batch-bq`) 판정은 통과, 수정 필요 0이라 BQ 검수 지적 수정 커밋은 없다.
- 아이콘 중심 심플 UI 원칙에 따라 세 모듈 모두 텍스트 목록 대신 아이콘·색 점·짧은 배지 모델을 제공한다.

## 배치 BR 신규 모듈 (3개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `clipDurationNumericInput` | `src/modules/clip-duration-numeric-input.mjs` | `docs/modules/clip-duration-numeric-input.md` |
| `clipColorLabelBatch` | `src/modules/clip-color-label-batch.mjs` | `docs/modules/clip-color-label-batch.md` |
| `previewSafeAreaGuide` | `src/modules/preview-safe-area-guide.mjs` | `docs/modules/preview-safe-area-guide.md` |

### 클립 길이 숫자 직접 입력 (`clipDurationNumericInput`)

- **데이터 계약**: 상태는 `{ version: 1, fps, anchorMode, overlapPolicy, tracks: [{ id, locked, clips: [{ id, start, duration, sourceStart, sourceDuration, locked }] }], history }`. 시간 단위는 초이며 모든 구간 계산은 `fps` 정수 프레임 그리드에서 수행한다. 입력 불변, 전이는 새 JSON 직렬화 가능 객체를 반환한다.
- **입력 파싱**: `parseDurationInput(input, { fps, format })`로 초(`"1.5"`/`"1.5s"`), 프레임(`"45f"`), 타임코드(`"HH:MM:SS:FF"`)를 구분한다. 실패는 `{ ok:false, reason, message }`로 `DURATION_INPUT_REASONS` 코드를 반환한다.
- **타임라인 연결**: 클립 선택 시에만 작은 수치 입력 필드를 노출하고 확정 시 `changeClipDuration(state, { clipId, input, format })` 결과를 스토어에 커밋한다. 차단 시 `result.blocked` 사유를 툴팁·배지로 표시하고 원본 상태를 유지한다.
- **고정점·겹침 정책**: `setDurationAnchorMode('start'|'end')`로 시작점/끝점 고정을 전환하고, `setDurationOverlapPolicy('keep-gap'|'push')`로 겹침 차단 또는 뒤 클립 밀기를 선택한다. `planClipDurationChange`의 `next`/`pushed`/`clamp`/`overlaps`로 드래그 미리보기를 렌더한다.
- **다중 선택·되돌리기**: `applyDurationToSelection(state, { clipIds, input })`로 선택 클립에 일괄 적용하고 `results[]`의 개별 실패를 분리 표시한다. `undoClipDuration`/`state.history`로 되돌린다.
- **저장·복원·AI/API**: `serializeClipDurationState`/`deserializeClipDurationState`로 프로젝트·세션에 저장·복원하고, `executeDurationInputCommand`/`runDurationInputRecipe`로 UI와 동일한 순수 전이를 실행한다.
- **아이콘 중심 UI**: 시작/끝 고정 토글과 겹침 정책은 아이콘 버튼·짧은 배지로 노출하고 수치 필드는 선택 클립에만 표시한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 시간 계산은 주입된 `fps`만 사용하며 입력 필드 표시·키보드 단축키·저장 경로는 호스트 UI 어댑터 계층에 둔다.

### 클립 색상 라벨 일괄 지정 (`clipColorLabelBatch`)

- **데이터 계약**: 상태는 `{ version: 1, assignments: { clipId: labelKey } }`. 고정 팔레트 `CLIP_COLOR_LABEL_PALETTE`는 `red`~`gray` 7색이며 `{ key, name, color, order }`를 제공한다. 모든 함수는 입력 불변, 새 객체를 반환한다.
- **타임라인 연결**: 선택 클립을 `{ id, trackId, locked, active }`로, 트랙 잠금을 `tracks: [{ id, locked }]` 또는 `lockedTrackIds`로 전달한다. `getClipColorLabelMeta(state, clipId)`의 `color`로 클립 모서리에 작은 색 점을 그린다.
- **일괄 지정·해제**: 우클릭 메뉴에서 색 선택 시 `applyClipColorLabelBatch(state, { selectedClipIds, labelKey, clips, tracks })`의 `state`를 커밋하고 `snapshot`을 Undo 스택에 push한다. "라벨 없음"은 `clearClipColorLabelBatch`를 사용한다.
- **개별 실패 분리**: 결과는 `status`(`applied`/`partial`/`failed`/`noop`/`blocked`), `failed: [{ clipId, reason }]`, `results[]`를 제공한다. 실패 사유 우선순위는 `CLIP_NOT_FOUND` → `INACTIVE_CLIP` → `LOCKED_TRACK` → `LOCKED_CLIP`이며 잠긴 트랙은 나머지 클립만 적용한다.
- **필터·집계·되돌리기**: `filterClipIdsByColorLabel`로 라벨별/라벨 없음/라벨 있음 필터를 적용하고 `countClipsByColorLabel`의 `rows`로 색 점별 개수를 표시한다. Undo 스택 스냅샷은 `restoreClipColorLabelSnapshot`/`undoClipColorLabel`로 복원한다.
- **저장·복원·AI/API**: `serializeClipColorLabelState`/`deserializeClipColorLabelState`로 저장·복원하고 `runClipColorLabelRecipe`로 assign/clear/undo/restore/filter/count 단계를 UI와 동일하게 실행한다.
- **아이콘 중심 UI**: `CLIP_COLOR_LABEL_UI_HINTS`의 색 점(`color-dot`)과 우클릭 메뉴(`context`), 해제 아이콘(`label-off`)을 사용해 텍스트 목록 없이 구성한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 색 점 크기·우클릭 메뉴 위치·툴팁 문구·Undo 단축키는 호스트 UI 어댑터 계층에 둔다.

### 미리보기 안전영역·가이드 오버레이 (`previewSafeAreaGuide`)

- **데이터 계약**: 상태는 `{ version: 1, canvas: { width, height }, safeRatios: { actionSafe: 0.93, subtitleSafe: 0.90, titleSafe: 0.90 }, visible: { actionSafe, subtitleSafe, titleSafe, center, thirds }, opacity: 0.75, lineWidth: 1, exportExclude: true, affectsRenderOutput: false }`. 미리보기 전용이며 렌더 출력 좌표에 영향을 주지 않는다.
- **미리보기 패널 연결**: `ViewerPanel.svelte`의 `.stage-box`/`.embedded-stage`에서 캔버스 크기로 `createSafeAreaGuideState`를 초기화하고 `resolveSafeAreaGuideRender({ state, viewport, transform })`의 `draw.rects`/`draw.lines`를 오버레이 SVG/Canvas에 그린다. `preview-zoom-pan`의 `{ scale, offsetX, offsetY }`를 `transform`으로 넘기면 캔버스 좌표를 유지한 채 줌·팬을 따라간다.
- **아이콘 토글 UI**: `.overlay-toggles`의 체크박스 라벨을 `getSafeAreaGuideToggleButtons(state)`의 아이콘 버튼(`{ id, layer, icon, label, shortLabel, active, ariaPressed, group }`)으로 교체한다. 클릭 시 `toggleSafeAreaGuideLayer(state, button.layer)` 결과를 저장한다. 중앙·삼분할·안전영역은 독립 조합이 가능하다.
- **비율·캔버스**: `actionSafe` 93%·`subtitleSafe` 90%·`titleSafe` 90% 기본 비율과 커스텀 비율을 지원하며 16:9·9:16·1:1 캔버스에서 동일 규칙으로 계산한다. `computeCanvasGuideGeometry`의 `visibleRects`/`visibleLines`는 줌·팬과 무관하게 불변이다.
- **저장·복원·AI/API**: `serializeSafeAreaGuideState`/`deserializeSafeAreaGuideState`로 세션 뷰 상태에 저장·복원하고 손상 입력은 호스트에서 기본 상태로 폴백한다. `executeSafeAreaGuideCommand`/`runSafeAreaGuideRecipe`/`describeSafeAreaGuideCatalog`로 toggle/setVisible/show/hide/only/setCanvas/setSafeRatio/setOpacity/setLineWidth/reset을 실행한다.
- **아이콘 중심 UI**: `LAYER_META`/`getSafeAreaGuideToggleButtons`가 아이콘·짧은 라벨·aria 상태를 제공해 텍스트 위주 토글을 대체한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 캔버스·뷰포트 픽셀 크기 산출·아이콘 세트 매핑·단축키·파일 저장 경로는 호스트 계층에 둔다.

---

# 몬타컷 통합 배치 BQ — 본체 연결 지점

기준: 배치 BP(`cb/integrate-20261219-bp`, HEAD `1c1c24d`, BP 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 2개(미디어 풀 폴더 분류·이동, 미리보기 줌·팬)를 중복 없이 합쳤다.
- `src/modules/` 246개 엔트리, `src/index.mjs` 246개 네임스페이스 export(중복 0), `tests/` 247개 엔트리, `docs/modules/` 246개.
- 본체 연결 지점은 아래 배치 BQ 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BP·BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BP 검수(`monta-review-batch-bp`) 판정은 통과, 수정 필요 0이라 BP 검수 지적 수정 커밋은 없다.

## 배치 BQ 신규 모듈 (2개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `mediaPoolFolderOrganize` | `src/modules/media-pool-folder-organize.mjs` | `docs/modules/media-pool-folder-organize.md` |
| `previewZoomPan` | `src/modules/preview-zoom-pan.mjs` | `docs/modules/preview-zoom-pan.md` |

### 미디어 풀 폴더 분류·이동 (`mediaPoolFolderOrganize`)

- **데이터 계약**: 상태는 `{ version: 1, folders: [{ id, name, parentId, icon }], items: [{ id, folderId, used, clipCount }] }`. `folderId === null`은 내장 `미분류` 버킷, `parentId === null`은 최상위. 폴더 이름은 `FOLDER_NAME_MAX_LENGTH = 20`자 이하로 정규화한다. 입력 불변, 반환은 동결된 JSON 직렬화 가능 객체.
- **미디어 풀 폴더 트리**: `project.assets`를 `items`로 매핑하고 `buildFolderTree(state, { emptyFolderRule })` 결과를 사이드바 트리에 바인딩한다. 노드의 `display.icon`/`display.name`/`display.countLabel`/`display.usedLabel`/`display.ariaLabel`을 그대로 사용한다. 기본 `show`는 빈 폴더를 `folder-empty` 아이콘과 `0개`로 표시해 드롭 대상을 유지하고, `hide`는 빈 하위 트리를 상향식으로 숨긴다.
- **폴더 생성·이름 변경·삭제**: `createFolder`/`renameFolder` 결과 `state`를 저장한다. `deleteFolder(state, folderId, { includeChildren })`는 기본값 `false`에서 직계 하위 폴더를 부모로 재배치하고, `true`에서 폴더와 모든 하위 폴더를 삭제하며 항목을 `미분류`로 이동한다. 삭제 폴더 직접 항목은 항상 `미분류`로 이동하고 `movedItemIds`/`reparentedChildFolderIds`로 실행 취소 스냅샷을 만든다.
- **다중 선택 이동·순환 차단**: `moveItemsToFolder(state, itemIds, folderId)`는 중복 id를 무시하고 이미 대상 폴더인 항목(`alreadyInFolderItemIds`)과 없는 항목(`unknownItemIds`)을 분리 보고한다. 폴더 드래그 전 `canMoveFolder(state, folderId, newParentId)`로 자기 자신·하위 폴더 이동(`FOLDER_CYCLE`)을 사전 차단하고 `moveFolder`로 적용한다.
- **집계·직렬화**: `computeFolderCounts`로 폴더별 직접 항목 수·사용 중·미사용 수와 `uncategorized`/`totals`를 계산한다. 저장·복원은 `serializeFolderState`/`deserializeFolderState`를 사용하고 버전 불일치는 `UNSUPPORTED_VERSION`으로 처리한다.
- **AI/API·레시피**: 외부 요청은 `runFolderOrganizeRecipe({ action, state, ...params })`로 통일한다(`create-folder`/`rename-folder`/`delete-folder`/`move-folder`/`move-items`/`can-move-folder`/`summary`/`analyze`/`serialize`/`deserialize`). 예외 없이 `{ ok, action, state, result, error }`를 반환하고 `error.code`(`ERROR_CODES`)로 UI 문구를 분기한다.
- **아이콘 중심 UI**: 폴더 노드는 아이콘·짧은 이름·개수 배지 중심으로 표시한다(`FOLDER_DISPLAY_SPECS`).
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. DOM·파일 I/O는 호스트 어댑터 계층에 둔다.

### 미리보기 줌·팬 (`previewZoomPan`)

- **데이터 계약**: 뷰포트/소스 `{ sourceWidth, sourceHeight, viewportWidth, viewportHeight }`, 상태 `{ version: 1, scope: 'preview-only', affectsRenderOutput: false, scale, offsetX, offsetY, presetId }`. 크기/오프셋은 CSS px, 입력 불변, 전이는 새 JSON 직렬화 가능 객체를 반환한다.
- **미리보기 패널 연결**: `src/components/editor/ViewerPanel.svelte`의 `.stage-box`/`.embedded-img`에서 소스·뷰포트 크기로 `createPreviewZoomPanState`를 초기화하고 `getPreviewZoomRenderSeparation(state).previewTransform`을 CSS transform(`translate` + `scale`)으로 적용한다. 맞춤 모드에서는 기존 `object-fit: contain` 표시를 유지한다.
- **휠/핀치 확대·드래그 팬**: 포인터 좌표를 `cursorX/cursorY`로 넘겨 `executePreviewZoomPanCommand(state, { type: 'zoomIn'|'zoomOut'|'zoomTo', anchor: { cursorX, cursorY }, ... })`를 호출하고, `pointermove` 델타로 `{ type: 'panBy', dx, dy }`를 호출한다. 모듈이 배율 상·하한(맞춤 ~ 400%)과 팬 한계(영상이 화면 밖으로 이탈하지 않음)를 클램프한다. 더블클릭/맞춤 아이콘은 `{ type: 'fit' }`.
- **아이콘 UI**: `getPreviewZoomDisplay(state)`의 `icon`/`label`로 작은 배율 표시·아이콘만 노출하고 프리셋 메뉴는 `{ type: 'setPreset', presetId }`(맞춤/50/100/200/400%)를 사용한다.
- **상태 저장·복원**: `EditorShell.svelte`의 세션 뷰 상태에 `serializePreviewZoomPanState(state)`를 저장하고 열기 시 `deserializePreviewZoomPanState`를 사용한다(손상·버전 불일치 시 `null` → 맞춤 시작). 프로젝트 저장 데이터·렌더 명령과 분리한다.
- **렌더 출력 무영향**: 내보내기·프레임 표시 좌표는 기존 경로를 그대로 사용한다. `state.scope`는 `'preview-only'`, `state.affectsRenderOutput`은 항상 `false`이며 `getPreviewZoomRenderSeparation(state).renderTransform`은 `{ scale: 1, offsetX: 0, offsetY: 0 }`이다.
- **AI/API·레시피**: `src/lib/editor/api.ts` 계층에서 명령/레시피 JSON을 `executePreviewZoomPanCommand`/`runPreviewZoomPanRecipe`로 전달하고 차단 사유는 `PREVIEW_ZOOM_BLOCK_REASONS`로 구분한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 크기 단위가 CSS px이므로 macOS/Windows/Linux 어댑터에서 동일하게 동작하며 실제 픽셀 크기 산출·아이콘 매핑·단축키·파일 경로는 호스트 계층에 둔다.

---

# 몬타컷 통합 배치 BP — 본체 연결 지점

기준: 배치 BO(`cb/integrate-20261219-bo`, HEAD `2f8a3f5`, BO 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 1개(타임라인 드래그 범위 선택·마퀴)를 중복 없이 합쳤다.
- `src/modules/` 244개 엔트리, `src/index.mjs` 244개 네임스페이스 export(중복 0), `tests/` 245개 엔트리, `docs/modules/` 244개.
- 본체 연결 지점은 아래 배치 BP 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BO·BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BO 검수(`monta-review-batch-bo`) 판정은 통과, 수정 필요 0이라 BO 검수 지적 수정 커밋은 없다.

## 배치 BP 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `timelineMarqueeSelect` | `src/modules/timeline-marquee-select.mjs` | `docs/modules/timeline-marquee-select.md` |

### 타임라인 드래그 범위 선택·마퀴 (`timelineMarqueeSelect`)

- **데이터 계약**: 클립은 `{ id, trackId, bounds: { left, top, right, bottom }, locked?, enabled? }`(호스트가 프레임/트랙행을 CSS px로 변환). 드래그는 `{ startX, startY, currentX, currentY }`, 상태는 `{ version: 1, selectedIds: [], drag: null, mode: 'intersect', minDragDistancePx: 4 }`. 입력은 불변이고 모든 전이는 새 JSON 직렬화 가능 객체를 반환한다.
- **진입 지점(빈 영역 pointerdown)**: `beginMarquee(state, { x, y })`를 클립 클릭 핸들러와 분리해 호출한다. 좌표는 타임라인 콘텐츠 원점 기준으로 보정한다.
- **pointermove**: `moveMarquee(state, { x, y })`; 마퀴 오버레이는 `normalizeMarqueeRect(state.drag)`로 렌더한다(역방향·혼합 드래그 자동 정규화).
- **pointerup**: `finishMarquee(state, clips, { modifiers, mode, tracks, minDragDistancePx })` → `{ state, result }`. `result.state.selectedIds`를 `onSelectClips`에 전달하고 `result.selectionChanged`일 때만 선택 이벤트를 발행한다. `result.kind === 'click'`(최소 드래그 거리 미만 폴백)이면 기존 클립 클릭 선택과 동일 경로로 처리한다.
- **판정 모드·수식키**: `mode: 'intersect'`(부분 교차 포함, 경계 접촉 포함) / `'contain'`(마퀴가 클립 완전 포함). `normalizeMarqueeModifiers`는 기본 `replace`, Shift `add`, Alt `subtract`(둘 다면 Alt 우선). `result.added`/`removed`로 증분 갱신한다.
- **제외 규칙**: 잠긴 트랙(`tracks` 배열/맵 또는 클립 `locked`)과 비활성 클립(`enabled: false` 등)은 제외하고, 마퀴와 겹치는 제외 항목만 `excluded`에 사유(`locked-track`/`disabled-clip`/`invalid-bounds`)를 기록한다. `includeLocked`/`includeDisabled`로 오버라이드한다.
- **클릭 폴백**: `getDragDistance`가 `minDragDistancePx`(기본 4) 미만이면 `fallback: true`로 시작 지점 클릭 선택(`resolveClickTargetAtPoint`) 또는 명시 `clickTargetId`를 사용한다.
- **아이콘 중심 UI**: 선택 상태는 클립 외곽선과 작은 아이콘으로만 표시하고 마퀴 사각형은 얇은 점선으로 렌더한다(텍스트 라벨 없음).
- **저장·복원**: `serializeMarqueeState(state)`를 세션/프로젝트에 저장하고 복원은 `deserializeMarqueeState(saved)`(손상·버전 불일치 시 `null`).
- **AI/API·레시피**: `executeMarqueeCommand(state, command)`(`begin`/`move`/`finish`/`cancel`/`select`/`setMode`/`setMinDragDistance`/`evaluate`/`serialize`/`deserialize`)와 `runMarqueeRecipe(state, steps)`를 UI와 동일하게 호출한다. `evaluate`로 드래그 없이 동일 판정이 가능하고, 차단 시 원본 state 참조를 유지한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 프레임/fps 변환, 트랙 행 좌표, 아이콘 매핑은 호스트 어댑터 계층에 둔다.

---

# 몬타컷 통합 배치 BO — 본체 연결 지점

기준: 배치 BN(`cb/integrate-20261219-bn`, HEAD `ef1a36c`, BN 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 1개(클립 그룹화·그룹 해제)를 중복 없이 합쳤다.
- `src/modules/` 243개 엔트리, `src/index.mjs` 243개 네임스페이스 export(중복 0), `tests/` 244개 엔트리, `docs/modules/` 243개.
- 본체 연결 지점은 아래 배치 BO 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BN·BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).
- BN 이후 완료 단위 `monta-clip-freeze-frame-hold-ui-prep-retry`는 BN에 이미 통합된 `clip-freeze-frame-hold`와 모듈·테스트가 바이트 동일해 중복 통합하지 않았다(제외 사유는 `INTEGRATION-REPORT.md` 참고).

## 배치 BO 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `clipGroupUngroup` | `src/modules/clip-group-ungroup.mjs` | `docs/modules/clip-group-ungroup.md` |

### 클립 그룹화·그룹 해제 (`clipGroupUngroup`)

- **데이터 계약**: 클립은 `{ id, track, start, end, locked?, trackLocked?, ... }`, 그룹 상태는 `{ version: 1, groups: [{ id, clipIds: [...] }] }`로 전달한다. `start`/`end`는 타임라인 프레임 숫자(`startFrame`/`endFrame`도 허용)이며 역순 구간은 정규화된다. 클립은 매 호출마다 전달하고 모듈은 입력을 변경하지 않는다.
- **초기화·복원**: `createGroupState()` 또는 저장 값이 있으면 `deserializeState(saved)`를 사용한다(실패 시 `null` → 빈 상태). 저장은 `serializeState(state)` JSON 문자열을 프로젝트/세션에 보관한다.
- **그룹 버튼**: `groupClips(state, clips, selectedIds, { id? })` 결과가 `ok`면 `result.state`를 채택하고, 실패 시 `reason.code`(`NESTED_GROUP`, `LOCKED_CLIP`, `DUPLICATE_CLIP_ID`, `TOO_FEW_CLIPS`, `GROUP_ID_CONFLICT` 등)로 비활성 사유를 표시한다. 반환된 `bounds`/`tracks`로 그룹 외곽선과 트랙 범위를 그린다. 최소 2개 클립, 중첩 그룹 불허.
- **그룹 해제 버튼**: `ungroupClips(state, clips, groupIdOrClipId)` — 클립 위치·속성은 그대로인 `result.clips`를 채택하고 `result.state`로 그룹만 제거한다. 중첩 그룹은 명시적 차단 코드로 거부된다.
- **그룹 드래그 이동**: `moveGroup(state, clips, groupId, delta, { bounds?, lockedClipIds?, lockedTrackIds? })` — `delta`는 프레임 단위이며 `offsets`로 소속 클립 상대 오프셋 유지를 확인한다. `bounds`로 경계를 클램프(`delta`/`clamped`)하고, 잠긴 클립/트랙 포함 시 `LOCKED_CLIP`(사유·`lockedClipIds`), 다른 클립과 겹치면 `GROUP_COLLISION`(`collisions`)으로 차단하며 실패 시 `clips`는 원본 유지(맞닿은 경계 허용). 성공 시 `result.clips`로 교체한다.
- **그룹 삭제**: `deleteGroup(state, clips, groupId)` — 잠긴 클립이 있으면 `LOCKED_CLIP`으로 전체 차단하고, 성공 시 `deletedClipIds`/`remainingClips`와 그룹이 제거된 `state`를 반환한다.
- **타임라인 렌더(아이콘 중심)**: `computeGroupOverlays(clips, state)` 결과를 그대로 사용한다. `icon: 'group'`, `badge: { icon: 'group', size: 'small' }`, `outline: { style: 'thin' }`와 `startFrame`/`endFrame`/`bounds`, `tracks`, `clipIds`, `clipCount`를 제공하며 텍스트 라벨 없이 작은 그룹 아이콘과 얇은 외곽선만 표시한다.
- **AI/API·레시피**: `applyRecipe(state, clips, commands)`에 순서형 명령 배열(`group`, `ungroup`, `moveGroup`, `deleteGroup`)을 전달한다. 첫 실패에서 중단하고 그때까지의 `state`/`clips`/`results`/`stepIndex`를 반환한다. 단일 명령은 `applyCommand`를 사용한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 경로·인코더·단축키 차이는 호출부 UI 어댑터 경계 뒤에 둔다.
- **주의**: `moveGroup`의 기본 상한은 `+Infinity`이므로 프로젝트 길이 제한이 있으면 `bounds`를 반드시 전달한다. 잠금 판정은 `clip.locked`, `clip.lock`, `clip.trackLocked`, 옵션 `lockedClipIds`/`lockedTrackIds`를 모두 지원한다.

---

# 몬타컷 통합 배치 BN — 본체 연결 지점

기준: 배치 BM(`cb/integrate-20261219-bm`, HEAD `eba266d`, BM 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 5개(클립 역재생 토글, 타임라인 마커·챕터, 클립 정지 화면 구간 삽입, 클립 대표 썸네일 프레임 지정, 클립 오디오 분리·재연결)를 중복 없이 합쳤다.
- `src/modules/` 242개 엔트리, `src/index.mjs` 242개 네임스페이스 export(중복 0), `tests/` 243개 엔트리, `docs/modules/` 242개.
- 본체 연결 지점은 아래 배치 BN 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BM·BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BN 신규 모듈 (5개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `clipReversePlayback` | `src/modules/clip-reverse-playback.mjs` | `docs/modules/clip-reverse-playback.md` |
| `timelineMarkerChapter` | `src/modules/timeline-marker-chapter.mjs` | `docs/modules/timeline-marker-chapter.md` |
| `clipFreezeFrameHold` | `src/modules/clip-freeze-frame-hold.mjs` | `docs/modules/clip-freeze-frame-hold.md` |
| `clipPosterFramePick` | `src/modules/clip-poster-frame-pick.mjs` | `docs/modules/clip-poster-frame-pick.md` |
| `clipAudioDetachRelink` | `src/modules/clip-audio-detach-relink.mjs` | `docs/modules/clip-audio-detach-relink.md` |

### 클립 역재생 토글 (`clipReversePlayback`)

- **진입 지점**: 클립 속성 패널의 역재생 토글은 `toggleReversePlayback(clipSettings)`를 호출한다. 두 번 토글하면 원래 구간·설정이 그대로 복원된다.
- **타임라인·프리뷰**: `buildReverseClipPlan(settings)`의 `outputFrameCount`/`durationMs`로 클립 길이를 정하고, 플레이헤드 위치는 `mapReverseTimelineToSource(plan, timelineMs)`로 원본 `sourceFrame`·`sourceTimeMs`·`direction`을 조회한다.
- **아이콘 표시**: `plan.indicator`가 `null`이 아니면 작은 역재생 아이콘만 표시한다(`{ icon: 'reverse', labelKey: 'clip.reverse' }`).
- **오디오**: `plan.audio`(`mode`, `gain`, `reversed`)를 사용하고 `excludeFromSoundAlignment`가 `true`면 사운드 위치 정렬 대상에서 제외한다.
- **AI/API·저장**: `evaluateReversePlayback(settings)`로 UI·API·레시피가 같은 판정을 공유하고, 저장/복원은 `serializeReversePlaybackState`/`deserializeReversePlaybackState`를 사용한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 프레임 계산은 `frameRate` 기준 정수 프레임 인덱스다.

### 타임라인 마커·챕터 (`timelineMarkerChapter`)

- **진입 지점**: 프로젝트/타임라인 상태에 `markers: [{ id, time, name, color }]`와 `timelineDuration`을 저장하고 저장/복원은 `serializeMarkerState`/`deserializeMarkerState`(JSON, `version: 1`)를 사용한다.
- **타임라인 위 아이콘**: `buildTimelineMarkerState({ markers, currentTime, timelineDuration })`의 `markers`를 시간 비율 위치에 배치하고 `activeMarker.id`만 강조한다. 아이콘 클릭 시 `marker.time`으로 플레이헤드를 이동한다.
- **추가·병합**: 현재 재생 헤드 시간으로 `addMarker(markers, { time: currentTime }, { timelineDuration })`를 호출하고 반환의 `marker`/`merged`로 선택 상태와 "기존 마커에 병합됨" 토스트를 처리한다(근접 병합 기본 0.35초).
- **목록 패널(이동·이름·색·삭제)**: 목록은 `markers` 순서 그대로, 이전/다음 이동은 `findPreviousMarker`/`findNextMarker`(없으면 `null` → 버튼 비활성), 이름 변경은 `renameMarker`, 색상은 `setMarkerColor`, 삭제는 `removeMarker`를 사용한다.
- **챕터 목록**: `buildChapters(markers, timelineDuration)` 또는 종합 상태의 `chapters`(`{ index, start, end, duration, markerId, name, color }`)를 그대로 렌더링한다. 마지막 챕터는 타임라인 끝까지 자동 연장된다.
- **AI/API**: `applyMarkerRecipe(markers, steps, options)`로 `add`/`remove`/`rename`/`color`를 일괄 적용하고 판정 조회는 `buildTimelineMarkerState`로 통일한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 단축키/경로 차이는 호스트 UI 경계에서 이 모듈 호출로만 연결한다.

### 클립 정지 화면 구간 삽입 (`clipFreezeFrameHold`)

- **진입 지점**: 클립 선택 후 플레이헤드 위치를 클립 상대 프레임 `at`으로 변환해 `executeFreezeHoldCommand(state, { type: 'insertHold', clipId, at, durationFrames, audioPolicy })`를 호출한다. `result.ok`이면 `result.state`를 스토어에 커밋하고 실패 시 `result.blocked.code`를 표시한다(원본 상태 유지).
- **클립 매핑**: 본체 `JsonClip`의 `clip_id` → `id`, `tl_range.start` → `start`, 원본 구간 길이 → `duration`, `src_range.start` → `sourceIn`, 오디오 유무 → `hasAudio`로 매핑한다. 프레임 환산은 호스트 `timelineMath` 경계를 사용한다.
- **구간 분할·렌더러**: `result.change.segments`의 `timelineStart`/`timelineEnd`/`sourceFrame`을 미리보기·렌더러에 전달한다. 정지 구간(`kind: 'hold'`)은 `sourceFrame` 고정, 원본 구간(`kind: 'source'`)은 `sourceIn..sourceOut`이다.
- **아이콘 배지**: `getFreezeHoldBadge(clip)`의 `visible`/`count`/`holdFrames`/`icon: 'freeze-hold'`만 사용해 클립 위 아이콘 배지로 표시한다(`visible === false`면 숨김).
- **길이 조절·해제·모드**: 배지 드래그·± 프레임은 `setFreezeHoldDuration`, 해제는 `releaseFreezeHold`로 호출한다. `result.change.pushed`로 후속 클립 이동을 반영하고 `result.change.restored.fullyRestored`로 원본 클립 복원 완료를 확인한다. 리플/간격 유지는 `mode: 'ripple' | 'keep-gap'`과 `setFreezeHoldMode`/`toggleMode`를 사용한다.
- **저장·되돌리기·AI**: `serializeFreezeHoldState`/`deserializeFreezeHoldState`로 저장·복원하고, Undo 스택에는 커밋 직전 `state` 스냅샷을 저장한다. `runFreezeHoldRecipe(state, steps)`로 UI와 같은 판정을 실행한다.
- **플랫폼 경계**: 경로·인코더·단축키·OS 분기 없음. 맥 전용 부분 없음. 모든 좌표는 정수 프레임이고 `fps`는 상태 메타데이터로만 보관한다.

### 클립 대표 썸네일 프레임 지정 (`clipPosterFramePick`)

- **진입 지점**: 클립의 `src_range`를 프로젝트 fps 기준 프레임으로 환산해 `{ id, trimStart, trimEnd }`로 전달한다. 지정은 `pickPosterFrame(clip, frame)`, 초기화는 `resetPosterPick(clip)`를 호출한다.
- **아이콘 배지**: 타임라인/미디어 풀 썸네일 위 아이콘 배지만 표시한다. 기본값(첫 프레임)과 명시 지정은 `kind: 'default' | 'picked'`로 구분하고 `summarizePosterPick`의 `badge.visible`/`badge.icon`을 사용한다.
- **표지 공통 소스**: 미디어 풀·타임라인·내보내기 표지는 `resolvePosterFrame` 또는 `resolvePosterFrameForSurface(clip, pick, surface)`를 호출하고, 일괄 검증은 `resolvePosterFrameForSurfaces`를 사용한다.
- **트림·분할 연동**: 트림 확정 후 `applyPosterPickForTrim(currentPick, updatedClip, { onOutOfRange })` 결과의 `pick`을 저장한다. 명시 지정이 구간 밖이면 `clamp`(기본) 또는 `reset` 정책을 따른다.
- **저장·AI/API**: `serializePosterPick`/`deserializePosterPick`로 클립 메타데이터에 JSON 왕복 저장하고, `applyPosterPickRecipe(clip, recipe)`로 `pick-poster-frame`/`reset-poster-frame`/`reconcile-poster-frame-trim`을 실행한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 오류는 `PosterFramePickError.code`로 분기한다.

### 클립 오디오 분리·재연결 (`clipAudioDetachRelink`)

- **진입 지점**: 본체 프로젝트를 `{ tracks: [{ id, kind, locked? }], clips: [{ id, trackId, start, duration, sourceOffset|sourceIn, hasAudio, audioMuted?, kind?, locked?, detachedFrom?, detachedAudioId? }] }`로 전달한다.
- **분리 버튼 활성화**: `canDetachAudio(project, clipId)`의 `{ canDetach, reason }`으로 버튼을 활성화하고 방어 사유(`NO_AUDIO`, `AUDIO_ONLY_CLIP`, `ALREADY_DETACHED`, `TRACK_LOCKED`, `CLIP_LOCKED`, `CLIP_NOT_FOUND`, `TRACK_NOT_FOUND`)를 배지·툴팁에 연결한다.
- **분리 실행**: `planDetachAudio(project, { clipId, preferredTrackId?, newTrackId? })`가 `audioClip`(같은 `start`·`duration`·`sourceOffset` 유지)과 `originalPatch`(`audioMuted: true`, `detachedAudioId`)를 계산한다. 트랙 선택은 `preferred-track` → `empty-track` → `free-track` → `new-track` 순이며 본체가 `audioClip` 추가와 `originalPatch` 적용을 수행한다.
- **분리 상태 배지**: `computeClipBadges(project, { tolerance? })`의 아이콘 전용 키(`detach`/`detach-warning`/`unlink`)만 클립 배지로 표시한다.
- **재연결 판정·실행**: `evaluateRelink(project, target, { tolerance = 0.05, anchor = 'video' })`의 `status`(`aligned`/`misaligned`/`orphan`/`not-detached`)와 `realign` 패치로 어긋남을 표시하고, `planRelink` → `applyRelinkPlan`으로 새 프로젝트를 반영한다. 한쪽 삭제 시 `orphanKind`(`audio-orphan`/`original-orphan`)를 표시한다.
- **AI/API**: `runDetachRelinkRecipe(project, { action, ... })`로 `can-detach`/`plan-detach`/`find-pairs`/`evaluate-relink`/`plan-relink`/`apply-relink`/`clip-badges`를 실행한다.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. 허용 오차 기본값은 0.05초다.

---

# 몬타컷 통합 배치 BM — 본체 연결 지점

기준: 배치 BL(`cb/integrate-20261219-bl`, HEAD `1b1dbf9`, BL 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 2개(선택 클립 속성 일괄 초기화, 타임라인 스크럽 오디오 미리듣기)를 중복 없이 합쳤다.
- `src/modules/` 237개 엔트리, `src/index.mjs` 237개 네임스페이스 export(중복 0), `tests/` 238개 엔트리, `docs/modules/` 237개.
- 본체 연결 지점은 아래 배치 BM 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BL·BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BM 신규 모듈 (2개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `clipAttributeResetBatch` | `src/modules/clip-attribute-reset-batch.mjs` | `docs/modules/clip-attribute-reset-batch.md` |
| `timelineScrubAudioPreview` | `src/modules/timeline-scrub-audio-preview.mjs` | `docs/modules/timeline-scrub-audio-preview.md` |

### 선택 클립 속성 일괄 초기화 (`clipAttributeResetBatch`)

- **진입 지점**: 타임라인 선택 클립을 `{ id, trackId?, locked?, active?, attributes }`로 매핑하고 트랙 잠금을 `tracks`로 전달해 `planClipAttributeReset(input)`으로 변경 예정 클립·항목·요약을 먼저 계산한다. 미리보기와 실행은 같은 내부 `computePlan`을 공유한다.
- **아이콘 바·체크 표시**: `RESET_ATTRIBUTE_META`/`RESET_ATTRIBUTE_ICONS`로 위치(`move`)·크기(`resize`)·회전(`rotate`)·불투명도(`opacity`)·속도(`speed`)·볼륨(`volume`) 초기화 아이콘 버튼을 그리고, `preview.attributes[].changedClipCount`로 항목별 변경 예정 표시(0이면 비활성)를 렌더한다.
- **건너뛰기·차단 사유**: `skipped[].reason`(`CLIP_NOT_FOUND` → `INACTIVE_CLIP` → `LOCKED_TRACK` → `LOCKED_CLIP` 우선순위)과 `blocked.code`(`INVALID_INPUT`/`UNKNOWN_ATTRIBUTE`/`EMPTY_ATTRIBUTES`/`INVALID_VALUE` 등)를 배지·툴팁에 그대로 연결한다. 이미 기본값인 항목은 변경 목록·스냅샷·요약에서 제외된다.
- **실행·되돌리기**: `executeClipAttributeReset(input)` 결과의 `clips`를 스토어에 커밋하고 `snapshot`을 Undo 스택에 push한다. 되돌리기는 `undoClipAttributeReset(currentClips, snapshot)` 결과의 `clips`를 반영한다. 스냅샷은 JSON 직렬화 가능하다.
- **AI/API**: `runClipAttributeResetRecipe(clips, steps, options?)`로 `reset`/`undo` 스텝을 UI와 동일한 판정으로 실행한다.
- **플랫폼 경계**: 경로·인코더·단축키·OS 분기 없음. 맥 전용 부분 없음. 아이콘 렌더링·툴팁·단축키·저장 경로는 호스트 UI 어댑터 계층에 둔다.

### 타임라인 스크럽 오디오 미리듣기 (`timelineScrubAudioPreview`)

- **세션·포인터 전이**: 타임라인 진입 시 `createScrubSession({ scrubId, position: playhead, playing, timeline: { start, end }, options })`로 세션을 만들고, 포인터 다운 시 `beginScrub(session, { position, now })`(원래 재생 상태를 `wasPlaying`에 보관·일시정지), 이동 시 `moveScrub(session, { position, now | dt, velocity?, tracks })`, 업 시 `endScrub(session, { position?, now })`(원래 재생 상태 복원), 취소 시 `cancelScrub(session)`(시작 위치·원래 재생 상태 복원)을 호출한다. 드롭·클릭 핸들러는 `beginScrub`를 호출하지 않아 재생이 새지 않게 한다.
- **미리듣기 구간**: `moveScrub` 결과 `preview.segment.start ~ end`를 재생하고 `preview.token`/`supersedesToken`으로 직전 재생을 대체한다. `preview.shouldPlay === false`(중복 `duplicate`·무음/잠김/비오디오 트랙 등)면 재생하지 않는다. 구간은 이동 방향·속도에 따라 비대칭 배치되고 `[minDuration 0.08, maxDuration 0.4]`으로 제한되며 타임라인 시작·끝에서 안쪽으로 시프트된다.
- **트랙·클립 제외**: 본체 트랙을 `{ id, kind, locked?, muted?, clips? }`로 전달하면 `preview.skippedTracks`(잠긴 트랙 → 음소거 트랙 → 비오디오 트랙 순)와 `preview.skippedClips`(잠긴/음소거 클립)로 제외 사유가 기록된다.
- **아이콘 중심 UI**: `preview.visual`은 텍스트 없이 `mode: 'icon'`, `showText: false`, `playhead`·`waveform` 하이라이트 힌트와 `highlights`만 제공한다. 스크럽 중에는 재생 헤드와 파형 강조만 렌더한다.
- **AI/API**: `executeScrubAudioCommand(input, { op, params })`의 `scrub.create | scrub.begin | scrub.move | scrub.end | scrub.cancel | scrub.preview`(짧은 이름 허용)와 `runScrubAudioRecipe(input, steps)`로 UI와 같은 판정을 실행한다.
- **플랫폼 경계**: 코어에 OS 분기·경로·인코더·단축키 의존 없음. `SCRUB_AUDIO_PLATFORM = { target: 'darwin', timeUnit: 'seconds', macOnly: [], dependencies: [] }`로 맥 기준임을 명시했으며 맥 전용 부분은 없다. 포인터 좌표→시간 변환·오디오 재생/정지·`now` 주입은 호스트 어댑터 계층에 둔다.

---

# 몬타컷 통합 배치 BL — 본체 연결 지점

기준: 배치 BK(`cb/integrate-20261219-bk`, HEAD `5c6cdda`, BK 독립 검수 통과·수정 커밋 없음) 이후 완료된 신규 모듈 2개(미디어 풀 사용 중 표시·미사용 미디어 정리 안내, 타임라인 드롭 삽입 위치 표시)를 중복 없이 합쳤다.
- `src/modules/` 235개 엔트리, `src/index.mjs` 235개 네임스페이스 export(중복 0), `tests/` 236개 엔트리, `docs/modules/` 235개.
- 본체 연결 지점은 아래 배치 BL 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BK·BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BL 신규 모듈 (2개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `mediaPoolUnusedIndicator` | `src/modules/media-pool-unused-indicator.mjs` | `docs/modules/media-pool-unused-indicator.md` |
| `timelineDropInsertIndicator` | `src/modules/timeline-drop-insert-indicator.mjs` | `docs/modules/timeline-drop-insert-indicator.md` |

### 미디어 풀 사용 중 표시·미사용 미디어 정리 안내 (`mediaPoolUnusedIndicator`)

- **진입 지점**: 미디어 풀과 타임라인을 `evaluateMediaPoolIndicator({ items, clips, selectedIds })`에 넘겨 사용 집계(`usage`)와 미사용 정리 안내(`cleanup`)를 한 번에 계산한다. `items`는 `project.assets`/`MediaManagerItem`, `clips`는 `project.timeline.clips`를 매핑한다.
- **사용 중·미사용·오프라인 배지**: `usage.usageById[mediaId].badge`의 `icon`·`label`·`tone`·`countLabel`·`trackLabel`·`ariaLabel`을 아이콘 중심 배지에 그대로 연결한다. 상태는 `used`/`unused`/`offline` 3종이며 오프라인 배지가 우선한다(`isMediaItemOffline`).
- **미사용 정리 안내**: `planUnusedCleanup({ items, clips, selectedIds })`의 `selectAllUnused`(`icon: 'check'`, `enabled`, `ids`)를 "미사용 전체 선택" 아이콘 버튼에, `cleanupAction`과 `notice`를 정리 안내 버튼/토스트에 연결한다. 선택에 사용 중 항목이 섞이면 `status: 'mixed'`·`excludedUsedIds`·`warning.active`로 경고한다.
- **삭제 미수행 계약**: `deletionPerformed`는 항상 `false`이며 실제 삭제 UI/명령은 호스트가 별도로 호출한다.
- **저장/복원·AI**: 결과는 동결된 JSON 직렬화 가능 객체이며, AI/API는 `runMediaPoolIndicatorRecipe({ action: 'usage' | 'cleanup' | 'analyze', items, clips, selectedIds? })`를 사용한다.
- **플랫폼 경계**: 경로·인코더·단축키·OS 분기 없음. 오프라인 여부는 호스트가 `/api/media/info` 등의 `offline`/`exists`/`status` 값을 항목에 채워 넘긴다.

### 타임라인 드롭 삽입 위치 표시 (`timelineDropInsertIndicator`)

- **진입 지점**: 타임라인 레이아웃(줌·스크롤·트랙 y/height)과 포인터 좌표·드래그 미디어 목록으로 `resolveDropInsertion(input)`을 호출해 삽입 위치·스냅·고스트·겹침을 계산한다.
- **드래그 오버 표시**: 성공 시 `insertLine`으로 삽입선을, `ghosts`로 다중 파일 고스트 구간을, `kind`(`insert-gap`/`insert-between`/`overwrite`)와 `overlappingClips`로 덮어쓰기 하이라이트를 그린다. 실패 시 `reason`(`outside-track`/`locked-track`/`incompatible-media`/`invalid-pointer`/`invalid-layout`/`invalid-mode`/`no-tracks`/`empty-drop`/`invalid-media`)에 맞는 금지 커서·사유를 표시하고 삽입선을 숨긴다.
- **스냅**: `snap.applied`·`snap.target`·`snap.reason`으로 스냅 결과를 표시하고 `bypassSnap`으로 우회한다. 플랫폼별 표시 라벨은 `PLATFORM_DROP_BINDINGS`/`getDropPlatformBindings()` 뒤에 둔다(맥 기준 `Option`).
- **드롭 확정**: 미리보기와 동일한 input으로 `applyDropInsertion(input)`을 호출해 `result.tracks`·`result.placedClips`를 반영하고 `result.changes[0]`을 Undo 스택에 push한다. 미리보기 `ghosts[i].start`와 확정 `placedClips[i].start`가 항상 같다.
- **AI/API**: `executeDropIndicatorCommand(input, { op, params })`의 `timeline.drop.resolve`/`timeline.drop.commit`과 `runDropIndicatorRecipe(input, steps)`로 UI와 같은 계산을 실행한다.
- **플랫폼 경계**: 코어는 플랫폼 분기가 없고 키보드 표시/바인딩만 `PLATFORM_DROP_BINDINGS`에 분리했다. 경로·인코더 의존 없음. px↔frame 변환은 `pixelsPerFrame`/`originX`/`startFrame` 주입으로 호스트가 담당한다.

---

# 몬타컷 통합 배치 BK — 본체 연결 지점

기준: 배치 BJ(`cb/integrate-20261219-bj`, HEAD `c2546d6`, BJ 검수 지적 수정 커밋 없음·검수 통과) 위에 구돌이 클립 북마크 통합 결과 1개(`clipBookmark`)를 중복 없이 합쳤다.
- `src/modules/` 233개 엔트리, `src/index.mjs` 233개 네임스페이스 export(중복 0), `tests/` 234개 엔트리, `docs/modules/` 233개.
- 본체 연결 지점은 아래 배치 BK 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BJ·BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BK 신규 모듈 (1개 — 구돌이 클립 북마크 통합 결과)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `clipBookmark` | `src/modules/clip-bookmark.mjs` | `docs/modules/clip-bookmark.md` |

### 구돌이 클립 북마크 (`clipBookmark`)

- **상태 보관**: 타임라인/프로젝트 상태에 `createBookmarkState()` 결과를 `clipBookmarks` 슬롯으로 보관하고, 모든 변경 함수가 반환한 새 state로 교체한다. 모든 연산은 입력 불변이다.
- **클립 아이콘 토글**: 클립 모서리 북마크 아이콘은 `isBookmarked(state, clipId)`로 표시하고 클릭 시 `toggleBookmark(state, clip)`를 호출한다. 목록·툴바는 `getBookmarkUiModel(state)`의 `count`·`bookmarkedIds`·`bookmarks[].icon`·`ariaLabel`을 그대로 매핑한다.
- **색상·메모·라벨**: 편집 팝오버에서 `setBookmarkColor`·`setBookmarkNote`·`renameBookmark` 또는 `updateBookmark` 결과를 반영한다. 색상 프리셋은 `BOOKMARK_COLOR_PRESETS`를 사용하고 잘못된 색상은 `yellow`로 폴백한다.
- **탐색**: 다음/이전 북마크 이동 단축키는 `findNextBookmark(state, playheadMs)` / `findPreviousBookmark(state, playheadMs)`가 반환한 북마크의 `startMs`로 플레이헤드를 이동한다. `startMs`가 유한한 북마크는 타임라인 순서로 정렬된다.
- **저장/복원·AI**: 프로젝트 저장은 `serializeBookmarks(state)`, 복원은 `deserializeBookmarks(jsonOrObject)`(schema version 1, 손상 JSON 폴백·중복 `clipId` 제거·메모 200자 절단). AI/API는 `executeBookmarkCommand(state, command)` / `runBookmarkRecipe(state, stepsOrRecipe)`로 UI와 동일한 순수 전이를 실행한다. 명령 타입은 `CLIP_BOOKMARK_COMMAND_TYPES`를 따른다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(플레인 JSON·숫자 ms). 아이콘 에셋·단축키 매핑은 호스트 어댑터 경계에 둔다.
- **원본 소스 위치**: `scripts/clip-bookmark/clip-bookmark.mjs`·`clip-bookmark.test.mjs`·`INTEGRATION.md`를 함께 보존했다.

---

# 몬타컷 통합 배치 BJ — 본체 연결 지점

기준: 배치 BI(`cb/integrate-20261219-bi`, HEAD `b0fc83a`, BI 검수 지적 수정 커밋 포함) 이후 완료된 신규 모듈 5개를 추가했다.
- `src/modules/` 232개 엔트리, `src/index.mjs` 232개 네임스페이스 export(중복 0), `tests/` 233개 엔트리, `docs/modules/` 232개.
- 본체 연결 지점은 아래 배치 BJ 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BI·BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BJ 신규 모듈 (5개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `stillFrameExport` | `src/modules/still-frame-export.mjs` | `docs/modules/still-frame-export.md` |
| `missingFontSubstitute` | `src/modules/missing-font-substitute.mjs` | `docs/modules/missing-font-substitute.md` |
| `projectCloseUnsavedDialog` | `src/modules/project-close-unsaved-dialog.mjs` | `docs/modules/project-close-unsaved-dialog.md` |
| `mediaImportProgressCancel` | `src/modules/media-import-progress-cancel.mjs` | `docs/modules/media-import-progress-cancel.md` |
| `exportCompleteReveal` | `src/modules/export-complete-reveal.mjs` | `docs/modules/export-complete-reveal.md` |

### 현재 프레임 스틸 이미지 저장 (`stillFrameExport`)

- **진입 지점**: 재생 헤드 위치에서 `createStillFrameExportPlan({ projectName, fps, frame | timecode, sourceWidth, sourceHeight, timelineWidth?, timelineHeight?, format?, quality?, resolutionMode?, transparentBackground?, backgroundColor?, colorSpace?, outputDir?, existingFileNames?, addToMediaPool?, mediaPoolStillDurationSeconds?, platform? })`를 호출해 파일명·포맷·품질·해상도·색공간/알파 안내·미디어 풀 재가져오기 계획을 얻는다. 실제 파일 쓰기·인코딩은 호스트가 `plan`을 받아 수행한다.
- **아이콘 버튼·토글**: `getStillFrameExportView(stateOrPlan)`의 `icon: "camera"`, `label: "프레임 저장"`, `toggles.transparentBackground.available/enabled`, `toggles.addToMediaPool.enabled`를 그대로 버튼·토글에 연결한다.
- **파일명·포맷**: `createStillFileName({ projectName, fps, frame | timecode, format, existingFileNames })`가 `프로젝트명_타임코드.ext`와 중복 순번(`_2`, `_3`)을 계산한다. PNG/JPEG(`jpg` 별칭), JPEG 품질 1~100 정수(기본 90), 해상도 `original`/`timeline`/`half`를 지원한다.
- **색공간·알파 안내**: `getColorAndAlphaGuidance({ format, colorSpace, transparentBackground, backgroundColor })`의 `canPreserveTransparency`·`alphaMode`·`notes`를 안내에 사용한다. PNG+투명 배경만 투명 보존 가능, JPEG는 `backgroundColor`로 합성한다.
- **미디어 풀 재가져오기**: `addToMediaPool: true`면 `mediaPool.enabled`와 `mediaPool.clip`(`type: "still"`)을 호스트가 저장 완료 후 미디어 풀에 추가한다(기본 길이 5초).
- **저장/복원·AI**: 상태는 `createStillFrameExportState`로 만들고 `executeStillFrameExportCommand`/`runStillFrameExportRecipe`로 UI와 같은 순수 계산을 호출한다. 명령 타입은 `setProjectName`·`setFormat`·`setQuality`·`setResolution`·`setPosition`·`setTransparentBackground`·`setBackgroundColor`·`setColorSpace`·`setOutputDir`·`setExistingFileNames`·`setAddToMediaPool`·`setMediaPoolStillDuration`이다.
- **플랫폼 경계**: `PLATFORM_ADAPTERS`/`getPlatformAdapter(platform)`·`joinOutputPath`·`listMacOnlyFeatures()`에 맥 전용 기본값(출력 폴더 `~/Movies/MontaCut/Stills`, 단축키 `Cmd+Shift+S`, 인코더 `imageio-png`/`imageio-jpeg`)을 분리했다. 현재 `mac` 어댑터만 구현, Windows/Linux는 미구현이다.

### 누락 글꼴 대체 안내 (`missingFontSubstitute`)

- **진입 지점**: 프로젝트 열기 시 `detectMissingFonts({ projectFonts, installedFonts, clips? })`로 미설치 글꼴·사용 클립 수(`clipIds`, `clipCount`)·`ui` 아이콘/톤을 산출한다.
- **대체 후보·계획**: `suggestFontSubstitutes({ projectFonts, installedFonts, clips?, limit? })`로 누락 글꼴별 `suggestions[]`와 `recommended`를 계산하고, `buildSubstitutionPlan({ projectFonts, installedFonts, clips?, choices?, limit? })`로 전체/클립별 대체 적용 계획(`status`/`unresolved`/`ui`)을 만든다.
- **적용·복원**: 타임라인에는 `applyFontSubstitution(clips, plan)` 결과를 반영해 `originalFont`·`fontSubstitution` 메타데이터를 보존한다. 글꼴 설치 후 `restoreOriginalFonts(clips, installedFonts)`로 원래 글꼴을 복원하고 미설치 항목은 `pending`에 유지한다.
- **아이콘 중심 UI**: `ui.icon`(`warning`/`swap`/`check`)·`ui.tone`·`ui.label`·`ui.hint`와 `missing[]`의 `suggestions[]`를 경고 배지·목록 헤더·추천 1개 흐름에 매핑한다.
- **AI/API**: `FONT_SUBSTITUTE_OPERATION` 설명자와 `runFontSubstituteRecipe({ op, ... })`로 `detect`/`suggest`/`plan`/`apply`/`restore`/`match`를 같은 순수 함수로 호출한다.
- **플랫폼 경계**: 설치 글꼴 목록 수집(예: macOS 시스템 폰트 스캔)은 호스트/어댑터가 문자열 배열로 넘긴다. 모듈 자체는 플랫폼 공통 순수 계산만 담당한다.

### 프로젝트 닫기 미저장 확인 (`projectCloseUnsavedDialog`)

- **진입 지점**: 프로젝트 닫기·새 프로젝트 열기 요청 시 `boot.dirty`, 렌더/내보내기 진행 플래그, 선택 영역, 재생 위치, 자동저장 최신 여부로 `createProjectCloseState(...)`를 만든다.
- **판정·요청**: `requestProjectClose(state, { intent?: 'close' | 'open-new' })` 결과로 즉시 닫기/미저장 대화상자/자동저장 최신 안내/진행 중 중단 확인(`confirm-interrupt`)을 분기한다. `resolveCloseInterrupt(state, confirm)`은 `false`일 때 작업을 유지한다.
- **선택·저장**: `applyCloseChoice(state, 'save' | 'discard' | 'cancel')`로 전이하고, 저장 완료/실패는 `completeProjectCloseSave(state, { ok, error? })`로 전달한다. 실패 시 `save-failed`에서 재시도·저장 안 함·취소가 가능하며, 취소 시 `restorePlan`의 선택 영역·재생 위치를 유지한다.
- **아이콘 중심 UI**: `buildCloseDialogModel(state)`의 `visible`·`variant`·`titleKey`·`messageKey`·`noticeKey`·`icon`·`actions`를 렌더하고, `actions[].operation`을 그대로 `executeCloseOperation`에 넘긴다. `CLOSE_ICONS`와 짧은 문구 키로 아이콘 버튼 흐름을 유지한다.
- **저장/복원·AI**: `serializeCloseState`/`deserializeCloseState`, `executeCloseOperation`, `runCloseRecipe`로 UI와 AI/API가 같은 전이를 사용한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음. 경로·인코더가 필요한 연동은 호출 계층에 둔다.

### 미디어 가져오기 진행률·취소 (`mediaImportProgressCancel`)

- **진입 지점**: 파일 목록을 `createImportState(files)`로 정규화하고 각 파일을 `pending`으로 시작한다. 빈 목록·음수 바이트·중복 id·맥 대소문자 무시 중복 경로를 방어한다.
- **파일별 진행**: `startFileImport` → 복사 중 `updateFileImportProgress` → `advanceFileImport`(복사→분석→완료)로 전이하고, 실패는 `failFileImport`, 재시도는 `retryFileImport`로 처리한다.
- **진행률 UI**: `computeImportProgress(state)`의 `basis`(`bytes`/`count`/`indeterminate`)·`percent`, `buildImportView(state)`의 파일별 `icon`/`shortLabel`/`tone`·전체 `phase`·버튼 가능 여부(`actions`)를 그대로 렌더한다.
- **취소·재개**: `requestImportCancel`은 대기 파일을 즉시 취소하고 완료 파일을 유지한다. 진행 중 파일은 `markImportSafePoint` 또는 다음 `advanceFileImport`에서 취소되며, `buildResumePlan`으로 완료 파일 건너뛰기 목록을 확인한 뒤 `resumeImport`로 취소 파일만 `pending`으로 되돌린다.
- **실패 안내·AI**: `classifyImportFailure(error, { platform, path })`의 `unreadable`/`unsupported`/`disk_full`/`unknown`·`retryable`·`messageKey`·`icon`과 `getFailureGuidance` 문구를 사용한다. AI/API는 `applyImportCommand`/`runImportRecipe`를 호출한다.
- **플랫폼 경계**: `MEDIA_IMPORT_PLATFORM` 한곳에 대소문자 무시 경로 비교와 지원 확장자 목록을 둔다. `options.platform`으로 어댑터 교체 가능하며 Windows/Linux 어댑터는 아직 없다.

### 내보내기 완료 안내·폴더 열기 (`exportCompleteReveal`)

- **진입 지점**: 렌더 완료/실패 수신 직후 `assessExportCompletion(event)`로 완료/실패 판정, 요약, 아이콘 동작(`actions`), 안내(`notice`)를 계산한다. `event`는 `exportId`·`outcome`·`outputPath`·`file`/`failureKind`·`platform`을 포함한다.
- **완료 안내 UI**: `applyExportCompleteEvent(state, event)` 결과의 `notice.show`일 때만 `notice.title`/`notice.message` 배지를 표시하고, `actions` 중 `available`인 버튼만 아이콘+짧은 라벨(`play` 열기·`folder` 폴더 보기·`refresh` 다시 내보내기)로 렌더한다. 같은 `noticeKey` 재발생은 중복 알림을 억제한다.
- **열기·폴더 보기·재내보내기**: `planRevealActions(assessment, { platform })`의 `action.command`/`action.args`를 호스트 실행 어댑터에 전달한다. 파일이 이동/삭제된 경우 `missing` 안내와 다시 내보내기 주 동작으로 전환하고, 부분 파일은 `partial.handling === 'delete_before_retry'`일 때 정리 후 재시도한다.
- **요약·저장/복원·AI**: `summarizeExportCompletion(state)`의 `status`·`sizeText`·`durationText`·`retryable`·`requires`·`partialHandling`을 UI/AI에 사용한다. `serializeExportCompleteState`/`deserializeExportCompleteState`로 이력을 복원하고, `describeExportCompleteOperations`/`runExportCompleteOperation`으로 `assess`·`notify`·`plan`·`summarize`·`serialize`·`deserialize`를 실행한다.
- **플랫폼 경계**: 플랫폼 의존 명령은 `REVEAL_PLATFORMS` 한 곳에 분리하고 `REVEAL_PLATFORM_ORDER`는 `darwin`을 먼저 둔다. `darwin`은 `open <path>`/`open -R <path>`, 경로 구분자·인코더·단축키·실제 실행은 호스트 어댑터 경계 뒤에 둔다.

---

# 몬타컷 통합 배치 BI — 본체 연결 지점

기준: 배치 BH(`cb/integrate-20261219-bh`, HEAD `e158431`) 이후 실행 시점까지
신규 완료 모듈이 없어 **모듈 추가 없이** 누적 227개 모듈과 연결 지점을 그대로 유지한다.
- `src/modules/` 227개 엔트리, `src/index.mjs` 227개 네임스페이스 export(중복 0), `tests/` 228개 엔트리, `docs/modules/` 227개.
- 본체 연결 지점은 아래 배치 BH·BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 그대로 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

---

# 몬타컷 통합 배치 BH — 본체 연결 지점

기준: 배치 BG(`cb/integrate-20261219-bg`, HEAD `e71d468`) 이후 완료된 신규 모듈 2개(작업 공간 레이아웃 프리셋, 가져오기 코덱 지원 판정)를 추가했다.
- `src/modules/` 227개 엔트리, `src/index.mjs` 227개 네임스페이스 export(중복 0), `tests/` 228개 엔트리, `docs/modules/` 227개.
- 본체 연결 지점은 아래 배치 BH 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BG·BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BH 신규 모듈 (2개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `workspaceLayoutPreset` | `src/modules/workspace-layout-preset.mjs` | `docs/modules/workspace-layout-preset.md` |
| `importCodecSupport` | `src/modules/import-codec-support.mjs` | `docs/modules/import-codec-support.md` |

### 작업 공간 레이아웃 프리셋 (`workspaceLayoutPreset`)

- **진입 지점**: 프로젝트 로드 시 저장된 레이아웃 필드를 `deserializeWorkspaceLayout(saved)`로 복원하고, 없으면 `createPresetLibrary()` + `createLayoutPreset('edit')`로 초기 상태 `{ library, layout }`를 만든다. 프로젝트 저장 시 `serializeWorkspaceLayout(state)` 결과를 프로젝트 JSON에 포함한다.
- **아이콘 툴바·프리셋 전환**: `listPresetButtons(library)`가 반환하는 `{ id, label, icon, ariaLabel, active, canRename, canDelete }`를 아이콘 버튼으로 렌더한다(내장 3종 `builtin:edit`/`builtin:color`/`builtin:audio`, 사용자 프리셋은 bookmark 아이콘). 클릭 시 `switchPreset(state, button.id)` 또는 `activatePreset(library, id)`를 호출하고 반환된 `{ library, layout, plan }`으로 교체하며 `plan.changed`/`plan.icon`으로 전환 피드백을 준다. 내장 프리셋 이름변경·삭제는 `error.code`(`BUILTIN_PRESET_IMMUTABLE`)로 방어한다.
- **현재 레이아웃 저장/관리**: 저장 버튼 → 이름 입력 → `saveUserPreset(library, name, layout, { activate })`(반환값은 새 library). 이름 오류는 `error.code`(`INVALID_NAME`/`DUPLICATE_NAME`)로 분기한다. 이름변경·삭제는 `renameUserPreset(library, ref, newName)` / `deleteUserPreset(library, ref)`이며 `listPresetButtons`의 `canRename`/`canDelete`로 노출한다.
- **패널 토글·분할 비율**: 패널 표시/숨김은 `setLayoutPanelVisible`/`toggleLayoutPanel`, 패널 비율은 `setLayoutPanelRatio`, 슬롯 이동은 `setLayoutPanelSlot`, 슬롯 비율은 `setSlotRatio` 결과를 `layout`에 반영한다. 모든 연산은 불변(입력 미변경, 새 객체 반환)이며 변경 후 `serializeWorkspaceLayout`으로 저장한다.
- **렌더·리사이즈**: 패널 컨테이너는 `layout.panels[panel].visible`로 마운트하고, 창 크기 변경 시 `planWindowResize(layout, { width, height })`의 `panels[panel]`/`slots`/`center` 픽셀 rect를 적용한다(최소 크기 `LAYOUT_PANEL_MIN_SIZE`·`LAYOUT_STAGE_MIN_SIZE`, water-fill 보정, `adjusted`/`adjustments` 보고, 잘못된 viewport는 1280×720 대체). 리사이즈 이벤트는 디바운스 후 호출한다.
- **AI/API 브리지**: 명령/레시피 JSON을 `applyWorkspaceRecipe(state, recipe)` 또는 `applyLayoutRecipe(layout, recipe, library)`에 그대로 전달하고 반환 상태를 저장한다. `planPresetSwitch(layout, library, ref)`의 `after`/`changes`/`slotRatioChanges`는 미리보기·되돌리기 계획에 사용한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(패널 비율·픽셀 rect 순수 JS, 맥 전용 부분 없음). 경로·단축키·아이콘 에셋 매핑은 호스트 어댑터 경계에 둔다.

### 가져오기 코덱 지원 판정 (`importCodecSupport`)

- **진입 지점**: 파일 가져오기 시 메타데이터를 `normalizeMediaMeta(media)`로 정리한 뒤 `evaluateMediaSupport(media, options?)`로 1건 판정을 얻는다. 결과의 `status`(`ready`/`proxy`/`transcode`/`unsupported`), `primaryReason`, `reasons[]`, `ui { icon, label, tone, hint }`를 가져오기 큐 배지·아이콘과 한 줄 안내에 그대로 매핑한다.
- **일괄 요약**: 가져오기 목록 전체는 `summarizeImportBatch(items, options?)`로 상태별 개수·비율(`readyRatio`/`usableRatio` 등)·`transcodeTargets`/`proxyTargets`/`unsupportedTargets`·`invalid`/`duplicateIds`를 계산해 진행 표시와 변환 작업 큐에 연결한다.
- **저장/복원**: 판정은 `serializeImportVerdict`/`deserializeImportVerdict`, 요약은 `serializeImportSummary`/`deserializeImportSummary`(schema `version: 1`)로 프로젝트·캐시 JSON에 왕복 저장한다. 손상 버전·상태·음수 수치는 예외로 거부된다.
- **AI/API 레시피**: `runImportCodecRecipe(recipe)`가 `evaluate`/`summarize`/직렬화·복원 op(`IMPORT_RECIPE_OPS`)를 이름으로 호출한다.
- **판정 규칙**: 우선순위 `unsupported` > `transcode` > `proxy` > `ready`. 지원 컨테이너는 `mp4/mov/mkv/webm/avi/ts`(+별칭 `m4v`→`mp4`, `mts`/`m2ts`→`ts`), 영상 코덱 `h264/hevc/av1/prores/vp9/vp8/mpeg4/mjpeg/mpeg2`, 오디오 코덱 `aac/mp3/opus/pcm/vorbis/flac/alac/ac3/eac3`. 프록시 권장 기준 기본값은 `IMPORT_LIMITS`(4K·60fps·50Mbps 이상)이며 `options`로 일부 덮어쓸 수 있다.
- **플랫폼 경계**: 실제 파일 프로브(ffprobe 등)·프록시 생성·트랜스코드 실행은 본체 몫이며 이 모듈은 순수 판정 계산만 담당한다. 인코더·경로 차이는 호스트 어댑터 경계 뒤에 둔다(모듈 자체는 플랫폼 무관).

---

# 몬타컷 통합 배치 BG — 본체 연결 지점

기준: 배치 BF(`cb/integrate-20261219-bf`, HEAD `3caaea3`) 이후 완료된 신규 모듈 1개(타임라인 줌 프리셋·전체 보기 맞춤)를 추가했다.
- `src/modules/` 225개 엔트리, `src/index.mjs` 225개 네임스페이스 export(중복 0), `tests/` 226개 엔트리, `docs/modules/` 225개.
- 본체 연결 지점은 아래 배치 BG 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BF·BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BG 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `timelineZoomPresetFit` | `src/modules/timeline-zoom-preset-fit.mjs` | `docs/modules/timeline-zoom-preset-fit.md` |

### 타임라인 줌 프리셋·전체 보기 맞춤 (`timelineZoomPresetFit`)

- **진입 지점**: 프로젝트 열기·타임라인 뷰포트 확정 시 `projectDurationSec`(초)과 `viewportWidthPx`를 넘겨 `createZoomState({ projectDurationSec, viewportWidthPx })`로 상태를 만든다. 저장된 값이 있으면 `deserializeZoomState(jsonOrObject)` 결과를 우선 사용한다.
- **아이콘 툴바·프리셋**: 확대/축소 아이콘은 `executeZoomCommand(state, { type: 'zoomIn'|'zoomOut', playheadSec })`, 전체 맞춤 아이콘은 `{ type: 'fitAll' }`에 연결한다. 프리셋 메뉴(`전체`·`1분`·`30초`·`10초`·`1초`)는 `ZOOM_PRESETS`/`ZOOM_PRESET_IDS`로 렌더하고 `{ type: 'setPreset', presetId, playheadSec }` 또는 `applyZoomPreset(state, presetId, playheadSec)`를 호출한다. 현재 프리셋 하이라이트는 `findNearestZoomPresetForState(state)`를 쓴다.
- **선택 구간·클립 맞춤**: 선택 클립 목록을 `{ startSec, endSec }`로 매핑해 `{ type: 'fitClips', clips, paddingPx }` 또는 `fitZoomStateClips(state, clips, { paddingPx })`를 호출한다. 선택 구간 맞춤은 `{ type: 'fitRange', range, paddingPx }` / `fitZoomStateRange(state, range, { paddingPx })`이며 `start`/`end` 키와 역순 입력도 정규화된다. 패딩이 뷰포트 폭을 모두 소모하면 `RangeError`다.
- **렌더러·스크롤**: 결과 `state.pxPerSec`·`state.scrollPx`를 그대로 적용하고 현재 보이는 시간 구간은 `getZoomVisibleRange(state)`(`startSec`·`endSec`·`spanSec`)로 표시한다. 재생헤드 화면 위치를 유지하는 줌 보정은 `computePlayheadAnchoredZoom`이 담당하며 `clamped`로 경계 보정 여부를 알려준다. 프레임 기반 본체 어댑터는 호스트에서 `sec = frame / fps`로 변환해 전달한다.
- **방어·저장/복원·AI**: `projectDurationSec`/`viewportWidthPx`/`pxPerSec`는 0 이하·NaN·비숫자를 거부하고, 널 클립 항목·0 이하 길이·음수 시작도 거부한다. 저장은 `serializeZoomState(state)`, 복원은 `deserializeZoomState(jsonOrObject)`(손상 입력은 `null`, schema `version: 1`). AI/API는 `executeZoomCommand(state, command)`·`runZoomRecipe(state, stepsOr{steps})`로 UI와 같은 순수 전이를 호출하며, 차단 시 `blocked.code`(`ZOOM_BLOCK_REASONS`)와 원본 `state` 참조를 유지한다. 명령 타입은 `setPreset`·`zoomIn`·`zoomOut`·`zoomTo`·`fitAll`·`fitRange`·`fitClips`다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(시간=초, 크기=px 순수 JS, 맥 전용 부분 없음). 프레임 변환·아이콘 매핑·경로·단축키는 호스트 어댑터 경계에 둔다.

---

# 몬타컷 통합 배치 BF — 본체 연결 지점

기준: 배치 BE(`cb/integrate-20261219-be`, HEAD `b63fc75`) 이후 완료된 신규 모듈 1개(오디오 싱크 오프셋 미세조정)를 추가했다.
- `src/modules/` 224개 엔트리, `src/index.mjs` 224개 네임스페이스 export(중복 0), `tests/` 225개 엔트리, `docs/modules/` 224개.
- 본체 연결 지점은 아래 배치 BF 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BE·BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BF 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `audioSyncOffsetNudge` | `src/modules/audio-sync-offset-nudge.mjs` | `docs/modules/audio-sync-offset-nudge.md` |

### 오디오 싱크 오프셋 미세조정 (`audioSyncOffsetNudge`)

- **진입 지점**: 프로젝트 로드·선택 클립 진입 시 `createOffsetNudgeState({ offsetMs, fps, stepMs })`로 상태를 만든다. `offsetMs`는 ±2000ms로 클램프되고 `fps`는 24/25/30/60만 허용(없으면 `null`), `stepMs` 기본값은 10이다.
- **아이콘 -/+ UI**: 현재 오프셋 표시는 `getNudgeView(state)`의 `label`(예: `"+12 ms"`, `"-50 ms"`, `"0 ms"`)·`canIncrease`·`canDecrease`를 그대로 사용한다. `-`/`+` 버튼은 `nudgeOffset(state, stepMs, -1 | 1)`에 연결하고 단계 선택은 `setStep(state, 1 | 5 | 10 | 50)`, 0 초기화는 `resetOffset(state)`, 직접 설정은 `setOffset(state, ms)`에 연결한다.
- **프레임 변환**: `msToFrames(ms, fps)`·`framesToMs(frames, fps)`·`snapOffsetToFrame(ms, fps)`. 반올림은 0에서 먼 쪽(half away from zero)이며 `framesToMs`는 소수 3자리, `snapOffsetToFrame`은 ±2000ms 클램프다. 지원 fps 외 값은 `RangeError`, 문자열·null·NaN은 `TypeError`로 거부한다.
- **선택 클립 일괄 적용**: `applyBatchOffset(clips, offsetMs, { mode: "relative" | "absolute", minMs?, maxMs? })`를 사용한다. `relative`는 클립별 기존 `offsetMs`(없으면 0)에 상대 가산하고 `absolute`는 모든 클립을 `offsetMs`로 설정한다. 반환값 `{ mode, appliedMs, clips, outOfRange: [{ id, requestedMs, clampedMs }], changedCount }`의 `outOfRange`로 범위 초과 클립을 안내한다. 단계 증감 일괄은 `nudgeBatchOffset(clips, stepMs, direction)`(상대 모드 전용)이다.
- **저장/복원·AI**: 프로젝트 저장은 `serializeOffsetNudgeState(state)`, 복원은 `deserializeOffsetNudgeState(jsonOrObject)`(schema `version: 1`, 범위 초과 오프셋은 클램프, 손상 입력은 예외). AI/API는 상태용 `executeOffsetNudgeCommand`·`runOffsetNudgeRecipe`와 클립 일괄용 `executeBatchOffsetCommand`·`runBatchOffsetRecipe`를 UI와 같은 순수 전이로 호출한다. 명령 타입은 상태 `nudge`·`set`·`reset`·`setStep`·`setFps`, 배치 `apply`·`nudge`·`reset`이다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(ms 단위 순수 JS, 맥 전용 부분 없음). 경로·아이콘·단축키 매핑은 호스트 어댑터 경계에 둔다.

---

# 몬타컷 통합 배치 BE — 본체 연결 지점

기준: 배치 BD(`cb/integrate-20261219-bd`, HEAD `460883e`) 이후 완료된 신규 모듈 3개(미디어 풀 검색·필터·정렬, 멀티캠 앵글 전환, 클립 복제·붙여넣기 위치 규칙)를 추가했다.
- `src/modules/` 223개 엔트리, `src/index.mjs` 223개 네임스페이스 export(중복 0), `tests/` 224개 엔트리, `docs/modules/` 223개.
- 본체 연결 지점은 아래 배치 BE 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BD·BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BE 신규 모듈 (3개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `mediaPoolSearchFilterSort` | `src/modules/media-pool-search-filter-sort.mjs` | `docs/modules/media-pool-search-filter-sort.md` |
| `multicamAngleSwitch` | `src/modules/multicam-angle-switch.mjs` | `docs/modules/multicam-angle-switch.md` |
| `clipDuplicatePasteOffset` | `src/modules/clip-duplicate-paste-offset.mjs` | `docs/modules/clip-duplicate-paste-offset.md` |

### 미디어 풀 검색·필터·정렬 (`mediaPoolSearchFilterSort`)

- **진입 지점**: 미디어 풀 검색창은 `setMediaPoolQuery(state, text)` / `clearMediaPoolQuery(state)` 또는 `applyMediaPoolAction`의 `setQuery`·`clearQuery` 액션에 연결한다. 종류 아이콘 토글은 `toggleMediaPoolKind(state, kind)`, 사용 중/미사용 필터는 `setMediaPoolUsage(state, 'all' | 'used' | 'unused')`, 정렬 아이콘·메뉴는 `setMediaPoolSort(state, key, dir?)` / `toggleMediaPoolSortDirection(state)`에 연결한다.
- **목록 렌더**: `buildMediaPoolQueryView(items, state)` 결과의 `items`·`totalCount`·`visibleCount`·`isEmpty`·`filtersActive`를 그대로 그린다. 검색은 이름 부분 일치(대소문자 무시·앞뒤 공백 정리)이며 종류·사용 여부 필터와 AND 결합한다. `kinds: []`는 전체다.
- **정렬·방어**: 이름·가져온 순서·길이·파일 크기 오름/내림 정렬, 동률 시 원본 입력 순서 유지(안정 정렬), 원본 배열·항목 비변형. 비배열 items는 `[]`, 널/비객체 항목 제외, `NaN` 길이·크기는 `0`, 잘못된 상태 값은 기본값으로 정규화한다.
- **저장/복원·AI**: 프로젝트 저장은 `serializeMediaPoolState(state)`, 복원은 `deserializeMediaPoolState(raw)`(손상 입력은 기본 상태). AI/API는 `runMediaPoolRecipe(recipe)` 또는 `queryMediaPoolItems(items, state)`를 UI와 같은 필터·정렬 규칙으로 호출한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(순수 JS). 경로 표기·아이콘 매핑은 호스트 어댑터 경계에 둔다.

### 멀티캠 앵글 전환 (`multicamAngleSwitch`)

- **진입 지점**: 프로젝트 로드 시 `createMulticamAngleGroup(raw)`(사전 검증 `validateMulticamAngleGroup`)로 그룹을 만들고, 멀티캠 패널은 `createMulticamAngleState(group, { duration, playhead, playing })`로 초기 상태를 만든다. 앵글 추가/제거/활성 변경은 `addMulticamAngle`·`removeMulticamAngle`·`setMulticamAngleActive`·`setMulticamActiveAngle` 결과로 교체한다.
- **앵글 썸네일·숫자 키**: 썸네일 클릭 시 `switchMulticamAngle(state, angleId, { at, playing })`를 호출하고 `result.status === 'noop'`이면 같은 앵글 재선택으로 상태를 유지한다. `result.cut`은 `multicam-cut` 이벤트로 타임라인에 전달하고, `result.plan` 또는 `buildMulticamClipPlan(state)`의 구간(`start/end/angleId/sourceStart/sourceEnd/audioAngleId/audioSourceStart/audioSourceEnd`)으로 클립 분할·소스 인/아웃을 계산한다. 숫자 키 `1..9`→앵글 id 매핑은 호스트 단축키 어댑터가 담당한다.
- **오디오 분리·이력**: 기본은 `audioFollowsVideo: true`이며 독립 선택은 `switchMulticamAudioAngle` 또는 `setMulticamAudioFollow(state, false)` 후 전환한다. 실행 취소/다시하기는 `canUndoMulticamSwitch`·`undoMulticamSwitch`·`redoMulticamSwitch`를 사용하고 새 전환 시 redo 스택을 비운다.
- **저장/복원·AI**: `serializeMulticamAngleState(state)` ↔ `deserializeMulticamAngleState(jsonOrObject)`(schema `version: 1`, 손상 입력은 `null`), 그룹 단독은 `serializeMulticamAngleGroup`/`deserializeMulticamAngleGroup`. AI/API는 `executeMulticamAngleCommand(state, command)` / `runMulticamAngleRecipe(state, steps)`를 UI와 동일한 순수 전이로 호출한다. 그룹은 2..9 앵글, id 중복 불가, 활성 앵글 최소 1개이며 `offset`/`baseOffset`은 유한 수여야 한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(초 단위·순수 JS). 맥 전용 부분 없음. 숫자 키·단축키 매핑은 호스트 어댑터 경계에 둔다.

### 클립 복제·붙여넣기 위치 규칙 (`clipDuplicatePasteOffset`)

- **진입 지점**: 타임라인 스토어에서 복제 아이콘/단축키는 `duplicateClipOnTrack(timeline, selectedClipId, options)` 결과의 `timeline`을 커밋하고 `undo`를 되돌리기 스택에 push한다. 붙여넣기 아이콘/단축키는 `createClipClipboard(timeline, clipIds, options)`로 클립보드를 보관한 뒤 `pasteClipsAtPlayhead(timeline, clipboard, options)` 결과를 커밋한다.
- **위치 규칙**: 같은 트랙 복제는 원본 끝 뒤 빈 구간을 우선 배치하고 겹치면 다음 빈 구간으로 민다(`gap`, `keepGap`, `count` 지원). 다른 트랙 붙여넣기는 플레이헤드 기준 위치(`start = playhead + startOffset`)로 다중 클립 상대 간격을 보존하며 잠금·숨김 트랙을 방어한다.
- **실패 UI**: 실패 결과는 `{ ok:false, code, reasons, info:{ code, icon, tooltip } }`이므로 `result.info.icon`·`result.info.tooltip`만 짧은 툴팁으로 표시한다. 코드는 `OVERLAP`·`TRACK_LOCKED`·`TRACK_HIDDEN`·`OUT_OF_RANGE`·`TRACK_NOT_FOUND`·`EMPTY_CLIPBOARD`·`INVALID_INPUT`·`CLIP_NOT_FOUND`이며 `getPasteFailureInfo(code)`로 조회한다.
- **저장/복원·AI**: 클립보드는 `serializeClipPlacementClipboard` / `deserializeClipPlacementClipboard`(JSON 왕복). AI/API는 `executeClipPlacementCommand(timeline, command)` 또는 `runClipPlacementRecipe(timeline, stepsOrRecipe)`에 같은 명령 JSON을 전달하고 반환된 `timeline`/`undo`를 그대로 사용한다. 명령은 `clip.duplicate`·`clip.copy`·`clip.paste`다.
- **플랫폼 경계**: 순수 JS라 맥/윈도우 공통이다. 맥 단축키(⌘D/⌘V 등)와 시스템 클립보드 I/O는 호스트 UI 어댑터에 둔다.

---

# 몬타컷 통합 배치 BD — 본체 연결 지점

기준: 배치 BC(`cb/integrate-20261219-bc`, HEAD `6e1972b`) 이후 완료된 신규 모듈 1개(트랙 높이·접기/펼치기 상태 모델)를 추가했다.
- `src/modules/` 220개 엔트리, `src/index.mjs` 220개 네임스페이스 export(중복 0), `tests/` 221개 엔트리, `docs/modules/` 220개.
- 본체 연결 지점은 아래 배치 BD 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BC·BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BD 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `trackHeightCollapseModel` | `src/modules/track-height-collapse.mjs` | `docs/modules/track-height-collapse.md` |

### 트랙 높이·접기/펼치기 상태 모델 (`trackHeightCollapseModel`)

- **기존 모듈과의 관계**: `trackHeightCollapse`(`src/modules/track-height-collapse-ui.mjs`)는 이미 BC에 통합되어 있으므로 중복 통합하지 않았다. 이번 신규 모듈은 별도 네임스페이스 `trackHeightCollapseModel`로 노출하며 기존 `trackHeightCollapse`와 충돌하지 않는다.
- **진입 지점**: 타임라인 트랙 목록을 `{ id, kind, height }`로 매핑해 `createTrackLayoutState(tracks, { timeline })`로 상태를 만든다. 저장된 레이아웃이 있으면 `deserializeTrackHeightState` 결과를 우선 사용한다. `timeline`에는 클립(`startMs`/`durationMs`)·`playheadMs`·`selection`을 넣어 두면 높이/접기 전이와 무관하게 그대로 보존된다.
- **트랙 헤더 아이콘 토글**: `getTrackHeaderToggleModel(state, id)`의 `icon`/`ariaLabel`/`pressed`로 아이콘 버튼을 렌더하고 클릭 시 `toggleTrackLayoutCollapsed(state, id)`를 호출한다. 툴바 일괄 버튼은 `getTrackLayoutToolbarModel(state)`의 `collapseAll`/`expandAll`을 사용해 `collapseAllTrackLayouts`/`expandAllTrackLayouts`에 연결하고, 솔로 보기는 `soloExpandTrackLayout(state, id)`를 호출한다.
- **높이 조절**: 드래그 종료·높이 입력 시 `setTrackLayoutHeight(state, id, px)`를 호출한다. 펼침 높이는 `[minHeight, maxHeight]`로 클램프되고 접힌 높이는 `collapsedHeight`로 고정되며, 펼치면 `restoreHeight`(직전 높이)가 복원된다. `NaN·0·음수·Infinity·비숫자·없는 id`는 원본 상태를 유지한다.
- **저장/복원·AI**: 프로젝트 저장은 `serializeTrackHeightState(state)`, 복원은 `deserializeTrackHeightState(jsonOrObject)`(schema version 1). AI/API는 `executeTrackLayoutCommand(state, command)` / `runTrackLayoutRecipe(state, stepsOrRecipe)`를 UI와 동일한 순수 전이로 호출한다. 명령 타입은 `TRACK_LAYOUT_COMMAND_TYPES`(`setHeight`·`collapse`·`expand`·`toggleCollapse`·`setCollapsed`·`collapseAll`·`expandAll`·`soloExpand`)를 따른다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(px·플레인 JSON). 경로·단축키·아이콘 매핑은 호스트 어댑터 경계에 두며 macOS 기준으로만 개발·검증한다.

---

# 몬타컷 통합 배치 BC — 본체 연결 지점

기준: 배치 BB(`cb/integrate-20261219-bb`, HEAD `3f24d14`) 이후 완료된 신규 모듈 1개(타임라인 A-B 선택 구간 반복 재생)를 추가했다.
- `src/modules/` 219개 엔트리, `src/index.mjs` 219개 네임스페이스 export(중복 0), `tests/` 220개 엔트리, `docs/modules/` 219개.
- 본체 연결 지점은 아래 배치 BC 표와 `docs/modules/<문서>`의 원본 계약, 이어지는 배치 BB·BA·AZ·AW·AX·AY 표를 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BC 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `timelineAbLoopRange` | `src/modules/timeline-ab-loop-range.mjs` | `docs/modules/monta-timeline-ab-loop-range-ui-prep.md` |

### 타임라인 선택 구간 A-B 반복 재생 (`timelineAbLoopRange`)

- **진입 지점**: 타임라인 재생 단계에서 `createTimelineAbLoopState({ projectDurationMs, minRangeMs, pointOrderPolicy })`로 상태를 만들고, 반복 아이콘 토글은 `toggleAbLoopEnabled(state)` / `setAbLoopEnabled(state, bool)`을 호출한다. A/B 마커 버튼은 `setLoopPointA` / `setLoopPointB` / `clearLoopPointA` / `clearLoopPointB` / `clearAbLoopRange` / `setAbLoopRange(state, aMs, bMs)`에 연결한다. 아이콘은 `TIMELINE_AB_LOOP_ICONS`와 `getAbLoopUiModel(state)`의 `toggle`·`markers.a/b`·`snap`·`actions.icon` 키를 호스트 아이콘 세트에 매핑한다.
- **재생 틱**: 매 재생 틱마다 `state = applyAbLoopPlayhead(state, currentPlayheadMs)` 후 `state.playheadMs`를 플레이어에 반영한다. B를 초과하면 A로 복귀하고 `loopCount`가 1 증가하며, B에 정확히 도달하면 유지한다. 직접 이동은 `setAbLoopPlayhead(state, ms)`.
- **선택 구간 가져오기·스냅**: 선택 구간이 있으면 `captureAbLoopFromSelection(state, { startMs, endMs }, { clipEdges, snapToleranceMs })`를 호출한다. `snapToClipEdges`가 켜져 있고 `clipEdges`가 있으면 경계를 허용 오차 내 가장 가까운 클립 경계로 스냅한다. 스냅 토글은 `setAbLoopSnapEnabled(state, bool)`, 단독 계산은 `snapTimeToClipEdges(timeMs, clipEdges, toleranceMs)`.
- **정책·방어**: 역순 입력은 기본 `pointOrderPolicy: 'sort'`로 자동 정렬하고 `'reject'`는 `RangeError`로 거부한다. 최소 구간 길이 기본 100ms, NaN·Infinity·음수·비숫자·프로젝트 길이 초과·A==B는 `RangeError`이며 `enabled`는 A/B가 모두 있을 때만 유지된다. 구간/포인트 변경 시 `loopCount`를 0으로 초기화하고, 반복이 켜진 상태에서 플레이헤드가 새 구간 밖이면 A로 이동한다.
- **저장/복원·AI**: 프로젝트 저장은 `serializeAbLoopState(state)`, 복원은 `parseAbLoopState(jsonOrObject)`(schema version 1). AI/API는 `executeAbLoopCommand(state, command)` / `runAbLoopRecipe(state, stepsOrVersionedRecipe)`를 UI와 동일한 순수 전이로 호출한다. 명령 타입은 `setPointA`·`setPointB`·`clearPointA`·`clearPointB`·`clearRange`·`setRange`·`setEnabled`·`enableLoop`·`disableLoop`·`toggleLoop`·`setSnap`/`setSnapToClipEdges`·`captureSelection`·`setPlayhead`·`applyPlayhead`.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(ms·플레인 JSON). 경로·단축키·아이콘 매핑은 호스트 어댑터 경계에 두며 macOS 기준으로만 개발·검증한다.

---

# 몬타컷 통합 배치 BB — 본체 연결 지점

기준: 배치 BA(`cb/integrate-20261219-ba`, HEAD `da3b484`) 이후 실행 시점까지
신규 완료 모듈이 없어 **모듈 추가 없이** 누적 218개 모듈과 연결 지점을 그대로 유지한다.
- `src/modules/` 218개 엔트리, `src/index.mjs` 218개 네임스페이스 export(중복 0), `tests/` 219개 엔트리, `docs/modules/` 218개.
- 본체 연결 지점은 아래 배치 BA·AZ·AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 그대로 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

---

# 몬타컷 통합 배치 BA — 본체 연결 지점

기준: 배치 AZ(`cb/integrate-20261219-az`, HEAD `16b1638`)에 배치 BA 신규 1개 모듈(미리보기 전체화면·시어터 모드)을 추가했다.
- `src/modules/` 218개 엔트리, `src/index.mjs` 218개 네임스페이스 export(중복 0), `tests/` 219개 엔트리, `docs/modules/` 218개.
- 본체 연결 지점은 아래 배치 BA 표와 `docs/modules/<문서>`의 원본 계약을 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

## 배치 BA 신규 모듈 (1개)

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `previewFullscreenTheater` | `src/modules/preview-fullscreen-theater.mjs` | `docs/modules/monta-preview-fullscreen-theater-ui-prep.md` |

### 미리보기 전체화면·시어터 모드 (`previewFullscreenTheater`)

- **진입 지점**: 미리보기 상단 아이콘 토글에서 `getPreviewFullscreenToggleModel(state)`의 `theater`/`fullscreen` 토글을 렌더하고, 클릭 시 `togglePreviewFullscreenTheater(state)` / `togglePreviewFullscreen(state)`를 호출한다. 텍스트 버튼 없이 `icon`·`pressed`·`iconOnly:true`·`ariaLabel`만 사용한다.
- **모드 전이**: `normal`/`theater`/`fullscreen` 3단계. `enterPreviewFullscreen`·`exitPreviewFullscreen`·`setPreviewFullscreenMode(state, mode)`로 전환하며 전체화면 종료 시 `restoreMode`(직전 일반/시어터)로 복원한다. 중복 enter/exit는 입력 상태를 그대로 반환하는 no-op이고 모든 전이는 입력 불변·깊은 동결 상태를 반환한다.
- **Esc 처리**: `applyPreviewFullscreenKey(state, event, platform)` 또는 `handlePreviewFullscreenEscape(state)`. 전체화면에서만 직전 모드로 복원하고 일반/시어터에서는 no-op. 키 판정은 `isPreviewFullscreenEscapeEvent(event, platform)`.
- **재생·표시 유지**: 모드 전환은 `playback`(playing·playhead·speed)과 `display`(safeArea·subtitles·overlayInfo)을 그대로 복사한다. 플레이어는 전환 전후 `setPreviewFullscreenPlaying` / `seekPreviewFullscreenPlayhead` / `setPreviewFullscreenSpeed`만 호출하고, 전환 시 별도 pause/seek를 호출하지 않는다.
- **컨트롤 자동 숨김(전체화면 전용)**: `getPreviewFullscreenAutoHideDelayMs(state)`가 숫자면 본체가 `setTimeout`을 걸고 만료 시 `tickPreviewFullscreenControls(state, elapsedMs)`를 호출한다. 마우스 움직임마다 `notePreviewFullscreenPointerActivity(state)`로 재표시·타이머를 리셋한다. `null`이면 타이머를 걸지 않는다. 실제 DOM 타이머는 본체 소유다.
- **레터박스**: `computePreviewFullscreenLetterbox(projectResolution, screenResolution)`가 `width·height·x·y·scale·fit·bars`를 반환한다. `fit`은 `exact | letterbox | pillarbox`. NaN·0·음수·비유한·누락 입력은 `valid:false`, `issues`와 함께 기본 1920x1080 기반 유한 폴백 렉트를 반환한다. 엄격 검증은 `assertPreviewFullscreenResolution`. 모드·컨트롤 판정·레터박스 통합은 `getPreviewFullscreenStageLayout(state, { project, screen })`.
- **저장/복원·AI**: `serializePreviewFullscreenState` ↔ `deserializePreviewFullscreenState`(손상 JSON 폴백). AI/API는 `applyPreviewFullscreenAction` / `applyPreviewFullscreenActions`에 JSON 액션 배열을 전달하며 액션 타입은 `PREVIEW_FULLSCREEN_ACTION_TYPES`를 따른다.
- **플랫폼 경계**: `PREVIEW_FULLSCREEN_PLATFORM_BASELINE = 'macos'`, `PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY`, `PREVIEW_FULLSCREEN_MAC_ONLY_FEATURES`에 Esc 종료 키·네이티브 전체화면 API·자동 숨김 타이머·시어터 패널 레이아웃 폭·인코더 소유권을 목록화했다. `getPreviewFullscreenPlatformProfile(platform)`으로 `macos`/`generic` 프로필을 조회한다. Windows/Linux 빌드·테스트는 수행하지 않는다.

---

# 몬타컷 통합 배치 AZ — 본체 연결 지점

기준: 배치 AY(`cb/integrate-20261219-ay`, HEAD `6b9a876`) 이후 실행 시점까지
신규 완료 모듈이 없어 **모듈 추가 없이** 누적 217개 모듈과 연결 지점을 그대로 유지한다.
- `src/modules/` 217개 엔트리, `src/index.mjs` 217개 네임스페이스 export(중복 0), `tests/` 218개 엔트리, `docs/modules/` 217개.
- 본체 연결 지점은 아래 배치 AW·AX·AY 표와 `docs/modules/<문서>`의 원본 계약을 그대로 따른다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 플랫폼 차이는 호스트 어댑터 경계에 둔다(맥 기준 개발, Windows·Linux 빌드·테스트 미수행).

---

# 몬타컷 통합 배치 AW — 본체 연결 지점

기준: 배치 AV(`cb/integrate-20261219-av`, HEAD `7e1bfda`)에 배치 AW 신규 3개 모듈을 추가했다.
각 모듈의 상세 계약·전체 연결 지점은 `docs/modules/`에 보존한 원본 `INTEGRATION.md`를 따른다.

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 보존 문서 |
| --- | --- | --- |
| `soundAlignAbPreview` | `src/modules/monta-sound-align-ab-preview-ui-prep.mjs` | `docs/modules/monta-sound-align-ab-preview-ui-prep.md` |
| `recentProjectRecoveryBanner` | `src/modules/recent-project-recovery-banner/` (배럴 `index.mjs`) | `docs/modules/monta-recent-project-recovery-banner-ui-prep.md` |
| `clipRename` | `src/modules/clip-rename.mjs` | `docs/modules/clip-rename.md` |

## 1. 사운드 정렬 전후 미리듣기 비교 (`soundAlignAbPreview`)

- **진입 지점**: 사운드 위치 정렬 단계에서 일괄 정렬 계산 직후 클립별
  `{ clipId, trackId, originalStartMs, alignedStartMs, durationMs }`를 모아
  `createAbPreviewState({ clips, activeSide: 'before', playheadMs })`로 상태를 만든다.
- **미리듣기 토글**: 뷰어·타임라인 토글 버튼은 `toggleActiveSide(state)` 또는
  `executeAbCommand(state, { type: 'toggleSide' })`를 호출한다. `getClipComparisons(state)`의
  `effectiveStartMs`로 고스트 타임라인을 그리고 재생기는 `state.playheadMs`를 그대로 쓴다
  (실제 오디오 시크/재생 엔진 호출은 호스트 어댑터 책임).
- **수락/거절 UI**: 클립 행에서 `acceptClip` / `rejectClip`, 일괄 `acceptAllClips` /
  `rejectAllClips` / `resetDecisions`. 거절 시 `after` 쪽 `effectiveStartMs`가 원래 위치로 복원된다.
- **확정 반영**: 확정 버튼은 `getAlignResult(state).clips[].startMs`를 타임라인 클립 시작 위치로 커밋한다.
- **저장/복원·AI**: `serializeAbPreviewState` ↔ `parseAbPreviewState`, API는
  `executeAbCommand` / `runAbRecipe`를 UI와 동일하게 호출한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(ms·플레인 JSON). 아이콘 매핑·오디오 시크·표시 포맷은 호스트 어댑터.

## 2. 최근 프로젝트 열기·자동복구 배너 (`recentProjectRecoveryBanner`)

- **최근 목록 저장소(main 프로세스)**: 프로젝트 열기/저장 시 `buildRecentProjectList` 또는
  `recordRecentProject`로 목록을 만들고, 파일 존재 확인(`exists`)은 macOS 파일 시스템 검사 결과를 넘긴다.
  없는 파일은 지우지 않고 `missing: true`로 남긴다(최대 10개, `platform: 'darwin'`).
- **시작 화면·드롭다운(`EditorShell.svelte`)**: `createRecoveryUiState(...)` →
  `buildRecoveryUiViewModel(state, { timeZone })` 결과를 렌더링한다. 열기 단축키 표기는
  `view.recents.openShortcut`(맥 `⌘O`), 항목 클릭 시 `reduceRecoveryUi(state, { type: 'record-open', project })`.
- **자동복구 배너**: 앱 시작 시 자동저장 스냅샷이 있으면 `{ type: 'set-recovery', recovery, original, timeZone }`을
  리듀서에 넣는다. 복구 지점이 원본보다 엄격히 최신이거나 원본이 없을 때만 배너가 표시되며,
  `view.banner`의 `recover` / `open-original` / `discard` 3개 선택지와 닫기 버튼을 렌더링한다.
- **선택·닫기 효과**: `{ type: 'choose-recovery', choice }`가 반환한 `effects`의
  `open-recovered-project` / `open-original-project` / `discard-recovery-snapshot`을 실제 열기·정리 계층에 넘긴다.
  닫은 복구 키는 `dismissedRecoveryKeys`에 남아 재시작 후에도 재표시되지 않는다.
- **저장/복원·AI**: `serializeRecoveryUiState` ↔ `deserializeRecoveryUiState`, AI/API는
  `evaluateRecoveryDecision` 또는 `runRecoveryRecipe`만 호출해 UI와 같은 판정을 공유한다.
- **플랫폼 경계**: `platform.mjs`의 `PLATFORM_RULES.darwin`·`MAC_ONLY_FEATURES`에 경로 NFC·대소문자 무시 키·
  시각 표기·`⌘O`·Finder 보기를 모은다. 현재 지원은 `darwin`뿐이며 다른 플랫폼은 교체 가능한 어댑터 경계로만 둔다.

## 3. 픽돌이 클립 이름 일괄 변경 (`clipRename`)

- **진입 지점**: 타임라인에서 클립을 선택한 뒤 일괄 변경 대화상자에서
  `planClipRenames(clips, options)`로 미리보기(`{ id, from, to, changed }[]`)를 보여준다.
- **확정 반영**: 확정 시 `applyClipRenames(clips, plan)` 결과를 한 번의 편집 연산으로 반영해
  실행취소 단위를 하나로 유지한다. 계획과 타임라인이 어긋나면 `TypeError`이므로 계획을 다시 만든다.
- **옵션**: `pattern`(`{name}`/`{original}`, `{index}`, `{index:N}`, `{track}`), `prefix`/`suffix`,
  `find`/`replace`, `startIndex`/`step`, `orderBy: 'start'`, `selectedIds`, `dedupe`.
  요약은 `summarizePlan(plan)`.
- **플랫폼 경계**: 순수 함수, 플랫폼 의존 없음(한글 등 유니코드 유지, 파일시스템 안전 이름 정리만 수행).

## 배치 AX 신규 모듈 본체 연결 지점 (105개)

- 기준: 배치 AW(`cb/integrate-20261219-aw`)에 A~AW 미통합 완료 모듈 105개를 추가했다.
- 각 모듈의 전체 계약·세부 연결 지점은 `docs/modules/<문서>`에 원본 `INTEGRATION.md`를 바이트 동일하게 보존했다.
- 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다. 경로·인코더·단축키는 호스트 어댑터 경계에 둔다. 맥 기준 개발 원칙에 따라 Windows/Linux 빌드·테스트는 수행하지 않는다.

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 (`src/modules/`) | 보존 문서 (`docs/modules/`) | 본체 연결 지점 요약 |
| --- | --- | --- | --- |
| `adjustmentLayer` | `adjustment-layer-ui.mjs` | `adjustment-layer-ui.md` | 타임라인 상태에 `adjustmentLayerState`(직렬화 가능)를 보관하고, 모든 변경은 반환된 `state`로 교체. |
| `aiCandidateReview` | `ai-candidate-review-ui.mjs` | `ai-candidate-review-ui.md` | **UI 렌더링**: `getSessionView(session)`의 `candidates[]`(`decision`, `conflicts`, `lockedForReplace`)와 `confirmed`를 그대로 바인딩. 뷰는 스냅샷이며 상태를 변경하지 않음. |
| `aiCursor` | `ai-cursor-plan.mjs` | `ai-cursor-plan.md` | 캔버스 크기는 미리보기/플레이어 뷰포트 크기를 그대로 전달합니다(좌표계 일치 필수). |
| `aiLiveView` | `ai-live-view-plan.mjs` | `ai-live-view-plan.md` | 클립 목록: 타임라인 클립의 `id`, `startSec`, `durationSec`, `sourceInSec`, `sourceOutSec`, `speed` |
| `anchorPoint` | `anchor-point-ui.mjs` | `anchor-point-ui.md` | 클립 속성 패널: 프리셋 9버튼 + 좌표 입력 → `normalizeAnchor` → `applyAnchorChange`. |
| `audioChannelMapping` | `audio-channel-mapping-ui.mjs` | `audio-channel-mapping-ui.md` | **클립/시퀀스 모델**: 클립(또는 시퀀스) 오디오 메타에 `mapping` 필드로 직렬화 상태 저장. |
| `audioCompressorRatio` | `audio-compressor-ratio-ui.mjs` | `audio-compressor-ratio-ui.md` | INTEGRATION — audio-compressor-ratio-ui |
| `audioDeesser` | `audio-deesser-ui.mjs` | `audio-deesser-ui.md` | DOM·오디오 노드에 의존하지 않는 ESM 순수 모듈. 본체에서는 UI 상태와 오디오 처리 루프 사이의 어댑터로만 연결한다. |
| `audioEqDynamics` | `audio-eq-dynamics-ui.mjs` | `audio-eq-dynamics-ui.md` | **저장/복원**: 클립·트랙 설정을 `serializeState`/`deserializeState`로 저장. 스키마 버전(`SCHEMA_VERSION`) 불일치는 `RangeError`. |
| `audioMixerPanel` | `audio-mixer-panel.mjs` | `audio-mixer-panel.md` | **믹서 상태 소스**: 트랙 배열을 `createMixerState({ tracks, masterVolumeDb })`로 정규화하거나 동일 shape(`id, name, volumeDb, pan, muted, solo`) 유지. 트랙 추가/삭제는 호스트 스토어가 담당. |
| `audioNoiseGate` | `audio-noise-gate-ui.mjs` | `audio-noise-gate-ui.md` | 오디오 노이즈 게이트 UI 모듈 통합 노트 |
| `autoReframe` | `auto-reframe-ui.mjs` | `auto-reframe-ui.md` | DOM/프레임워크 의존 없음. UI는 `createRecipe`/`serializeRecipe`로 레시피를 저장하고, 렌더·미리보기 루프는 `planAutoReframe` 결과의 `frames[i].window`(픽셀 x/y/width/height)를 그대로 사용한다. |
| `beatSync` | `beat-sync.mjs` | `beat-sync.md` | 본체에서는 아래 두 지점에만 연결하면 된다. |
| `blendOpacity2` | `blend-opacity-ui.mjs` | `blend-opacity-ui.md` | **속성 패널**: `describeCapabilities()`로 모드/그룹/기본값/명령 목록을 받아 셀렉트·슬라이더를 렌더링한다. |
| `blurStrength` | `blur-strength-ui.mjs` | `blur-strength-ui.md` | **UI control -> state**: `normalizeSettings({ radius, kind, angle })` or `applyPreset(name, overrides)`. Use `validateSettings(raw)` to surface field errors before sav... |
| `chromaKey` | `chroma-key-plan.mjs` | `chroma-key-plan.md` | 테스트는 `./chroma-key-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지. |
| `clipAlignDistribute` | `clip-align-distribute-ui.mjs` | `clip-align-distribute-ui.md` | 타임라인 다중 선택 상태(`selectedIds`, `clips`, `playhead`)를 그대로 넘겨 `runRecipe` 또는 `compute*` 호출. |
| `clipDuplicateArray` | `clip-duplicate-array-ui.mjs` | `clip-duplicate-array-ui.md` | UI 복제 다이얼로그/단축키: 옵션을 `validateDuplicateOptions`로 검증해 필드별 에러 표시. |
| `clipGainEnvelope` | `clip-gain-envelope-ui.mjs` | `clip-gain-envelope-ui.md` | 클립 상태에는 `gainEnvelope` 같은 별도 키로 보관한다. 기존 오디오 페이드 곡선 핸들·믹서 |
| `clipLinkGroup` | `clip-link-group-ui.mjs` | `clip-link-group-ui.md` | **상태 보관**: `createLinkState()`, `createGroupState()`로 초기 상태를 만들고 각 명령의 반환 상태로 교체합니다. |
| `clipMetadataTag` | `clip-metadata-tag-ui.mjs` | `clip-metadata-tag-ui.md` | **클립 로드/저장**: `normalizeClips(clips)`로 읽기 정규화, `serializeClips`/`deserializeClips`로 저장·복원(스키마 `version: 1`). |
| `clipPosterFrame` | `clip-poster-frame-ui.mjs` | `clip-poster-frame-ui.md` | **클립 모델/스토어**: 클립별 `start`/`end`는 `{ id, start, end }` 형태로 전달. 상태는 프로젝트 타임라인 스토어(또는 클립 메타데이터)에 저장하고, 실행취소 스택에는 각 연산이 반환한 `inverse` 토큰을 푸시한다. |
| `clipSelection` | `clip-selection.mjs` | `clip-selection.md` | **상태 보관**: 타임라인 컴포넌트가 `createSelectionState()`로 초기 state를 만들고, 각 명령의 `result.state`로 교체합니다. |
| `clipSlipSlideTrim` | `monta-clip-slip-slide-trim-ui-prep.mjs` | `monta-clip-slip-slide-trim-ui-prep.md` | Surface `reason` directly in the reject toast; `clamped` can drive a boundary-hint UI state. |
| `clipSlipSlide` | `slip-slide-ui.mjs` | `slip-slide-ui.md` | 편집 UI 핸들 드래그: `slip(state, clipIndex, delta)` / `slide(state, clipIndex, delta)`. |
| `clipSplitMerge` | `clip-split-merge-ui.mjs` | `clip-split-merge-ui.md` | 잠금 기본 정책은 `'reject'`. `lockedPolicy: 'skip'`은 대상이 잠겼으면 `{ skipped: true, reason, state(원본 복사), inverse: null }`을 반환하므로 `inverse`가 없는 결과는 되돌리기 스택에 넣지 않는다. |
| `clipTrimRipple` | `clip-trim-ripple.mjs` | `clip-trim-ripple.md` | **드래그 이동(pointermove)**: `updateTrim(session, { delta })` — `delta`는 드래그 시작점 기준 누적 초. 원본 스냅샷에서 매번 재계산하므로 드리프트 없음. 반환된 `session.timeline`으로 미리보기 렌더. |
| `clipReplace` | `clip-replace.mjs` | `clip-replace.md` | **소스 교체 액션 핸들러** (클립 교체 UI/커맨드 진입점) |
| `colorGrade` | `color-grade-plan.mjs` | `color-grade-plan.md` | 테스트는 `./color-grade-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지. |
| `colorHslSelective` | `color-hsl-selective-ui.mjs` | `color-hsl-selective-ui.md` | **UI 패널 상태**: `createDefaultState()`를 초기 상태로 두고, 슬라이더 변경 시 `setSelectiveColorBand(state, band, patch)` 결과로 교체한다(불변 갱신). |
| `colorPanel` | `color-panel-ui.mjs` | `color-panel-ui.md` | `color-panel-ui.mjs` → 본체 모듈 디렉터리(예: `scripts/color/` 또는 UI 상태 모듈 옆) |
| `colorPreset` | `color-preset-plan.mjs` | `color-preset-plan.md` | 테스트는 `./color-preset-plan.mjs` 상대 import 이므로 두 파일의 상대 위치를 유지. |
| `colorTemperatureTint` | `color-temperature-tint-ui.mjs` | `color-temperature-tint-ui.md` | color-temperature-tint-ui 통합 메모 |
| `commandPalette` | `command-palette-ui.mjs` | `command-palette-ui.md` | 순수 ES 모듈(`command-palette-ui.mjs`) — DOM/단축키/클립 연산 없음. 본체에서는 상태를 보관하고 렌더링·키맵·실행만 연결한다. |
| `cropSafeareaOverlay` | `crop-safearea-overlay-ui.mjs` | `crop-safearea-overlay-ui.md` | **오버레이 캔버스/레이어**: `SAFE_AREA_PRESETS[state.safeArea].occluded`를 가림 영역으로 그리고, 자막·텍스트 요소는 `findSafeAreaCollisions`로 겹침 경고 표시. |
| `cropTransform` | `crop-transform-ui.mjs` | `crop-transform-ui.md` | `planHandleDrag(state, { handle, pointer, modifiers }, { pointerSpace, preview })` |
| `denoise` | `denoise-ui.mjs` | `denoise-ui.md` | denoise-ui 통합 메모 |
| `detachAudio` | `detach-audio-ui.mjs` | `detach-audio-ui.md` | 클립 선택 상태 → `clipIds` (영상 클립만 분리 대상) |
| `effectStackPanel` | `effect-stack-panel-ui.mjs` | `effect-stack-panel-ui.md` | effect-stack-panel-ui 통합 가이드 |
| `exportQueue` | `export-queue-ui.mjs` | `export-queue-ui.md` | **큐 화면 렌더링**: `deriveQueueView(queue)` → `{ summary, overall, items }` |
| `frameExtract` | `frame-extract-ui.mjs` | `frame-extract-ui.md` | `frame-extract-ui.mjs`는 DOM·디코딩·파일 I/O가 없는 순수 모듈이다. 본체에서는 UI 입력을 요청 객체로 만들고, 계획을 화면에 표시한 뒤, 실제 디코딩/저장 결과를 상태 전이로 반영한다. |
| `freezeReverse` | `freeze-reverse-ui.mjs` | `freeze-reverse-ui.md` | `freeze-reverse-ui.mjs`는 DOM·디코딩·I/O가 없는 순수 ES 모듈이다. 모든 좌표는 **클립 기준 0-based 정수 프레임**, 구간은 반열림 `[start, end)`이다. 본체 수정은 하지 않았고 연결 지점만 정리한다. |
| `gifExport` | `gif-export.mjs` | `gif-export.md` | 의존성 없음(`gif-export.mjs`는 순수 함수만 export). |
| `inspectorProperty` | `inspector-property-ui.mjs` | `inspector-property-ui.md` | 인스펙터 UI와 AI 명령 핸들러가 같은 API를 그대로 호출할 수 있습니다. 입력 객체는 변경하지 않습니다. |
| `jlCut` | `jl-cut-ui.mjs` | `jl-cut-ui.md` | 컷 경계 드래그/키보드/레시피 → `applyCut`/`nudgeCut`/`invertCut`/`releaseCut` 호출, 결과 `state`를 스토어에 반영하고 `inverse`를 undo 스택에 push. |
| `keyframeCopyPaste` | `keyframe-copy-paste-ui.mjs` | `keyframe-copy-paste-ui.md` | 타임라인/키프레임 패널의 복사 액션에서 선택 키프레임 배열과 속성 필터를 `createClipboard(keyframes, { properties, sourceClipId })`로 전달. |
| `keyframeEdit` | `keyframe-edit-ui.mjs` | `keyframe-edit-ui.md` | 그래프 에디터 UI와 AI 명령 핸들러가 같은 API를 그대로 호출할 수 있습니다. |
| `lensCorrection` | `lens-correction-ui.mjs` | `lens-correction-ui.md` | 클립 설정: `createInitialSettings()`로 초기화, 프로파일은 `applyProfile(current, name)`, 세부 조정은 `patchSettings(current, patch)` 결과의 `settings`를 클립 스토어에 저장. |
| `loudnessNormalize` | `loudness-normalize-ui.mjs` | `loudness-normalize-ui.md` | loudness-normalize-ui 통합 메모 |
| `magneticSnap` | `magnetic-snap.mjs` | `magnetic-snap.md` | `candidates`: 플레이헤드, 각 클립의 `clip-start`/`clip-end`, 마커를 `{ kind, time, id? }` 배열로 전달. 매 이동마다 최신 목록을 넘긴다. |
| `maskEdit` | `mask-edit-ui.mjs` | `mask-edit-ui.md` | 마스크 편집 UI 모듈 통합 메모 |
| `mediaBinSortFilter` | `media-bin-sort-filter-ui.mjs` | `media-bin-sort-filter-ui.md` | media-bin-sort-filter-ui 통합 노트 |
| `mediaImportQueue` | `media-import-queue-ui.mjs` | `media-import-queue-ui.md` | **가져오기 화면 상태 저장소** |
| `mediaRelink` | `media-relink-ui.mjs` | `media-relink-ui.md` | 차단 처리: `project: { locked, readOnly }`를 넘기면 `locked` → `LOCKED_PROJECT`, `readOnly` → `READ_ONLY`로 모든 변경 액션이 비활성화되고 배치 결과는 항목별 `failed`로 반환된다. |
| `motionTracking` | `motion-tracking-ui.mjs` | `motion-tracking-ui.md` | **상태 보관**: 편집 세션의 프로젝트 상태에 `tracking` 슬롯으로 `createState()` 결과를 저장. 모든 변경 함수는 `{ state, inverse }`를 반환하므로 반환된 `state`로 교체. |
| `multicamSwitch` | `multicam-switch-ui.mjs` | `multicam-switch-ui.md` | **그룹 생성/복원**: 프로젝트 로드 시 `createMulticamGroup(raw)` 호출. 사전 검증이 필요하면 `validateMulticamGroup(raw)`로 `{ valid, errors }` 확인. 각도 활성/음소거/오프셋 변경은 `setAngleState(group, id, pa... |
| `nestedCompound` | `nested-compound-ui.mjs` | `nested-compound-ui.md` | **초기 상태**: `createState(clips, { maxDepth, bounds })` — 클립은 프레임 정수로 전달. |
| `outputFormat` | `output-format-settings.mjs` | `output-format-settings.md` | 화면 진입 시 `createOutputFormatStore(savedSettingsOrSerializedString)` 생성. |
| `pasteAttributes` | `paste-attributes-ui.mjs` | `paste-attributes-ui.md` | **복사 액션(인스펙터/클립 컨텍스트 메뉴)**: 현재 클립을 `createBundleFromClip(clip)`으로 묶음화하고, 사용자가 체크한 범주는 `setCategoryIncluded`로 반영합니다. |
| `playheadPreviewControl` | `playhead-preview-control.mjs` | `playhead-preview-control.md` | **컨트롤러 생성**: 타임라인 duration/fps가 확정되는 시점에 `createPlayheadPreviewControl({ duration, fps, loop, position, speed, state })`. |
| `previewPlaybackQuality` | `playback-quality-ui.mjs` | `playback-quality-ui.md` | DOM/프레임워크 의존 없는 순수 상태 모듈. 본체에서는 상태를 보관하고 결과만 렌더링/디코더에 전달한다. |
| `privacyBlurTrack` | `privacy-blur-track-ui.mjs` | `privacy-blur-track-ui.md` | **타임라인 프레임 렌더러** |
| `projectMediaConsolidate` | `project-media-consolidate-ui.mjs` | `project-media-consolidate-ui.md` | project-media-consolidate-ui 통합 노트 |
| `projectSnapshot` | `project-snapshot-ui.mjs` | `project-snapshot-ui.md` | 스냅샷 목록 렌더: `sortSnapshots` / `groupSnapshotsByDate` 결과를 그대로 그림. |
| `rangeLiftExtract` | `range-lift-extract-ui.mjs` | `range-lift-extract-ui.md` | 타임라인 상태를 `{ tracks: [{ id, locked?, clips: [{ id, start, end, linkId? }] }] }` 형태로 전달한다. 클립은 반열린 구간 `[start, end)`(정수 프레임)이며, 기존 클립 메타 필드는 그대로 보존된다. |
| `renderCacheRange` | `render-cache-range-ui.mjs` | `render-cache-range-ui.md` | INTEGRATION — render-cache-range-ui |
| `safeAreaGuide` | `safe-area-guide-ui.mjs` | `safe-area-guide-ui.md` | **프리뷰 렌더러**: `computeOverlayGeometry({ canvas, preview, state })` 결과의 `overlays[kind]`를 SVG/Canvas 오버레이 레이어에 그림. |
| `safeMarginGuides` | `monta-safe-margin-guides-ui.mjs` | `monta-safe-margin-guides-ui.md` | Integration (monta-safe-margin-guides-ui) |
| `sceneDetectSplit` | `scene-detect-split-ui.mjs` | `scene-detect-split-ui.md` | scene-detect-split-ui 통합 메모 |
| `scopeHistogram` | `scope-histogram-ui.mjs` | `scope-histogram-ui.md` | 미리보기 옆 스코프 패널의 **표시 설정/통계 계산 전용** 순수 모듈. 색보정 패널의 조정 값은 다루지 않는다. |
| `shortcutKeymap` | `shortcut-keymap-ui.mjs` | `shortcut-keymap-ui.md` | **단축키 설정 화면**: `createKeymapState(commands)`로 초기 상태 생성 → `searchBindings`로 목록 렌더 → `captureCombo`로 캡처 검증 → 충돌 시 `getConflict`/`findConflicts`로 안내 후 `bindKey(state, id,... |
| `silenceTrim` | `silence-trim-ui.mjs` | `silence-trim-ui.md` | 오디오 무음 감지 결과 `[{ start, end, level? }]`를 그대로 전달한다. 단위는 호출자 정의(초 또는 프레임), 모든 구간은 반열린 `[start, end)`, 값은 유한한 수·0 이상이어야 한다. |
| `speedRamp` | `speed-ramp-ui.mjs` | `speed-ramp-ui.md` | **타임라인/렌더러**: `buildLayout` 또는 `getTimelineDuration`/`getTimelineFrameCount`로 출력 길이 산출, |
| `splitPipLayout` | `split-pip-layout-ui.mjs` | `split-pip-layout-ui.md` | **편집 상태 스토어**: 프로젝트/타임라인 상태에 `layout` 필드를 추가하고 `createLayout`으로 초기화. 변경은 `applyOp(state, op)`로만 수행하고 반환된 `{ state, inverse }`를 히스토리에 push, 되돌리기는 `applyOp(current, inve... |
| `stabilizer` | `monta-stabilizer-ui-prep.mjs` | `monta-stabilizer-ui-prep.md` | 클립 설정 상태: `DEFAULT_SETTINGS`로 초기화, 프리셋은 `applyPreset`, 세부 조정은 `patchSettings` 결과의 `settings`를 저장. |
| `stabilizer2` | `monta-stabilizer-ui-prep2.mjs` | `monta-stabilizer-ui-prep2.md` | DOM/프레임워크 의존 없는 순수 모듈. 본체는 상태 객체를 만들어 UI·워커·AI 레시피가 같은 API를 호출하고, 렌더러는 `computeApplication` 결과만 소비한다. |
| `sticker` | `sticker-plan.mjs` | `sticker-plan.md` | 본체 `scripts/sticker/`로 복사해 쓰는 것을 전제로 한다. 외부 패키지·이미지 다운로드 없음. |
| `styleLook` | `style-look-plan.mjs` | `style-look-plan.md` | 테스트가 `./style-look-plan.mjs` 를 상대 import 하므로 두 파일의 상대 위치를 유지한다. |
| `subtitleEdit` | `subtitle-edit-ui.mjs` | `subtitle-edit-ui.md` | 상태 생성: `createState({ cues?, playheadMs?, filter? })` |
| `subtitleLinebreak` | `subtitle-linebreak-ui.mjs` | `subtitle-linebreak-ui.md` | 자막 편집기 텍스트 필드: 저장 전 `wrapSubtitle(text, { maxCharsPerLine, maxLines, durationSec })` 호출해 `lines`를 줄바꿈 미리보기/적용 값으로 사용. 적용 시 `state.text`를 편집 값에 반영. |
| `subtitleSpeakerLabel` | `monta-subtitle-speaker-label-ui.mjs` | `monta-subtitle-speaker-label-ui.md` | **Speaker registry state**: keep the frozen state (`{ version, labelsVisible, palette, speakers }`) alongside subtitle cue state; cue `speaker` maps to a speaker `id`. |
| `subtitleStylePreset` | `subtitle-style-preset-ui.mjs` | `subtitle-style-preset-ui.md` | 자막 스타일 UI: `state.presets`를 목록/편집 폼에 바인딩, 저장 시 `createPreset`/`renamePreset`/`clonePreset` 결과로 교체. |
| `subtitleTimingShift` | `subtitle-timing-shift-ui.mjs` | `subtitle-timing-shift-ui.md` | 순수 모듈: `subtitle-timing-shift-ui.mjs` (DOM·Node I/O·전역 상태 없음). UI 패널, 편집 스토어, AI API/레시피 핸들러 어디서든 import 가능. |
| `templateLibrary` | `template-library-ui.mjs` | `template-library-ui.md` | **패널 UI**: `createLibrary(catalog)`로 상태 생성 → `updateQuery`/`queryCatalog`로 목록 렌더링 → `selectTemplate`/`previewTemplate`/`cancelPreview`/`toggleFavorite`/`markUsed`로 상호작... |
| `textCounterRoll` | `monta-text-counter-roll-ui.mjs` | `monta-text-counter-roll-ui.md` | **에디터 프리뷰 / 렌더러**: 재생 시간으로 진행률 `p = clamp((t - startMs) / durationMs, 0, 1)`을 만든 뒤 `counterText(config, p)` 결과를 텍스트 레이어에 표시. |
| `textEdit` | `text-edit-session.mjs` | `text-edit-session.md` | **편집 시작** — 클립 더블클릭/편집 버튼에서 `createTextEditSession({ text })` |
| `textGradientFill` | `text-gradient-fill-ui.mjs` | `text-gradient-fill-ui.md` | DOM/런타임 의존 없는 순수 ES 모듈(`text-gradient-fill-ui.mjs`). 본체에서는 아래 지점만 연결한다. |
| `textKerningLeading` | `text-kerning-leading-ui.mjs` | `text-kerning-leading-ui.md` | 순수 ESM 모듈(`text-kerning-leading-ui.mjs`)로 DOM/프레임워크 의존이 없다. 브라우저 UI, 워커, Node 테스트, AI 레시피 실행기에서 동일하게 import한다. |
| `textShadowOutline` | `text-shadow-outline-ui.mjs` | `text-shadow-outline-ui.md` | **스타일 패널(텍스트/자막 인스펙터)**: 슬라이더·색상 입력을 `style`에 바인딩하고, 변경 시 `normalizeStyle`로 보정한 값만 상태에 반영. 그림자 프리셋 버튼은 `listShadowPresets()`로 렌더, 클릭 시 `applyShadowPreset`. |
| `textTypingAnim` | `text-typing-anim-ui.mjs` | `text-typing-anim-ui.md` | 애니메이션 시작 시 `buildTimeline(cfg)`으로 타임라인 생성(또는 저장된 JSON을 `deserializeTimeline`). |
| `timelineLoopPlayback` | `loop-playback-ui.mjs` | `loop-playback-ui.md` | 재생 틱마다: `const d = loop.onPlayhead(currentFrame)` → `d.action === 'loop'`이면 플레이어를 `d.nextFrame`으로 시크, `'stop'`이면 정지, `'continue'`면 계속. |
| `timelineMinimap` | `timeline-minimap-ui.mjs` | `timeline-minimap-ui.md` | **맵 생성**: 타임라인 전체 길이 `duration`, 미니맵 렌더 폭 `width`, 최소 뷰포트 폭 `minViewportMs`로 `createMinimapMap()`을 만든다. 타임라인 길이/리사이즈 시 재생성한다. |
| `timelineRulerGrid` | `timeline-ruler-grid-ui.mjs` | `timeline-ruler-grid-ui.md` | DOM 의존 없는 순수 모듈. 본체 타임라인의 **눈금자·격자 간격 계산에만** 사용하고, 자석 스냅·줌/스크롤 상태는 본체가 소유한다. |
| `timelineThumbWave` | `timeline-thumb-wave-layout.mjs` | `timeline-thumb-wave-layout.md` | **클립 렌더러 (타임라인 트랙/클립 컴포넌트)** |
| `timelineZoomScroll` | `timeline-zoom-scroll.mjs` | `timeline-zoom-scroll.md` | **줌 UI**: 휠·핀치·키보드 이벤트를 그대로 `controller.handleInput(eventLike)`에 넘기거나, `normalizeZoomInput()`으로 정규화한 뒤 `zoomAt`/`zoomAtPlayhead`/`zoomBy`를 호출. 앵커 고정 스크롤 보정은 모듈이 수행한다. |
| `trackHeaderControl` | `track-header-control.mjs` | `track-header-control.md` | **트랙 상태 소스**: 타임라인 스토어의 트랙 배열을 `createState(tracks)`로 감싸거나 동일 shape(`id, kind, locked, muted, hidden, solo, height, collapsed, expandedHeight`)을 유지. |
| `trackHeader` | `track-header-ui.mjs` | `track-header-ui.md` | UI(트랙 헤더 컴포넌트)는 `state.tracks`를 렌더하고, 각 버튼 핸들러에서 `toggleFlag`/`renameTrack`/`setHeight`/`setColor`/`moveTrack` 결과의 `state`를 스토어에 커밋. |
| `trackLockMuteSoloBulk` | `track-lock-mute-solo-bulk-ui.mjs` | `track-lock-mute-solo-bulk-ui.md` | DOM/프레임워크 의존 없는 순수 모듈. 상태는 `{ version, tracks: [{ id, kind, locked, muted, solo, ... }] }`. |
| `trackNameColorBulk` | `track-name-color-bulk-ui.mjs` | `track-name-color-bulk-ui.md` | 일괄 편집 패널: 입력 변경 시 `previewBulkEdit`로 목록 갱신, 적용 시 `applyBulkEdit` 결과의 `tracks`를 트랙 스토어에 반영하고 `inverse`를 undo 스택에 push. |
| `transitionDurationDrag` | `transition-duration-drag-ui.mjs` | `transition-duration-drag-ui.md` | `const next = dragDuration(state, e.movementX ?? dx, { snap })` |
| `transitionPlan` | `transition-plan.mjs` | `transition-plan.md` | 본체 `scripts/transition/`로 복사해 쓰는 것을 전제로 한다. |
| `transitionUi` | `transition-ui.mjs` | `transition-ui.md` | DOM·프레임워크 의존 없는 순수 모듈. 상태는 `{ [cutId]: TransitionRecord }` 불변 객체이며 |
| `voiceoverRecord` | `voiceover-record-ui.mjs` | `voiceover-record-ui.md` | **세션 생성**: 녹음 버튼 클릭 시 현재 타임라인/플레이헤드/입력 장치로 `createSession({ id?, targetTrackId, startFrame, inputDeviceId, sampleRate, channels, countdownSec, fps, script })` 호출. 반환 `... |
| `workspaceDock2` | `workspace-dock-ui.mjs` | `workspace-dock-ui.md` | 편집 화면 컨테이너가 `createState()`로 상태를 보관하고, 레이아웃이 바뀔 때만 다시 렌더한다. |
| `timelineThumbWave2` | `monta-timeline-thumb-wave-ui-prep2.mjs` | `monta-timeline-thumb-wave-ui-prep2.md` | **타임라인 클립 렌더러** — 클립 박스의 썸네일 스트립과 파형 오버레이를 그리기 직전에 `computeClipOverlayLayout()` 호출. |

## 배치 AY 신규 모듈 본체 연결 지점 (39개)

- 기준: 배치 AX(`cb/integrate-20261219-ax`)에 A~AX 어느 배치에도 통합되지 않은 완료 모듈 39개(단일 파일 14개 + `monta-prep-*` 준비 모듈 25개)를 추가했다.
- 각 모듈의 전체 계약·세부 연결 지점은 `docs/modules/<문서>`에 원본 `INTEGRATION.md`를 바이트 동일하게 보존했다.
- 단일 파일 14개는 DOM·프레임워크 의존 없는 순수 ESM이다. `monta-prep-*` 25개는 `src/modules/monta-prep-*/scripts/...` 아래 구현과 `samples/`·`helpers/`·`fixtures/`·`examples/` 자산을 원본 구조 그대로 보존했으며, 일부 모듈은 `node:fs`·`node:path` 기반 CLI를 포함한다(본체 연결은 각 문서의 `scripts/...` 진입점을 그대로 사용).
- 맥 기준 개발 원칙에 따라 플랫폼 분기 코드는 새 모듈에 없고, 경로·인코더·단축키는 호스트 어댑터 경계에 둔다. Windows/Linux 빌드·테스트는 수행하지 않는다.

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 (`src/modules/`) | 보존 문서 (`docs/modules/`) | 본체 연결 지점 요약 |
| --- | --- | --- | --- |
| `audioDucking` | `monta-audio-ducking-ui-prep.mjs` | `monta-audio-ducking-ui-prep.md` | 덕킹 설정 패널·타임라인 음성 구간 → `validateSettings`/`mergeIntervals`/`buildRegions`/`buildEnvelope`, 저장은 `serializeConfig`/`deserializeConfig`. |
| `audioFadeCurveHandle` | `audio-fade-curve-handle-ui.mjs` | `audio-fade-curve-handle-ui.md` | 클립 페이드 핸들 드래그(`positionToLength`→`snapLength`→`applyFadeLength`), `inverse`를 undo 스택에 push, `gainAt`/`sampleCurve`로 게인 렌더. |
| `audioMeter` | `audio-meter-ui.mjs` | `audio-meter-ui.md` | 프리뷰/믹서 오디오 탭에서 채널별 dBFS를 `processMeterFrame`에 전달, 표시 전용 상태(`undoable:false`)로 미터 렌더. |
| `audioReverbMix` | `audio-reverb-mix-ui.mjs` | `audio-reverb-mix-ui.md` | 리버브 UI 상태를 `normalizeParams`/`applyPreset`으로 관리하고 `computeReverb` 계수를 오디오 엔진에 전달. |
| `exportRange` | `export-range-ui.mjs` | `export-range-ui.md` | 타임라인 로드·인/아웃·마커·클립 선택에서 구간 상태를 갱신하고 `getEffectiveRange`/`ranges`를 인코딩 큐에 전달. |
| `historyPanel` | `history-panel.mjs` | `history-panel.md` | 실행 취소 이력 패널 UI와 AI API가 같은 스택·포인터·계획 API를 호출하고 `plan.steps`를 편집 계층이 실행. |
| `markerChapter` | `marker-chapter-ui.mjs` | `marker-chapter-ui.md` | 마커 CRUD·챕터 목록·유튜브 챕터 텍스트를 `plan*` 결과의 `operations`로 타임라인 스토어에 반영. |
| `sharpenDetail` | `sharpen-detail-ui.mjs` | `sharpen-detail-ui.md` | 샤픈·디테일 강도 UI에서 설정 정규화·프리셋·클립 적용/되돌리기·레시피·직렬화를 연결. |
| `subtitleBgboxPadding` | `subtitle-bgbox-padding-ui.mjs` | `subtitle-bgbox-padding-ui.md` | 자막 배경 박스 상태(`backgroundColor`/`opacity`/`cornerRadiusPx`/패딩 비율)를 렌더러 CSS와 인스펙터 검증에 연결. |
| `subtitleKaraokeHighlight` | `subtitle-karaoke-highlight-ui.mjs` | `subtitle-karaoke-highlight-ui.md` | 자막 렌더러가 재생 시각(초)으로 `buildHighlightState`를 호출해 단어별 상태·채움 비율·문장 진행률을 그림. |
| `textBgRoundedPadding` | `text-bg-rounded-padding-ui.mjs` | `text-bg-rounded-padding-ui.md` | 텍스트 배경 박스 계산을 `computeTextBackground`로 교체하고 `placement`·직렬화 상태를 렌더러/편집 스토어에 반영. |
| `timelineFindClip` | `timeline-find-clip-ui.mjs` | `timeline-find-clip-ui.md` | 타임라인 찾기 바 필터·다음/이전 순환 이동·결과 선택·뷰포트 계산·삭제 보정을 스토어 상태와 연결. |
| `timelineGapClose` | `timeline-gap-close-ui.mjs` | `timeline-gap-close-ui.md` | 갭 목록/선택/닫기 계획·충돌 거부·되돌리기·레시피를 타임라인 클립 시작 위치 변경에 연결. |
| `trackHeightCollapse` | `track-height-collapse-ui.mjs` | `track-height-collapse-ui.md` | 트랙 헤더 높이 단계·접기/펼치기·핀·드래그 높이를 상태로 관리하고 `computeLayout`으로 세로 레이아웃 계산. |
| `prepArchive` | `monta-prep-archive/scripts/archive/index.mjs` | `monta-prep-archive.md` | 프로젝트 아카이브 매니페스트 검증·검사·마크다운/JSON 리포트(`scripts/archive/`). |
| `prepAudioMix` | `monta-prep-audiomix/scripts/audio/mix-plan.mjs` | `monta-prep-audiomix.md` | 오디오 믹스·라우드니스 정규화 검사·리포트·CLI(`scripts/audio/mix-plan.mjs`). |
| `prepAutosave` | `monta-prep-autosave/scripts/autosave/index.mjs` | `monta-prep-autosave.md` | 자동저장 스냅샷 무결성·보관 정책·복구 계획·마크다운·CLI(`scripts/autosave/`). |
| `prepBatchExport` | `monta-prep-batchexport/scripts/export/graph-validator-index.mjs` | `monta-prep-batchexport.md` | 배치 내보내기 작업 그래프 검사·실행 계획·동시성 검증(`scripts/export/graph-validator*.mjs`). |
| `prepColorLut` | `monta-prep-colorlut/scripts/color/lut-index.mjs` | `monta-prep-colorlut.md` | LUT 적용 단계·규칙 검사와 마크다운 렌더(`scripts/color/lut-*.mjs`). |
| `prepColorSpace` | `monta-prep-colorspace/scripts/color/index.mjs` | `monta-prep-colorspace.md` | 색공간·감마·톤매핑·디더링 정합 검사·변환 계획·리포트·CLI(`scripts/color/`). |
| `prepCrossfade` | `monta-prep-crossfade/scripts/audio/crossfade-check.mjs` | `monta-prep-crossfade.md` | 오디오 크로스페이드 곡선·등파워·구간·게인 범위 검사(`scripts/audio/crossfade-check.mjs`). |
| `prepDucking` | `monta-prep-ducking/scripts/audio/ducking-plan.mjs` | `monta-prep-ducking.md` | 덕킹·사이드체인 게인 자동화 계획 검사·리포트·CLI(`scripts/audio/ducking-plan.mjs`). |
| `prepExportPreset` | `monta-prep-exportpreset/scripts/export/preset-index.mjs` | `monta-prep-exportpreset.md` | 내보내기 프리셋 호환 매트릭스·용량/시간 추정·검사·리포트·CLI(`scripts/export/preset-*.mjs`). |
| `prepExportRecovery` | `monta-prep-exportrecovery/scripts/export/recovery-index.mjs` | `monta-prep-exportrecovery.md` | 내보내기 실패 구간 재사용·재렌더 복구 규칙·백오프·리포트·CLI(`scripts/export/recovery-*.mjs`). |
| `prepFontGlyph` | `monta-prep-fontglyph/scripts/subtitle/glyphcheck.mjs` | `monta-prep-fontglyph.md` | 자막 폰트 폴백·글리프 누락·스크립트 전환 검사(`scripts/subtitle/glyphcheck.mjs`). |
| `prepFrameRate` | `monta-prep-framerate/scripts/framerate/index.mjs` | `monta-prep-framerate.md` | 프레임레이트 변환·풀다운 패턴·케이던스/저더/중복·누락 검사(`scripts/framerate/`). |
| `prepFrameRate2` | `monta-prep-framerate2/scripts/framerate/framerate-check.mjs` | `monta-prep-framerate2.md` | 프레임레이트 변환·풀다운 패턴 검사 원본 이식본(별도 API, `scripts/framerate/framerate-check.mjs`). |
| `prepLegalRange` | `monta-prep-legalrange/scripts/color/legal-range.mjs` | `monta-prep-legalrange.md` | 색상 범위·legal range 검사와 JSON CLI(`scripts/color/legal-range*.mjs`). |
| `prepOutName` | `monta-prep-outname/scripts/export/index.mjs` | `monta-prep-outname.md` | 출력 파일명 충돌·정규화·예약어·길이·확장자 검사·제안·CLI(`scripts/export/`). |
| `prepPitchPreserve` | `monta-prep-pitchpreserve/scripts/audio/index.mjs` | `monta-prep-pitchpreserve.md` | 피치 보존 속도 변환 계획 검사·정책·샘플·CLI(`scripts/audio/`). |
| `prepProxySync` | `monta-prep-proxysync/scripts/proxy-sync/index.mjs` | `monta-prep-proxysync.md` | 프록시 오디오 채널·싱크·타임코드·패딩 정합 검사·CLI(`scripts/proxy-sync/`). |
| `prepRank` | `monta-prep-rank/scripts/rank/index.mjs` | `monta-prep-rank.md` | 후보 랭킹 점수·비교·잠금 충돌·시나리오·리포트·CLI(`scripts/rank/`). |
| `prepReviewAnchor` | `monta-prep-reviewanchor/scripts/review/index.mjs` | `monta-prep-reviewanchor.md` | 리뷰 코멘트 구간 앵커 모델·편집 재계산·체크리스트·CLI(`scripts/review/`). |
| `prepSpeaker` | `monta-prep-speaker/scripts/speaker/index.mjs` | `monta-prep-speaker.md` | 화자 구간 스키마·겹침/동시발화/컷경계/저신뢰 검사·리포트·CLI(`scripts/speaker/`). |
| `prepSpeed` | `monta-prep-speed/scripts/speed/index.mjs` | `monta-prep-speed.md` | 속도 램프·타임리맵·편집 길이 적분·프레임 정렬 오차 검사·CLI(`scripts/speed/`). |
| `prepStoryboard` | `monta-prep-storyboard/scripts/storyboard/index.mjs` | `monta-prep-storyboard.md` | 스토리보드 썸네일 그리드·페이지 계획·검증·이슈 집계(`scripts/storyboard/`). |
| `prepSubTrans` | `monta-prep-subtrans/scripts/subtitle/index.mjs` | `monta-prep-subtrans.md` | 자막 번역 확장률·표시 시간·줄바꿈·엔티티·타임라인 검사·CLI(`scripts/subtitle/`). |
| `prepTextOverlay` | `monta-prep-textoverlay/scripts/text-overlay/index.mjs` | `monta-prep-textoverlay.md` | 텍스트 오버레이 애니메이션 정확 유리수 시간·프레임 정렬·겹침 검사(`scripts/text-overlay/`). |
| `prepTimecode` | `monta-prep-timecode/scripts/edl/timecode-index.mjs` | `monta-prep-timecode.md` | 드롭프레임 타임코드·fps·소스→타임라인 매핑·EDL 호환·리포트·CLI(`scripts/edl/`). |
