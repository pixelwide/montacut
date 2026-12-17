# cb-montasilence

몬타컷 무음 구간 자동 컷·점프컷 **계획 검사기** 프로토타입입니다.
의존성 없는 Node ESM 순수 모듈이며, 합성 메타데이터(시작초·끝초·평균 dB)만 다룹니다.
실제 미디어 파일은 읽지 않습니다.

## 실행

```bash
node --test                     # 단위/통합 테스트
node bin/inspect.js samples/normal.json                 # 마크다운 검사 요약
node bin/inspect.js samples/normal.json --format json   # 컷 계획 JSON
```

Node 20+ ESM 환경을 가정합니다(개발 검증: Node v26.8.1).

## 파일 구조

```
package.json
README.md
DONE.md
bin/inspect.js                 # 샘플 JSON → 계획 JSON/마크다운 CLI
src/
  constants.js                 # EPSILON, PLAN_VERSION
  policy.js                    # 기본 정책과 정책 검증/정규화
  validate.js                  # 입력 구간 검증(오류/경고 분류)
  intervals.js                 # 정렬·겹침/맞닿음 병합, 가중 평균 dB
  plan.js                      # 컷 계획 계산(여백·건너뜀·비율·매핑 지점)
  mapping.js                   # 원본↔편집 시각 매핑 함수
  report.js                    # 마크다운 검사 요약
  format.js                    # 숫자/비율 표시 헬퍼
  index.js                     # 공개 API 재수출
samples/
  normal.json                  # 정상 샘플(모든 무음 수락)
  overlap-short.json           # 겹침 + 짧은 무음 + 여백 소멸 샘플
  excessive-cut.json           # 과도한 컷 비율 샘플
test/
  validate.test.js
  plan.test.js
  mapping.test.js
  report.test.js
  integration.test.js
```

## 공개 API

```js
import {
  DEFAULT_POLICY,
  normalizePolicy,
  validateInput,
  mergeIntervals,
  planCut,
  sourceToEdited,
  editedToSource,
  createMapper,
  renderMarkdown,
} from './src/index.js';
```

### 입력

```json
{
  "name": "정상 샘플",
  "duration": 30,
  "policy": {
    "minSilence": 0.5,
    "paddingBefore": 0.15,
    "paddingAfter": 0.15,
    "minRemaining": 0.7,
    "maxCutRatio": 0.35
  },
  "silences": [
    { "start": 0.8, "end": 1.8, "db": -38 }
  ]
}
```

- `duration`: 전체 길이(초), 유한한 양수. 아니면 `RangeError`.
- `silences`: `{ start, end, db }` 배열. 배열이 아니면 `TypeError`.
- `policy`: 생략하면 `DEFAULT_POLICY`를 사용하고, 일부만 주면 나머지를 기본값으로 채웁니다.
  - `minSilence`: 최소 무음 길이(초) — 원본 무음이 이보다 짧으면 컷 후보에서 제외
  - `paddingBefore`: 무음 **시작쪽**에 남기는 여백(초) → 제거 시작 = `start + paddingBefore`
  - `paddingAfter`: 무음 **끝쪽**에 남기는 여백(초) → 제거 끝 = `end - paddingAfter`
  - `minRemaining`: 컷 후 남는 유지 구간의 최소 길이(초)
  - `maxCutRatio`: 전체 길이 대비 누적 제거 길이의 최대 비율(0~1)
- 정책 값이 유한하지 않거나 범위를 벗어나면 `TypeError`/`RangeError`.
- `name`은 선택이며 계획에 그대로 보존됩니다.

### 기본 정책

```js
{
  minSilence: 0.5,
  paddingBefore: 0.1,
  paddingAfter: 0.1,
  minRemaining: 0.5,
  maxCutRatio: 0.5,
}
```

## 판정 규칙

### 1) 입력 구간 검증 (`validateInput`)

| 상황 | 분류 | 코드 | 처리 |
| --- | --- | --- | --- |
| 구간 항목이 객체가 아님 | 오류 | `invalid_interval` | 제외 |
| 시작/끝이 유한한 숫자가 아님 | 오류 | `non_finite_bound` | 제외 |
| 시작 또는 끝이 음수 | 오류 | `negative_bound` | 제외 |
| 끝 < 시작(역순) | 오류 | `reversed` | 제외 |
| 끝 > 전체 길이 | 오류 | `exceeds_duration` | 제외 |
| 길이 0 | 경고 | `zero_length` | 제외 |
| dB가 유효하지 않음 | 경고 | `invalid_db` | `db: null`로 두고 구간 유지 |
| 앞 구간과 겹침 | 경고 | `overlap` | 합집합으로 병합(가중 평균 dB) |
| 앞 구간과 맞닿음 | (경고 없음) | - | 하나로 병합 |

오류 구간은 계획에서 제외되지만 `plan.validation.errors`에 남아 검수할 수 있습니다.
`duration`/`policy`/`silences` 자체가 잘못된 경우는 프로그래밍 오류로 보고 예외를 던집니다.

### 2) 컷 후보와 건너뜀 사유

병합된 무음을 시간순으로 처리합니다. 건너뛴 항목은 `plan.skipped`와
`plan.validation.warnings`에 사유·메시지와 함께 기록됩니다.

| 사유 코드 | 의미 |
| --- | --- |
| `too_short` | 병합된 무음 길이 < `minSilence` |
| `vanished_after_padding` | 여백 적용 후 제거 길이가 0 이하 |
| `residual_too_short` | 컷 앞 유지 구간(직전 컷 끝 또는 0부터) 또는 마지막 컷 뒤 꼬리 구간이 `minRemaining` 미만 |
| `max_cut_ratio_exceeded` | 해당 컷을 더하면 누적 제거 비율이 `maxCutRatio` 초과 |

수락 알고리즘은 결정적 시간순 그리디입니다.

1. 후보를 시작 시각순으로 순회한다.
2. 직전에 수락된 컷 끝(없으면 0)부터 후보 제거 시작까지의 유지 간격이
   `minRemaining` 미만이면 `residual_too_short`로 건너뛴다.
3. 누적 제거 길이 + 후보 제거 길이가 `duration * maxCutRatio`를 넘으면
   `max_cut_ratio_exceeded`로 건너뛴다. (뒤의 더 작은 컷은 예산 내라면 수락될 수 있음)
4. 순회 후 마지막 수락 컷 뒤 꼬리 유지 구간이 `minRemaining` 미만이면
   마지막 컷을 취소하고 `residual_too_short`로 기록한다.

## 출력: 컷 계획 JSON 구조

`planCut(input)` 반환값이며 그대로 JSON 직렬화할 수 있습니다.

```jsonc
{
  "version": 1,
  "name": "정상 샘플",              // 입력에 이름이 있을 때만
  "duration": 30,
  "policy": { "minSilence": 0.5, "paddingBefore": 0.15, "paddingAfter": 0.15, "minRemaining": 0.7, "maxCutRatio": 0.35 },
  "cuts": [
    {
      "id": "cut-1",
      "sourceIndices": [0],          // 병합된 원본 무음 인덱스
      "silenceStart": 0.8,
      "silenceEnd": 1.8,
      "db": -38,
      "removedStart": 0.95,          // 여백 적용 후 실제 제거 구간
      "removedEnd": 1.65,
      "removedDuration": 0.7,
      "editedStart": 0.95,           // 편집 타임라인에서의 컷 위치
      "editedEnd": 0.95
    }
  ],
  "keepSegments": [
    {
      "index": 0,
      "start": 0, "end": 0.95, "duration": 0.95,
      "editedStart": 0, "editedEnd": 0.95
    }
  ],
  "cutPoints": [
    { "cutId": "cut-1", "kind": "cut-out", "sourceTime": 0.95, "editedTime": 0.95 },
    { "cutId": "cut-1", "kind": "cut-in",  "sourceTime": 1.65, "editedTime": 0.95 }
  ],
  "skipped": [
    {
      "sourceIndices": [2],
      "start": 6.0, "end": 6.3, "db": -38,
      "reason": "too_short",
      "message": "무음 길이 0.3초가 최소 무음 길이 0.5초보다 짧습니다."
    }
  ],
  "totals": {
    "sourceDuration": 30,
    "removedDuration": 6,
    "keptDuration": 24,
    "savedRatio": 0.2,
    "cutCount": 6,
    "keepCount": 7,
    "skippedCount": 0,
    "errorCount": 0,
    "warningCount": 0
  },
  "validation": {
    "errors": [],
    "warnings": [],
    "rejectedIntervals": [],
    "validIntervalCount": 6,
    "mergedIntervalCount": 6
  }
}
```

- `cuts`: 여백이 적용된 실제 제거 구간과 편집 후 위치.
- `keepSegments`: 제거 구간의 여집합. 원본 시각과 편집 시각을 함께 가집니다.
- `cutPoints`: 원본 시각 → 편집 후 시각 매핑 지점. 각 컷마다 `cut-out`/`cut-in` 쌍이 있으며 두 편집 시각은 같습니다.
- `totals.savedRatio = removedDuration / duration`.
- `validation.warnings`에는 검증 경고 + 병합 경고 + 건너뜀 경고가 모두 포함됩니다.

## 시각 매핑

```js
sourceToEdited(plan, sourceTime) // 원본 → 편집
editedToSource(plan, editedTime) // 편집 → 원본
createMapper(plan)               // { sourceToEdited, editedToSource } 묶음
```

- 원본 범위 `[0, duration]`, 편집 범위 `[0, totals.keptDuration]` 밖이면 `RangeError`.
- 유한하지 않은 시각이면 `TypeError`.
- `sourceToEdited`:
  - 유지 구간 내부는 누적 제거 길이만큼 앞당긴 위치로 매핑됩니다.
  - 제거 구간 내부는 해당 컷 지점(제거 시작의 편집 시각)으로 축약됩니다.
  - 제거 끝 시각은 다음 유지 구간의 편집 시작점(= 같은 컷 지점)으로 매핑됩니다.
- `editedToSource`:
  - 유지 구간 내부는 원본 시각으로 복원됩니다.
  - 편집 타임라인의 컷 경계는 **앞쪽 유지 구간의 끝**(원본의 제거 시작 시각)으로 매핑됩니다.
    경계는 단일 값이 아니므로 왼쪽/오른쪽 중 앞쪽을 택하는 규칙을 사용합니다.
- 유지 구간 내부의 표본은 왕복 매핑(`editedToSource(sourceToEdited(t))`)이 항등입니다.

## 마크다운 검사 요약

`renderMarkdown(plan, { title })`가 다음 섹션을 생성합니다.

- 요약(길이·절약 비율·컷/유지/건너뜀/오류/경고 수)
- 정책
- 컷 목록(제거 구간·길이·편집 후 위치·dB·원본 인덱스)
- 유지 구간(원본/편집 구간)
- 컷 지점 매핑(컷 아웃/컷 인)
- 건너뜀(사유·메시지)
- 검증 오류 / 경고

## 합성 샘플 3건

| 파일 | 의도 | 기대 결과 |
| --- | --- | --- |
| `samples/normal.json` | 정상 | 컷 6개, 건너뜀 0, 오류/경고 0, 제거 6초(20.0%) |
| `samples/overlap-short.json` | 겹침 + 짧은 무음 | 겹친 구간 병합(경고 1), 길이 0 경고 1, `too_short` 2건, `vanished_after_padding` 1건, 컷 2개, 제거 3초(15.0%) |
| `samples/excessive-cut.json` | 과도한 컷 비율 | `maxCutRatio 0.2`에서 컷 2개만 수락(제거 3.2초, 16.0%), 나머지 4건 `max_cut_ratio_exceeded` |

```bash
node bin/inspect.js samples/overlap-short.json
node bin/inspect.js samples/excessive-cut.json --format json
```

## 테스트

```bash
node --test
```

- Node 내장 `node:test`/`node:assert`만 사용합니다.
- 검증, 계획, 매핑, 보고서, 샘플 통합(CLI 포함) 테스트를 포함합니다.
- 최신 실행 결과는 `DONE.md`에 기록합니다.

## 범위와 한계

- 순수 메타데이터 계산만 수행하며 오디오 파형 분석·실제 미디어 접근·인코딩은 하지 않습니다.
- dB는 병합 시 구간 길이 가중 평균으로 계산하며, dB 자체로 컷 여부를 판정하지 않습니다.
- 컷 수락은 전역 최적화가 아닌 결정적 그리디 방식입니다. 꼬리 구간 때문에 마지막 컷이 취소된 경우,
  그 컷이 쓰던 비율 예산을 앞서 건너뛴 컷에 재배분하지 않습니다.
- 결과는 검수용 제안이며 실제 편집 반영은 검수 후 결정합니다.
