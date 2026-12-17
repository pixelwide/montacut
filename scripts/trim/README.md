# 몬타컷 리플·롤·슬립 트림 연산 정합 검사기 (프로토타입)

몬타컷 타임라인 편집의 핵심 트림 연산인 **리플(ripple)·롤(roll)·슬립(slip)** 을 합성 타임라인 위에서 검증하는 의존성 없는 Node.js ESM 순수 모듈입니다. 실제 미디어·계정·프로젝트 데이터 없이 프레임 단위 정수 연산만 수행합니다.

## 빠른 실행

```bash
# 단위 테스트 (의존성 설치 없음)
node --test

# 합성 샘플 20건으로 REPORT.md 재생성
node scripts/generate-report.mjs
```

검증 환경: Node.js v26.8.1 / ESM / 외부 패키지 0개 / 빌드 도구 없음.

## 파일 구성

| 경로 | 설명 |
| --- | --- |
| `src/montaripple.mjs` | 순수 연산 모듈 (검증·요약·리플/롤/슬립·불변식·마크다운 렌더러) |
| `samples/cases.mjs` | 합성 샘플 20건 (적용/차단/복합 시퀀스 포함) |
| `scripts/generate-report.mjs` | 샘플을 실행해 `REPORT.md`를 생성하는 스크립트 |
| `REPORT.md` | 연산별 적용/차단, 사유, 전후 타임라인 요약 보고서 |
| `test/montaripple.test.mjs` | 타임라인 검증·연산·불변식 단위 테스트 |
| `test/samples-report.test.mjs` | 샘플 기대값·보고서 렌더링 테스트 |
| `TEST-OUTPUT.txt` | `node --test` 실제 출력 기록 |
| `DONE.md` | 완료 증거 (파일 목록·테스트 수·통과 여부) |
| `package.json` | ESM 설정 및 `test`/`report` 스크립트 |

## 데이터 모델

타임라인은 클립 배열 또는 `{ clips: [...] }` 형식입니다.

```js
const clips = [
  { id: 'A', start: 0,  duration: 30, sourceStart: 0,  sourceDuration: 100 },
  { id: 'B', start: 40, duration: 20, sourceStart: 5,  sourceDuration: 80  },
  { id: 'C', start: 70, duration: 25, sourceStart: 10, sourceDuration: 100 },
];
```

| 필드 | 의미 |
| --- | --- |
| `id` | 클립 고유 식별자 (비어 있지 않은 문자열, 중복 불가) |
| `start` | 타임라인 시작 프레임 (0 이상 정수) |
| `duration` | 타임라인 및 소스 사용 길이 (1 이상 정수) |
| `sourceStart` | 소스 미디어 시작 프레임 (0 이상 정수) |
| `sourceDuration` | 소스 미디어 전체 길이 (1 이상 정수) |

- 클립은 `sourceStart..sourceStart + duration` 구간을 사용하며 항상 `sourceStart + duration <= sourceDuration`을 만족해야 합니다.
- 모든 값은 안전한 정수(`Number.isSafeInteger`)여야 합니다.
- 입력 클립은 `start` 오름차순으로 정렬해 처리하며, 입력 시 겹침이 있으면 `TimelineValidationError`를 던집니다.
- `minDuration` 옵션(기본값 `1`)은 입력 클립과 연산 후 모든 클립의 최소 길이 기준입니다.
- `totalLength`는 타임라인 마지막 클립의 끝(`max(start + duration)`)입니다. 빈 타임라인은 `0`입니다.
- `gapFrames`는 정렬된 연속 클립 사이의 간격 배열입니다. 맞닿은 클립은 `0`, 빈틈이 있으면 양수입니다.

## 연산 의미

연산 객체 형식: `{ type: 'ripple' | 'roll' | 'slip', clipId: 'A', delta: 정수 프레임 }`

### 리플 (`ripple`)

- 대상 클립의 시작은 고정하고 길이를 `delta`만큼 조정합니다.
- 대상 클립 뒤의 모든 클립 시작을 같은 `delta`만큼 이동합니다.
- 대상 클립의 `sourceStart`는 유지합니다.
- 제약: 새 길이 `>= minDuration`, `sourceStart + 새 길이 <= sourceDuration`.
- 기대 총 길이 변화: `delta` (마지막 클립이 대상이어도 동일).
- 뒤 클립을 모두 같은 델타로 이동하므로 모든 클립 간 빈틈이 보존됩니다.

### 롤 (`roll`)

- 대상 클립과 **바로 뒤의 맞닿은 클립**(`next.start === target.start + target.duration`)의 공유 경계를 `delta`만큼 이동합니다.
- 대상 클립 길이 `+delta`, 인접 클립 시작 `+delta`, 인접 클립 길이 `-delta`, 인접 클립 `sourceStart +delta`로 조정해 인접 클립의 소스 끝을 유지합니다.
- 제약: 두 클립의 새 길이 모두 `>= minDuration`, 대상 클립 소스 끝 `<= sourceDuration`, 인접 클립 소스 시작 `>= 0` 및 소스 끝 `<= sourceDuration`.
- 바로 뒤 클립이 없거나 사이에 빈틈이 있으면 `인접클립없음`으로 차단합니다.
- 기대 총 길이 변화: `0`.

### 슬립 (`slip`)

- 타임라인 시작·길이·다른 클립은 그대로 두고 대상 클립의 `sourceStart`만 `delta`만큼 이동합니다.
- 제약: 새 `sourceStart >= 0`, 새 `sourceStart + duration <= sourceDuration`.
- 기대 총 길이 변화: `0`.

### 공통 처리

- 연산은 순서대로 적용되며, 차단된 연산은 타임라인을 변경하지 않고 다음 연산을 계속 진행합니다.
- `delta === 0`이면 `status: 'applied'`, `reasonCode: '변경없음'`으로 처리합니다.
- 연산 후 불변식이 하나라도 실패하면 해당 연산을 차단(`불변식위반`)하고 타임라인을 유지합니다.

## 불변식

모든 성공 연산은 다음을 만족해야 합니다.

1. **겹침 0**: 연속 클립 간 `gapFrames`가 모두 `>= 0`.
2. **빈틈 보존**: 연산 전후 `gapFrames` 배열이 동일(의도하지 않은 빈틈 변화 없음).
3. **총 길이 변화 일치**: `ripple`은 `delta`, `roll`/`slip`은 `0`, 차단 연산은 `0`.
4. **소스 범위 유효**: 모든 클립의 `sourceStart >= 0` 및 `sourceStart + duration <= sourceDuration`.
5. **최소 길이 충족**: 모든 클립의 `duration >= minDuration`.
6. **클립 수 보존**: 연산 전후 클립 개수 동일.

## 한국어 사유 코드

`applyOperation`/`applyOperations` 결과의 `reasonCode`는 한국어 코드, `reason`은 상세 한국어 사유입니다.

| `reasonCode` | 의미 |
| --- | --- |
| `적용` | 연산이 적용되어 타임라인이 변경됨 |
| `변경없음` | 델타 0으로 적용됐지만 타임라인 변화 없음 |
| `클립없음` | 대상 `clipId`를 찾을 수 없음 |
| `알수없는연산` | `type`이 `ripple`/`roll`/`slip`이 아님 |
| `델타오류` | `delta`가 안전한 정수가 아님 |
| `최소길이위반` | 연산 후 대상 또는 인접 클립 길이가 `minDuration` 미만 |
| `소스범위초과` | 연산 후 소스 범위가 `0..sourceDuration`을 벗어남 |
| `인접클립없음` | 롤 대상 바로 뒤에 맞닿은 인접 클립이 없음 |
| `겹침위반` | 연산 후 클립 겹침이 발생함 (방어적 차단) |
| `불변식위반` | 연산 후 기타 불변식 검사 실패 (방어적 차단) |

입력 타임라인 자체가 잘못된 경우 연산 결과 대신 `TimelineValidationError`를 던지며 `reasonCode`는 `타임라인오류`입니다. 세부 `code`는 `DUPLICATE_CLIP_ID`, `OVERLAP`, `SOURCE_RANGE`, `MIN_DURATION` 등입니다.

## API 예시

```js
import {
  applyOperation,
  applyOperations,
  renderMarkdownReport,
  summarizeTimeline,
} from './src/montaripple.mjs';

const clips = [
  { id: 'A', start: 0, duration: 30, sourceStart: 0, sourceDuration: 100 },
  { id: 'B', start: 40, duration: 20, sourceStart: 5, sourceDuration: 80 },
  { id: 'C', start: 70, duration: 25, sourceStart: 10, sourceDuration: 100 },
];

const result = applyOperation(
  clips,
  { type: 'ripple', clipId: 'A', delta: 10 },
  { minDuration: 10 },
);

console.log(result.status);       // 'applied'
console.log(result.reasonCode);   // '적용'
console.log(result.after.clips);  // 이동된 타임라인 요약
console.log(result.invariant.ok); // true

const run = applyOperations(clips, [
  { type: 'ripple', clipId: 'A', delta: 10 },
  { type: 'roll', clipId: 'A', delta: -5 },
  { type: 'slip', clipId: 'B', delta: 5 },
  { type: 'ripple', clipId: 'A', delta: -100 }, // 최소길이위반으로 차단
]);

console.log(run.summary);
console.log(renderMarkdownReport(run, { title: '단일 타임라인 검사' }));
```

### 주요 export

- `applyOperation(timeline, operation, options)` — 단일 연산 결과 반환
- `applyOperations(timeline, operations, options)` — 순차 실행 결과 `{ initial, results, final, summary }`
- `checkInvariants(before, after, operation, options)` — 불변식 검사 결과
- `validateTimeline(timeline, options)` — 입력 규칙 검증 및 정렬된 복사본 반환
- `summarizeTimeline(timeline, options)` — 타임라인 요약
- `renderMarkdownReport(runOrCases, options)` — 단일 실행 또는 케이스 배열을 마크다운으로 렌더링
- `REASON_CODES`, `OPERATION_TYPES`, `TimelineValidationError`

## 합성 샘플과 보고서

- `samples/cases.mjs`: 합성 케이스 **20건**, 총 연산 **25건** (적용 12 / 차단 13)
- 포함 범위: 리플 확장·축소·마지막 클립, 롤 양방향, 슬립 양방향, 소스 범위 초과, 최소 길이 위반, 인접 클립 없음, 클립 없음, 알 수 없는 연산, 잘못된 델타, 델타 0, 적용·차단 혼합 복합 시퀀스
- `REPORT.md`: 전체 요약 표 + 케이스별 연산 결과(적용/차단, 사유 코드·사유, 총 길이·빈틈·불변식, 전/후 타임라인 표)
- 보고서는 `node scripts/generate-report.mjs`로 언제든 동일하게 재생성됩니다.

## 테스트

```bash
node --test
```

- 테스트 수: **84개**
- 결과: **84 통과 / 0 실패** (상세 출력은 `TEST-OUTPUT.txt`, 완료 기록은 `DONE.md`)
- 외부 의존성·네트워크·실제 미디어 접근 없음

## 범위와 한계

- 단일 트랙, 1배속(소스 사용 길이 = 타임라인 길이)만 모델링합니다.
- 프레임 값은 정수이며 fps 변환·드롭프레임 처리는 포함하지 않습니다.
- 실제 파일 입출력, UI, 영상 렌더링, 계정/프로젝트 연동은 포함하지 않습니다.
- 이 저장소의 결과는 검수 전 **제안용 프로토타입**입니다.
