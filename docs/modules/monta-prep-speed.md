# INTEGRATION — 몬타컷 속도 램프·타임리맵 모듈 통합 준비

원본 `~/cb-work/cb-montaspeed/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-speed/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/speed/`)

- `scripts/speed/timemap.mjs` — 속도 구간 검사, 편집 길이 적분(상수/선형 로그 적분), 원본↔편집 타임맵, 프레임 경계 정렬 오차 계산 (순수 함수, 외부 의존성 0)
- `scripts/speed/markdown.mjs` — 타임리맵 계획 마크다운 검사 요약 렌더러
- `scripts/speed/index.mjs` — 공개 API 재수출 (`buildTimemapPlan`, `createTimeMap`, `renderMarkdown`, `inspectTimemap`, `computeEditedDuration`, `DEFAULT_POLICY`, `SCHEMA_VERSION`)
- `scripts/speed/inspect.mjs` — 샘플 JSON을 마크다운/JSON으로 출력하는 CLI

### 검증·참고 자료 (이 폴더 기준)

- `test/speed-timemap.test.mjs` — `node:test` 테스트 73개
- `samples/speed/01-normal-ramp.json`, `02-overlap-range.json`, `03-negative-speed.json` — 합성 샘플 3건
- `README.md` — 사용법·입력 스키마·계산식·판정 규칙 요약 (경로 갱신)
- `package.json` — ESM 설정, `exports`, `test` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 4개(`scripts/speed/*.mjs`) → 본체 `scripts/speed/` 로 복사
- 테스트를 함께 넣을 경우 `test/speed-timemap.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트의 import 경로가 `../scripts/speed/index.mjs`, 샘플 경로가 `../samples/speed/` 이므로
    본체에서도 `test/` 와 `scripts/speed/`, `samples/speed/` 의 상대 위치를 유지해야 합니다.
- 샘플을 함께 넣을 경우 `samples/speed/*.json` → 본체 `samples/speed/` 로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인
- CLI 경로는 `node scripts/speed/inspect.mjs <샘플 JSON> [--json]`
- 테스트는 기존과 같이 `node --test` 로 실행

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **73 tests / 73 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 테스트 61건 유지 + 경계·오류 테스트 12건 보강
- CLI 스모크 확인:
  - `node scripts/speed/inspect.mjs samples/speed/01-normal-ramp.json` → 마크다운 요약 정상 출력 (`통과`, 오류 0·경고 0)
  - `node scripts/speed/inspect.mjs samples/speed/03-negative-speed.json --json` → JSON 파싱 가능, `valid: false`, 오류 1·경고 0, 총 편집 길이 4

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API와 반환 구조, 진단 코드, 판정 임계값(`EPS=1e-9`, `SPEED_EPS=1e-12`, 기본 정책, 프레임 허용 오차 비교 `+1e-12`)은 원본과 동일하게 유지했습니다.
- 파일 시스템·외부 네트워크를 사용하지 않는 순수 모듈이며 합성 입력만 사용합니다.
- `plan`은 JSON 직렬화 가능하도록 비유한 수를 문자열(`"NaN"`, `"Infinity"` 등) 또는 `null`로 정규화합니다.
- 원본의 의미론을 그대로 유지합니다:
  - 구간은 `sourceStart` 기준으로 정렬해 검사하며 `index`는 원본 입력 인덱스입니다.
  - 편집 타임라인은 계산 가능한 구간만 원본 순서대로 이어 붙입니다. 겹침·원본 길이 초과·음수 시각 오류가 있어도 수식 계산이 가능하면 포함됩니다.
  - 겹침/빈틈 검사는 배속 유효성과 무관하게 유효한 원본 범위를 가진 구간 기준입니다.
  - `sourceToEdited`는 빈틈·범위 밖·비유한 입력에 `null`, 겹침 시 원본 순서상 먼저 오는 구간 우선입니다.
  - `frameAlign`은 경고만 하며 프레임 스냅/재샘플링은 하지 않습니다.
- 원본의 한계도 유지됩니다: 실제 미디어·코덱·오디오 싱크 미검사, 선형 램프는 구간별 `speed → endSpeed`만 지원(베지어/커브 없음), 역재생(음수 배속) 거부, 빈틈 자동 1x 채움 없음.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/*.mjs` → `scripts/speed/*.mjs` (파일명 유지)
   - `scripts/inspect.mjs` → `scripts/speed/inspect.mjs` (import 를 `./index.mjs` 로 변경, 사용법 문구 갱신)
   - `test/timemap.test.mjs` → `test/speed-timemap.test.mjs` (import 를 `../scripts/speed/index.mjs`, 샘플 경로를 `../samples/speed/` 로 변경)
   - `samples/*.json` → `samples/speed/*.json` (내용 동일)
   - `package.json` 에 `exports`, `engines.node >= 20`, `description` 추가 (`test: node --test` 유지)
   - `README.md` 를 통합본 경로에 맞게 갱신·요약
2. **버그 수정**
   - `buildTimemapPlan`: 희소 배열 `segments` 에서 `map` 이 빈 슬롯을 건너뛰어 `for...of` 에서 `undefined.diagnostics` 를 읽다 `TypeError` 가 나던 문제를 `Array.from` 으로 수정했습니다. 이제 빈 슬롯은 `INVALID_SEGMENT`(`receivedType: "undefined"`)로 기록되고 구간 수·인덱스가 보존됩니다.
   - `normalizeSegment` / `jsonSafeValue`: `interpolation` 이 프로토타입 없는 객체이거나 `toString` 이 예외를 던지는 객체일 때 `String()` 이 예외를 던지던 문제를 `safeString` 헬퍼로 수정했습니다. 이제 `INVALID_INTERPOLATION` 진단으로 처리되고 `details.value` 도 JSON 직렬화 가능한 값으로 남습니다(순환 참조 `speed` 객체 포함).
3. **테스트 보강 (12건 추가)**
   - 희소 `segments` 빈 슬롯의 `INVALID_SEGMENT` 처리와 구간 수·인덱스 보존
   - 프로토타입 없는 `interpolation` 객체, 순환 참조 `speed` 객체의 예외 없음·JSON 안전성
   - 정책 필드 타입·범위 오류(`frameAlign`, `maxRampSlope`, `frameToleranceFrames`, 배열 정책)
   - 비유한 `speed`/`endSpeed`(`Infinity`, `-Infinity`)의 `INVALID_SPEED` 및 `details` 문자열화
   - 원본 길이 초과 EPS 경계(허용/초과), EPS 이내 인접 구간의 겹침·빈틈 미판정
   - 프레임 허용 오차와 정확히 같은 정렬 오차의 무경고 경계
   - `createTimeMap` 잘못된 plan 예외, `computeEditedDuration` 길이 0 이하 반환
   - `id` 누락/공백 대체 ID와 `interpolation` 기본값, 마크다운 ID 파이프·줄바꿈 이스케이프
