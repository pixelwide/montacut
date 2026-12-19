# 몬타컷 완료 모듈 브랜치 통합 배치 BC 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bc` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BB 통합 (`cb/integrate-20261219-bb`, HEAD `3f24d14`, 2026-12-19 11:45:30 +0900, 누적 218모듈·5543/5543)
- 통합 브랜치: `cb/integrate-20261219-bc`
- 통합 커밋: `4c1eff19a0c102ed6126ac3e60f89993756cb814` (`feat: integrate batch BC completed module (timeline A-B loop range)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BB 로컬 저장소 클론 기반 독립 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 BB 이후 완료된 신규 모듈 1개(타임라인 선택 구간 A-B 반복 재생)를 통합했다.**

- 신규 통합 모듈: **1개** — `timelineAbLoopRange` (`src/modules/timeline-ab-loop-range.mjs`)
- 누적 구조: `src/modules/` **219**개 엔트리, `src/index.mjs` **219**개 네임스페이스 export(중복 0·런타임 키 219개 중복 0), `tests/` **220**개 엔트리, `docs/modules/` **219**개 문서.
- 전체 테스트: `node --test` **5560/5560 통과, 실패 0, EXIT:0** (BB 5543 + 신규 모듈 테스트 16 + index 스모크 1).
- `tests/index.test.mjs` 단독: **220/220 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 BC 절을 추가해 신규 모듈의 본체 연결 지점과 기존 배치 BB·BA·AZ·AW·AX·AY 표를 명시했다.

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 12:03~12:06 KST (BB 보고서 커밋 11:45:30 이후)
- 탐색 대상: `~/cb-work/` 전체. BB 보고서 커밋 이후 변경·생성된 파일 전수 확인 결과:
  - `monta-timeline-ab-loop-range-ui-prep/` (12:01): `INTEGRATION.md` + `src/modules/timeline-ab-loop-range.mjs` + `src/modules/timeline-ab-loop-range.test.mjs` — **완료 모듈 1개**
  - `monta-review-batch-bb/` (11:51), `monta-review-batch-az/` (11:55): 검수 보고서(`REVIEW-REPORT.md`) — 모듈 아님
  - `monta-fix-batch-ba-review/` (12:01): 빈 작업 디렉토리(수정 커밋은 별도 BA 저장소에 기록) — 모듈 아님
  - `logs/`·`prompts/`: 실행 로그·지시서 — 모듈 아님
  - `monta-integrate-batch-bc/` (12:03): 본 작업 저장소
- `~/cb-work/`에서 BB 보고서 커밋(11:45:30) 이후 갱신된 `INTEGRATION.md`는 `monta-timeline-ab-loop-range-ui-prep/INTEGRATION.md` 1개뿐이며, 같은 시각의 소스·테스트가 함께 존재한다.
- **BB 이후 새로 완료된 모듈: 1개** (`timeline-ab-loop-range`).

### 1-2. 완료 증거·failed 처리

- 원본 작업 로그 `~/cb-work/logs/monta-timeline-ab-loop-range-ui-prep.log`: `node --test` **tests 16 / pass 16 / fail 0**, `EXIT:0`.
- 원본 모듈 디렉토리에서 단독 재실행: `node --test src/modules/timeline-ab-loop-range.test.mjs` → **16/16 통과, 실패 0, EXIT:0**.
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(신규 완료 후보 자체가 정상 완료 1개이며, BB 이후 신규 실패 표시 단위 없음).
- 기존 218개 통합분은 BB 기준 그대로 유지(내용 변경 0).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bc-test.log`)

```
ℹ tests 5560
ℹ suites 0
ℹ pass 5560
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

`tests/index.test.mjs` 단독 재실행: **220/220 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bc-index-test.log`)

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `timelineAbLoopRange` | `src/modules/timeline-ab-loop-range.mjs` | `tests/timeline-ab-loop-range.test.mjs` (16개) | `docs/modules/monta-timeline-ab-loop-range-ui-prep.md` |

### 타임라인 선택 구간 A-B 반복 재생 (`timelineAbLoopRange`)

- **진입 지점**: 재생 단계에서 `createTimelineAbLoopState`로 상태를 만들고, 반복 아이콘 토글(`toggleAbLoopEnabled` / `setAbLoopEnabled`), A/B 마커 버튼(`setLoopPointA` / `setLoopPointB` / `clearLoopPointA` / `clearLoopPointB` / `clearAbLoopRange` / `setAbLoopRange`), 선택 구간 가져오기(`captureAbLoopFromSelection`)를 연결한다. UI는 `getAbLoopUiModel`의 `toggle`·`markers.a/b`·`snap`·`actions.icon`을 `TIMELINE_AB_LOOP_ICONS` 키로 매핑해 아이콘 중심으로 렌더한다.
- **재생 틱**: 매 틱 `applyAbLoopPlayhead(state, currentPlayheadMs)` 후 `state.playheadMs`를 플레이어에 반영한다. B 초과 시 A로 복귀하고 `loopCount` 증가, B 정확히 도달 시 유지.
- **정책·방어**: 역순 입력 기본 `sort`(`reject`는 `RangeError`), 최소 구간 기본 100ms, NaN·Infinity·음수·비숫자·길이 초과·A==B 방어. 반복 켜진 상태에서 구간 밖 플레이헤드는 A로 이동.
- **스냅·저장/복원·AI**: 클립 경계 스냅(`snapTimeToClipEdges`, `setAbLoopSnapEnabled`), `serializeAbLoopState` ↔ `parseAbLoopState`(schema v1), `executeAbLoopCommand` / `runAbLoopRecipe`로 UI와 같은 순수 전이를 공유한다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(ms·플레인 JSON). 경로·단축키·아이콘 매핑은 호스트 어댑터 경계에 둔다.

## 3. 누적 구조·충돌 확인

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 219 | BB 218 + 신규 1 |
| `src/index.mjs` 네임스페이스 export | 219 | 중복 0, 런타임 키 219개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 220 | BB 219 + 신규 모듈 테스트 1 |
| `docs/modules/` 보존 문서 | 219 | BB 218 + 신규 1 |
| 루트 `INTEGRATION.md` | 배치 BC 절 추가 | 신규 모듈 본체 연결 지점 명시, 기존 BB·BA·AZ·AW·AX·AY 연결 지점 유지 |
| `package.json` | `name: monta-integrate-batch-bc` | `type: module`, `npm test` = `node --test` |

- export 이름 충돌: 신규 `timelineAbLoopRange`는 기존 218개 export 및 모듈 내부 이름과 충돌 0.
- 개인 절대 경로 치환: 신규·수정 문서 및 소스·테스트 모두 `~/cb-work/...` 일반 경로만 사용.

## 4. 제외 사유

- **BB 기통합 218개 중복 제외**: A~BB 누적 통합분은 재통합하지 않았다.
- **미완료 제외**: BB 이후 완료 후보는 `timeline-ab-loop-range` 1개뿐이며 미완료로 제외한 완료 후보 없음.
- **모듈이 아닌 디렉토리 제외**: `monta-review-batch-bb`·`monta-review-batch-az`(검수 보고서), `monta-fix-batch-ba-review`(빈 작업 디렉토리), `monta-integrate-batch-bc`(본 작업 저장소), `logs`·`prompts`.

## 5. 변경 파일

| 파일 | 변경 내용 |
|---|---|
| `src/modules/timeline-ab-loop-range.mjs` | 신규 통합 모듈(원본 바이트 동일) |
| `tests/timeline-ab-loop-range.test.mjs` | 원본 테스트 16개(import 경로만 `../src/modules/`로 조정) |
| `docs/modules/monta-timeline-ab-loop-range-ui-prep.md` | 원본 `INTEGRATION.md` 보존 |
| `src/index.mjs` | `timelineAbLoopRange` 네임스페이스 export 추가 |
| `tests/index.test.mjs` | 네임스페이스 목록 추가 + 루프 전이 스모크 1개 추가 |
| `INTEGRATION.md` | 배치 BC 절 추가(본체 연결 지점), BB 절 Node I/O 표현 정정 |
| `package.json` | 배치 이름 `monta-integrate-batch-bc`로 갱신 |
| `INTEGRATION-REPORT.md` | 본 BC 보고서 작성 |

- 기존 218개 모듈 소스·테스트·보존 문서 변경 0.

## 6. 플랫폼 원칙(맥 기준) 확인

- 신규 모듈은 플랫폼 의존 코드가 없는 순수 ESM이며, 경로·단축키·아이콘 매핑은 호스트 어댑터 경계에 둔다.
- 맥 기준 개발 원칙을 준수했으며 Windows·Linux 빌드·테스트는 수행하지 않았다.

## 7. GLM 사후 검수 대상 표시

- **GLM 사후 검수 대상 (배치 BC 변경분)**:
  - `src/modules/timeline-ab-loop-range.mjs` (신규 통합 모듈)
  - `tests/timeline-ab-loop-range.test.mjs` (신규 모듈 테스트)
  - `docs/modules/monta-timeline-ab-loop-range-ui-prep.md` (보존 문서)
  - `src/index.mjs` (`timelineAbLoopRange` export 추가)
  - `tests/index.test.mjs` (네임스페이스·스모크 추가)
  - `INTEGRATION.md` (배치 BC 절 추가 및 BB 절 Node I/O 표현 정정)
  - `package.json` (배치 이름 변경)
  - `INTEGRATION-REPORT.md` (본 BC 보고서)
- 검수 경로는 OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`)이며 Z.AI GLM Coding Plan 경로는 사용하지 않는다. GLM 통과 전 main 병합·push 금지.
