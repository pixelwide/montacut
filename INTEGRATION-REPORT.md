# 몬타컷 완료 모듈 브랜치 통합 배치 BL 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bl` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BK 통합 (`cb/integrate-20261219-bk`, HEAD `5c6cdda`, BK 독립 검수 통과·검수 지적 수정 커밋 없음)
- 통합 브랜치: `cb/integrate-20261219-bl`
- 통합 커밋: `f5d17332f23aa9f68b18a34644b4c3356f86bd26` (`feat: integrate batch BL completed modules (media pool unused indicator, timeline drop insert indicator)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BK `5c6cdda` 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**BK(검수 통과, 수정 커밋 없음) 이후 완료된 신규 모듈 2개를 중복 없이 BL에 통합했다.**

- BL 신규 통합 모듈: **2개**
  - `mediaPoolUnusedIndicator` — 미디어 풀 사용 중 표시·미사용 미디어 정리 안내 (`src/modules/media-pool-unused-indicator.mjs`)
  - `timelineDropInsertIndicator` — 타임라인 드롭 삽입 위치 표시 (`src/modules/timeline-drop-insert-indicator.mjs`)
- BK까지 통합된 233개 모듈은 기준선에 그대로 승계했으며 중복 통합하지 않았다. 특히 `mediaPoolUnusedCleanup`(미디어 풀 미사용 정리 선택 UI, `monta-media-pool-unused-cleanup-ui-prep.mjs`)은 BK에 이미 있으므로 이번 신규 2개와 다른 모듈이다.
- 누적 구조(BK 이후 합산): `src/modules/` **235**개 엔트리, `src/index.mjs` **235**개 네임스페이스 export(중복 0·런타임 키 235개 중복 0·export 대상 파일 누락 0), `tests/` **236**개 엔트리, `docs/modules/` **235**개 문서.
- 전체 테스트: `node --test` **5942/5942 통과, 실패 0, EXIT:0** (BK 5900 + `tests/media-pool-unused-indicator.test.mjs` 17 + `tests/timeline-drop-insert-indicator.test.mjs` 25).
- `tests/index.test.mjs` 단독: **233/233 통과, 실패 0, EXIT:0** (235개 네임스페이스 목록과 런타임 export 키 완전 일치 확인).
- 신규 모듈 2개 집중 재실행: **42/42 통과, 실패 0, EXIT:0**.
- 미완료로 제외한 신규 모듈: 없음.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 단위: 없음(두 단위 모두 로그 `EXIT:0`).
- `INTEGRATION.md` 최상단에 배치 BL 절을 추가해 두 모듈의 본체 연결 지점과 누적 235개 구조를 명시했다.
- GLM BC 사후 검수 지적(과잉 주장 "모든 모듈은 … Node I/O 의존 없는") 잔존 0건을 grep으로 재확인했다(아래 6절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 기준 BK 보고서 커밋 `5c6cdda` 2026-12-19 15:44, BK 독립 검수 보고서 2026-12-19 15:47(판정: 통과, 차단 사유 없음, BK 검수 지적 수정 커밋 없음, `monta-fix-batch-bk-review` 없음).
- 탐색 대상: `~/cb-work/` 전체 `monta-*` 디렉토리, `logs/`, `prompts/`.
- BK(15:44) 이후 갱신된 모듈·통합 산출물:
  - `monta-media-pool-unused-indicator-ui-prep/` (15:54~15:58) — 미디어 풀 사용 중 표시·미사용 정리 안내 모듈 1개, 로그 `EXIT:0`, `node-test.log` 17/17 통과
  - `monta-timeline-drop-insert-indicator-ui-prep/` (16:09~16:12) — 타임라인 드롭 삽입 위치 표시 모듈 1개, 로그 `EXIT:0`, 25/25 통과
  - `monta-review-batch-bk/` (15:47) — BK 독립 검수 보고서만 존재(모듈 아님)
  - `monta-integrate-batch-bl/` (16:12) — 본 배치 작업 저장소
- 15:44 이후 생성·갱신된 모듈 프롬프트는 위 2개뿐이며 둘 다 완료 증거가 있다. 미완료 모듈 없음.
- **BL 신규 통합: 2개** (`mediaPoolUnusedIndicator`, `timelineDropInsertIndicator`), 미완료 제외 0개.

### 1-2. 완료 증거·원본 테스트

| 원본/통합 단위 | 로그 | 로그 EXIT | 테스트 수 | 통합 네임스페이스 |
|---|---|---|---|---|
| `monta-media-pool-unused-indicator-ui-prep` (`media-pool-unused-indicator`) | `~/cb-work/logs/monta-media-pool-unused-indicator-ui-prep.log` | 0 | `tests/media-pool-unused-indicator.test.mjs` 17 | `mediaPoolUnusedIndicator` |
| `monta-timeline-drop-insert-indicator-ui-prep` (`timeline-drop-insert-indicator`) | `~/cb-work/logs/monta-timeline-drop-insert-indicator-ui-prep.log` | 0 | `tests/timeline-drop-insert-indicator.test.mjs` 25 | `timelineDropInsertIndicator` |

- 두 원본 저장소 모두 `node --test` 전원 통과·`EXIT:0` 로그 확인(`node-test.log` 17/17 포함).
- 모듈 소스·문서는 원본과 `cmp` 바이트 동일하게 보존했다. 테스트는 통합 위치(`tests/`)에서 `../src/modules/...`를 가리키도록 import 경로 1줄씩만 조정했고 테스트 내용·개수는 원본과 동일하다(각 17개·25개, diff 확인).
- BK까지 통합된 233개 모듈은 BK 기준선(`5c6cdda`)에 그대로 포함되어 있으며 소스·테스트·문서 변경 없음.

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bl-test.log`)

```
ℹ tests 5942
ℹ suites 0
ℹ pass 5942
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

- `node --test tests/index.test.mjs` → **233/233 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bl-index.log`)
- `node --test tests/media-pool-unused-indicator.test.mjs tests/timeline-drop-insert-indicator.test.mjs` → **42/42 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bl-new.log`)
- 수치 정합: BK 5900 + 미디어 풀 사용 표시 테스트 17 + 타임라인 드롭 표시 테스트 25 = 5942.
- 구조 검증: `src/modules/` 235개, `tests/` 236개 엔트리, `docs/modules/` 235개, `src/index.mjs` export 235개, 런타임 키 235개 중복 0, export 대상 파일 누락 0.

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `mediaPoolUnusedIndicator` | `src/modules/media-pool-unused-indicator.mjs` | `tests/media-pool-unused-indicator.test.mjs` (17개) | `docs/modules/media-pool-unused-indicator.md` |
| `timelineDropInsertIndicator` | `src/modules/timeline-drop-insert-indicator.mjs` | `tests/timeline-drop-insert-indicator.test.mjs` (25개) | `docs/modules/timeline-drop-insert-indicator.md` |

### 미디어 풀 사용 중 표시·미사용 미디어 정리 안내 (`mediaPoolUnusedIndicator`)

- **진입 지점**: `evaluateMediaPoolIndicator({ items, clips, selectedIds })`가 사용 집계(`usage`)와 미사용 정리 안내(`cleanup`)를 한 번에 반환한다.
- **사용 상태·아이콘 배지**: `used`/`unused`/`offline` 3상태와 오프라인 우선 배지(`icon`/`label`/`tone`/`ariaLabel`)를 제공한다.
- **정리 안내**: `planUnusedCleanup`이 전체 선택 아이콘 버튼, 혼합 선택 경고(`mixed`), 사용 중 제외 목록을 계산하며 `deletionPerformed: false`로 삭제는 수행하지 않는다.
- **AI/API**: `evaluateMediaPoolIndicator`, `runMediaPoolIndicatorRecipe` 제공.
- **플랫폼 경계**: 경로·인코더·단축키·OS 분기 없음. 오프라인 여부는 호스트가 항목 값으로 주입한다.

### 타임라인 드롭 삽입 위치 표시 (`timelineDropInsertIndicator`)

- **진입 지점**: `resolveDropInsertion(input)`이 포인터·레이아웃·미디어 목록으로 대상 트랙·삽입 시각·스냅·고스트·겹침을 계산한다.
- **삽입 상태·사유**: `insert-gap`/`insert-between`/`overwrite` 구분, `insertLine`·`ghosts`·`overlappingClips`, 실패 사유 코드(`outside-track`/`locked-track`/`incompatible-media` 등)를 반환한다.
- **미리보기·확정 일치**: `applyDropInsertion(input)`이 미리보기와 같은 계산 결과를 사용해 `tracks`·`placedClips`·Undo용 `changes`를 만든다.
- **AI/API**: `executeDropIndicatorCommand`, `runDropIndicatorRecipe` 제공.
- **플랫폼 경계**: 코어는 플랫폼 분기 없음. 키보드 표시/바인딩만 `PLATFORM_DROP_BINDINGS`·`getDropPlatformBindings()`에 분리(맥 기준 `Option`). px↔frame 변환은 호스트 주입.

### BK에서 승계된 모듈 (중복 통합 없음)

- BK 누적 233개 모듈 전체를 기준선 `5c6cdda`에서 그대로 승계했다. BK 신규 `clipBookmark`와 BJ 신규 5개(`stillFrameExport`, `missingFontSubstitute`, `projectCloseUnsavedDialog`, `mediaImportProgressCancel`, `exportCompleteReveal`)도 변경 없이 포함되어 있다.
- 본체 연결 지점은 `INTEGRATION.md`의 배치 BK·BJ 절과 `docs/modules/<문서>`에 보존되어 있다.

## 3. 제외 사유 기록

| 대상 | 처리 | 사유 |
|---|---|---|
| BK 통합 모듈 233개 | 중복 통합 안 함(기준선 승계) | 이미 `cb/integrate-20261219-bk` `5c6cdda`에 통합됨 |
| `monta-media-pool-unused-cleanup-ui-prep` (`mediaPoolUnusedCleanup`) | 중복 통합 안 함 | BK 기준선 `src/index.mjs`에 이미 export되어 있음 |
| BK 검수 지적 수정 커밋 | 없음 | BK 독립 검수 보고서 판정 "통과", 수정 필요 항목 0 |
| 미완료 신규 모듈 | 없음 | 15:44 이후 모듈 프롬프트·산출물은 완료된 2개뿐이며 둘 다 로그 `EXIT:0`·테스트 전원 통과 |

- 신규 모듈 파일·네임스페이스 겹침 0건. 공유 파일(`src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`)만 수정했다.

## 4. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `src/modules/media-pool-unused-indicator.mjs` | 신규 모듈(원본과 바이트 동일) |
| `src/modules/timeline-drop-insert-indicator.mjs` | 신규 모듈(원본과 바이트 동일) |
| `tests/media-pool-unused-indicator.test.mjs` | 모듈 테스트 17개(import 경로만 통합 위치로 조정) |
| `tests/timeline-drop-insert-indicator.test.mjs` | 모듈 테스트 25개(import 경로만 통합 위치로 조정) |
| `docs/modules/media-pool-unused-indicator.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `docs/modules/timeline-drop-insert-indicator.md` | 보존 문서(원본 INTEGRATION.md와 바이트 동일) |
| `src/index.mjs` | `mediaPoolUnusedIndicator`·`timelineDropInsertIndicator` export 추가(배치 BL 절) |
| `tests/index.test.mjs` | 네임스페이스 목록에 2개 추가 |
| `INTEGRATION.md` | 최상단 배치 BL 절 추가(누적 235개·두 모듈 연결 지점·플랫폼 경계) |
| `package.json` | 배치명 `monta-integrate-batch-bl` |
| `INTEGRATION-REPORT.md` | 본 보고서 |

## 5. 플랫폼 원칙·비밀·개인정보

- 두 신규 모듈은 DOM·프레임워크 의존 없는 순수 ESM이며 `node:`/`process`/`require` 의존이 없다. `timelineDropInsertIndicator`의 맥 기준 키보드 표시(`Option`)는 `PLATFORM_DROP_BINDINGS` 한곳에 분리했다.
- 맥 기준 개발 원칙에 따라 Windows/Linux 빌드·테스트는 수행하지 않았다.
- 신규 파일·추가 라인에 `/Users/`, `/home/`, `/Volumes/` 개인 절대 경로 0건.
- 비밀·인증·결제·개인정보 입력 없음.

## 6. GLM BC 사후 검수 지적 확인

`INTEGRATION.md`에서 grep 재확인:

- `grep -c '모든 모듈은' INTEGRATION.md` → `0`
- `grep -c 'DOM·프레임워크·Node I/O 의존 없는' INTEGRATION.md` → `0`
- 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` → `14`건(BK까지 13건 + BL 절 1)
- 과잉 주장 잔존 없음.

## 7. GLM 사후 검수 대상

- 검수 대상: 본 BL 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bl`
  - 통합 커밋: `f5d17332f23aa9f68b18a34644b4c3356f86bd26`
  - 기준선: `cb/integrate-20261219-bk` `5c6cdda` (기반 `cb/integrate-20261219-bj` `c2546d6`)
- 검수 경로: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- GLM 통과 전 본체 main 병합·push 금지.
- 확인 포인트: 신규 모듈 2개(`mediaPoolUnusedIndicator`, `timelineDropInsertIndicator`) 계약·연결 지점, BK 233개 모듈 중복 없음, 전체 5942/5942, index 233/233, 신규 42/42, export/네임스페이스 235개 중복 0·대상 파일 누락 0, 과잉 주장 잔존 0, 개인 절대 경로 0, 본체 main 미변경.
