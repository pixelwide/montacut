# 몬타컷 완료 모듈 브랜치 통합 배치 BK 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bk` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BJ 통합 (`cb/integrate-20261219-bj`, HEAD `c2546d6`, BJ 검수 지적 수정 커밋 없음·독립 검수 통과)
- 통합 브랜치: `cb/integrate-20261219-bk`
- 통합 커밋: `7aaa1a6ca229caac903725b25ba0f52a64964c62` (`feat: integrate batch BK gudori clip bookmark module`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BJ `c2546d6` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BJ(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈은 구돌이 클립 북마크 통합 결과 1개이며, 중복 없이 BK에 합쳤다.**

- BK 신규 통합 모듈: **1개**
  - `clipBookmark` — 구돌이 클립 북마크 (`src/modules/clip-bookmark.mjs`)
- BJ에서 이미 통합된 모듈 5개(`stillFrameExport`, `missingFontSubstitute`, `projectCloseUnsavedDialog`, `mediaImportProgressCancel`, `exportCompleteReveal`)는 기준선에 포함되어 있으며 중복 통합하지 않았다.
- 누적 구조(BJ 이후 합산): `src/modules/` **233**개 엔트리, `src/index.mjs` **233**개 네임스페이스 export(중복 0·런타임 키 233개 중복 0·export 대상 파일 누락 0), `tests/` **234**개 엔트리, `docs/modules/` **233**개 문서.
- 전체 테스트: `node --test` **5900/5900 통과, 실패 0, EXIT:0** (BJ 5872 + 통합 `tests/clip-bookmark.test.mjs` 14 + 원본 소스 위치 `scripts/clip-bookmark/clip-bookmark.test.mjs` 14).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0**.
- 클립 북마크 테스트 2개 집중 재실행: **28/28 통과, 실패 0, EXIT:0**.
- 미완료로 제외한 신규 모듈: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(구돌이 클립 북마크 통합은 로그 `EXIT:0`).
- 구돌이 클립 북마크 통합 결과는 BJ 보고서에서 "구돌이 통합 단위이므로 BJ 중복 통합 제외"로 기록되어 있었고, BJ 브랜치에는 없었다. 따라서 BK에서 1회만 통합했다.
- `INTEGRATION.md` 최상단에 배치 BK 절을 추가해 `clipBookmark`의 본체 연결 지점과 누적 233개 구조를 명시했다.
- GLM BC 사후 검수 지적(과잉 주장 "모든 모듈은 … Node I/O 의존 없는") 잔존 0건을 grep으로 재확인했다(아래 6절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BJ 보고서 커밋 `c2546d6` 2026-12-19 15:22, BJ 독립 검수 보고서 2026-12-19 15:41(판정: 통과, 차단 사유 없음, BJ 검수 지적 수정 커밋 없음).
- 탐색 대상: `~/cb-work/` 전체 `monta-*` 디렉토리, `logs/`, `prompts/`.
- BJ(15:22) 이후 갱신된 모듈·통합 산출물:
  - `monta-integrate-gudori-bookmark/` (15:12~15:15) — 구돌이 클립 북마크 모듈 1개 통합(`clipBookmark`), 로그 `EXIT:0`
  - `monta-review-batch-bj/` (15:41) — BJ 독립 검수 보고서만 존재(모듈 아님)
  - `monta-integrate-batch-bk/` (15:41) — 본 배치 작업 저장소
  - `monta-fix-batch-bi-review/` (14:56) — BI 검수 지적 수정 저장소(이미 BJ 기준선 `b0fc83a`에 포함)
  - `monta-review-batch-bh/` (14:57) — 독립 검수 저장소(모듈 아님)
- 15:00 이후 새로 완료된 별도 모듈 프롬프트·로그 없음(신규 모듈 후보는 구돌이 클립 북마크 1개뿐).
- **BK 신규 통합: 1개** (`clipBookmark`), 미완료 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-integrate-gudori-bookmark` (`clip-bookmark`) | `~/cb-work/logs/monta-integrate-gudori-bookmark.log` | 0 | `tests/clip-bookmark.test.mjs` 14 + `scripts/clip-bookmark/clip-bookmark.test.mjs` 14 = 28 | `clipBookmark` |

- 구돌이 통합 저장소 기준 전체 테스트 5778/5778 통과·`EXIT:0` 로그 확인.
- 원본 소스 위치 `scripts/clip-bookmark/` 3개 파일(`clip-bookmark.mjs`, `clip-bookmark.test.mjs`, `INTEGRATION.md`)과 통합 위치 `src/modules/clip-bookmark.mjs`·`tests/clip-bookmark.test.mjs`·`docs/modules/clip-bookmark.md`를 구돌이 통합 저장소와 `cmp` 바이트 동일하게 보존했다.
- BJ 통합 5개 모듈은 BJ 기준선(`c2546d6`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bk-test.log`)

```
ℹ tests 5900
ℹ suites 0
ℹ pass 5900
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bk-index.log`)
- `node --test tests/clip-bookmark.test.mjs scripts/clip-bookmark/clip-bookmark.test.mjs` → **28/28 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bk-bookmark.log`)
- 수치 정합: BJ 5872 + 통합 클립 북마크 테스트 14 + 원본 소스 위치 클립 북마크 테스트 14 = 5900.
- 구조 검증: `src/modules/` 233개, `tests/` 234개 엔트리, `docs/modules/` 233개, `src/index.mjs` export 233개, 런타임 키 233개 중복 0, export 대상 파일 누락 0.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `clipBookmark` | `src/modules/clip-bookmark.mjs` | `tests/clip-bookmark.test.mjs` (14개), `scripts/clip-bookmark/clip-bookmark.test.mjs` (14개) | `docs/modules/clip-bookmark.md` |

### 구돌이 클립 북마크 (`clipBookmark`)

- **진입 지점**: `createBookmarkState()` → `{ version: 1, bookmarks: [] }`. 타임라인/프로젝트 상태의 `clipBookmarks` 슬롯에 보관하고 모든 변경 함수의 반환 state로 교체한다(입력 불변).
- **아이콘 중심 UI**: 클립 모서리 북마크 아이콘은 `isBookmarked(state, clipId)`로 표시하고 클릭 시 `toggleBookmark(state, clip)`를 호출한다. `getBookmarkUiModel(state)`의 `count`·`bookmarkedIds`·`bookmarks[].icon`·`ariaLabel`을 그대로 툴바·목록에 매핑한다.
- **CRUD·색상·메모**: `addBookmark`(동일 `clipId`는 중복 추가 대신 갱신)·`removeBookmark`·`updateBookmark`·`renameBookmark`·`setBookmarkColor`·`setBookmarkNote`·`clearBookmarks`. 색상 프리셋은 `BOOKMARK_COLOR_PRESETS`, 잘못된 색상은 `yellow` 폴백, 메모는 trim 후 200자 절단.
- **탐색**: `findNextBookmark(state, playheadMs)` / `findPreviousBookmark(state, playheadMs)`로 다음/이전 북마크의 `startMs`로 플레이헤드를 이동한다. 타임라인 순서는 `startMs` 기준 정렬.
- **저장/복원·AI**: `serializeBookmarks(state)` / `deserializeBookmarks(jsonOrObject)`(schema version 1, 손상 JSON 폴백, 중복 `clipId` 제거). AI/API는 `executeBookmarkCommand` / `runBookmarkRecipe`, 명령 타입은 `CLIP_BOOKMARK_COMMAND_TYPES`.
- **플랫폼 경계**: DOM·프레임워크·I/O 의존 없는 순수 ESM(플레인 JSON·숫자 ms). 아이콘 에셋·단축키 매핑은 호스트 어댑터 경계에 둔다. Windows/Linux 빌드·테스트는 수행하지 않는다.

### BJ에서 승계된 모듈 5개 (중복 통합 없음)

| 네임스페이스 | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `stillFrameExport` | `src/modules/still-frame-export.mjs` | `tests/still-frame-export.test.mjs` (27) | `docs/modules/still-frame-export.md` |
| `missingFontSubstitute` | `src/modules/missing-font-substitute.mjs` | `tests/missing-font-substitute.test.mjs` (24) | `docs/modules/missing-font-substitute.md` |
| `projectCloseUnsavedDialog` | `src/modules/project-close-unsaved-dialog.mjs` | `tests/project-close-unsaved-dialog.test.mjs` (29) | `docs/modules/project-close-unsaved-dialog.md` |
| `mediaImportProgressCancel` | `src/modules/media-import-progress-cancel.mjs` | `tests/media-import-progress-cancel.test.mjs` (24) | `docs/modules/media-import-progress-cancel.md` |
| `exportCompleteReveal` | `src/modules/export-complete-reveal.mjs` | `tests/export-complete-reveal.test.mjs` (13) | `docs/modules/export-complete-reveal.md` |

- 본체 연결 지점은 `INTEGRATION.md`의 배치 BJ 절과 `docs/modules/<문서>`에 보존되어 있다.

## 3. 제외 사유 기록

| 대상 | 처리 | 사유 |
|---|---|---|
| BJ 통합 모듈 5개 | 중복 통합 안 함(기준선 승계) | 이미 `cb/integrate-20261219-bj` `e6b287b`에 통합됨 |
| 구돌이 클립 북마크 이전 상태 | BK에서 1회 통합 | BJ 보고서에는 별도 구돌이 통합 단위로 제외 기록, BJ 브랜치에는 미포함 → BK에서 중복 없이 합침 |
| BJ 검수 지적 수정 커밋 | 없음 | BJ 독립 검수 보고서 판정 "통과", 차단·수정 필요 항목 0(경미 보완 권장 2건은 보고서 표현 참고) |
| 미완료 신규 모듈 | 없음 | 15:00 이후 완료된 신규 모듈 후보는 구돌이 클립 북마크 1개뿐이며 완료 증거 확보 |

- 구돌이 통합 저장소는 별도 저장소에서 동일 브랜치명 `cb/integrate-20261219-bj`를 사용했으나, BK는 BJ 기준선 위에 모듈 파일·문서·테스트·스크립트와 공유 파일(`src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`)을 텍스트 병합했다. 모듈 파일·네임스페이스 겹침 0건.

## 4. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `src/modules/clip-bookmark.mjs` | 신규 모듈(구돌이 통합본과 바이트 동일) |
| `tests/clip-bookmark.test.mjs` | 모듈 테스트 14개(구돌이 통합본과 바이트 동일) |
| `docs/modules/clip-bookmark.md` | 보존 문서(구돌이 통합본과 바이트 동일) |
| `scripts/clip-bookmark/clip-bookmark.mjs` | 원본 소스 위치 모듈 |
| `scripts/clip-bookmark/clip-bookmark.test.mjs` | 원본 소스 위치 테스트 14개 |
| `scripts/clip-bookmark/INTEGRATION.md` | 원본 소스 위치 연결 문서 |
| `src/index.mjs` | `export * as clipBookmark` 추가(배치 BK 절) |
| `tests/index.test.mjs` | 네임스페이스 목록에 `clipBookmark` 추가 |
| `INTEGRATION.md` | 최상단 배치 BK 절 추가(누적 233개·연결 지점·플랫폼 경계) |
| `package.json` | 배치명 `monta-integrate-batch-bk` |
| `INTEGRATION-REPORT.md` | 본 보고서 |

## 5. 플랫폼 원칙·비밀·개인정보

- `clipBookmark`는 DOM·프레임워크·I/O 의존 없는 순수 ESM이며 플랫폼 분기 코드가 없다. 아이콘 에셋·단축키는 호스트 어댑터 경계에 둔다.
- 맥 기준 개발 원칙에 따라 Windows/Linux 빌드·테스트는 수행하지 않았다.
- 신규 파일·추가 라인에 `/Users/`, `/home/`, `/Volumes/` 개인 절대 경로 0건.
- 비밀·인증·결제·개인정보 입력 없음.

## 6. GLM BC 사후 검수 지적 확인

`INTEGRATION.md`에서 grep 재확인:

- `grep -c '모든 모듈은' INTEGRATION.md` → `0`
- `grep -c 'DOM·프레임워크·Node I/O 의존 없는' INTEGRATION.md` → `0`
- 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` → `13`건(BJ까지 12건 + BK 절 1)
- 과잉 주장 잔존 없음.

## 7. GLM 사후 검수 대상

- 검수 대상: 본 BK 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bk`
  - 통합 커밋: `7aaa1a6ca229caac903725b25ba0f52a64964c62`
  - 기준선: `cb/integrate-20261219-bj` `c2546d6` (기반 `cb/integrate-20261219-bi` `b0fc83a`)
- 검수 경로: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 확인 포인트: 신규 모듈 1개(`clipBookmark`) 계약·연결 지점, BJ 5개 모듈 중복 없음, 전체 5900/5900, index 233/233, 클립 북마크 28/28, export/네임스페이스 233개 중복 0·대상 파일 누락 0, 과잉 주장 잔존 0, 개인 절대 경로 0, 본체 main 미변경.
