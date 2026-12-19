# 몬타컷 완료 모듈 브랜치 통합 배치 BJ 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bj` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BI 통합 (`cb/integrate-20261219-bi`, HEAD `b0fc83a`, BI 검수 지적 수정 커밋 포함, 누적 227모듈·5750/5750)
- 통합 브랜치: `cb/integrate-20261219-bj`
- 통합 커밋: `e6b287b0c2b51d5c5b16bdc652eeb4e36c0a061e` (`feat: integrate batch BJ completed modules (still frame export, missing font substitute, project close dialog, media import progress, export complete reveal)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BI 검수 수정 저장소 `b0fc83a` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BI(검수 수정 커밋 포함) 이후 완료된 신규 모듈 5개를 통합했다.**

- 신규 통합 모듈: **5개**
  - `stillFrameExport` — 현재 프레임 스틸 이미지 저장 (`src/modules/still-frame-export.mjs`)
  - `missingFontSubstitute` — 누락 글꼴 대체 안내 (`src/modules/missing-font-substitute.mjs`)
  - `projectCloseUnsavedDialog` — 프로젝트 닫기 미저장 확인 (`src/modules/project-close-unsaved-dialog.mjs`)
  - `mediaImportProgressCancel` — 미디어 가져오기 진행률·취소 (`src/modules/media-import-progress-cancel.mjs`)
  - `exportCompleteReveal` — 내보내기 완료 안내·폴더 열기 (`src/modules/export-complete-reveal.mjs`)
- 누적 구조: `src/modules/` **232**개 엔트리, `src/index.mjs` **232**개 네임스페이스 export(중복 0·런타임 키 232개 중복 0·export 대상 파일 누락 0), `tests/` **233**개 엔트리, `docs/modules/` **232**개 문서.
- 전체 테스트: `node --test` **5872/5872 통과, 실패 0, EXIT:0** (BI 5750 + 모듈 테스트 117 + index 스모크 5).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0**.
- 신규 모듈 + index 집중 재실행: **350/350 통과, 실패 0, EXIT:0** (index 233 + 모듈 테스트 117).
- 구돌이 클립 북마크 통합 단위(`clip-bookmark.mjs` 계열)와 파일 겹침 0건. 클립 북마크 모듈 자체는 구돌이 통합 단위이므로 본 배치에서 중복 통합하지 않고 제외 사유로 기록했다.
- `INTEGRATION.md` 최상단에 배치 BJ 절을 추가해 5개 모듈의 본체 연결 지점과 누적 232개 구조를 명시했다.
- GLM BC 사후 검수 지적(과잉 주장 "모든 모듈은 … Node I/O 의존 없는") 잔존 0건을 grep으로 재확인했다(아래 7절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BI 통합 보고서 커밋 2026-12-19 14:17, BI 검수 지적 수정 커밋 `b0fc83a` 2026-12-19 14:56.
- 탐색 대상: `~/cb-work/` 전체 `monta-*` 디렉토리 및 `logs/`, `prompts/`.
- BI 이후 갱신된 `INTEGRATION.md` 보유 디렉토리(2026-12-19 14:17 이후):
  - `monta-still-frame-export-ui-prep/` (14:24~14:26) — **완료 신규 모듈 1개**
  - `monta-missing-font-substitute-ui-prep/` (14:32~14:36) — **완료 신규 모듈 1개**
  - `monta-project-close-unsaved-dialog-ui-prep/` (14:40~14:42) — **완료 신규 모듈 1개**
  - `monta-media-import-progress-cancel-ui-prep/` (14:48~14:50) — **완료 신규 모듈 1개**
  - `monta-export-complete-reveal-ui-prep/` (14:52~14:54) — **완료 신규 모듈 1개**
  - `monta-fix-batch-bi-review/` (14:56) — BI 검수 지적 수정 저장소(모듈 아님, 기준선 `b0fc83a`)
  - `monta-integrate-batch-bi/` (14:17) — BI 통합 저장소(모듈 아님)
  - `monta-integrate-gudori-bookmark/` (15:12) — 구돌이 클립 북마크 통합 저장소(별도 통합 단위)
  - `monta-review-batch-bh/` (14:58) — 독립 검수 저장소(모듈 아님)
- **BI 이후 새로 완료된 모듈: 5개** (모두 로그 `EXIT:0`, 원본 테스트 전원 통과).
- 미완료로 제외한 신규 후보: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(5개 모두 정상 완료).

### 1-2. 완료 증거·원본 테스트

| 원본 디렉토리 | 로그 테스트 결과 | EXIT | 원본 모듈 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-still-frame-export-ui-prep` | tests 27 / pass 27 / fail 0 | 0 | 27 | `stillFrameExport` |
| `monta-missing-font-substitute-ui-prep` | tests 24 / pass 24 / fail 0 | 0 | 24 | `missingFontSubstitute` |
| `monta-project-close-unsaved-dialog-ui-prep` | tests 29 / pass 29 / fail 0 | 0 | 29 | `projectCloseUnsavedDialog` |
| `monta-media-import-progress-cancel-ui-prep` | tests 24 / pass 24 / fail 0 | 0 | 24 | `mediaImportProgressCancel` |
| `monta-export-complete-reveal-ui-prep` | tests 13 / pass 13 / fail 0 | 0 | 13 | `exportCompleteReveal` |

- 원본 로그: `~/cb-work/logs/monta-<모듈>-ui-prep.log` 각각 `EXIT:0` 및 위 테스트 수치 확인.
- `monta-export-complete-reveal-ui-prep/support/node-test-output.txt`에도 `tests 13 / pass 13 / fail 0` 보존.
- 원본 모듈 소스는 통합본과 바이트 동일(`cmp` 일치), 보존 문서 `docs/modules/<모듈>.md`는 원본 `INTEGRATION.md`와 바이트 동일.
- 테스트는 import 경로 1줄만 `../src/modules/<모듈>.mjs`로 조정(각 파일 diff 4줄, 테스트 내용 동일).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bj-test.log`)

```
ℹ tests 5872
ℹ suites 0
ℹ pass 5872
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- 집중 재실행: `tests/index.test.mjs` + 신규 모듈 테스트 5개 → **350/350 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bj-focused.log`)
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bj-index-test.log`)
- 수치 정합: BI 5750 + `still-frame-export` 27 + `missing-font-substitute` 24 + `project-close-unsaved-dialog` 29 + `media-import-progress-cancel` 24 + `export-complete-reveal` 13 + index 스모크 5 = 5872.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `stillFrameExport` | `src/modules/still-frame-export.mjs` | `tests/still-frame-export.test.mjs` (27개) | `docs/modules/still-frame-export.md` |
| `missingFontSubstitute` | `src/modules/missing-font-substitute.mjs` | `tests/missing-font-substitute.test.mjs` (24개) | `docs/modules/missing-font-substitute.md` |
| `projectCloseUnsavedDialog` | `src/modules/project-close-unsaved-dialog.mjs` | `tests/project-close-unsaved-dialog.test.mjs` (29개) | `docs/modules/project-close-unsaved-dialog.md` |
| `mediaImportProgressCancel` | `src/modules/media-import-progress-cancel.mjs` | `tests/media-import-progress-cancel.test.mjs` (24개) | `docs/modules/media-import-progress-cancel.md` |
| `exportCompleteReveal` | `src/modules/export-complete-reveal.mjs` | `tests/export-complete-reveal.test.mjs` (13개) | `docs/modules/export-complete-reveal.md` |

### 현재 프레임 스틸 이미지 저장 (`stillFrameExport`)

- **진입 지점**: `createStillFrameExportPlan(input)`이 파일명(`프로젝트명_타임코드.ext`, 중복 `_2`/`_3`), PNG/JPEG 포맷, 품질 1~100, 해상도(`original`/`timeline`/`half`), 색공간·알파 안내, 미디어 풀 스틸 재가져오기 계획을 계산한다. 실제 파일 쓰기·인코딩은 호스트가 `plan`을 수행한다.
- **아이콘 UI**: `getStillFrameExportView`의 `icon: "camera"`·`label: "프레임 저장"`·투명 배경/미디어 풀 토글 상태를 그대로 버튼에 연결한다.
- **AI/API**: `createStillFrameExportState`·`executeStillFrameExportCommand`·`runStillFrameExportRecipe`로 UI와 같은 순수 계산을 호출한다.
- **플랫폼 경계**: `PLATFORM_ADAPTERS`/`getPlatformAdapter`·`joinOutputPath`·`listMacOnlyFeatures()`에 맥 전용 기본값(출력 폴더 `~/Movies/MontaCut/Stills`, 단축키 `Cmd+Shift+S`, 인코더 `imageio-png`/`imageio-jpeg`)을 분리했다. 현재 `mac`만 구현, Windows/Linux 미구현.

### 누락 글꼴 대체 안내 (`missingFontSubstitute`)

- **진입 지점**: `detectMissingFonts({ projectFonts, installedFonts, clips? })`로 미설치 글꼴·사용 클립 수·`ui` 아이콘/톤을 산출하고, `suggestFontSubstitutes`·`buildSubstitutionPlan`으로 대체 후보·전체/클립별 계획을 만든다.
- **적용·복원**: `applyFontSubstitution(clips, plan)`이 `originalFont`·`fontSubstitution`을 보존하고, `restoreOriginalFonts(clips, installedFonts)`가 재설치 시 원래 글꼴로 복원한다.
- **아이콘 UI·AI**: `ui.icon`(`warning`/`swap`/`check`)·`ui.tone`·`ui.label`·`ui.hint`와 추천 1개 흐름을 사용하고, `runFontSubstituteRecipe`가 `detect`/`suggest`/`plan`/`apply`/`restore`/`match`를 제공한다.
- **플랫폼 경계**: 설치 글꼴 목록 수집은 호스트/어댑터가 문자열 배열로 넘기며 모듈 자체는 플랫폼 공통 순수 계산만 담당한다.

### 프로젝트 닫기 미저장 확인 (`projectCloseUnsavedDialog`)

- **진입 지점**: `createProjectCloseState`로 dirty·활성 작업·선택 영역·재생 위치·자동저장 최신 여부를 담고, `requestProjectClose`로 즉시 닫기/미저장 대화상자/자동저장 최신/중단 확인을 분기한다.
- **선택·저장**: `applyCloseChoice`·`completeProjectCloseSave`·`resolveCloseInterrupt`로 저장/저장 안 함/취소·저장 실패 재시도·중단 확인을 처리하고, 취소 시 `restorePlan`의 선택 영역·재생 위치를 보존한다.
- **아이콘 UI·AI**: `buildCloseDialogModel`의 `icon`·짧은 문구 키·`actions[].operation`을 그대로 렌더/실행하며, `executeCloseOperation`·`runCloseRecipe`·`serializeCloseState`/`deserializeCloseState`를 제공한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음. 경로·인코더가 필요한 연동은 호출 계층에 둔다.

### 미디어 가져오기 진행률·취소 (`mediaImportProgressCancel`)

- **진입 지점**: `createImportState(files)`로 파일 목록을 정규화하고 `startFileImport`→`updateFileImportProgress`→`advanceFileImport`로 파일별 전이를 진행한다. 실패는 `failFileImport`, 재시도는 `retryFileImport`로 처리한다.
- **진행률·취소 UI**: `computeImportProgress`의 `basis`(`bytes`/`count`/`indeterminate`)·`percent`, `buildImportView`의 파일별 `icon`/`shortLabel`/`tone`·전체 `phase`·`actions`를 렌더한다. `requestImportCancel`·`markImportSafePoint`·`buildResumePlan`·`resumeImport`로 취소·재개를 처리한다.
- **실패 안내·AI**: `classifyImportFailure`·`getFailureGuidance`의 `unreadable`/`unsupported`/`disk_full`/`unknown`·`retryable`·`icon`·`messageKey`를 사용하고, `applyImportCommand`/`runImportRecipe`로 UI와 같은 판정을 호출한다.
- **플랫폼 경계**: `MEDIA_IMPORT_PLATFORM` 한곳에 대소문자 무시 경로 비교·지원 확장자 목록을 둔다. `options.platform`으로 어댑터 교체 가능하며 Windows/Linux 어댑터는 아직 없다.

### 내보내기 완료 안내·폴더 열기 (`exportCompleteReveal`)

- **진입 지점**: `assessExportCompletion(event)`이 완료/실패/취소 판정, 요약, 아이콘 동작(`actions`), 안내(`notice`)를 계산하고 `applyExportCompleteEvent`가 같은 `noticeKey` 중복 알림을 억제한다.
- **열기·폴더 보기·재내보내기**: `planRevealActions`의 `command`/`args`를 호스트 실행 어댑터에 전달한다. 파일 이동/삭제는 `missing` 안내와 다시 내보내기 주 동작으로 전환하고, 부분 파일은 `delete_before_retry`일 때 정리 후 재시도한다.
- **요약·저장/복원·AI**: `summarizeExportCompletion`·`serializeExportCompleteState`/`deserializeExportCompleteState`·`describeExportCompleteOperations`/`runExportCompleteOperation`을 제공한다.
- **플랫폼 경계**: `REVEAL_PLATFORMS` 한 곳에 플랫폼 명령을 분리하고 `REVEAL_PLATFORM_ORDER`는 `darwin`을 먼저 둔다. `darwin`은 `open <path>`/`open -R <path>`, 경로 구분자·인코더·단축키·실제 실행은 호스트 어댑터 경계 뒤에 둔다.

## 3. 누적 구조·충돌 확인

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 232 | BI 227 + 신규 5 |
| `src/index.mjs` 네임스페이스 export | 232 | 중복 0, 런타임 키 232개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 233 | BI 228 + 신규 모듈 테스트 5 |
| `docs/modules/` 보존 문서 | 232 | BI 227 + 신규 5 |
| 루트 `INTEGRATION.md` | 배치 BJ 절 추가 | 5개 모듈 연결 지점·누적 232개·정정 문구 |
| `package.json` | `name: monta-integrate-batch-bj` | `type: module`, `npm test` = `node --test` |

- 신규 네임스페이스 5개는 기존 227개 export와 충돌 0, `tests/index.test.mjs` 네임스페이스 목록과 `src/index.mjs` export 232개 정확히 일치.
- 신규 모듈 소스는 원본과 바이트 동일, 보존 문서는 원본 `INTEGRATION.md`와 바이트 동일.
- 신규·수정 문서 및 소스·테스트에 개인 절대 경로(`/Users/`, `/home/`, `/Volumes/`, 개인 계정명) 0건.

## 4. 제외 사유

| 대상 | 판정 | 사유 |
|---|---|---|
| 구돌이 클립 북마크 통합 단위 (`monta-integrate-gudori-bookmark`) | 제외(중복 방지) | 별도 통합 단위가 `src/modules/clip-bookmark.mjs`, `tests/clip-bookmark.test.mjs`, `docs/modules/clip-bookmark.md`, `scripts/clip-bookmark/*`를 통합. 본 배치 신규 5개 모듈과 파일명·네임스페이스 겹침 0건(확인 완료). `clipBookmark` 자체는 구돌이 단위이므로 본 배치에서 재통합하지 않음. |
| 기존 A~BI 통합 227개 | 제외(중복) | BI 기준선 `b0fc83a`에 이미 포함되어 재통합하지 않음. |
| `monta-fix-batch-bi-review/` | 제외 | BI 검수 지적 수정 저장소(기준선 `b0fc83a`), 모듈 아님. |
| `monta-integrate-batch-bi/`, `monta-integrate-gudori-bookmark/`, `monta-review-batch-bi/`, `monta-review-batch-bh/` | 제외 | 통합·검수 저장소(모듈 아님). |
| `logs/`, `prompts/` | 제외 | 실행 로그·지시서(모듈 아님). |
| 미완료 모듈 | 없음 | BI 이후 신규 완료 후보 5개 모두 로그 `EXIT:0`·테스트 전원 통과. |

## 5. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `src/modules/still-frame-export.mjs` | 신규 모듈(원본 바이트 동일) |
| `src/modules/missing-font-substitute.mjs` | 신규 모듈(원본 바이트 동일) |
| `src/modules/project-close-unsaved-dialog.mjs` | 신규 모듈(원본 바이트 동일) |
| `src/modules/media-import-progress-cancel.mjs` | 신규 모듈(원본 바이트 동일) |
| `src/modules/export-complete-reveal.mjs` | 신규 모듈(원본 바이트 동일) |
| `tests/still-frame-export.test.mjs` | 모듈 테스트 27개(import 경로만 조정) |
| `tests/missing-font-substitute.test.mjs` | 모듈 테스트 24개(import 경로만 조정) |
| `tests/project-close-unsaved-dialog.test.mjs` | 모듈 테스트 29개(import 경로만 조정) |
| `tests/media-import-progress-cancel.test.mjs` | 모듈 테스트 24개(import 경로만 조정) |
| `tests/export-complete-reveal.test.mjs` | 모듈 테스트 13개(import 경로만 조정) |
| `tests/index.test.mjs` | 네임스페이스 5개 추가 + 스모크 테스트 5개 추가 |
| `docs/modules/still-frame-export.md` | 보존 문서(원본 `INTEGRATION.md`) |
| `docs/modules/missing-font-substitute.md` | 보존 문서(원본 `INTEGRATION.md`) |
| `docs/modules/project-close-unsaved-dialog.md` | 보존 문서(원본 `INTEGRATION.md`) |
| `docs/modules/media-import-progress-cancel.md` | 보존 문서(원본 `INTEGRATION.md`) |
| `docs/modules/export-complete-reveal.md` | 보존 문서(원본 `INTEGRATION.md`) |
| `src/index.mjs` | 배치 BJ 네임스페이스 export 5개 추가 |
| `INTEGRATION.md` | 최상단 배치 BJ 절 추가(5개 모듈 연결 지점·누적 232개·정정 문구) |
| `package.json` | 배치명 `monta-integrate-batch-bj`로 갱신 |
| `INTEGRATION-REPORT.md` | 본 보고서(BJ 결과·증거·제외 사유·브랜치·커밋) |

## 6. 플랫폼 원칙(맥 기준) 확인

- 5개 모듈 모두 DOM·프레임워크·Node I/O(`node:`/`process`) 의존 없는 순수 ESM이며, 플랫폼 의존 값(경로·인코더·단축키·열기 명령·확장자·기본 출력 폴더)은 각 모듈의 어댑터/상수 경계 한곳에 분리되어 있다.
- 맥 전용 기본값은 `stillFrameExport`의 `listMacOnlyFeatures()` 등으로 목록화했고, `exportCompleteReveal`은 `darwin`을 우선 플랫폼으로 둔다.
- 맥 기준 개발·검증만 수행했으며 Windows·Linux 빌드·테스트는 수행하지 않았다.
- 아이콘 중심 심플 UI: 카메라/경고/닫기/가져오기 상태/열기·폴더·새로고침 아이콘과 짧은 라벨만 모델로 제공하고 텍스트 위주 화면을 추가하지 않았다.

## 7. GLM BC 사후 검수 지적 확인

- 지적: `INTEGRATION.md`의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장.
- 확인: `INTEGRATION.md` 전체에서 과잉 표현이 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다`로 유지·적용되어 있다(잔존 0). BJ 절도 동일 정정 문구를 사용했다.
- grep 증거 (`INTEGRATION.md`):
  - `grep -c '모든 모듈은' INTEGRATION.md` → **0**
  - `grep -c 'DOM·프레임워크·Node I/O 의존 없는' INTEGRATION.md` → **0**
  - 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` → **12건**(기존 11건 + 신규 BJ 절 1건)

## 8. GLM 사후 검수 대상 표시

- **검수 대상**: 본 배치 BJ 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bj`
  - 기준선: `cb/integrate-20261219-bi` `b0fc83ae29214a6ddef86113cc8115554dd62cd7` (BI 검수 지적 수정 커밋 포함)
  - 통합 커밋: `e6b287b0c2b51d5c5b16bdc652eeb4e36c0a061e`
  - 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
  - 변경 파일 20개: 신규 모듈 5, 모듈 테스트 5, 보존 문서 5, `tests/index.test.mjs`, `src/index.mjs`, `INTEGRATION.md`, `package.json`, `INTEGRATION-REPORT.md`
- **검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **통과 전 금지**: GLM 통과 전 본체 main 병합·push 금지.
- **검수 확인 포인트**: 신규 모듈 5개 계약·연결 지점, 전체 `node --test` 5872/5872, index 233/233, focused 350/350, export/네임스페이스 중복 0, 구돌이 클립 북마크 파일 겹침 0, 개인 절대 경로 0, 본체 main 미변경, GLM BC 지적 과잉 표현 잔존 0.
