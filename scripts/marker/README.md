본체 통합: 2026-12-17 프로토타입 cb-montamarker(맥1, 테스트 62개)를 scripts/marker/로 통합. 테스트: node --test scripts/marker/

# Timeline marker / chapter

몬타컷 타임라인 마커를 유튜브 챕터·SRT/CSV용 챕터 메타데이터로 내보내기 전에 검사하고, 자동 교정안을 제안하는 **의존성 없는 Node ESM 순수 모듈 프로토타입**입니다.

- 실제 미디어 파일에 접근하지 않고 **합성 메타데이터(JSON)** 만 사용합니다.
- 결과는 **제안**이며, 검수 후 반영하는 것을 전제로 합니다.
- 외부 패키지·빌드 도구 없이 `node --test`만으로 검증합니다.

## 파일 구조

```
cb-montamarker/
├─ package.json
├─ README.md
├─ DONE.md
├─ src/
│  ├─ index.js       # 공개 API 재수출
│  ├─ format.js      # 타임스탬프/제목 문자열 유틸
│  ├─ timeline.js    # 정책 정규화, 검사, 교정안 생성
│  └─ export.js      # 유튜브 챕터 텍스트, CSV, 마크다운 요약
├─ samples/
│  ├─ normal.json
│  ├─ missing-zero-and-reversed.json
│  └─ gap-and-duplicate.json
└─ test/
   ├─ format.test.js
   ├─ validate.test.js
   ├─ export.test.js
   └─ samples.test.js
```

## 실행

```bash
cd /Volumes/HDD1/AI-Work/projects/cb-prompts-20261216/cb-montamarker
node --test
# 또는
npm test
```

Node 20 이상을 대상으로 하며, Node v26.8.1에서 62개 테스트 통과를 확인했습니다.

## 입력 형식

```js
const input = {
  durationSec: 240, // 타임라인 길이(초), 유한한 양수
  policy: {
    minChapterGapSec: 10, // 챕터 간 최소 간격(초)
    minChapterCount: 3,   // 최소 고유 챕터 수
    titleMaxLength: 80,   // 제목 최대 길이(유니코드 코드 포인트)
  },
  markers: [
    {
      id: 'm1',
      startSec: 0,
      title: '인트로',
      color: '#FF6B6B',
      kind: 'chapter',
    },
  ],
};
```

- `policy`는 생략하거나 일부 필드만 넘겨도 기본값(`10초`, `3개`, `80자`)과 병합됩니다.
- `markers`는 객체 배열이어야 하며, 각 마커의 `startSec`은 유한한 숫자여야 합니다.
- `color`, `kind`는 내보내기 메타데이터로만 쓰이며 검사 규칙에는 영향을 주지 않습니다.

## 공개 API

```js
import {
  validateTimeline,
  toYouTubeChapters,
  toCsv,
  toMarkdownReport,
  formatTimestamp,
  normalizePolicy,
  DEFAULT_POLICY,
  ISSUE_SEVERITY,
} from './src/index.js';
```

### `validateTimeline(input)`

검사 결과 객체를 반환합니다.

```js
const report = validateTimeline(input);
// report.ok        : 오류가 없으면 true (경고만 있으면 true)
// report.status    : 'ok' | 'warning' | 'error'
// report.summary   : 마커 수/유효 마커 수/고유 챕터 수/오류·경고 수
// report.issues    : 진단 목록
// report.plan      : { needsChanges, actions, proposedMarkers }
// report.input     : 정규화된 { durationSec, policy }
```

#### 진단 코드와 심각도

| 코드 | 심각도 | 의미 |
| --- | --- | --- |
| `INVALID_MARKER` | 오류 | 마커가 객체가 아님 |
| `INVALID_START` | 오류 | `startSec`이 유한한 숫자가 아님 |
| `NEGATIVE_START` | 오류 | 시작 시각이 음수 |
| `BEYOND_DURATION` | 오류 | 시작 시각이 타임라인 길이를 초과 |
| `DUPLICATE_TIME` | 오류 | 같은 시각(허용 오차 `1e-6`초 이내) 마커가 2개 이상 |
| `EMPTY_TITLE` | 오류 | 제목이 비었거나 공백만 있음 |
| `MISSING_ZERO_START` | 오류 | 첫 챕터 `00:00` 누락 |
| `TOO_FEW_CHAPTERS` | 오류 | 고유 챕터 수가 정책 최소값 미만 |
| `OUT_OF_ORDER` | 경고 | 입력 순서가 시작 시각 오름차순이 아님 |
| `TITLE_TOO_LONG` | 경고 | 제목 길이가 정책 최대값 초과 |
| `GAP_TOO_SMALL` | 경고 | 인접 고유 챕터 간격이 최소 간격 미만 |

세부 판정 규칙:

- 시간 비교 허용 오차는 `TIME_EPSILON = 1e-6`초입니다. 이 이내의 시각 차이는 중복으로 묶습니다.
- 간격 검사는 범위 안의 고유 시각 그룹을 기준으로 하며, 간격이 최소값과 **정확히 같으면** 통과입니다.
- 제목 길이는 `Array.from` 기준 유니코드 코드 포인트 수로 셉니다(한글·이모지 포함).
- 챕터 수는 중복 시각을 하나로 합친 고유 챕터 수로 계산합니다.

#### 교정안(`plan`)

`plan.actions`에는 다음 제안이 순서대로 담깁니다. 실제 입력 객체는 변경하지 않습니다.

| 타입 | 설명 |
| --- | --- |
| `sort` | 시작 시각 오름차순 안정 정렬. `beforeIds`/`afterIds` 포함 |
| `insertZero` | `00:00`에 자동 챕터 삽입. 기존 id와 겹치지 않는 `auto-zero*` id 사용 |
| `normalizeTitle` | 제목 앞뒤 공백 제거 및 최대 길이 절단 |
| `merge` | 중복 시각 또는 최소 간격 미달 마커를 앞선 마커에 병합 제안. `reason: 'duplicate' \| 'gap'`, `gapSec`, `suggestedTitle` 포함 |

`plan.proposedMarkers`는 위 제안(정렬·00:00 삽입·제목 정규화·병합)을 반영한 미리보기 마커 배열입니다. 음수/길이 초과 마커는 별도 오류로 보고되며 자동으로 잘라내지 않습니다.

### `toYouTubeChapters(markers, options?)`

- 시작 시각 오름차순으로 안정 정렬한 뒤 한 줄에 `타임스탬프 제목`을 출력합니다.
- 1시간 미만은 `M:SS`, 1시간 이상은 `H:MM:SS`입니다. `{ forceHours: true }`로 항상 `H:MM:SS`로 표기할 수 있습니다.
- 소수점 이하 초는 버립니다.
- 제목 앞뒤 공백과 줄바꿈/연속 공백은 한 칸으로 정리하며, 빈 제목은 `챕터 N`으로 대체합니다.
- 음수/비유한 `startSec`은 `RangeError`를 던집니다.

### `toCsv(markers)`

- 헤더: `id,startSec,timestamp,title,color,kind`
- 시작 시각 오름차순 정렬, RFC 4180 스타일로 쉼표·따옴표·줄바꿈을 이스케이프합니다.
- 마지막에 줄바꿈을 포함합니다.

### `toMarkdownReport(report, options?)`

- `validateTimeline()` 결과를 마크다운 요약(상태, 요약 지표, 정책, 오류/경고 표, 교정안, 제안 챕터)으로 바꿉니다.
- `{ title }`로 제목을 바꾸고, `{ includeProposed: false }`로 제안 챕터 섹션을 생략할 수 있습니다.

### `formatTimestamp(seconds, { forceHours }?)`

- 순수 타임스탬프 포매터. 음수/비유한 값은 `RangeError`.

## 샘플 3건

| 파일 | 시나리오 | 기대 결과 |
| --- | --- | --- |
| `samples/normal.json` | 정상: 00:00 시작, 오름차순, 4개 챕터, 간격 충족 | `ok`, 오류 0, 경고 0, 교정안 없음 |
| `samples/missing-zero-and-reversed.json` | 00:00 누락 + 입력 역순 | `MISSING_ZERO_START` 오류, `OUT_OF_ORDER` 경고, `sort` + `insertZero` 제안 |
| `samples/gap-and-duplicate.json` | 0/5초·125/130초 간격 위반 + 60초 중복 | `DUPLICATE_TIME` 오류, `GAP_TOO_SMALL` 경고 2건, `merge` 제안 3건 |

사용 예:

```js
import { readFileSync } from 'node:fs';
import {
  validateTimeline,
  toYouTubeChapters,
  toCsv,
  toMarkdownReport,
} from './src/index.js';

const sample = JSON.parse(
  readFileSync('./samples/missing-zero-and-reversed.json', 'utf8'),
);
const report = validateTimeline(sample.input);

console.log(toYouTubeChapters(report.plan.proposedMarkers));
console.log(toCsv(report.plan.proposedMarkers));
console.log(toMarkdownReport(report));
```

## 설계 메모와 한계

- 프로토타입은 순수 함수만 사용하며 파일 시스템·미디어 디코더·네트워크에 접근하지 않습니다.
- SRT 자체는 아직 내보내지 않고, 유튜브 챕터 텍스트/CSV/마크다운 요약만 제공합니다. CSV의 `timestamp` 열을 SRT 챕터 변환의 입력으로 쓸 수 있습니다.
- 병합은 앞선 마커를 유지하는 탐욕적(greedy) 방식입니다. 병합 제안은 참고용이며 최종 반영은 검수가 필요합니다.
- 음수/길이 초과/빈 제목 등 일부 오류는 교정안에서 자동 삭제·보정하지 않고 그대로 드러냅니다.
- 실제 몬타컷 앱 연동, UI, 영상 파일 검증은 범위 밖입니다.
