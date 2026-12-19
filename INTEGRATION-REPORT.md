# 몬타컷 완료 모듈 브랜치 통합 배치 BF 보고서

- 작업 위치: `~/cb-work/monta-integrate-batch-bf` (맥2 독립, 본체 main 수정·병합·push 금지)
- 기준 배치: BE 통합 (`cb/integrate-20261219-be`, HEAD `b63fc75`, 누적 223모듈·5642/5642)
- 통합 브랜치: `cb/integrate-20261219-bf`
- 통합 커밋: `2828c484b6cc0ccbb1ddb4b8065bccb06eb1a60d` (`feat: integrate batch BF completed module (audio sync offset nudge)`)
- 보고서 커밋: 본 문서가 포함된 후속 docs 커밋
- 본체 main 수정·병합·push 없음 (BE 로컬 저장소 기반 독립 브랜치 작업, push 없음)
- 개인 계정명·호스트명·개인 절대 경로 없음.

## 0. 결론

**배치 BE 이후 완료된 신규 모듈 1개(오디오 싱크 오프셋 미세조정)를 통합했다.**

- 신규 통합 모듈: **1개**
  - `audioSyncOffsetNudge` (`src/modules/audio-sync-offset-nudge.mjs`)
- 누적 구조: `src/modules/` **224**개 엔트리, `src/index.mjs` **224**개 네임스페이스 export(중복 0·런타임 키 224개 중복 0·export 대상 파일 누락 0), `tests/` **225**개 엔트리, `docs/modules/` **224**개 문서.
- 전체 테스트: `node --test` **5672/5672 통과, 실패 0, EXIT:0** (BE 5642 + 신규 모듈 테스트 29 + index 스모크 1).
- `tests/index.test.mjs` 단독: **225/225 통과, 실패 0, EXIT:0**.
- `INTEGRATION.md` 최상단에 배치 BF 절을 추가해 신규 모듈의 본체 연결 지점을 명시했다.
- GLM BC 사후 검수 지적(배치 BA·AZ 절의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장)은 BE에서 이미 BB·BC 절 정정 문구로 교체되어 있었고, 잔존 0건을 grep으로 재확인했다(아래 5절).

## 1. 신규 모듈 탐색과 증거

### 1-1. 탐색 시점·범위

- 실행 시점: 2026-12-19 13:27~13:30 KST (BE 보고서 커밋 13:02 이후)
- 탐색 대상: `~/cb-work/` 전체. BE 보고서 커밋 이후 생성·갱신된 항목:
  - `monta-audio-sync-offset-nudge-ui-prep/` (13:10~13:14): `INTEGRATION.md` + `package.json` + `src/modules/audio-sync-offset-nudge.mjs` + `src/modules/audio-sync-offset-nudge.test.mjs` — **완료 신규 모듈 1개**
  - `monta-review-batch-be/` (13:21): BE 검수 보고서(`REVIEW-REPORT.md`) — 모듈 아님
  - `monta-integrate-batch-be/` (13:02): 기준 BE 저장소 — 모듈 아님
  - `monta-integrate-batch-bf/` (13:27): 본 작업 저장소
  - `logs/`, `prompts/`: 실행 로그·지시서 — 모듈 아님
- **BE 이후 새로 완료된 모듈: 1개**. BE에 이미 통합된 223개(A~BE)는 재통합하지 않았다.

### 1-2. 완료 증거·failed 처리

| 원본 디렉토리 | 로그 테스트 결과 | EXIT | 원본 모듈 테스트 수 |
|---|---|---|---|
| `monta-audio-sync-offset-nudge-ui-prep` | tests 29 / pass 29 / fail 0 | 0 | 29 |

- 원본 로그: `~/cb-work/logs/monta-audio-sync-offset-nudge-ui-prep.log` — `tests 29 / pass 29 / fail 0` 및 `EXIT:0`.
- 원본 디렉토리에서 통합 전 재실행: `node --test` **29/29 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bf-source-test.log`).
- 통합 후 신규 테스트 단독 실행은 아래 index 단독 실행에 포함(29개 모듈 테스트 + 225개 index 테스트 = 254/254 통과, 실패 0, EXIT:0, 로그 `/tmp/batch-bf-focused.log`).
- `failed` 표시됐으나 맥2 로그 `EXIT:0`·테스트 통과 증거로 완료 취급한 신규 단위: 없음(정상 완료).
- 기존 223개 통합분은 BE 기준 그대로 유지(내용 변경 0).

### 1-3. 테스트 전원 통과 증거

실행: 작업 위치 루트에서 `node --test` (로그 `/tmp/batch-bf-test.log`)

```
ℹ tests 5672
ℹ suites 0
ℹ pass 5672
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
EXIT:0
```

`tests/index.test.mjs` 단독 재실행: **225/225 통과, 실패 0, EXIT:0** (로그 `/tmp/batch-bf-index-test.log`)

## 2. 통합 모듈 상세

| 네임스페이스 (`src/index.mjs`) | 모듈 위치 | 테스트 | 보존 문서 |
| --- | --- | --- | --- |
| `audioSyncOffsetNudge` | `src/modules/audio-sync-offset-nudge.mjs` | `tests/audio-sync-offset-nudge.test.mjs` (29개) | `docs/modules/audio-sync-offset-nudge.md` |

### 오디오 싱크 오프셋 미세조정 (`audioSyncOffsetNudge`)

- **진입 지점**: 프로젝트 로드·선택 클립 진입 시 `createOffsetNudgeState({ offsetMs, fps, stepMs })`로 상태를 만든다. `offsetMs`는 ±2000ms로 클램프되고 `fps`는 24/25/30/60만 허용(없으면 `null`), `stepMs` 기본값은 10이다.
- **아이콘 -/+ UI**: 현재 오프셋 표시는 `getNudgeView(state)`의 `label`(예: `"+12 ms"`, `"-50 ms"`, `"0 ms"`)·`canIncrease`·`canDecrease`를 그대로 사용한다. `-`/`+` 버튼은 `nudgeOffset(state, stepMs, -1 | 1)`에 연결하고 단계 선택은 `setStep(state, 1 | 5 | 10 | 50)`, 0 초기화는 `resetOffset(state)`, 직접 설정은 `setOffset(state, ms)`에 연결한다.
- **프레임 변환**: `msToFrames(ms, fps)`·`framesToMs(frames, fps)`·`snapOffsetToFrame(ms, fps)`. 반올림은 0에서 먼 쪽(half away from zero)이며 `framesToMs`는 소수 3자리, `snapOffsetToFrame`은 ±2000ms 클램프다. 지원 fps 외 값은 `RangeError`, 문자열·null·NaN은 `TypeError`로 거부한다.
- **선택 클립 일괄 적용**: `applyBatchOffset(clips, offsetMs, { mode: "relative" | "absolute", minMs?, maxMs? })`를 사용한다. `relative`는 클립별 기존 `offsetMs`(없으면 0)에 상대 가산하고 `absolute`는 모든 클립을 `offsetMs`로 설정한다. 반환값 `{ mode, appliedMs, clips, outOfRange: [{ id, requestedMs, clampedMs }], changedCount }`의 `outOfRange`로 범위 초과 클립을 안내한다. 단계 증감 일괄은 `nudgeBatchOffset(clips, stepMs, direction)`(상대 모드 전용)이다.
- **저장/복원·AI**: 프로젝트 저장은 `serializeOffsetNudgeState(state)`, 복원은 `deserializeOffsetNudgeState(jsonOrObject)`(schema `version: 1`, 범위 초과 오프셋은 클램프, 손상 입력은 예외). AI/API는 상태용 `executeOffsetNudgeCommand`·`runOffsetNudgeRecipe`와 클립 일괄용 `executeBatchOffsetCommand`·`runBatchOffsetRecipe`를 UI와 같은 순수 전이로 호출한다. 명령 타입은 상태 `nudge`·`set`·`reset`·`setStep`·`setFps`, 배치 `apply`·`nudge`·`reset`이다.
- **플랫폼 경계**: 플랫폼 의존 코드 없음(ms 단위 순수 JS, 맥 전용 부분 없음). 경로·아이콘·단축키 매핑은 호스트 어댑터 경계에 둔다.

## 3. 누적 구조·충돌 확인

| 항목 | 수치 | 확인 |
|---|---|---|
| `src/modules/` 엔트리 | 224 | BE 223 + 신규 1 |
| `src/index.mjs` 네임스페이스 export | 224 | 중복 0, 런타임 키 224개(중복 0), export 대상 파일 누락 0 |
| `tests/` 엔트리 | 225 | BE 224 + 신규 모듈 테스트 1 |
| `docs/modules/` 보존 문서 | 224 | BE 223 + 신규 1 |

- 기존 네임스페이스와 충돌하지 않도록 신규 모듈은 `audioSyncOffsetNudge`로 export했다. 기존 `soundAlignOffsetFintune` 계열(`monta-sound-align-offset-finetune-ui-prep`)·`audioFadeCurve`·`audioMixerPanel` 등과 파일명·네임스페이스 충돌 0.
- `tests/index.test.mjs` 네임스페이스 목록과 `src/index.mjs` export 목록이 정확히 일치(diff 0).
- 신규 모듈 소스는 원본과 바이트 동일(`cmp` 일치), 테스트는 import 경로 1줄만 `../src/modules/`로 조정, 보존 문서는 원본 `INTEGRATION.md` 바이트 동일.
- 신규 모듈 소스·테스트·문서·`INTEGRATION.md`에 개인 절대 경로 없음.

## 4. 제외 사유

| 대상 | 판정 | 사유 |
|---|---|---|
| `monta-review-batch-be/` | 제외 | BE 검수 보고서만 존재(모듈 아님) |
| `logs/`, `prompts/` | 제외 | 실행 로그·지시서(모듈 아님) |
| `monta-integrate-batch-be/` | 제외 | 기준 BE 저장소(모듈 아님) |
| `monta-integrate-batch-bf/` | 제외 | 본 작업 저장소 |
| 기존 A~BE 통합 223개 | 제외(중복) | A~BE에 이미 통합됨 |
| 미완료 모듈 | 없음 | BE 이후 신규 모듈 후보 1개 모두 완료·테스트 통과 |

## 5. GLM BC 사후 검수 지적 확인 (문서 확인, 추가 수정 없음)

- 지적: `INTEGRATION.md` 배치 BA 절·AZ 절의 "모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM" 과잉 주장.
- 확인: BE에서 배치 BA·AZ 절(및 동일 표현이 있던 AX 절)이 BB·BC 절 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(\`node:\`/\`process\`)를 사용한다`로 이미 교체되어 있었다. BF에서는 잔존 여부만 확인했고 추가 문구 수정은 하지 않았다.
- grep 증거 (`INTEGRATION.md`):
  - `grep -c '모든 모듈은 DOM·프레임워크·Node I/O 의존 없는 순수 ESM' INTEGRATION.md` → **0**
  - `grep -c 'DOM·프레임워크·Node I/O 의존 없는 순수 ESM' INTEGRATION.md` → **0**
  - 정정 문구 `모듈은 DOM·프레임워크 의존 없는 순수 ESM이며, 일부 기존 모듈은 Node I/O(\`node:\`/\`process\`)를 사용한다` 확인.

## 6. GLM 사후 검수 대상 표시

- **검수 대상**: 본 배치 BF 통합 결과 전체
  - 브랜치: `cb/integrate-20261219-bf`
  - 통합 커밋: `2828c484b6cc0ccbb1ddb4b8065bccb06eb1a60d`
  - 핵심 변경: 신규 모듈 1개(`src/modules/audio-sync-offset-nudge.mjs`), 테스트 1개(`tests/audio-sync-offset-nudge.test.mjs`), 보존 문서 1개(`docs/modules/audio-sync-offset-nudge.md`), `src/index.mjs`, `tests/index.test.mjs`, `INTEGRATION.md`, `package.json`, `INTEGRATION-REPORT.md`
- **검수 경로**: OpenCode Go 경유 GLM(`opencode-go/glm-5.3-flash`). Z.AI GLM Coding Plan 경로는 사용하지 않는다.
- **통과 전 금지**: GLM 통과 전 본체 main 병합·push 금지.
- **검수 확인 포인트**: 신규 모듈 API·불변성·방어, export/네임스페이스 충돌 0, 전체 `node --test` 5672/5672, 개인 절대 경로 0, 본체 main 미변경, GLM BC 지적 과잉 표현 잔존 0.
