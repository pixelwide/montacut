# 몬타컷 완료 모듈 브랜치 통합 배치 BE 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-be` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BD 통합 (`cb/integrate-20261219-bd`, HEAD `460883e`, 누적 220모듈·5575/5575)
- 통합 브랜치: `cb/integrate-20261219-be`
- 통합 커밋: `57c1b3b878c662bf1bed7f4a4610b78aeaf62a20` (`feat: integrate batch BE completed modules (media pool, multicam, clip paste)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BD 로컬 저장소 기반 독립 브랜치 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 BD 이후 완료된 신규 모듈 3개(미디어 풀 검색·필터·정렬, 멀티캠 앵글 전환, 클립 복제·붙여넣기 위치 규칙)를 통합했다.**

- 신규 통합 모듈: **3개**
  - `mediaPoolSearchFilterSort` (`src/modules/media-pool-search-filter-sort.mjs`)
  - `multicamAngleSwitch` (`src/modules/multicam-angle-switch.mjs`)
  - `clipDuplicatePasteOffset` (`src/modules/clip-duplicate-paste-offset.mjs`)
- 누적 구조: `src/modules/` **223**개 엔트리, `src/index.mjs` **223**개 네임스페이스 export(중복 0·런타임 키 223개 중복 0), `tests/` **224**개 엔트리, `docs/modules/` **223**개 문서.
- 전체 테스트: `node --test` **5642/5642 통과, 실패 0, EXIT:0** (BD 5575 + 신규 모듈 테스트 64 + index 스모크 3).
- `tests/index.test.mjs` 단독: **224/224 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 BE 절을 추가해 신규 모듈 3개의 본체 연결 지점을 명시했고, GLM BC 사후 검수 지적에 따라 배치 BA·AZ 절(및 동일 표현이 있던 AX 절)의 과잉 표현을 BB·BC 절 정정 문구로 교체했다.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 12:58~13:00 KST (BD 보고서 커밋 12:19 이후)
- 탐색 대상: `~/cb-work/` 전체. BD 보고서 커밋 이후 생성·갱신된 항목:
  - `monta-media-pool-search-filter-sort-ui-prep/` (12:32): `INTEGRATION.md` + `media-pool-search-filter-sort.mjs` + `media-pool-search-filter-sort.test.mjs` — **완료 신규 모듈 1개**
  - `monta-multicam-angle-switch-ui-prep/` (12:44): `INTEGRATION.md` + `package.json` + `src/modules/multicam-angle-switch.mjs` + `src/modules/multicam-angle-switch.test.mjs` — **완료 신규 모듈 1개**
  - `monta-clip-duplicate-paste-offset-ui-prep-retry/` (12:58): `INTEGRATION.md` + `clip-duplicate-paste-offset.mjs` + `clip-duplicate-paste-offset.test.mjs` — **완료 신규 모듈 1개**
  - `monta-review-batch-bd/` (12:23): BD 검수 보고서(`REVIEW-REPORT.md`) — 모듈 아님
  - `logs/`, `prompts/`: 실행 로그·지시서 — 모듈 아님
  - `monta-integrate-batch-be/`: 본 작업 저장소
- **BD 이후 새로 완료된 모듈: 3개**. BD에 이미 통합된 `track-height-collapse` 등 기존 220개는 재통합하지 않았다.

### 1-2. 완료 증거·failed 처리

| 원본 디렉토리 | 로그 테스트 결과 | EXIT | 원본 모듈 테스트 수 |
|---|---|---|---|
| `monta-media-pool-search-filter-sort-ui-prep` | tests 23 / pass 23 / fail 0 | 0 | 23 |
| `monta-multicam-angle-switch-ui-prep` | tests 27 / pass 27 / fail 0 | 0 | 27 |
| `monta-clip-duplicate-paste-offset-ui-prep-retry` | tests 14 / pass 14 / fail 0 | 0 | 14 |

- 원본 로그: `~/cb-work/logs/monta-media-pool-search-filter-sort-ui-prep.log`, `~/cb-work/logs/monta-multicam-angle-switch-ui-prep.log`, `~/cb-work/logs/monta-clip-duplicate-paste-offset-ui-prep-retry.log` 모두 `EXIT:0`.
- 통합 후 신규 3개 테스트 단독 실행: **64/64 통과, 실패 0, EXIT:0** (23 + 27 + 14).
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(3개 모두 정상 완료).
- 기존 220개 통합분은 BD 기준 그대로 유지(내용 변경 0).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-be-test.log`)

```
ℹ tests 5642
ℹ suites 0
ℹ pass 5642
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

`tests/index.test.mjs` 단독 재실행: **224/224 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-be-index-test.log`)

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `mediaPoolSearchFilterSort` | `src/modules/media-pool-search-filter-sort.mjs` | `tests/media-pool-search-filter-sort.test.mjs` (23개) | `docs/modules/media-pool-search-filter-sort.md` |
| `multicamAngleSwitch` | `src/modules/multicam-angle-switch.mjs` | `tests/multicam-angle-switch.test.mjs` (27개) | `docs/modules/multicam-angle-switch.md` |
| `clipDuplicatePasteOffset` | `src/modules/clip-duplicate-paste-offset.mjs` | `tests/clip-duplicate-paste-offset.test.mjs` (14개) | `docs/modules/clip-duplicate-paste-offset.md` |

### 미디어 풀 검색·필터·정렬 (`mediaPoolSearchFilterSort`)

- **진입 지점**: 미디어 풀 검색창 1개를 `setMediaPoolQuery(state, text)` / `clearMediaPoolQuery(state)` 또는 `applyMediaPoolAction`의 `setQuery`·`clearQuery` 액션에 연결한다. 종류 아이콘 토글은 `toggleMediaPoolKind(state, kind)`, 사용 중/미사용 필터는 `setMediaPoolUsage(state, 'all' | 'used' | 'unused')`, 정렬 아이콘·메뉴는 `setMediaPoolSort(state, key, dir?)` / `toggleMediaPoolSortDirection(state)`에 연결한다.
- **목록 렌더**: `buildMediaPoolQueryView(items, state)` 결과의 `items`·`totalCount`·`visibleCount`·`isEmpty`·`filtersActive`를 그대로 그린다. 검색은 이름 부분 일치(대소문자 무시·앞뒤 공백 정리), 종류 필터 `kinds: []`는 전체, 사용 여부 필터와 AND 결합.
- **정렬·방어**: 이름·가져온 순서·길이·파일 크기 오름/내림 정렬, 동률 시 원본 입력 순서 유지(안정 정렬), 원본 배열·항목 비변형. 비배열 items는 `[]`, 널/비객체 항목 제외, `NaN` 길이·크기는 `0`, 잘못된 상태 값은 기본값.
- **저장/복원·AI**: `serializeMediaPoolState` ↔ `deserializeMediaPoolState`(손상 입력은 기본 상태). AI/API는 `runMediaPoolRecipe(recipe)` / `queryMediaPoolItems(items, state)`를 UI와 같은 규칙으로 호출한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(순수 JS). 경로 표기·아이콘 매핑은 호스트 어댑터 경계에 둔다.

### 멀티캠 앵글 전환 (`multicamAngleSwitch`)

- **진입 지점**: 프로젝트 로드 시 `createMulticamAngleGroup(raw)`(사전 검증 `validateMulticamAngleGroup`)로 그룹을 만들고, 멀티캠 패널은 `createMulticamAngleState(group, { duration, playhead, playing })`로 초기 상태를 만든다. 앵글 추가/제거/활성 변경은 `addMulticamAngle`·`removeMulticamAngle`·`setMulticamAngleActive`·`setMulticamActiveAngle` 결과로 교체한다.
- **앵글 썸네일·숫자 키**: `switchMulticamAngle(state, angleId, { at, playing })` 호출, 같은 앵글 재선택은 `status === 'noop'`으로 상태 참조 유지. `result.cut`은 `multicam-cut` 이벤트로 전달하고, `result.plan` 또는 `buildMulticamClipPlan(state)`의 구간(`start/end/angleId/sourceStart/sourceEnd/audioAngleId/audioSourceStart/audioSourceEnd`)으로 클립 분할·소스 인/아웃을 계산한다. 숫자 키 `1..9`→앵글 id 매핑은 호스트 단축키 어댑터 책임.
- **오디오 분리·이력**: 기본 `audioFollowsVideo: true`, 독립 선택은 `switchMulticamAudioAngle` 또는 `setMulticamAudioFollow(state, false)` 후 전환. 실행 취소/다시하기는 `canUndoMulticamSwitch`·`undoMulticamSwitch`·`redoMulticamSwitch`(새 전환 시 redo 초기화).
- **저장/복원·AI**: `serializeMulticamAngleState` ↔ `deserializeMulticamAngleState`(schema `version: 1`, 손상 입력은 `null`), 그룹 단독은 `serializeMulticamAngleGroup`/`deserializeMulticamAngleGroup`. AI/API는 `executeMulticamAngleCommand` / `runMulticamAngleRecipe`를 UI와 동일한 순수 전이로 호출한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(초 단위·순수 JS). 맥 전용 부분 없음. 숫자 키·단축키 매핑은 호스트 어댑터 경계에 둔다.

### 클립 복제·붙여넣기 위치 규칙 (`clipDuplicatePasteOffset`)

- **진입 지점**: 타임라인 스토어에서 복제 아이콘/단축키는 `duplicateClipOnTrack(timeline, selectedClipId, options)` 결과의 `timeline`을 커밋하고 `undo`를 되돌리기 스택에 push한다. 붙여넣기 아이콘/단축키는 `createClipClipboard(timeline, clipIds, options)` 후 `pasteClipsAtPlayhead(timeline, clipboard, options)` 결과를 커밋한다.
- **위치 규칙**: 같은 트랙 복제는 원본 끝 뒤 빈 구간 우선 배치, 겹침 시 다음 빈 구간으로 밀기(`gap`, `keepGap`, `count`). 다른 트랙 붙여넣기는 플레이헤드 기준 위치(`start = playhead + startOffset`)로 다중 클립 상대 간격 보존, 잠금·숨김 트랙 방어.
- **실패 UI**: 실패 결과는 `{ ok:false, code, reasons, info:{ code, icon, tooltip } }`이므로 `result.info.icon`·`result.info.tooltip`만 짧은 툴팁으로 표시한다. 코드는 `OVERLAP`·`TRACK_LOCKED`·`TRACK_HIDDEN`·`OUT_OF_RANGE`·`TRACK_NOT_FOUND`·`EMPTY_CLIPBOARD`·`INVALID_INPUT`·`CLIP_NOT_FOUND`이며 `getPasteFailureInfo(code)`로 조회한다.
- **저장/복원·AI**: 클립보드는 `serializeClipPlacementClipboard` / `deserializeClipPlacementClipboard`(JSON 왕복). AI/API는 `executeClipPlacementCommand(timeline, command)` 또는 `runClipPlacementRecipe(timeline, stepsOrRecipe)`에 같은 명령 JSON을 전달하고 반환된 `timeline`/`undo`를 그대로 사용한다. 명령은 `clip.duplicate`·`clip.copy`·`clip.paste`다.
- **플랫폼 경계**: 순수 JS라 맥/윈도우 공통이다. 맥 단축키(⌘D/⌘V 등)와 시스템 클립보드 I/O는 호스트 UI 어댑터에 둔다.

## 3. 누적 구조·충돌 확인

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 223 | BD 220 + 신규 3 |
| `src/index.mjs` 네임스페이스 export | 223 | 중복 0, 런타임 키 223개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 224 | BD 221 + 신규 모듈 테스트 3 |
| `docs/modules/` 보존 문서 | 223 | BD 220 + 신규 3 |

- 기존 네임스페이스와 충돌하지 않도록 신규 모듈은 `mediaPoolSearchFilterSort`·`multicamAngleSwitch`·`clipDuplicatePasteOffset`로 export했다. 기존 `mediaPoolSmartCollection`·`mediaPoolUnusedCleanup`·`multicamSwitch`·`clipDuplicateArray`와 충돌 0.
- `tests/index.test.mjs` 네임스페이스 목록과 `src/index.mjs` export 목록이 정확히 일치(diff 0).
- 신규 모듈 소스는 원본과 바이트 동일(`cmp` 일치), 테스트는 import 경로 1줄만 `../src/modules/`로 조정, 보존 문서는 원본 `INTEGRATION.md` 바이트 동일.
- 신규 모듈 소스·테스트·문서·`INTEGRATION.md`에 개인 절대 경로 없음.

## 4. 제외 사유

| 대상 | 판정 | 사유 |
|---|---|---|
| `monta-review-batch-bd/` | 제외 | BD 검수 보고서만 존재(모듈 아님) |
| `logs/`, `prompts/` | 제외 | 실행 로그·지시서(모듈 아님) |
| `monta-integrate-batch-be/` | 제외 | 본 작업 저장소 |
| 기존 BD 통합 220개 | 제외(중복) | A~BD에 이미 통합됨 |
| 미완료 모듈 | 없음 | BD 이후 신규 모듈 후보 3개 모두 완료·테스트 통과 |

## 5. GLM BC 사후 검수 지적 수정 (문서 전용)

- 지적: `INTEGRATION.md` 배치 BA 절·AZ 절의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장.
- 수정: 두 절을 BB·BC 절 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(\`node:\`/\`process\`)를 사용한다`로 교체. 동일 과잉 표현이 남아 있던 배치 AX 절 문장도 같은 취지로 정리했다. 코드·테스트 변경은 하지 않았다.
- grep 증거 (`INTEGRATION.md`):
  - `grep -c '모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM' INTEGRATION.md` → **0**
  - `grep -c 'DOM·프레임워크·Node I/O 의존 없는 순수 ESM' INTEGRATION.md` → **0**
  - 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(\`node:\`/\`process\`)를 사용한다` 확인.

## 6. GLM 사후 검수 대상 표시

- **검수 대상**: 본 배치 BE 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-be`
  - 통합 커밋: `57c1b3b878c662bf1bed7f4a4610b78aeaf62a20`
  - 핵심 변경: 신규 모듈 3개(`src/modules/media-pool-search-filter-sort.mjs`, `src/modules/multicam-angle-switch.mjs`, `src/modules/clip-duplicate-paste-offset.mjs`), 테스트 3개, 보존 문서 3개, `src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`, `INTEGRATION-REPORT.md`
- **검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **통과 전 금지**: GLM 통과 전 본체 main 병합·push 금지.
- **검수 확인 포인트**: 신규 모듈 3개 API·불변성·방어, export/네임스페이스 충돌 0, 전체 `node --test` 5642/5642, 개인 절대 경로 0, 본체 main 미변경, GLM BC 지적 과잉 표현 잔존 0.
