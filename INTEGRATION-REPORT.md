# 몬타컷 완료 모듈 브랜치 통합 배치 BG 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bg` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BF 통합 (`cb/integrate-20261219-bf`, HEAD `3caaea3`, 누적 224모듈·5672/5672)
- 통합 브랜치: `cb/integrate-20261219-bg`
- 통합 커밋: `0c6a33b660e332da4903fe456ea4eed58022c366` (`feat: integrate batch BG completed module (timeline zoom preset fit)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BF 로컬 저장소 기반 독립 브랜치 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 BF 이후 완료된 신규 모듈 1개(타임라인 줌 프리셋·전체 보기 맞춤)를 통합했다.**

- 신규 통합 모듈: **1개**
  - `timelineZoomPresetFit` (`src/modules/timeline-zoom-preset-fit.mjs`)
- 누적 구조: `src/modules/` **225**개 엔트리, `src/index.mjs` **225**개 네임스페이스 export(중복 0·런타임 키 225개 중복 0·export 대상 파일 누락 0), `tests/` **226**개 엔트리, `docs/modules/` **225**개 문서.
- 전체 테스트: `node --test` **5689/5689 통과, 실패 0, EXIT:0** (BF 5672 + 신규 모듈 테스트 16 + index 스모크 1).
- `tests/index.test.mjs` + 신규 모듈 테스트 단독: **242/242 통과, 실패 0, EXIT:0** (index 226 + 모듈 16).
- `INTEGRATION.md` 최상단에 배치 BG 절을 추가해 신규 모듈의 본체 연결 지점을 명시했다.
- GLM BC 사후 검수 지적(배치 BA·AZ 절의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장) 잔존 0건을 grep으로 재확인했다(아래 5절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 13:39~13:45 KST (BF 보고서 커밋 13:30 이후)
- 탐색 대상: `~/cb-work/` 전체. BF 보고서 커밋 이후 생성·갱신된 항목:
  - `monta-timeline-zoom-preset-fit-ui-prep/` (13:36~13:39): `INTEGRATION.md` + `package.json` + `src/modules/timeline-zoom-preset-fit.mjs` + `src/modules/timeline-zoom-preset-fit.test.mjs` — **완료 신규 모듈 1개**
  - `monta-integrate-batch-bf/` (13:28): 기준 BF 저장소 — 모듈 아님
  - `monta-integrate-batch-bg/` (13:39): 본 작업 저장소
  - `logs/`, `prompts/`: 실행 로그·지시서 — 모듈 아님
- **BF 이후 새로 완료된 모듈: 1개**. BF에 이미 통합된 224개(A~BF)는 재통합하지 않았다.

### 1-2. 완료 증거·failed 처리

| 원본 디렉토리 | 로그 테스트 결과 | EXIT | 원본 모듈 테스트 수 |
|---|---|---|---|
| `monta-timeline-zoom-preset-fit-ui-prep` | tests 16 / pass 16 / fail 0 | 0 | 16 |

- 원본 로그: `~/cb-work/logs/monta-timeline-zoom-preset-fit-ui-prep.log` — `tests 16, pass 16, fail 0` 및 `EXIT:0`.
- 원본 디렉토리에서 통합 전 재실행: `node --test` **16/16 통과, 실패 0, EXIT:0**.
- 통합 후 신규 모듈 테스트 단독 실행은 아래 focused 실행에 포함(16개 모듈 테스트 + 226개 index 테스트 = 242/242 통과, 실패 0, EXIT:0, 로그 `/tmp/batch-bg-focused.log`).
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(정상 완료).
- 기존 224개 통합분은 BF 기준 그대로 유지(내용 변경 0).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bg-test.log`)

```
ℹ tests 5689
ℹ suites 0
ℹ pass 5689
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

`tests/timeline-zoom-preset-fit.test.mjs` + `tests/index.test.mjs` 단독 재실행: **242/242 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bg-focused.log`)

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `timelineZoomPresetFit` | `src/modules/timeline-zoom-preset-fit.mjs` | `tests/timeline-zoom-preset-fit.test.mjs` (16개) | `docs/modules/timeline-zoom-preset-fit.md` |

### 타임라인 줌 프리셋·전체 보기 맞춤 (`timelineZoomPresetFit`)

- **진입 지점**: 프로젝트 열기·타임라인 뷰포트 확정 시 `projectDurationSec`(초)과 `viewportWidthPx`를 넘겨 `createZoomState({ projectDurationSec, viewportWidthPx })`로 상태를 만든다. 저장된 값이 있으면 `deserializeZoomState(jsonOrObject)` 결과를 우선 사용한다.
- **아이콘 툴바·프리셋**: 확대/축소 아이콘은 `executeZoomCommand(state, { type: 'zoomIn'|'zoomOut', playheadSec })`, 전체 맞춤 아이콘은 `{ type: 'fitAll' }`에 연결한다. 프리셋 메뉴(`전체`·`1분`·`30초`·`10초`·`1초`)는 `ZOOM_PRESETS`/`ZOOM_PRESET_IDS`로 렌더하고 `{ type: 'setPreset', presetId, playheadSec }` 또는 `applyZoomPreset(state, presetId, playheadSec)`를 호출한다. 현재 프리셋 하이라이트는 `findNearestZoomPresetForState(state)`를 쓴다.
- **선택 구간·클립 맞춤**: 선택 클립 목록을 `{ startSec, endSec }`로 매핑해 `{ type: 'fitClips', clips, paddingPx }` 또는 `fitZoomStateClips(state, clips, { paddingPx })`를 호출한다. 선택 구간 맞춤은 `{ type: 'fitRange', range, paddingPx }` / `fitZoomStateRange(state, range, { paddingPx })`이며 `start`/`end` 키와 역순 입력도 정규화된다. 패딩이 뷰포트 폭을 모두 소모하면 `RangeError`다.
- **렌더러·스크롤**: 결과 `state.pxPerSec`·`state.scrollPx`를 그대로 적용하고 현재 보이는 시간 구간은 `getZoomVisibleRange(state)`(`startSec`·`endSec`·`spanSec`)로 표시한다. 재생헤드 화면 위치를 유지하는 줌 보정은 `computePlayheadAnchoredZoom`이 담당하며 `clamped`로 경계 보정 여부를 알려준다. 프레임 기반 본체 어댑터는 호스트에서 `sec = frame / fps`로 변환해 전달한다.
- **방어·저장/복원·AI**: `projectDurationSec`/`viewportWidthPx`/`pxPerSec`는 0 이하·NaN·비숫자를 거부하고, 널 클립 항목·0 이하 길이·음수 시작도 거부한다. 저장은 `serializeZoomState(state)`, 복원은 `deserializeZoomState(jsonOrObject)`(손상 입력은 `null`, schema `version: 1`). AI/API는 `executeZoomCommand(state, command)`·`runZoomRecipe(state, stepsOr{steps})`로 UI와 같은 순수 전이를 호출하며, 차단 시 `blocked.code`(`ZOOM_BLOCK_REASONS`)와 원본 `state` 참조를 유지한다. 명령 타입은 `setPreset`·`zoomIn`·`zoomOut`·`zoomTo`·`fitAll`·`fitRange`·`fitClips`다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(시간=초, 크기=px 순수 JS, 맥 전용 부분 없음). 프레임 변환·아이콘 매핑·경로·단축키는 호스트 어댑터 경계에 둔다.

## 3. 누적 구조·충돌 확인

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 225 | BF 224 + 신규 1 |
| `src/index.mjs` 네임스페이스 export | 225 | 중복 0, 런타임 키 225개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 226 | BF 225 + 신규 모듈 테스트 1 |
| `docs/modules/` 보존 문서 | 225 | BF 224 + 신규 1 |

- 기존 네임스페이스와 충돌하지 않도록 신규 모듈은 `timelineZoomPresetFit`로 export했다. 기존 `timelineZoomScroll`(`timeline-zoom-scroll.mjs`)과 파일명·네임스페이스 충돌 0.
- `tests/index.test.mjs` 네임스페이스 목록과 `src/index.mjs` export 목록이 정확히 일치(225개, diff 0).
- 신규 모듈 소스는 원본과 바이트 동일(`cmp` 일치), 테스트는 import 경로 1줄만 `../src/modules/`로 조정, 보존 문서는 원본 `INTEGRATION.md` 바이트 동일.
- 신규 모듈 소스·테스트·문서·`INTEGRATION.md`에 개인 절대 경로 없음(grep `/Users/|gudossi` 0건).

## 4. 제외 사유

| 대상 | 판정 | 사유 |
|---|---|---|
| `monta-integrate-batch-bf/` | 제외 | 기준 BF 저장소(모듈 아님) |
| `monta-integrate-batch-bg/` | 제외 | 본 작업 저장소 |
| `logs/`, `prompts/` | 제외 | 실행 로그·지시서(모듈 아님) |
| 기존 A~BF 통합 224개 | 제외(중복) | A~BF에 이미 통합됨 |
| 미완료 모듈 | 없음 | BF 이후 신규 모듈 후보 1개 모두 완료·테스트 통과 |

## 5. GLM BC 사후 검수 지적 확인 (문서 확인, 추가 수정 없음)

- 지적: `INTEGRATION.md` 배치 BA 절·AZ 절의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장.
- 확인: BE에서 배치 BA·AZ 절(및 동일 표현이 있던 AX 절)이 BB·BC 절 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다`로 이미 교체되어 있었다. BG에서도 잔존 여부만 확인했고 추가 문구 수정은 하지 않았다(신규 BG 절도 동일 정정 문구 사용).
- grep 증거 (`INTEGRATION.md`):
  - `grep -c '모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM' INTEGRATION.md` → **0**
  - `grep -c 'DOM·프레임워크·Node I/O 의존 없는 순수 ESM' INTEGRATION.md` → **0**
  - 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(`node:`/`process`)를 사용한다` 확인.

## 6. GLM 사후 검수 대상 표시

- **검수 대상**: 본 배치 BG 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bg`
  - 통합 커밋: `0c6a33b660e332da4903fe456ea4eed58022c366`
  - 핵심 변경: 신규 모듈 1개(`src/modules/timeline-zoom-preset-fit.mjs`), 테스트 1개(`tests/timeline-zoom-preset-fit.test.mjs`), 보존 문서 1개(`docs/modules/timeline-zoom-preset-fit.md`), `src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`, `INTEGRATION-REPORT.md`
- **검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **통과 전 금지**: GLM 통과 전 본체 main 병합·push 금지.
- **검수 확인 포인트**: 신규 모듈 API·불변성·방어, export/네임스페이스 충돌 0, 전체 `node --test` 5689/5689, 개인 절대 경로 0, 본체 main 미변경, GLM BC 지적 과잉 표현 잔존 0.
