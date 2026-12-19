# INTEGRATION — 몬타컷 오디오 덕킹·사이드체인 모듈 통합 준비

원본 `~/cb-work/cb-montaducking/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-ducking/`)에 본체 `scripts/audio/` 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/audio/`)

- `scripts/audio/ducking-plan.mjs` — 덕킹·사이드체인 게인 자동화 계획 검사 로직 전체
  - 상수/기본 정책, 입력 정규화·병합, 램프·키프레임·판정, 리포트 JSON·마크다운, 합성 샘플 9건, CLI
  - 원본 `src/constants.js`, `src/input.js`, `src/plan.js`, `src/report.js`, `src/index.js`,
    `src/samples.js`, `scripts/run-sample.js` 를 하나의 ESM 모듈로 통합

### 검증·참고 자료 (이 폴더 기준)

- `test/ducking-plan.test.mjs` — 원본 테스트 50건 유지 + 경계·오류 보강 35건
- `package.json` — ESM 설정, `test`/`samples`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **85 tests / 85 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 50건 + 보강 35건
- CLI 스모크 확인:
  - `node scripts/audio/ducking-plan.mjs normal` → 마크다운 출력, 종료 코드 0
  - `node scripts/audio/ducking-plan.mjs all` → 샘플 9건 마크다운 출력, 종료 코드 0
  - `node scripts/audio/ducking-plan.mjs all --json` → 샘플 9건 JSON 출력, 종료 코드 0
  - `node scripts/audio/ducking-plan.mjs nope` → 안내 후 종료 코드 1
- 원본과 판정 동일성 확인:
  - 합성 샘플 9건에 대해 원본 `validateDuckingPlan` 결과 JSON과 준비본 결과 JSON을 비교 → **9건 모두 동일(차이 0)**.
  - 원본 50건 테스트를 import 경로만 바꿔 그대로 통과시켜 정상·경계·오류 판정과 임계값이 동일함을 확인했습니다.
  - 버그 수정은 아래 "원본과 달라진 점"에 적은 비정상 입력 경로에만 영향을 주며, 정상·경계 입력 판정은 바뀌지 않습니다.

## 통합 시 복사 위치

- 구현 모듈: `scripts/audio/ducking-plan.mjs` → 본체 `scripts/audio/ducking-plan.mjs`
- 테스트를 함께 넣을 경우: `test/ducking-plan.test.mjs` → 본체 테스트 디렉터리(예: `test/`)
  - 테스트의 import 경로 `../scripts/audio/ducking-plan.mjs` 는 `test/` 가 본체 루트 바로 아래일 때 맞습니다.
  - 본체 테스트 디렉터리 구조가 다르면 import 경로만 조정하세요.
- 본체 `package.json` 은 덮어쓰지 말고 아래 스크립트만 참고해 병합:
  - `"samples": "node scripts/audio/ducking-plan.mjs all"`
  - `"check": "node scripts/audio/ducking-plan.mjs all --json"`
  - 테스트는 기존과 같이 `node --test`
- `index.mjs` 는 이번 준비본에 포함하지 않았습니다. 같은 `scripts/audio/` 를 쓰는 피치 보존 준비본
  (`monta-prep-pitchpreserve/scripts/audio/index.mjs`)과 파일명이 겹치지 않게 하기 위함입니다.
  본체에서 통합 재수출이 필요하면 기존 `index.mjs` 에 아래를 추가하세요:
  ```js
  export {
    CODES, SEVERITY, STATUS, DEFAULT_POLICY, DEFAULT_TOLERANCE,
    SAMPLES, getSample, runSamples,
    validateDuckingPlan, reportToMarkdown, toMarkdown,
    normalizeInput, normalizePolicy, mergeSpeechRegions,
    computeRegionRamps, buildKeyframes, musicOverlapStats,
    evaluateRegions, evaluatePolicy, buildReport,
  } from './ducking-plan.mjs';
  ```

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 파일명 `ducking-plan.mjs` 는 덕킹·사이드체인 전용입니다. 본체 `scripts/audio/` 에 동일 파일명이 이미 있다면 복사 전에 확인하세요.
- 공개 API 와 기본 정책값은 원본과 동일하게 유지했습니다:
  - 진입점 `validateDuckingPlan(input)`, `reportToMarkdown(report)`(= `toMarkdown`)
  - 사유 코드 `CODES`(한국어), `SEVERITY`, `STATUS`, `DEFAULT_POLICY`, `DEFAULT_TOLERANCE`
  - 기본 정책: `duckingTargetDb -8`, `attackSec 0.4`, `releaseSec 0.8`, `minHoldSec 1.0`,
    `mergeGapSec 0.5`, `maxDuckDb 12`, `minSpeechMusicMarginDb 6`
  - 입력/출력 계약과 판정 규칙(오류 > 경고 > 통과, 통과 항목은 오류·경고가 없을 때만 추가)은 원본과 동일
  - 원본 모듈의 보조 함수(`normalizeInput`, `normalizePolicy`, `mergeSpeechRegions`, `round3`,
    `overlaps`, `computeRegionRamps`, `buildKeyframes`, `musicOverlapStats`, `evaluateRegions`,
    `evaluatePolicy`, `buildReport`)와 샘플(`SAMPLES`, `getSample`)도 named export 로 모두 공개
  - 추가로 `runSamples()` 를 export 합니다(원본 CLI 내부 로직을 함수화).
- 모듈 파일을 직접 실행하면 원본 `scripts/run-sample.js` 와 같은 CLI 로 동작합니다.
  본체에서 CLI를 별도 스크립트로 둘 경우 파일 하단 CLI 블록을 분리해도 됩니다.
- 합성 수치만 다루며 실제 오디오 파형 분석·렌더링이나 외부 네트워크 호출은 하지 않습니다.
- 원본의 한계와 특성은 그대로 유지됩니다:
  - 구간 `durationSec` 은 소수점 3자리로 반올림된 값이 판정(최소 유지·램프 도달 등)에도 쓰입니다.
  - 겹치는 대사 구간의 평균 레벨은 원본 구간 길이 합 기준 가중 평균입니다(겹침 구간 중복 포함).
  - 병합 구간이 여러 음악 구간에 걸치면 겹침 길이 가중 평균 기준 레벨을 씁니다.
  - 음악 구간이 대사 구간 경계에 맞닿기만 하면 겹침 없음으로 봅니다.
  - 역전과 범위 벗어남이 동시에 해당하면 `구간_역전` 을 먼저 냅니다.
  - `timeline.durationSec` 이 무효이면 `입력_오류` 와 함께 각 구간이 0초 타임라인 기준 `구간_범위_벗어남` 으로도 잡힐 수 있습니다(원본 동작 유지).
  - 키프레임은 음악 구간 경계에서 잘라내지 않고 대사 구간 기준으로 생성합니다.
  - 결과는 제안이며 최종 반영은 검수 후 결정됩니다.

## 원본과 달라진 점

1. **구조·경로·확장자 정리**
   - 원본 6개 `src/*.js` + `scripts/run-sample.js` → `scripts/audio/ducking-plan.mjs` 1개 모듈로 통합
   - 테스트 `test/*.test.js` 4개 → `test/ducking-plan.test.mjs` 1개로 통합(원본 50건 유지)
   - `package.json` 신규 작성 (`montacut-audio-ducking-plan`, `type: module`, `engines.node >= 20`,
     `test`/`samples`/`check`)
   - CLI 실행 경로 변경: `node scripts/run-sample.js <샘플명|all> [--json]`
     → `node scripts/audio/ducking-plan.mjs <샘플명|all> [--json]` (동작·출력 형식 동일)
   - CLI 블록은 모듈 직접 실행 시에만 동작하도록 `import.meta.url` 로 가드
   - `runSamples()` 함수 추가(CLI와 테스트에서 재사용)

2. **버그 수정 (비정상 입력 경로만 영향)**
   - **정책이 객체가 아닌 경우(배열·문자열·숫자·불리언)**: 원본은 조용히 기본값으로 대체하고 오류를 내지 않았습니다.
     이제 `입력_오류`(`ref.field = "policy"`)를 내고 기본값을 사용합니다. `undefined`/`null` 정책은 원본처럼
     오류 없이 기본값으로 채웁니다.
   - **정책 수치가 비유한값(NaN/Infinity/문자열 등)인 경우**: 원본은 오류는 냈지만 램프 계산에 NaN 이 전파되어
     키프레임 `timeSec`/`gainDb` 이 NaN 이 되고 JSON 에서 `null` 로 나왔습니다.
     이제 `computeRegionRamps` 가 비유한 어택·릴리스·목표 감쇠·구간 길이를 0으로 방어해 키프레임이 항상 유한합니다.
     (정책 오류 판정과 기본 정책값 자체는 변경 없음)
   - **`speech` 가 배열이 아닌 경우**: 원본은 `입력_오류` 와 함께 `빈_입력` 경고를 중복으로 냈습니다.
     이제 배열이 아닌 `speech` 는 `입력_오류` 로만 처리하고, `speech` 누락 또는 빈 배열일 때만 `빈_입력` 경고를 냅니다.
   - **`round3` 의 -0 정규화**: 초소 구간 등에서 `-0` 이 남아 JSON 직렬화 후 `0` 과 달라지던 문제를 고쳐
     `-0` 을 `0` 으로 반환합니다. (정상 수치 반올림 결과는 동일)
   - 위 수정으로 인한 판정 코드·임계값 변경은 없으며, 정상·경계 입력의 결과 JSON 은 원본과 동일합니다.

3. **테스트 보강 (35건 추가, 총 85건)**
   - 비객체·null·배열 입력, 정책 비객체/부분 지정/null, 정책 7개 수치 필드별 비유한값·문자열, 음수 시간 정책·maxDuckDb 0
   - 잘못된 정책 수치에서도 키프레임 유한성·JSON 직렬화 일치
   - 타임라인 길이 무효값, speech/music 비배열, speech 누락, 비객체·레벨/시각 무효 구간, 유효/무효 구간 혼합
   - 역전+범위 벗어남 우선순위, 허용 오차 경계(±5e-10 통과 / -1e-8 오류), 타임라인 0/끝 정확 일치
   - 병합 간격 0 맞닿음, 겹침/간격 플래그 구분, 3구간 체인 병합, 부분 겹침 음악 가중 평균, 경계 맞닿음 비겹침
   - 어택+릴리스 정확히 구간 길이와 같을 때, 어택/릴리스 0초 각각, 0.999초 최소 유지 경계, 0.0004초 초소 구간
   - `round3` -0 정규화, `reportToMarkdown` 별칭, `runSamples` 9건, 보조 함수 export, 마크다운 파이프 이스케이프
   - CLI 마크다운/JSON/`all`/알 수 없는 샘플/인자 없음 종료 코드 및 출력
