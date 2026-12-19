# 몬타컷 속도 램프·타임리맵 모듈 (통합 준비본)

쇼츠·뮤직비디오 편집기 **몬타컷**의 클립 속도 램프와 타임리맵을 계획·검사하는 의존성 없는 Node ESM 순수 모듈입니다. 합성 메타데이터(원본 시작/끝 초, 배속, 보간 방식)만 다루며 실제 미디어 파일에는 접근하지 않습니다.

## 파일 구성

```
monta-prep-speed/
├── package.json
├── README.md
├── INTEGRATION.md
├── samples/speed/
│   ├── 01-normal-ramp.json
│   ├── 02-overlap-range.json
│   └── 03-negative-speed.json
├── scripts/speed/
│   ├── index.mjs       # 공개 API 재수출 + inspectTimemap()
│   ├── timemap.mjs     # 검사·적분·매핑·프레임 정렬 계산
│   ├── markdown.mjs    # 마크다운 검사 요약 렌더러
│   └── inspect.mjs     # 샘플 JSON 검사 CLI
└── test/
    └── speed-timemap.test.mjs
```

## 실행

```bash
# 단위 테스트 (외부 의존성 없음)
node --test

# 샘플 검사 요약(마크다운)
node scripts/speed/inspect.mjs samples/speed/01-normal-ramp.json

# 샘플 검사 계획(JSON)
node scripts/speed/inspect.mjs samples/speed/02-overlap-range.json --json
```

## API

```js
import {
  buildTimemapPlan,
  createTimeMap,
  renderMarkdown,
  inspectTimemap,
  computeEditedDuration,
  DEFAULT_POLICY,
  SCHEMA_VERSION,
} from './scripts/speed/index.mjs';

const plan = buildTimemapPlan(input);
const { sourceToEdited, editedToSource } = createTimeMap(plan);
const markdown = renderMarkdown(plan);
const { plan: p, map, markdown: md } = inspectTimemap(input);
```

- `sourceToEdited(sourceTime)` → 편집 시각(초) 또는 매핑 불가 시 `null`
- `editedToSource(editedTime)` → 원본 시각(초) 또는 매핑 불가 시 `null`
- `plan`은 함수·`undefined`·`NaN`을 포함하지 않아 `JSON.stringify` 후에도 그대로 매핑 함수에 넣을 수 있습니다.

## 입력 스키마

```json
{
  "sourceDuration": 10,
  "fps": 30,
  "policy": {
    "minSpeed": 0.25,
    "maxSpeed": 4,
    "frameAlign": false,
    "maxRampSlope": 2,
    "frameToleranceFrames": 0.001
  },
  "segments": [
    {
      "id": "ramp-in",
      "sourceStart": 0,
      "sourceEnd": 2,
      "speed": 2,
      "endSpeed": 1,
      "interpolation": "linear"
    }
  ]
}
```

- `sourceDuration`: 0보다 큰 유한수(원본 전체 길이, 초)
- `fps`: 0보다 큰 유한수
- `segments`: 속도 구간 배열
  - `sourceStart`, `sourceEnd`: 원본 시각(초). `sourceEnd > sourceStart`여야 함
  - `speed`: 시작 배속(상수 구간이면 고정 배속). 양수여야 함
  - `endSpeed`: `interpolation: "linear"`일 때 필수인 도달 배속. 양수여야 함
  - `interpolation`: `"constant"`(기본값) 또는 `"linear"`
  - `id`: 선택. 없으면 `segment-<index>` 사용
- 정책 기본값(`DEFAULT_POLICY`): `minSpeed 0.1`, `maxSpeed 8`, `frameAlign false`, `maxRampSlope 4`, `frameToleranceFrames 1e-6`

최상위 구조가 잘못되면 `TypeError`/`RangeError`를 던집니다. 구간 내부 문제는 예외 대신 진단 항목으로 기록합니다.

## 계산식

`D = sourceEnd - sourceStart`, `v0 = speed`, `v1 = endSpeed`:

- 상수 구간: `L = D / v0`
- 선형 램프: `L = (D / (v1 - v0)) * ln(v1 / v0)` (`v1 == v0`이면 상수와 동일)
- 원본→편집 오프셋: `e(u) = (D / (v1 - v0)) * log1p((v1 - v0) * u / (D * v0))`
- 편집→원본 역함수: `u(e) = (D * v0 / (v1 - v0)) * expm1(e * (v1 - v0) / D)`
- `Math.log1p`/`Math.expm1` 사용, 배속 차이가 매우 작으면 상수 근사 폴백

## 판정 규칙

오류(`valid: false`): `INVALID_SEGMENT`, `INVALID_TIME`, `REVERSED_RANGE`, `EMPTY_RANGE`, `NEGATIVE_TIME`, `OUT_OF_DURATION`, `NEGATIVE_SPEED`, `ZERO_SPEED`, `INVALID_SPEED`, `INVALID_INTERPOLATION`, `MISSING_END_SPEED`, `NUMERIC_ERROR`, `OVERLAP`

경고(`valid` 유지 가능): `EMPTY_PLAN`, `UNSORTED_SEGMENTS`, `GAP`(leading/internal/trailing), `SPEED_OUT_OF_RANGE`, `EXCESSIVE_RAMP_SLOPE`, `SUBFRAME_SEGMENT`, `FRAME_ALIGNMENT`

상세 조건과 출력 구조는 원본 프로토타입 문서 및 `INTEGRATION.md`를 참고하세요. 판정 로직·임계값은 원본과 동일합니다.
