# 몬타컷 타임라인 갭·블랙·프리즈 프레임 탐지 검사기 (프로토타입)

의존성 없는 Node ESM 순수 모듈로, 합성 타임라인 데이터를 검사해
같은 트랙 클립 사이의 **허용 갭 초과 구간**, **블랙 프레임 구간**, **프리즈 프레임 구간**,
그리고 **입력 오류**를 탐지하고 JSON·마크다운 요약을 출력한다.
실제 미디어 파일에는 접근하지 않는다.

- 요구 사항: Node.js 18 이상 (테스트는 Node 26에서 수행)
- 외부 패키지/의존성: 없음
- 패키지 형식: `"type": "module"` (ESM)

## 사용법

### 라이브러리로 사용

```js
import { analyzeTimeline, toJSON, toMarkdown } from './src/index.js';

const result = analyzeTimeline({
  policy: {
    allowedGap: 1,        // 허용 갭(초)
    blackBrightness: 0.1, // 블랙 밝기 임계(0~1)
    freezeDiff: 0.05,     // 프리즈 차이 임계(0~1)
    minDuration: 2,       // 최소 지속 시간(초)
  },
  clips: [
    { id: 'a', track: 'main', start: 0, duration: 4 },
    { id: 'b', track: 'main', start: 6, duration: 4 },
  ],
  samples: [
    { time: 0, brightness: 0.6, diff: 0.3 },
    // ...
  ],
});

console.log(toJSON(result));      // 탐지 구간 JSON
console.log(toMarkdown(result));  // 마크다운 요약
```

### CLI 데모

```bash
# 합성 샘플 목록
node src/cli.js --list-samples

# 샘플 검사 (JSON 또는 마크다운)
node src/cli.js --sample mixed --format md
node src/cli.js --sample gap --format json

# JSON 입력 파일 검사
node src/cli.js input.json --format md
```

### 테스트

```bash
node --test
# 또는
npm test
```

## 입력 구조

```json
{
  "policy": {
    "allowedGap": 1,
    "blackBrightness": 0.1,
    "freezeDiff": 0.05,
    "minDuration": 2
  },
  "clips": [
    { "id": "a", "track": "main", "start": 0, "duration": 4 }
  ],
  "samples": [
    { "time": 0, "brightness": 0.6, "diff": 0.3 }
  ]
}
```

| 필드 | 설명 | 유효 조건 |
| --- | --- | --- |
| `policy.allowedGap` | 허용 갭(초) | 0 이상 유한 숫자 |
| `policy.blackBrightness` | 블랙 밝기 임계 | 0~1 유한 숫자 |
| `policy.freezeDiff` | 프리즈 차이 임계 | 0~1 유한 숫자 |
| `policy.minDuration` | 최소 지속 시간(초) | 0 이상 유한 숫자 |
| `clips[].id` | 클립 ID | 비어 있지 않은 문자열, 전체에서 유일 |
| `clips[].track` | 트랙 이름 | 비어 있지 않은 문자열 |
| `clips[].start` | 시작 시각(초) | 0 이상 유한 숫자 |
| `clips[].duration` | 길이(초) | 0보다 큰 유한 숫자 |
| `samples[].time` | 샘플 시각(초) | 0 이상 유한 숫자, 시각 중복 불가 |
| `samples[].brightness` | 평균 밝기 | 0~1 유한 숫자 |
| `samples[].diff` | 직전 프레임과의 차이 | 0~1 유한 숫자 |

`clips`, `samples`는 배열이어야 하며 빈 배열도 허용된다. `policy`는 네 필드가 모두 필요하다.

## 출력 구조

`analyzeTimeline`은 다음 형태의 객체를 반환한다.

```json
{
  "status": "warning",
  "reasonCodes": ["WARN_GAP"],
  "summary": {
    "clipCount": 2,
    "trackCount": 1,
    "sampleCount": 10,
    "errorCount": 0,
    "warningCount": 1,
    "gapCount": 1,
    "blackCount": 0,
    "freezeCount": 0
  },
  "errors": [],
  "detections": [
    {
      "kind": "gap",
      "code": "WARN_GAP",
      "reason": "같은 트랙 클립 사이 허용 갭 시간을 초과했습니다.",
      "track": "main",
      "start": 4,
      "end": 6,
      "duration": 2,
      "clipIds": ["a", "b"]
    }
  ],
  "policy": {
    "allowedGap": 1,
    "blackBrightness": 0.1,
    "freezeDiff": 0.05,
    "minDuration": 2
  }
}
```

- `status`: `error` > `warning` > `pass` 우선순위로 분류
  - 오류가 하나 이상 있으면 `error`
  - 오류는 없고 탐지 구간이 하나 이상 있으면 `warning`
  - 둘 다 없으면 `pass`
- `reasonCodes`: 오류 코드 → 탐지 코드 순으로 중복 없이 수집. 아무 문제도 없으면 `["PASS"]`
- `errors`: 입력 오류 목록 (`code`, 한국어 `reason`, 세부 필드)
- `detections`: 탐지 구간 목록 (`kind`, `code`, 한국어 `reason`, `start`, `end`, `duration`, 부가 정보)
- `policy`: 유효한 정책의 정규화 복사본. 정책이 유효하지 않으면 `null`
- `summary`: 유효 클립/트랙/샘플 수와 오류·탐지 건수

### 사유 코드

| 코드 | 분류 | 의미 |
| --- | --- | --- |
| `PASS` | 통과 | 탐지된 갭·블랙·프리즈 구간이 없음 |
| `ERR_INVALID_INPUT` | 오류 | 입력 또는 `clips`/`samples` 배열 형식 오류 |
| `ERR_INVALID_POLICY` | 오류 | 정책 필드 누락 또는 범위 오류 |
| `ERR_INVALID_CLIP` | 오류 | 클립 항목이 객체가 아님 |
| `ERR_INVALID_ID` | 오류 | 클립 ID가 비어 있거나 문자열이 아님 |
| `ERR_INVALID_TRACK` | 오류 | 클립 트랙이 비어 있거나 문자열이 아님 |
| `ERR_INVALID_START` | 오류 | 시작 시각이 0 이상 유한 숫자가 아님 |
| `ERR_INVALID_DURATION` | 오류 | 길이가 0 이하이거나 유한 숫자가 아님 |
| `ERR_DUPLICATE_ID` | 오류 | 중복된 클립 ID |
| `ERR_OVERLAP` | 오류 | 같은 트랙 클립 겹침 |
| `ERR_INVALID_SAMPLE` | 오류 | 샘플 시각/밝기/차이 값 오류 |
| `ERR_DUPLICATE_SAMPLE_TIME` | 오류 | 같은 시각의 샘플 중복 |
| `WARN_GAP` | 경고 | 허용 갭 초과 구간 |
| `WARN_BLACK` | 경고 | 블랙 프레임 지속 구간 |
| `WARN_FREEZE` | 경고 | 프리즈 프레임 지속 구간 |

모든 코드에는 `REASON_TEXT`의 한국어 사유 문구가 대응한다.

## 판정 규칙

1. **입력 검증**
   - 정책, 클립, 샘플을 각각 검증하고 오류를 모두 수집한다.
   - 유효하지 않은 클립/샘플은 탐지 계산에서 제외한다.
   - 클립 ID 중복은 유효한 클립 전체를 대상으로 검사한다.
   - 같은 트랙에서 시작 시각 순으로 인접한 클립의 앞 클립 종료 시각이
     뒤 클립 시작 시각보다 크면(허용 오차 `1e-9` 초과) 겹침 오류를 낸다.
2. **갭 탐지**
   - 트랙별로 클립을 시작 시각, 동점 시 ID 순으로 정렬한다.
   - 인접한 두 클립 사이 `gap = next.start - cur.end`가
     `allowedGap`보다 크면(`gap > allowedGap + 1e-9`) 갭 구간으로 탐지한다.
   - 구간은 `[cur.end, next.start]`이며 `clipIds`에 두 클립 ID를 담는다.
3. **블랙/프리즈 탐지**
   - 샘플을 시각 순(동점 시 입력 순)으로 정렬한다.
   - 조건을 만족하는 연속 샘플 묶음을 하나의 구간으로 본다.
     - 블랙: `brightness <= blackBrightness + 1e-9`
     - 프리즈: `diff <= freezeDiff + 1e-9`
   - 구간의 `start`는 첫 샘플 시각, `end`는 마지막 샘플 시각,
     `duration = end - start`이다.
   - `duration + 1e-9 >= minDuration`이면 탐지 구간으로 채택하고,
     아니면 무시한다.
   - 조건을 만족하지 않는 샘플을 만나면 구간이 끊긴다.
4. **결정적 정렬**
   - 탐지 구간은 `start` 오름차순 → 동점 시 종류 순
     (`gap` → `black` → `freeze`) → 트랙 이름 → `end` → `clipIds` 순으로 정렬한다.
   - 오류는 검증 단계 순서(정책 → 클립 → 샘플 → 겹침)로 결정적으로 생성된다.
5. **마크다운 요약**
   - 상태, 사유 코드, 집계, 정책, 오류 목록, 탐지 구간 표를 출력한다.
   - 숫자는 소수점 셋째 자리까지 반올림해 표시한다.

## 합성 샘플 (`samples/synthetic.js`)

| 이름 | 설명 | 기대 결과 |
| --- | --- | --- |
| `normal` | 정상 타임라인 | `pass` |
| `gap` | 허용 갭 초과 | `warning` (`WARN_GAP`) |
| `black` | 블랙 프레임 지속 | `warning` (`WARN_BLACK`) |
| `freeze` | 프리즈 프레임 지속 | `warning` (`WARN_FREEZE`) |
| `short-ignored` | 최소 지속보다 짧아 무시되는 구간 | `pass` |
| `input-error` | 중복 ID·겹침·길이 0 | `error` |
| `mixed` | 갭·블랙·프리즈 혼합(정렬 확인) | `warning` (3건) |

## 한계

- 프레임 통계는 점 샘플이다. 블랙/프리즈 구간의 경계는 샘플 시각으로 근사하며,
  마지막 샘플 이후 실제 지속 시간이나 샘플 사이의 미관측 구간을 알 수 없다.
  샘플 간격이 크면 구간 길이가 과대평가될 수 있다.
- 샘플 시각이 불규칙하거나 누락되어도 연속 샘플을 그대로 하나의 구간으로 묶는다.
- 프리즈 판정은 입력으로 주어진 `diff`(직전 프레임과의 차이)만 사용하며,
  밝기 변화나 장면 전환을 별도로 판별하지 않는다.
- 같은 트랙에 겹침이 있는 경우 갭은 시작 시각 순 인접 클립 쌍을 기준으로 계산하므로
  실제 빈 구간과 다를 수 있다. 다만 이때는 `error` 상태가 우선한다.
- `minDuration`이 0이면 샘플 1개짜리 구간(길이 0)도 탐지될 수 있다.
- 부동소수점 비교에는 `1e-9` 허용 오차를 사용한다. 그보다 작은 차이는 구분하지 못한다.
- 입력 크기에 대한 성능 최적화(스트리밍 처리 등)는 하지 않았다.
