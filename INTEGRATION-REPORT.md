# 몬타컷 완료 모듈 브랜치 통합 배치 BD 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bd` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BC 통합 (`cb/integrate-20261219-bc`, HEAD `6e1972b`, 2026-12-19 12:10, 누적 219모듈·5560/5560)
- 통합 브랜치: `cb/integrate-20261219-bd`
- 통합 커밋: `763fb358f5e5e7533d7c3e680c94d34a555454bc` (`feat: integrate batch BD completed module (track height collapse model)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BC 로컬 저장소 기반 독립 브랜치 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 BC 이후 완료된 신규 모듈 1개(트랙 높이·접기/펼치기 상태 모델)를 통합했다.**

- 신규 통합 모듈: **1개** — `trackHeightCollapseModel` (`src/modules/track-height-collapse.mjs`)
- 누적 구조: `src/modules/` **220**개 엔트리, `src/index.mjs` **220**개 네임스페이스 export(중복 0·런타임 키 220개 중복 0), `tests/` **221**개 엔트리, `docs/modules/` **220**개 문서.
- 전체 테스트: `node --test` **5575/5575 통과, 실패 0, EXIT:0** (BC 5560 + 신규 모듈 테스트 14 + index 스모크 1).
- `tests/index.test.mjs` 단독: **221/221 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 BD 절을 추가해 신규 모듈의 본체 연결 지점과 기존 배치 BC·BB·BA·AZ·AW·AX·AY 표를 명시했다.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 12:16~12:19 KST (BC 보고서 커밋 12:10 이후)
- 탐색 대상: `~/cb-work/` 전체. BC 보고서 커밋 이후 갱신·생성된 항목 확인 결과:
  - `monta-track-height-collapse-ui-prep/` (12:16): `INTEGRATION.md` + `track-height-collapse.mjs` + `track-height-collapse.test.mjs` — **완료 신규 모듈 1개**. 동봉된 `track-height-collapse-ui.mjs`는 이미 BC `src/modules/track-height-collapse-ui.mjs`와 동일(중복 통합 제외).
  - `monta-review-batch-bc/` (12:10): 검수 보고서(`REVIEW-REPORT.md`) — 모듈 아님
  - `monta-fix-batch-ba-review/` (12:01): 빈 작업 디렉토리 — 모듈 아님
  - `logs/`·`prompts/`: 실행 로그·지시서 — 모듈 아님
  - `monta-integrate-batch-bd/` (12:16): 본 작업 저장소
- `~/cb-work/`에서 BC 이후 갱신된 `INTEGRATION.md`는 `monta-track-height-collapse-ui-prep/INTEGRATION.md` 1개이며, 같은 시각의 신규 소스·테스트가 함께 존재한다.
- **BC 이후 새로 완료된 모듈: 1개** (`track-height-collapse`).

### 1-2. 완료 증거·failed 처리

- 원본 작업 로그 `~/cb-work/logs/monta-track-height-collapse-ui-prep.log`: `node --test` **tests 14 / pass 14 / fail 0**, `EXIT:0`.
- 원본 모듈 디렉토리에서 단독 재실행: `node --test track-height-collapse.test.mjs` → **14/14 통과, 실패 0, EXIT:0**.
- 통합 후 재실행: `node --test tests/track-height-collapse.test.mjs` → **14/14 통과, 실패 0, EXIT:0**.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(BC 이후 신규 실패 표시 단위 없음).
- 기존 219개 통합분은 BC 기준 그대로 유지(내용 변경 0, `track-height-collapse-ui.mjs` 재통합 안 함).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bd-test.log`)

```
ℹ tests 5575
ℹ suites 0
ℹ pass 5575
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

`tests/index.test.mjs` 단독 재실행: **221/221 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bd-index-test.log`)

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `trackHeightCollapseModel` | `src/modules/track-height-collapse.mjs` | `tests/track-height-collapse.test.mjs` (14개) | `docs/modules/track-height-collapse.md` |

### 트랙 높이·접기/펼치기 상태 모델 (`trackHeightCollapseModel`)

- **진입 지점**: 타임라인 트랙 목록을 `{ id, kind, height }`로 매핑해 `createTrackLayoutState(tracks, { timeline })`로 상태를 만들고, 저장 레이아웃이 있으면 `deserializeTrackHeightState` 결과를 우선 사용한다. `timeline`(클립 시작/길이·플레이헤드·선택)은 높이/접기 전이와 무관하게 보존된다.
- **헤더·툴바 아이콘**: `getTrackHeaderToggleModel(state, id)`의 `icon`/`ariaLabel`/`pressed`로 아이콘 버튼을 렌더하고 `toggleTrackLayoutCollapsed(state, id)`를 호출한다. 툴바는 `getTrackLayoutToolbarModel(state)`의 `collapseAll`/`expandAll`을 `collapseAllTrackLayouts`/`expandAllTrackLayouts`에 연결하고, 솔로 보기는 `soloExpandTrackLayout(state, id)`를 사용한다.
- **높이·접기 규칙**: `setTrackLayoutHeight(state, id, px)`는 `[minHeight, maxHeight]`로 클램프하고, 접힌 높이는 `collapsedHeight` 고정, 펼치면 `restoreHeight` 복원. `NaN·0·음수·Infinity·비숫자·없는 id`는 원본 상태 유지, 중복 호출은 같은 참조 반환(no-op).
- **저장/복원·AI**: `serializeTrackHeightState` ↔ `deserializeTrackHeightState`(schema v1), `executeTrackLayoutCommand` / `runTrackLayoutRecipe`로 UI와 같은 순수 전이를 공유한다. 명령 타입은 `TRACK_LAYOUT_COMMAND_TYPES`를 따른다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(px·플레인 JSON). 경로·단축키·아이콘 매핑은 호스트 어댑터 경계에 둔다. macOS 기준 개발·검증만 수행하고 Windows/Linux 빌드·테스트는 하지 않는다.

## 3. 누적 구조·충돌 확인

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 220 | BC 219 + 신규 1 |
| `src/index.mjs` 네임스페이스 export | 220 | 중복 0, 런타임 키 220개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 221 | BC 220 + 신규 모듈 테스트 1 |
| `docs/modules/` 보존 문서 | 220 | BC 219 + 신규 1 |

- 기존 네임스페이스 `trackHeightCollapse`(`track-height-collapse-ui.mjs`)와 충돌하지 않도록 신규 모듈은 `trackHeightCollapseModel`로 export했다. 두 모듈은 API·상태 계약이 별개이며 원본 계약을 보존했다.
- 신규 모듈 소스·테스트·문서·`INTEGRATION.md`에 개인 절대 경로 없음.

## 4. 제외 사유

| 대상 | 판정 | 사유 |
|---|---|---|
| `monta-track-height-collapse-ui-prep/track-height-collapse-ui.mjs` | 제외(중복) | BC `src/modules/track-height-collapse-ui.mjs`와 내용 동일, 기존 `trackHeightCollapse`로 이미 통합됨 |
| `monta-review-batch-bc/` | 제외 | 검수 보고서만 존재(모듈 아님) |
| `monta-fix-batch-ba-review/` | 제외 | 빈 작업 디렉토리(모듈 없음) |
| `logs/`, `prompts/` | 제외 | 실행 로그·지시서(모듈 아님) |
| `monta-integrate-batch-bd/` | 제외 | 본 작업 저장소 |
| 미완료 모듈 | 없음 | BC 이후 신규 모듈 후보 자체가 완료 1개뿐 |

## 5. GLM 사후 검수 대상 표시

- **검수 대상**: 본 배치 BD 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bd`
  - 통합 커밋: `763fb358f5e5e7533d7c3e680c94d34a555454bc`
  - 핵심 변경: `src/modules/track-height-collapse.mjs`, `src/index.mjs`(`trackHeightCollapseModel`), `tests/track-height-collapse.test.mjs`, `tests/index.test.mjs`, `docs/modules/track-height-collapse.md`, `INTEGRATION.md`, `INTEGRATION-REPORT.md`
- **검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **통과 전 금지**: GLM 통과 전 본체 main 병합·push 금지.
- **검수 확인 포인트**: 신규 모듈 API·불변성·방어(클램프/no-op), `trackHeightCollapse`와의 네임스페이스 충돌 0, 전체 `node --test` 5575/5575, 개인 절대 경로 0, 본체 main 미변경.
