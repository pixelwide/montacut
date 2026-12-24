# AI 검수 모드 (AI Review Mode) 설계 문서

> 상태: 초안 (2026-12-24) · 담당: pixelwide · 대상 브랜치: `og/aireview3`
> 구현 메모(2026-12-25): 실제 모듈 ID는 `full-ai` / `token-saver` / `local-only`이며, 이 문서의 `thorough` / `standard` / `off`는 각각의 별칭으로 정규화된다.
> 범위: **설계 문서 단일 산출물**. 코드 수정 없음. 본 문서가 확정되기 전까지 `src/lib/qc` 외 연동 모듈은 변경하지 않는다.

## 1. 개요

AI 검수 모드는 "AI가 제안한 편집 결과를 사용자가 얼마나 깊게 검수할지"를 단계적으로 선택하게 하는 기능이다.
핵심 목표:

- **기본 경로 무비용**: 아무 설정도 하지 않으면 검수 호출이 발생하지 않는다(비용 0).
- **토큰 상한 보장**: 모드별 예상 토큰 표(§4)로 실행 전 비용을 예측할 수 있다.
- **재현성**: 캐시 정책(§5)에 따라 동일 입력 + 동일 모드는 동일 점수를 반환한다.
- **비파괴**: 검수는 항상 읽기 전용이며 타임라인·클립 데이터를 직접 변경하지 않는다.

용어:

| 용어 | 의미 |
| --- | --- |
| 검수 대상(unit) | 검수 1회의 최소 단위. 기본은 "세그먼트/구간" 1개. |
| 검수 세션(session) | 한 번의 `runReview` 호출이 만든 결과 묶음(점수 + 사유 태그). |
| 점수(score) | 0~100 정수, 0이 "형편없음", 100이 "그대로 채택 가능". 원점수만 저장, 임의 정규화 금지. |
| 모드(mode) | `off` / `standard` / `thorough` 3단계. |

## 2. 3단계 모드 정의

| 모드 | ID | 검수 범위 | 호출 수 | 목적 |
| --- | --- | --- | --- | --- |
| 꺼짐 | `off` | 없음 | 0 | 기본값. 검수 비용·네트워크 호출 없음. |
| 기본 검수 | `standard` | 컷 경계 인접 구간 + 저신뢰 후보만 | 1회 배치 | 저비용으로 명확한 문제만 지적. |
| 정밀 검수 | `thorough` | 컷 경계 + 저신뢰 후보 + 위험 구간 재검증 | 2단계(배치 + 재검증) | 잘못된 컷·불필요한 컷·오디오 싱크 문제까지 확인. |

세부 규칙:

- `off`: `runReview`는 즉시 `{ skipped: true, mode: 'off' }`를 반환한다. 점수 조회는 마지막 세션 값(없으면 빈 목록)을 돌려준다.
- `standard`:
  - 대상 선별: 컷 경계 전후 `±0.5s` 구간, 그리고 후보 점수 하위 30%(또는 임계값 미만) 후보. 중복 구간은 병합.
  - 1회 배치 요청으로 모든 unit을 전달한다(§6.2).
  - 사유 태그(`reasonTags`)는 최대 3개/unit.
- `thorough`:
  - `standard` 1단계 결과를 먼저 얻고, 그 결과의 상위 위험 unit(점수 하위 20% + 경계 불연속 후보)만 2단계로 재검증한다.
  - 필수 점검 항목: 컷 정확도, 오디오 싱크(드리프트 ≥ 1프레임), 중복/무의미 컷, 점프 컷 간격.
  - 사유 태그 최대 5개/unit.
- 모드 전이는 언제든 가능하다. 이미 진행 중인 `runReview`는 시작 시점 모드를 유지한다(중간 승격/강등 없음).

## 3. 설정 UI 항목

설정 화면 > "AI 검수" 섹션. 입력은 모두 로컬 설정(프로젝트 스코프)에 저장된다.

| 항목 | 키 | 타입 | 기본값 | 노출 조건 | 비고 |
| --- | --- | --- | --- | --- | --- |
| AI 검수 모드 | `aiReview.mode` | enum `off\|standard\|thorough` | `off` | 항상 | 3단계 세그먼트 컨트롤 |
| 검수 강도 미리보기 | (읽기 전용) | 텍스트 | — | `mode !== 'off'` | §4 표에서 예상 토큰 계산값 표시 |
| 최대 재검증 unit 수 | `aiReview.maxReverifyUnits` | 정수 1~50 | `10` | `mode === 'thorough'` | 상한 초과분은 배치 결과만 사용 |
| 배치 크기 | `aiReview.batchSize` | 정수 1~32 | `16` | `mode !== 'off'` | unit/hop |
| 사유 태그 최대 수 | `aiReview.maxReasonTags` | 정수 1~5 | 모드별 기본(3/5) | `mode !== 'off'` | 모드 기본값 초과 불가 |
| 캐시 사용 | `aiReview.cache` | bool | `true` | `mode !== 'off'` | §5 참조 |
| 캐시 TTL | `aiReview.cacheTtlHours` | 정수 1~720 | `168` | `cache === true` | 0 불가 |
| 오프라인 시 동작 | `aiReview.onOffline` | enum `skip\|use-cache` | `use-cache` | `mode !== 'off'` | `skip`이면 호출 자체를 생략 |
| 토큰 경고 임계 | `aiReview.warnTokens` | 정수 | `4000` | `mode !== 'off'` | 초과 예상 시 확인 대화상자 |

검증 규칙:

- 값이 범위를 벗어나면 필드 단위로 거부하고 이전 값을 유지한다(전체 저장 실패 금지).
- `mode`를 `off`로 바꾸면 종속 항목은 값만 남기고 비활성화한다(값 삭제 금지 → 재활성화 시 복원).
- 예상 토큰이 `warnTokens`를 넘으면 실행 전 1회 확인을 요구한다(세션당 최대 1회).

## 4. 모드별 예상 토큰 표

가정: unit 1개의 입력 = 프레임 메타데이터 요약(약 180 토큰), 출력 = 사유 태그 포함 약 60 토큰.
`N` = 검수 대상 unit 수(§2 선별 결과), `R` = 재검증 unit 수(`min(maxReverifyUnits, N)`).

| 모드 | 1회 호출 입력 토큰 | 1회 호출 출력 토큰 | 호출 수 | 총 예상 토큰 | 예시(N=16, R=3, batchSize=16) |
| --- | --- | --- | --- | --- | --- |
| `off` | 0 | 0 | 0 | **0** | 0 |
| `standard` | `120 + 180·N` | `60·N` | `h = ceil(N / batchSize)` | `120·h + 240·N` | `240 + 3840 = 4080` |
| `thorough` | `120 + 180·N + (90 + 320·R)` | `60·N + 140·R` | `h + 1` | `210 + 240·N + 460·R` | `210 + 3840 + 1380 = 5430` |

- 배치 헤더 오버헤드는 hop마다 `120` 토큰이다(`batchSize`가 8이면 hop이 2배가 되어 `+120`씩 추가).
- 캐시 히트 unit은 입력에서 제외된다(§5). 히트율 `c`일 때 총 토큰 ≈ 위 값 × `(1 - c)` (헤더 오버헤드 제외).
- 상한 가드: `thorough`는 `N`이 커져도 2단계가 `R`로 고정되므로, 선형 증가 계수는 `240` 토큰/unit으로 유지된다.
- 표 값은 **추정치**이며, 실제 청구는 응답의 `usage` 값을 세션 로그에 기록해 사후 검증한다.

## 5. 캐시 정책

- **키**: `hash(mode + unitFingerprint + promptVersion + batchSize + maxReasonTags)`
  - `unitFingerprint` = unit의 `{ start, end, cutList, audioPeakSummary }` 정규화 JSON의 SHA-256.
  - `promptVersion`: 프롬프트 템플릿 버전 문자열. 프롬프트가 바뀌면 전체 캐시가 자동 무효화된다.
  - 모드는 키에 포함되므로 `standard` 점수를 `thorough` 조회에 재사용하지 않는다.
- **저장 위치**: 사용자 캐시 디렉터리(앱 데이터 하위 `ai-review-cache/`). 프로젝트 파일·타임라인 데이터에는 절대 기록하지 않는다.
- **TTL**: 기본 168시간(`cacheTtlHours`). 만료 항목은 조회 시 `MISS`로 간주하고 백그라운드에서 삭제한다.
- **무효화 조건**:
  1. `promptVersion` 변경
  2. unit 구간/컷 목록 중 하나라도 변경(핑거프린트 불일치)
  3. 모드 변경
  4. 사용자가 "검수 캐시 비우기"를 실행
- **히트 동작**: 캐시 히트 시 네트워크 호출 없이 점수·사유 태그를 그대로 반환하고 해당 결과에 `fromCache: true`를 설정한다. `thorough` 1단계에서 히트가 나면 그 unit은 2단계 재검증 대상에서 **제외**한다(재검증 낭비 방지).
- **개인정보/비밀**: 캐시에는 점수·사유 태그·unit 구간만 저장한다. 미디어 파일, 오디오 샘플, 인증 자격 증명, 파일 경로 원문은 저장하지 않는다(경로는 프로젝트 상대 경로 해시로만 저장).
- **캐시 끔(`cache: false`)**: 조회/저장 모두 생략한다. 결과의 `fromCache`는 항상 `false`.

## 6. API·레시피 호출 규격

공통 규약: 모든 요청/응답은 JSON, `requestId`(문자열, 클라이언트 생성)로 상관관계 추적.
실패 응답은 `{ ok: false, requestId, error: { code, message, retryable } }`.
에러 코드: `MODE_INVALID`, `NO_TARGETS`, `TOKEN_BUDGET_EXCEEDED`, `OFFLINE`, `PROVIDER_ERROR`, `TIMEOUT`, `CANCELLED`, `CACHE_READ_FAILED`.

### 6.1 모드 설정

- **명령(로컬 상태 갱신, 네트워크 호출 없음)**: `{ op: 'setReviewMode', mode, options? }`

```json
{
  "op": "setReviewMode",
  "mode": "thorough",
  "options": { "maxReverifyUnits": 10, "batchSize": 16, "cache": true, "cacheTtlHours": 168, "onOffline": "use-cache", "warnTokens": 4000 }
}
```

- 응답 예:

```json
{
  "ok": true,
  "requestId": "req-1",
  "mode": "thorough",
  "normalizedOptions": { "maxReverifyUnits": 10, "batchSize": 16, "maxReasonTags": 5, "cache": true, "cacheTtlHours": 168 },
  "estimate": { "units": 16, "hops": 1, "tokens": 5430, "warn": true }
}
```

- 규칙: 범위 밖 옵션은 기본값으로 정규화하고 `normalizedOptions`에 실제 적용값을 반환한다. `mode` 누락/미지원 값은 `MODE_INVALID`.
- `estimate.tokens`는 §4 표를 그대로 재사용한다.

### 6.2 검수 실행

- **명령**: `{ op: 'runReview', mode?, units?, scope? }`
  - `mode` 생략 시 설정의 현재 모드를 사용한다.
  - `units` 생략 시 §2의 선별 규칙으로 생성한다. 명시 시 `[{ id, start, end }]` (프레임 단위, `0 ≤ start < end`).

```json
{
  "op": "runReview",
  "mode": "standard",
  "scope": { "selection": true, "includeLowConfidence": true },
  "units": [ { "id": "u1", "start": 120, "end": 480 }, { "id": "u2", "start": 480, "end": 900 } ]
}
```

- 응답 예:

```json
{
  "ok": true,
  "requestId": "req-2",
  "mode": "standard",
  "reviewId": "rv-7f3a",
  "scores": [
    { "id": "u1", "score": 82, "reasonTags": ["clean-cut", "audio-ok"], "fromCache": false },
    { "id": "u2", "score": 41, "reasonTags": ["jump-cut"], "fromCache": true }
  ],
  "failedUnits": [],
  "usage": { "inputTokens": 1320, "outputTokens": 180, "hops": 1, "reverified": 0 }
}
```

- 규칙:
  - `mode === 'off'`이면 즉시 `{ ok: true, skipped: true, mode: 'off', scores: [] }` (네트워크 호출·캐시 조회 없음).
  - 검수 대상이 0개면 `NO_TARGETS`.
  - 예상 토큰이 `warnTokens` 초과 시 사용자 확인 후 진행하고, 취소하면 `CANCELLED`.
  - 부분 실패 허용: 배치 일부 실패 시 성공 unit 점수만 반환하고 실패 unit `id`는 `failedUnits`에 나열한다. 전체 실패만 `PROVIDER_ERROR`.
  - `fromCache`는 결과 단위로 판정하며 응답 최상위에는 두지 않는다(혼합 응답 허용).
  - `reviewId`는 세션 로그·점수 조회의 키다.
  - 점수는 항상 0~100 정수로 클램프해 저장한다.

### 6.3 점수 조회

- **명령**: `{ op: 'getReviewScores', reviewId?, unitIds? }`
- 요청 예: `{ "op": "getReviewScores", "reviewId": "rv-7f3a", "unitIds": ["u2"] }`
- 응답 예:

```json
{
  "ok": true,
  "requestId": "req-3",
  "reviewId": "rv-7f3a",
  "mode": "standard",
  "createdAt": "2026-12-24T11:02:11Z",
  "scores": [ { "id": "u2", "score": 41, "reasonTags": ["jump-cut"], "fromCache": true } ],
  "missing": []
}
```

- `reviewId`를 생략하면 가장 최근 세션을 반환한다(세션 없으면 `scores: []`).
- 존재하지 않는 `unitId`는 `missing`에 나열한다(에러 아님).
- 조회는 캐시를 읽지 않고 세션 로그만 읽는다 → 결과는 실행 시점 스냅샷과 동일하다.
- 읽기 전용이며 타임라인 상태를 변경하지 않는다.

### 6.4 레시피 호출 규격

레시피(AI 편집 제안)와 검수는 **같은 요청 봉투**를 쓴다.

- 레시피 호출: `{ op: 'runRecipe', recipeId, params, review?: { mode, options? } }`
- 검수 연동 순서(레시피 내부):
  1. 레시피 산출물 생성(후보·컷 목록)
  2. `review.mode`가 `off`가 아니면 2단계에서 `runReview`를 동일 봉투로 호출 — 산출물을 unit으로 변환해 전달
  3. `getReviewScores`로 점수를 후보에 병합: `candidate.score`(기존 랭킹 점수)와 별도로 `candidate.reviewScore`(검수 점수)를 둔다. 두 필드는 절대 서로 덮어쓰지 않는다.
- 후보 리뷰 UI 매핑(참조: `docs/modules/ai-candidate-review-ui.md`): 검수 결과는 후보의 `reasonTags`에 **병합**되고, `reviewScore`가 임계값 미만인 후보는 초기 `decision`을 `hold`로 제안한다(사용자 결정을 대체하지 않음).
- 후보 객체 형식(`id, sourceStart, sourceEnd, placementStart, placementEnd, score, reasonTags, locked`)을 확장하되 `score` 필드는 **변경하지 않는다**.
- 레시피 실패 시 검수 단계는 실행되지 않는다. 검수 실패는 레시피 결과를 폐기하지 않고 `reviewError`로만 표시한다.

## 7. 검수 엔진(`src/lib/qc`) 연동 지점

> 현 워크트리(2026-12-24 기준)에는 `src/lib/qc` 디렉터리가 아직 없다. 아래는 신규 모듈의 **계약(contract)**이며, 구현 유닛이 이 시그니처를 그대로 따른다. 본 단위에서는 코드를 작성하지 않는다.

### 7.1 모듈 경계

| 경로(예정) | 책임 | 금지 사항 |
| --- | --- | --- |
| `src/lib/qc/index.ts` | 공개 진입점, 타입 re-export | UI/IO 의존 금지 |
| `src/lib/qc/mode.ts` | 모드 정의·옵션 정규화·§4 토큰 추정 | 네트워크 접근 금지 |
| `src/lib/qc/units.ts` | 검수 unit 선별(컷 경계·저신뢰) 및 병합 | 타임라인 상태 변경 금지 |
| `src/lib/qc/runner.ts` | 배치 호출·재검증 2단계·부분 실패 처리 | 캐시 직접 조작 금지 |
| `src/lib/qc/cache.ts` | §5 키 생성·TTL·무효화 | 개인정보·자격 증명 저장 금지 |
| `src/lib/qc/store.ts` | 세션 로그 기록·`getReviewScores` 조회 | 미디어 파일 접근 금지 |

### 7.2 공개 함수 계약

```ts
// mode.ts
type ReviewMode = 'off' | 'standard' | 'thorough';
type ReviewOptions = {
  mode: ReviewMode;
  maxReverifyUnits: number;  // 1..50, default 10
  batchSize: number;         // 1..32, default 16
  maxReasonTags: number;     // 1..5, 모드 기본 3(standard) / 5(thorough)
  cache: boolean;            // default true
  cacheTtlHours: number;     // 1..720, default 168
  onOffline: 'skip' | 'use-cache';
  warnTokens: number;        // default 4000
};
normalizeOptions(input: Partial<ReviewOptions>): ReviewOptions;
estimateTokens(units: number, options: ReviewOptions): { tokens: number; hops: number; reverify: number; warn: boolean };

// units.ts
selectUnits(timelineSummary: TimelineSummary, options: ReviewOptions): QcUnit[];
mergeUnits(units: QcUnit[]): QcUnit[];   // 중복·인접 구간 병합
fingerprint(unit: QcUnit): string;       // SHA-256, §5 키 입력

// cache.ts
cacheKey(mode: ReviewMode, unit: QcUnit, promptVersion: string, options: ReviewOptions): string;
getCached(key: string): CachedScore | null;  // TTL 만료 시 null + 삭제 예약
putCached(key: string, value: CachedScore): void;
invalidateAll(): void;

// runner.ts
runReview(input: { units: QcUnit[]; options: ReviewOptions; provider: QcProvider }): Promise<ReviewRunResult>;

// store.ts
getReviewScores(reviewId?: string, unitIds?: string[]): ReviewScoresResult;
```

### 7.3 본체(앱) 연동 지점

- **명령 디스패처**: §6의 `op`(`setReviewMode` / `runReview` / `getReviewScores`)를 각각 `normalizeOptions`+`estimateTokens` / `runReview` / `getReviewScores`에 1:1 매핑한다. 봉투 변환 외 로직은 두지 않는다.
- **설정 스토어**: `aiReview.*` 키(§3)를 `ReviewOptions`로 그대로 투영한다. 범위 검증은 `normalizeOptions` 한 곳에서만 수행한다(중복 검증 금지).
- **후보 리뷰 UI**: 검수 결과(`reviewScore`, 병합된 `reasonTags`)만 전달한다. UI는 검수 결과로 후보 승인 결정을 자동 변경하지 않는다.
- **타임라인**: 검수 엔진은 타임라인 쓰기 API를 호출하지 않는다. 컷·오디오 요약은 읽기 전용 스냅샷으로 전달한다.
- **로그/진단**: `usage`(inputTokens/outputTokens/hops/reverified)와 `reviewId`를 세션 로그에 1회 기록한다. 사용자 미디어 내용이나 자격 증명은 로그에 남기지 않는다.
- **취소/타임아웃**: 명령 취소는 진행 중 `runReview`에 전파되어 `CANCELLED`로 종료되고, 이미 캐시에 기록된 정상 결과는 유지한다.

### 7.4 에러 매핑

| 엔진 예외 | 봉투 `error.code` | UI 동작 |
| --- | --- | --- |
| `ModeInvalidError` | `MODE_INVALID` | 모드 세그먼트를 이전 값으로 롤백 |
| `NothingToReviewError` | `NO_TARGETS` | "검수할 구간이 없습니다" 안내(비오류 토스트) |
| `BudgetExceededError` | `TOKEN_BUDGET_EXCEEDED` | 확인 대화상자 → 승인 시 강제 실행 |
| `OfflineError` | `OFFLINE` | `onOffline` 설정에 따라 `skip` 또는 캐시 결과 표시 |
| `ProviderError` | `PROVIDER_ERROR` / `TIMEOUT` | 재시도 버튼(최대 1회), `retryable: true` |
| `CacheReadError` | `CACHE_READ_FAILED` | 캐시 무시하고 재호출 |

## 8. 미결 사항 (Open Questions)

1. `src/lib/qc`의 실제 생성 시점과 담당 유닛 분할(본 문서 §7.2 시그니처는 예정안).
2. 검수 점수 임계값 기본치(`reviewScore` 미만 시 `hold` 제안) — 현재 60 권장, 확정 필요.
3. `thorough` 2단계 재검증 대상 선별 비율(하위 20%)의 실측 튜닝.
4. 캐시 저장 위치에 OS별 앱 데이터 경로 추상화가 필요한지.
5. `warnTokens` 초과 확인의 세션 단위 기억 정책(현재: 세션당 1회).
