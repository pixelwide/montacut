# 몬타컷 완료 모듈 브랜치 통합 배치 BH 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bh` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BG 통합 (`cb/integrate-20261219-bg`, HEAD `e71d468`, 누적 225모듈·5689/5689)
- 통합 브랜치: `cb/integrate-20261219-bh`
- 통합 커밋: `18f31d5f73d4b4634fb39604176b90de7ca88ca3` (`feat: integrate batch BH completed modules (workspace layout preset, import codec support)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BG 로컬 저장소 기반 독립 브랜치 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 BG 이후 완료된 신규 모듈 2개(작업 공간 레이아웃 프리셋, 가져오기 코덱 지원 판정)를 통합했다.**

- 신규 통합 모듈: **2개**
  - `workspaceLayoutPreset` (`src/modules/workspace-layout-preset.mjs`)
  - `importCodecSupport` (`src/modules/import-codec-support.mjs`)
- 누적 구조: `src/modules/` **227**개 엔트리, `src/index.mjs` **227**개 네임스페이스 export(중복 0·런타임 키 227개 중복 0·export 대상 파일 누락 0), `tests/` **228**개 엔트리, `docs/modules/` **227**개 문서.
- 전체 테스트: `node --test` **5750/5750 통과, 실패 0, EXIT:0** (BG 5689 + 작업 공간 레이아웃 프리셋 37 + 가져오기 코덱 지원 22 + index 스모크 2).
- `tests/index.test.mjs` + 신규 모듈 테스트 2개 단독: **287/287 통과, 실패 0, EXIT:0** (index 228 + 모듈 37 + 모듈 22).
- `INTEGRATION.md` 최상단에 배치 BH 절을 추가해 신규 2개 모듈의 본체 연결 지점을 명시했다.
- GLM BC 사후 검수 지적(과잉 주장 "모든 모듈은 … Node I/O 의존 없는") 잔존 0건을 grep으로 재확인했다(아래 5절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 14:08 KST 이후 (BG 보고서 커밋 13:42 이후)
- 탐색 대상: `~/cb-work/` 전체. BG 보고서 커밋 이후 생성·갱신된 항목:
  - `monta-workspace-layout-preset-ui-prep/` (13:56~13:58): `workspace-layout-preset.mjs` + `workspace-layout-preset.test.mjs` + `INTEGRATION.md` — **완료 신규 모듈 1개**
  - `monta-import-codec-support-ui-prep/` (14:07~14:08): `src/modules/import-codec-support.mjs` + `src/modules/import-codec-support.test.mjs` + `INTEGRATION.md` — **완료 신규 모듈 1개**
  - `monta-integrate-batch-bg/` (13:43): 기준 BG 저장소 — 모듈 아님
  - `monta-review-batch-bg/` (13:46), `monta-review-batch-bf/` (14:01): 독립 검수 저장소(기존 통합분 클론) — 모듈 아님
  - `monta-integrate-batch-bh/`: 본 작업 저장소
  - `logs/`, `prompts/`: 실행 로그·지시서 — 모듈 아님
- **BG 이후 새로 완료된 모듈: 2개**. BG에 이미 통합된 225개(A~BG)는 재통합하지 않았다.

### 1-2. 완료 증거·failed 처리

| 원본 디렉토리 | 로그 테스트 결과 | EXIT | 원본 모듈 테스트 수 |
|---|---|---|---|
| `monta-workspace-layout-preset-ui-prep` | tests 37 / pass 37 / fail 0 | 0 | 37 |
| `monta-import-codec-support-ui-prep` | tests 22 / pass 22 / fail 0 | 0 | 22 |

- 원본 로그:
  - `~/cb-work/logs/monta-workspace-layout-preset-ui-prep.log` — `tests 37, pass 37, fail 0` 및 `EXIT:0`.
  - `~/cb-work/logs/monta-import-codec-support-ui-prep.log` — `tests 22, pass 22, fail 0` 및 `EXIT:0`.
- 원본 디렉토리에서 통합 전 재실행: 각각 `node --test` **37/37**·**22/22** 통과, 실패 0, EXIT:0.
- 통합 후 신규 모듈 테스트 단독 실행은 아래 focused 실행에 포함(37 + 22 + 228 index = 287/287 통과, 실패 0, EXIT:0, 로그 `/tmp/batch-bh-focused.log`).
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(2개 모두 정상 완료).
- 기존 225개 통합분은 BG 기준 그대로 유지(내용 변경 0).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bh-test.log`)

```
ℹ tests 5750
ℹ suites 0
ℹ pass 5750
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

`tests/workspace-layout-preset.test.mjs` + `tests/import-codec-support.test.mjs` + `tests/index.test.mjs` 단독 재실행: **287/287 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bh-focused.log`)

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `workspaceLayoutPreset` | `src/modules/workspace-layout-preset.mjs` | `tests/workspace-layout-preset.test.mjs` (37개) | `docs/modules/workspace-layout-preset.md` |
| `importCodecSupport` | `src/modules/import-codec-support.mjs` | `tests/import-codec-support.test.mjs` (22개) | `docs/modules/import-codec-support.md` |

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

## 3. 누적 구조·충돌 확인

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 227 | BG 225 + 신규 2 |
| `src/index.mjs` 네임스페이스 export | 227 | 중복 0, 런타임 키 227개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 228 | BG 226 + 신규 모듈 테스트 2 |
| `docs/modules/` 보존 문서 | 227 | BG 225 + 신규 2 |

- 신규 네임스페이스 `workspaceLayoutPreset`·`importCodecSupport`는 기존 225개 export와 충돌 0(중복 0). 기존 `workspaceDock2`(`workspace-dock-ui.mjs`), `importDuplicate`/`importFailureRetry`/`importLargeFileProgress`/`mediaImportQueue` 등과 파일명·네임스페이스 충돌 0.
- `tests/index.test.mjs` 네임스페이스 목록과 `src/index.mjs` export 목록이 정확히 일치(227개, diff 0; 런타임 키 227개와 일치).
- 신규 모듈 내부 export 이름(작업 공간 40개, 코덱 18개)은 상호 겹침 0, 기존 225개 네임스페이스 키와 겹침 0, 기존 모듈 최상위 export 이름(2595개)과 겹침 0.
- 신규 모듈 소스는 원본과 바이트 동일(`cmp` 일치), 테스트는 import 경로 1줄만 `../src/modules/`로 조정, 보존 문서는 원본 `INTEGRATION.md` 바이트 동일.
- 신규 모듈 소스·테스트·문서·`INTEGRATION.md`에 개인 절대 경로 없음(grep `/Users/|gudossi` 0건).
- 플랫폼 의존 코드 없음(2개 모듈 모두 순수 ESM, DOM·프레임워크·Node I/O 의존 없음).

## 4. 제외 사유

| 대상 | 판정 | 사유 |
|---|---|---|
| `monta-integrate-batch-bg/` | 제외 | 기준 BG 저장소(모듈 아님) |
| `monta-review-batch-bg/`, `monta-review-batch-bf/` | 제외 | 독립 검수 저장소(기존 통합분 클론, 신규 모듈 아님) |
| `monta-integrate-batch-bh/` | 제외 | 본 작업 저장소 |
| `logs/`, `prompts/` | 제외 | 실행 로그·지시서(모듈 아님) |
| 기존 A~BG 통합 225개 | 제외(중복) | A~BG에 이미 통합됨 |
| 미완료 모듈 | 없음 | BG 이후 신규 모듈 후보 2개 모두 완료·테스트 통과 |

## 5. GLM BC 사후 검수 지적 확인 (문서 확인, 추가 수정 없음)

- 지적: `INTEGRATION.md`의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장.
- 확인: BB·BC 절을 포함해 BG 시점 `INTEGRATION.md` 전체에서 과잉 표현이 이미 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다`로 교체되어 있었다. BH에서도 잔존 여부만 확인했고 기존 문구 수정은 하지 않았다(신규 BH 절도 동일 정정 문구 사용).
- grep 증거 (`INTEGRATION.md`):
  - `grep -c '모든 모듈은' INTEGRATION.md` → **0**
  - `grep -c 'DOM·프레임워크·Node I/O 의존 없는' INTEGRATION.md` → **0**
  - 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` 확인(BH·BG·BF 절).

## 6. GLM 사후 검수 대상 표시

- **검수 대상**: 본 배치 BH 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bh`
  - 통합 커밋: `18f31d5f73d4b4634fb39604176b90de7ca88ca3`
  - 변경 파일 10개: 신규 모듈 2개(`src/modules/workspace-layout-preset.mjs`, `src/modules/import-codec-support.mjs`), 테스트 3개(`tests/workspace-layout-preset.test.mjs`, `tests/import-codec-support.test.mjs`, `tests/index.test.mjs`), 보존 문서 2개(`docs/modules/workspace-layout-preset.md`, `docs/modules/import-codec-support.md`), `src/index.mjs`, `INTEGRATION.md`, `package.json`, `INTEGRATION-REPORT.md`
- **검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **통과 전 금지**: GLM 통과 전 본체 main 병합·push 금지.
- **검수 확인 포인트**: 신규 모듈 2개 API·불변성·방어, export/네임스페이스 충돌 0, 전체 `node --test` 5750/5750, 개인 절대 경로 0, 본체 main 미변경, GLM BC 지적 과잉 표현 잔존 0.
