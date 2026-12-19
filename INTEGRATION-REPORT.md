# 몬타컷 완료 모듈 브랜치 통합 배치 BQ 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bq` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BP 통합 (`cb/integrate-20261219-bp`, HEAD `1c1c24d64d8a59cb8251723ef03af7fabf7e1640`, BP 독립 검수 통과·수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bq`
- 통합 커밋: `1808ce6304639c12ef8bef5f4f8d3b3adfbb3400` (`feat: integrate batch BQ media pool folder organize and preview zoom pan modules`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BP `1c1c24d` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BP(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 2개를 중복 없이 BQ에 통합했다.**

- BQ 신규 통합 모듈: **2개**
  - `mediaPoolFolderOrganize` — 미디어 풀 폴더 분류·이동 (`src/modules/media-pool-folder-organize.mjs`)
  - `previewZoomPan` — 미리보기 줌·팬 (`src/modules/preview-zoom-pan.mjs`)
- BP까지 통합된 244개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다.
- 누적 구조(BQ): `src/modules/` **246**개 엔트리, `src/index.mjs` **246**개 네임스페이스 export(중복 0·런타임 키 246개 고유·export 대상 파일 누락 0), `tests/` **247**개 엔트리, `docs/modules/` **246**개 문서.
- 전체 테스트: `node --test` **6216/6216 통과, 실패 0, EXIT:0** (BP 6177 + 신규 2개 테스트 39).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (246개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 집중 재실행: **39/39 통과, 실패 0, EXIT:0** (폴더 정리 17 + 줌·팬 22).
- 미완료로 제외한 신규 모듈: 없음.
- 중복이라 제외한 완료 단위: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(통합 2개 단위 원본 로그 모두 `EXIT:0`, 원본 테스트 재실행도 통과).
- `INTEGRATION.md` 최상단에 배치 BQ 절을 추가해 신규 2개 모듈의 본체 연결 지점과 누적 246개 구조를 명시했다.
- BP 독립 검수(`monta-review-batch-bp`) 판정: 통과, 수정 필요 0, BP 검수 지적 수정 커밋 없음(`monta-fix-batch-bp-review` 없음).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BP 보고서 커밋 `1c1c24d` 2026-12-19 17:37, BP 독립 검수 보고서 2026-12-19 17:39(판정: 통과, 차단 사유 없음, 수정 필요 항목 없음).
- 탐색 대상: `~/cb-work/` 전체에서 2026-12-19 17:36:30 이후 생성·갱신된 `monta-*` 디렉토리, `logs/`, `prompts/` (logs/prompts 제외).
- BP(17:37) 이후 갱신된 모듈·통합·검수 산출물:
  - `monta-media-pool-folder-organize-ui-prep/` (프롬프트 17:39, 모듈·테스트·문서 17:40~17:42, 로그 17:42) — 미디어 풀 폴더 정리 모듈 1개, 로그 `EXIT:0`, 17/17 통과
  - `monta-preview-zoom-pan-ui-prep/` (프롬프트 17:42, 모듈·테스트·문서 17:44~17:46, 로그 17:46) — 미리보기 줌·팬 모듈 1개, 로그 `EXIT:0`, 22/22 통과
  - `monta-review-batch-bp/` (17:39) — BP 독립 검수 보고서만 존재(모듈 아님, 지적 수정 커밋 없음)
  - `monta-integrate-batch-bq/` (17:46) — 본 배치 작업 저장소
  - `luna-screen-review-20261219/` (17:39) — 화면 검수 산출물(모듈 아님)
- BP 이후 완료 모듈은 위 2개 단위뿐이며 완료 증거가 있다. 미완료 모듈 없음, 중복 단위 없음.
- **BQ 신규 통합: 2개**, 미완료 제외 0개, 중복 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-media-pool-folder-organize-ui-prep` (`media-pool-folder-organize`) | `~/cb-work/logs/monta-media-pool-folder-organize-ui-prep.log` | 0 | `tests/media-pool-folder-organize.test.mjs` 17 | `mediaPoolFolderOrganize` |
| `monta-preview-zoom-pan-ui-prep` (`preview-zoom-pan`) | `~/cb-work/logs/monta-preview-zoom-pan-ui-prep.log` | 0 | `tests/preview-zoom-pan.test.mjs` 22 | `previewZoomPan` |

- 원본 `node --test` 재실행에서도 각각 17/17·22/22 통과·`EXIT:0` 확인(원본 로그의 `tests 17 / pass 17 / fail 0 / EXIT:0`, `tests 22 / pass 22 / fail 0 / EXIT:0`과 일치). `monta-media-pool-folder-organize-ui-prep/node-test.log`도 17/17·실패 0을 기록한다.
- 신규 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/...`를 가리키도록 import 경로만 조정했고(각 1줄), 테스트 내용·개수는 원본과 동일하다.
- BP까지 통합된 244개 모듈은 BP 기준선(`1c1c24d`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bq-test.log`)

```
ℹ tests 6216
ℹ suites 0
ℹ pass 6216
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bq-index.log`)
- 신규 2개 집중 재실행 → **39/39 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bq-new.log`)
- 수치 정합: BP 6177 + 17 + 22 = **6216**.
- 구조 검증: `src/modules/` 246개, `tests/` 247개 엔트리, `docs/modules/` 246개, `src/index.mjs` export 246개, 런타임 키 246개 고유(중복 0), export 대상 파일 누락 0, `tests/index.test.mjs` 목록 246개와 런타임 키 완전 일치(목록 누락 0·초과 0).
- export 이름 충돌: 신규 네임스페이스 `mediaPoolFolderOrganize`·`previewZoomPan`은 기존 `src/index.mjs`·`tests/index.test.mjs` 목록에 없었고, 모듈 파일 경로 `media-pool-folder-organize`·`preview-zoom-pan`도 기존 `src/modules/`·`tests/`·`docs/modules/`와 겹침 0건. 모듈 내부 export 식별자는 네임스페이스로 격리된다.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `mediaPoolFolderOrganize` | `src/modules/media-pool-folder-organize.mjs` | `tests/media-pool-folder-organize.test.mjs` (17개) | `docs/modules/media-pool-folder-organize.md` |
| `previewZoomPan` | `src/modules/preview-zoom-pan.mjs` | `tests/preview-zoom-pan.test.mjs` (22개) | `docs/modules/preview-zoom-pan.md` |

### 미디어 풀 폴더 분류·이동 (`mediaPoolFolderOrganize`)

- **데이터 계약**: 상태는 `{ version: 1, folders: [{ id, name, parentId, icon }], items: [{ id, folderId, used, clipCount }] }`. `folderId === null`은 내장 `미분류` 버킷, `parentId === null`은 최상위. 폴더 이름은 최대 20자로 정규화(공백 정리 포함). 입력 불변, 반환 동결, JSON 직렬화 가능.
- **폴더 트리·아이콘 UI**: `createFolder`/`renameFolder`/`deleteFolder`, `canMoveFolder`/`moveFolder`(자기 자신·하위 폴더 순환 `FOLDER_CYCLE` 차단), `moveItemsToFolder`(다중 선택, 이미 대상 폴더 항목·없는 항목 분리 보고, `null`이면 미분류 이동). `buildFolderTree`는 빈 폴더 표시 규칙 `show`(기본, `folder-empty` 아이콘·`0개`, 드롭 대상 유지)/`hide`(빈 하위 트리 상향식 숨김)를 지원하고 아이콘 중심 `display` 메타를 제공한다.
- **집계·직렬화**: `computeFolderCounts`(폴더별 항목·사용 중·미사용 수, 미분류, 합계), `serializeFolderState`/`deserializeFolderState`(버전 검증, 손상 시 오류 코드).
- **AI/API·레시피**: `runFolderOrganizeRecipe`가 `create-folder`/`rename-folder`/`delete-folder`/`move-folder`/`move-items`/`can-move-folder`/`summary`/`analyze`/`serialize`/`deserialize`를 예외 없이 `{ ok, action, state, result, error }`로 실행한다.
- **본체 연결**: 미디어 풀(MediaBin) 사이드바 트리·폴더 컨텍스트 메뉴·다중 선택 드래그 이동·AI/API 레시피에서 `project.assets`를 `items`로 매핑해 사용한다. 상세는 `INTEGRATION.md` 배치 BQ 절과 `docs/modules/media-pool-folder-organize.md`.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. DOM·파일 I/O는 호스트 어댑터 계층에 둔다.

### 미리보기 줌·팬 (`previewZoomPan`)

- **데이터 계약**: 뷰포트/소스 `{ sourceWidth, sourceHeight, viewportWidth, viewportHeight }`, 상태 `{ version: 1, scope: 'preview-only', affectsRenderOutput: false, scale, offsetX, offsetY, presetId }`. 크기/오프셋은 CSS px, 입력 불변, 상태 전이는 새 JSON 직렬화 가능 객체 반환.
- **배율·앵커·팬**: `PREVIEW_ZOOM_PRESETS`(맞춤/50/100/200/400%), `computeFitScale`(contain 맞춤), `clampZoomScale`(맞춤 ~ 400%), `computePanLimits`/`clampPanOffset`(영상이 화면 밖으로 이탈하지 않음), `computeAnchoredZoom`/`computeCursorAnchoredZoom`/`computeCenterAnchoredZoom`(앵커 소스 픽셀 유지 후 팬 한계 클램프), `stepPreviewZoom`/`applyPreviewZoomPreset`/`setPreviewZoomScale`/`panPreviewBy`/`panPreviewTo`/`resetPreviewZoomFit`, `isFitPreviewZoom`.
- **아이콘 UI·렌더 분리**: `getPreviewZoomDisplay`(작은 아이콘·배율 표시), `getPreviewZoomRenderSeparation`(`scope: 'preview-only'`, `affectsRenderOutput: false`, 렌더 변환 identity 반환으로 렌더 출력 좌표 무영향).
- **AI/API·직렬화**: `executePreviewZoomPanCommand`(`setPreset`/`zoomIn`/`zoomOut`/`zoomTo`/`panBy`/`panTo`/`fit`/`resetFit`), `runPreviewZoomPanRecipe`(첫 차단 단계 중단), `serializePreviewZoomPanState`/`deserializePreviewZoomPanState`(손상 입력 시 `null`).
- **본체 연결**: 미리보기 패널(`ViewerPanel.svelte`), 세션 뷰 저장·복원(`EditorShell.svelte`), AI/API(`api.ts`)에서 명령·레시피 JSON으로 호출한다. 상세는 `INTEGRATION.md` 배치 BQ 절과 `docs/modules/preview-zoom-pan.md`.
- **플랫폼 경계**: OS·경로·인코더·단축키 의존 없음. 맥 전용 부분 없음. CSS px 단위로 macOS/Windows/Linux 어댑터에서 동일하게 동작하며 실제 픽셀 크기 산출·아이콘 매핑·단축키·파일 경로는 호스트 계층에 둔다.

## 3. 제외 사유

| 단위 | 사유 |
|---|---|
| 미완료 모듈 | 없음. |
| 중복 모듈 | 없음. |

## 4. GLM 사후 검수 인계

- 이 통합 결과는 **OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`) 사후 검수 대상**이다. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
