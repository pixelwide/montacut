# 몬타컷 렌더 실패 구간 재시도·부분 결과 보존 UI 통합 가이드

DOM·플랫폼 의존성이 없는 순수 모듈 `monta-render-fail-retry-ui-prep.mjs`와 `node --test` 테스트의 통합 계약입니다.
맥2 독립 작업물이며 본체 main 수정·커밋은 하지 않았습니다.

## 산출물

- `monta-render-fail-retry-ui-prep.mjs` (174줄): 실패 기록, 재시도 구간 계산, 부분 결과 판정, 재시도 상한/포기 결정, 직렬화, 레시피 연산 디스패치
- `monta-render-fail-retry-ui-prep.test.mjs` (140줄): 7개 테스트, `node --test` 전원 통과
- `INTEGRATION.md`: 이 문서

실행:

```bash
node --test
```

## 데이터 모델

시간 단위는 ms(유한수)입니다. `plan`은 `0`부터 `totalDurationMs`까지 빈틈·겹침 없이 연속된 세그먼트 목록이어야 합니다.

```js
plan = { totalDurationMs: 10000, segments: [
  { id: 's0', startMs: 0, endMs: 3000 },
  { id: 's1', startMs: 3000, endMs: 6000 },
  { id: 's2', startMs: 6000, endMs: 10000 },
] }
job = { schemaVersion: 1, plan, failures: [], pieces: [] }
```

- `failures[]`: `{ segmentId, atMs, reason }`. `atMs`는 해당 세그먼트의 `[startMs, endMs)` 안이어야 합니다.
- `pieces[]`: 이미 렌더된 조각 `{ segmentId, startMs, endMs }`. 세그먼트 범위 안이어야 합니다.
- `createJob(plan)`이 초기 job을 만듭니다.

## 결정 규칙

### 1. 실패 지점 기록 — `recordFailure(job, { segmentId, atMs, reason })`

- 실패를 `failures`에 append하고, 신뢰할 수 없게 된 해당 세그먼트의 기존 `pieces`는 제거합니다.
- 세그먼트 id 불일치, `atMs` 경계 이탈(`atMs >= endMs` 포함), 빈 reason은 `TypeError`로 거부합니다.

### 2. 재시도 구간 계산 — `computeRetryRange(plan, failure, { overlapMs })`

- 실패 세그먼트 `[startMs, endMs]`를 앞뒤 `overlapMs`만큼 확장하고 `[0, totalDurationMs]`로 클램프합니다.
- 경계 규칙: 확장 구간이 이웃 세그먼트와 **양의 길이로 겹치면** `segmentIds`에 포함합니다(경계에 정확히 닿으면 제외).
- 반환: `{ startMs, endMs, segmentIds, failureSegmentId, overlapsPrevious, overlapsNext }`.
- `overlapMs < 0`, 알 수 없는 세그먼트, 세그먼트 밖 `atMs`는 거부합니다. `overlapMs: 0`이면 실패 세그먼트만 재렌더합니다.

### 3. 재시도 결정 — `decideRetry(job, policy)`

기본 정책 `DEFAULT_POLICY`: `{ maxRetries: 3, maxTotalRetries: 12, overlapMs: 250, fatalReasons: [] }`.

- 실패 없음 → `{ action: 'done', reason: 'no_failures' }`
- 포기 조건(우선순위 순):
  1. `fatalReasons`에 최근 실패 `reason` 포함 → `fatal_reason`
  2. 같은 세그먼트 실패 횟수 `> maxRetries` → `segment_retry_limit` (즉 재시도는 최대 `maxRetries`회 허용, `maxRetries: 0`이면 첫 실패에 포기)
  3. 전체 실패 횟수 `> maxTotalRetries` → `total_retry_limit`
  4. 계산된 구간 길이 `<= 0` → `empty_range`
- 그 외 → `{ action: 'retry', reason: 'retryable_failure', range }`
- `retryIndex`는 해당 세그먼트의 재시도 번호(1부터)입니다. 잘못된 정책값은 거부합니다.

### 4. 부분 결과 유효성 — `assessPartialResult(plan, pieces, retryRange)`

- `keep`: 완전한 조각(`segment.startMs`~`endMs` 전체 커버)이면서 재시도 구간과 겹치지 않고 중복이 아닌 것. 시간순 정렬.
- `discard`: 사유별로 `invalid_span`(범위 이탈·역전), `incomplete`(부분 렌더), `retry_overlap`(재시도 구간과 겹침), `duplicate`(같은 세그먼트 중복).
- `stitch`: `keep` 조각들과 `retry` 자리표시자를 시간순으로 합친 최종 이어붙이기 순서.
- `gaps`: `stitch`가 덮지 못한 `[0, totalDurationMs]` 구간.
- `readyToStitch`: `gaps.length === 0`. 이어붙이기 전에 남은 구간을 렌더해야 합니다.
- `overlapMs > 0`이면 경계 이웃 세그먼트의 완전한 조각도 재시도 구간과 겹쳐 `discard`됩니다(겹침 구간까지 새로 렌더해 깨끗하게 대체). 이웃 조각을 보존해야 하면 `overlapMs: 0`으로 계산하거나, 통합 계층에서 겹침 구간만 잘라 이어붙입니다.

### 5. 직렬화 — `serializeJob` / `deserializeJob`

- `serializeJob(job)`은 `schemaVersion: 1`을 포함한 JSON 문자열을 반환합니다.
- `deserializeJob(text)`는 왕복 후 원본과 동일한 정규화 job을 반환하며, 잘못된 JSON·스키마 버전·세그먼트/실패/조각 범위 오류를 `TypeError`로 거부합니다.

## AI API·레시피 연산

`applyOperation(job, op)`는 JSON 연산을 동일한 순수 함수에 1:1로 연결합니다. 반환은 `{ job, result }`입니다.

| `op.type` | 필드 | 연결 |
| --- | --- | --- |
| `record_piece` | `piece` | `recordPiece` |
| `record_failure` | `segmentId`, `atMs`, `reason` | `recordFailure` |
| `decide_retry` | `policy`(선택) | `decideRetry` |
| `assess_partial` | `retryRange` 또는 `overlapMs`(선택) | `assessPartialResult` (구간 생략 시 최근 실패로 계산) |

```js
let { job } = applyOperation(createJob(plan), { type: 'record_failure', segmentId: 's1', atMs: 3100, reason: 'crash' });
const { result: decision } = applyOperation(job, { type: 'decide_retry', policy: { overlapMs: 100 } });
// decision.action === 'retry', decision.range -> [2900, 6100]
const { result: partial } = applyOperation(job, { type: 'assess_partial', overlapMs: 100 });
// partial.keep / discard / stitch / gaps / readyToStitch
```

UI는 `decideRetry` 결과로 재시도 버튼·진행 표시를, `assessPartialResult`의 `keep`/`gaps`로 보존된 부분 결과와 남은 구간을 표시하면 됩니다. 알 수 없는 `type`은 거부합니다.

## 플랫폼 원칙과 교체 경계 (2026-12-18 확정)

- 개발 기준은 **macOS(맥)** 이며, 이 작업에서는 Windows·Linux 빌드/테스트를 수행하지 않았습니다.
- 이 모듈은 순수 계산만 담당하므로 플랫폼 의존 코드가 없습니다. 아래는 통합 시 **한곳에 모아 분리**할 경계입니다.

| 경계 | 맥 전용(현재 기준) | 교체 지점 |
| --- | --- | --- |
| 파일 경로 | POSIX 경로, `~/Library/...` 등 앱 데이터 경로 | `resolvePaths()` 어댑터 |
| 인코더 | `ffmpeg`/`ffprobe` 실행 파일 경로·인자(맥 설치 경로) | `createEncoder()` 어댑터 |
| 단축키 | `Cmd` 기반 표시·매칭 | `keymap` 어댑터 |
| 프로세스/임시파일 | 맥 임시 디렉터리·시그널 처리 | `createRuntime()` 어댑터 |

- UI 계층은 위 어댑터만 주입받고, 이 모듈의 함수는 경로·인코더·단축키 문자열을 모릅니다.
- 통합 시 실패 지점은 인코더 오류 콜백에서 `recordFailure`로, 성공 조각은 파일 확정 후 `recordPiece`로 기록하고, 재시도 실행은 `decideRetry.range`를 인코더 어댑터에 그대로 전달합니다.
