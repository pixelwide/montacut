# INTEGRATION — 몬타컷 오디오 믹스 계획 모듈 통합 준비

원본 `~/cb-work/cb-montaaudio/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-audiomix/`)에 본체 `scripts/audio/` 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/audio/`)

- `scripts/audio/mix-plan.mjs` — 오디오 믹스·라우드니스 정규화 검사 로직 전체 (의존성 없는 단일 ESM 모듈)
  - 상수/기본 규칙값, 입력 검증(한국어 `ValidationError`)·정규화, 구간 분할·피크/라우드니스 추정·규칙 판정, JSON·마크다운 리포트, CLI
  - 원본 `src/constants.js`, `src/validation.js`, `src/analyzer.js`, `src/report.js`, `src/cli.js`, `src/index.js` 를 하나의 모듈로 통합
  - 파일 직접 실행 시 CLI 로 동작: `node scripts/audio/mix-plan.mjs <input.json> [--format markdown|json]`

### 검증·참고 자료 (이 폴더 기준)

- `test/helpers.mjs` — 테스트 헬퍼 (원본 `test/helpers.js` 그대로, 확장자만 변경)
- `test/schema.test.mjs` — 스키마 검증 테스트 16건 (원본 유지)
- `test/rules.test.mjs` — 규칙 판정 테스트 27건 (원본 유지)
- `test/report.test.mjs` — 리포트·샘플·CLI 테스트 14건 (원본 유지, import/CLI 경로만 변경)
- `test/edge.test.mjs` — 경계·오류 보강 테스트 48건 (신규)
- `test/fixtures/invalid-input.json` — CLI 검증 오류 테스트용 픽스처 (원본 복사)
- `samples/normal-ducking.json`, `samples/peak-exceeded.json`, `samples/dialogue-buried.json` — 합성 샘플 3건 (원본 복사)
- `package.json` — ESM 설정, `test`/`samples`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **106 tests / 106 pass / 0 fail / 0 cancelled / 0 skipped** (Node v26.8.1, 외부 의존성 없음)
  - 원본 테스트 58건 그대로 통과 + 경계·오류 보강 48건 통과
- CLI 스모크 확인:
  - `node scripts/audio/mix-plan.mjs samples/normal-ducking.json` → 마크다운 리포트, 판정 `정상`, 종료 코드 0
  - `node scripts/audio/mix-plan.mjs samples/peak-exceeded.json --format json` → JSON 리포트, 판정 `차단`, 종료 코드 0
  - `node scripts/audio/mix-plan.mjs` (인자 없음) → 사용법 출력, 종료 코드 2
  - `node scripts/audio/mix-plan.mjs test/fixtures/invalid-input.json` → 한국어 검증 오류, 종료 코드 1
- 원본과 판정 동일성 확인:
  - 샘플 3건의 `analyzeMix` 결과 JSON 이 원본과 **문자열 단위로 완전히 동일**함을 확인했습니다.
  - 합성 랜덤 입력 500건(클립 1~5개, 3트랙, 페이드/덕킹/포맷 불일치/사용자 rules 조합)에 대해 원본과 준비본의 결과 JSON 비교 → **500건 모두 동일(차이 0)**.
  - 원본 58건 테스트를 import 경로만 바꿔 그대로 통과시켜 정상·경계·오류 판정과 임계값이 동일함을 확인했습니다.
  - 아래 버그 수정 2건은 JSON 으로 표현할 수 없는 비정상 입력 경로에만 영향을 주며, 정상·경계 입력의 판정은 바뀌지 않습니다.

## 통합 시 복사 위치

- 구현 모듈: `scripts/audio/mix-plan.mjs` → 본체 `scripts/audio/mix-plan.mjs`
- 샘플을 함께 넣을 경우: `samples/*.json` → 본체 `samples/audio-mix-plan/` 등 (경로는 자유, CLI 인자로 파일 경로를 받음)
- 테스트를 함께 넣을 경우: `test/*.test.mjs`, `test/helpers.mjs`, `test/fixtures/invalid-input.json` → 본체 테스트 디렉터리(예: `test/`)
  - 테스트의 import 경로 `../scripts/audio/mix-plan.mjs`, 샘플 경로 `../samples/...`, 픽스처 경로 `./fixtures/invalid-input.json` 은 `test/` 가 본체 루트 바로 아래일 때 맞습니다.
  - 본체 테스트 디렉터리 구조가 다르면 import/경로만 조정하세요.
- 본체 `package.json` 은 덮어쓰지 말고 아래 스크립트만 참고해 병합:
  - `"samples": "node scripts/audio/mix-plan.mjs samples/normal-ducking.json"`
  - `"check": "node scripts/audio/mix-plan.mjs samples/peak-exceeded.json --format json"`
  - 테스트는 기존과 같이 `node --test`
- `index.mjs` 는 이번 준비본에 포함하지 않았습니다. 같은 `scripts/audio/` 를 쓰는 피치 보존 준비본
  (`monta-prep-pitchpreserve/scripts/audio/index.mjs`)과 파일명이 겹치지 않게 하기 위함입니다.
  본체에서 통합 재수출이 필요하면 기존 `index.mjs` 에 아래를 추가하세요:
  ```js
  export {
    TRACKS, EPSILON, DEFAULT_RULES, SCHEMA_VERSION, STATUS_LABELS,
    ValidationError, validateInput, assertValidInput, normalizeInput,
    analyzeMix, toJSON, toMarkdown,
  } from './mix-plan.mjs';
  ```

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 파일명 `mix-plan.mjs` 는 오디오 믹스·라우드니스 전용입니다. 본체 `scripts/audio/` 에 동일 파일명이 이미 있다면 복사 전에 확인하세요
  (현재 오디오 준비본 파일명: `ducking-plan.mjs`, `pitch-plan.mjs`, `crossfade-check.mjs`, `index.mjs` — 겹치지 않음).
- 모듈 파일을 직접 실행하면 CLI 로 동작합니다. 본체에서 CLI를 별도 스크립트로 둘 경우 파일 하단 `cli` 블록을 분리해도 됩니다.
  - CLI는 `node:fs/promises` 의 `readFile` 과 `node:url` 의 `pathToFileURL` 만 사용합니다(네트워크 호출 없음).
- 공개 API 와 기본 규칙값은 원본과 동일하게 유지했습니다:
  - 진입점 `analyzeMix(input)`, `toMarkdown(result)`, `toJSON(result)`, `validateInput(input)`, `assertValidInput(input)`, `normalizeInput(input)`, `ValidationError`
  - 상수 `TRACKS`, `DEFAULT_RULES`, `SCHEMA_VERSION`, `STATUS_LABELS` (+ 원본 `constants.js` 에 있던 `EPSILON` 도 named export 로 공개)
  - 기본 규칙값: `lufsToleranceLu 1.0`, `silenceThresholdSec 2.0`, `gainJumpThresholdDb 6.0`
  - 규칙 코드 10종과 심각도(block/warn), 판정(정상/주의/차단), finding 구조(`severity`, `code`, `message`, `ids`, `start`/`end`/`details`)는 원본과 동일
  - 출력 JSON 구조(`schemaVersion`, `project`, `status`, `verdict`, `summary`, `findings`, `segments`, `duckingApplied`)와 마크다운 섹션 구성도 원본과 동일
- 입력 검증 범위·문구와 정규화 기본값(클립 `fadeIn`/`fadeOut` 0, `sampleRate`/`channels` 프로젝트 상속, `ducking` `dialogueClipId` null, `attackSec`/`releaseSec` 0)은 원본과 동일합니다.
- 합성 메타데이터(JSON)만 다루며 실제 오디오 디코딩·믹스·렌더링이나 외부 네트워크 호출은 하지 않습니다.
- 원본의 추정 방식과 한계는 그대로 유지됩니다:
  - 추정 LUFS는 K-weighting 미적용 RMS 기반 근사입니다.
  - 덕킹은 겹침 구간에 `amountDb`를 전 구간 적용하는 보수적 근사이며, `attackSec`/`releaseSec`은 기록만 하고 계산에는 램프로 반영하지 않습니다. 여러 규칙이 겹치면 가장 강한(가장 음수인) 감쇠를 적용합니다.
  - 피크/라우드니스 합산은 구간 경계(클립 시작·종료, 페이드 시작·종료)로 나눈 구간별 근사입니다.
  - 전체 길이(`durationSec`)와 통합 라우드니스는 첫 클립 시작 ~ 마지막 클립 종료 기준입니다(선행 무음은 포함하지 않음).
  - `SILENCE_GAP` 은 클립 커버리지 **사이**의 무음만 봅니다(선행/후행 무음 없음).
  - `GAIN_JUMP` 는 같은 트랙에서 시작 시간 순 인접 클립 쌍의 기본 `gainDb` 차이만 비교합니다.
  - 반올림은 원본과 같은 `Math.round((value + Number.EPSILON) * 10**digits) / 10**digits` 방식을 씁니다(음수 반값에서 0 방향으로 미세하게 치우칠 수 있음).

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/constants.js`, `src/validation.js`, `src/analyzer.js`, `src/report.js`, `src/cli.js`, `src/index.js` → `scripts/audio/mix-plan.mjs` 단일 모듈로 통합
   - `test/helpers.js` → `test/helpers.mjs`, `test/*.test.js` → `test/*.test.mjs`
   - 테스트 import 경로 `../src/index.js` → `../scripts/audio/mix-plan.mjs`, CLI 경로 `../src/cli.js` → `../scripts/audio/mix-plan.mjs`
   - `package.json` 신규 작성 (`montacut-audio-mix-plan`, `type: module`, `engines.node >= 20`, `test`/`samples`/`check`)
   - 샘플 3건과 픽스처 1건은 원본과 내용 동일하게 복사
2. **CLI 사용법 문구**
   - `사용법: node src/cli.js <input.json> ...` → `사용법: node scripts/audio/mix-plan.mjs <input.json> [--format markdown|json]`
   - 종료 코드 규칙(정상 0, 검증/파싱/파일 오류 1, 인자/포맷 오류 2)과 오류 메시지는 원본과 동일
3. **버그 수정 1 — `rules` 에 명시적 `undefined` 가 들어오면 기본값이 덮어써지던 문제**
   - 원본 `normalizeInput` 은 `{ ...DEFAULT_RULES, ...(input.rules ?? {}) }` 로 병합해, `rules: { lufsToleranceLu: undefined }` 같은 입력(JS API 호출 시)에서 기본값이 `undefined` 로 덮였습니다.
   - 그 결과 `LOUDNESS_DEVIATION` / `SILENCE_GAP` / `GAIN_JUMP` 비교가 `NaN` 이 되어 해당 판정이 조용히 비활성화되었습니다.
   - 수정: 각 규칙 키를 `input.rules?.key ?? DEFAULT_RULES.key` 로 채워 기본값을 보존합니다.
   - 영향 범위: JSON 입력은 `undefined` 를 표현할 수 없으므로 CLI/JSON 경로의 판정은 변하지 않습니다. `0` 명시는 기존과 같이 0으로 유지됩니다.
   - 보강 테스트: `test/edge.test.mjs` 의 "rules 값이 명시적 undefined여도 기본값으로 채워 판정이 비활성화되지 않는다", "rules에 0을 명시하면 기본값이 아니라 0이 적용된다"
4. **버그 수정 2 — 클립 `start + duration` 이 유한 범위를 넘는 입력 검증 누락**
   - 원본은 `start` 와 `duration` 각각만 유한성 검사해서, `start: 1e308, duration: 1e308` 같은 입력에서 클립 종료가 `Infinity` 가 되고 타임라인 길이/구간 계산이 무의미해졌습니다(결과 `durationSec: null`, 구간 피크 null, 원인과 무관한 `LOUDNESS_DEVIATION` 차단).
   - 수정: `clips[i].duration` 검증에 "시작 시간과 길이의 합은 유한한 숫자여야 합니다." 오류를 추가했습니다.
   - 영향 범위: 합이 유한한 모든 정상 입력의 판정은 변하지 않습니다.
   - 보강 테스트: `test/edge.test.mjs` 의 "클립 start + duration 합이 유한 범위를 넘으면 검증 오류를 반환한다", "유한한 큰 값이지만 합이 유한하면 통과한다"
5. **named export 추가**
   - 원본 `src/index.js` 가 재수출하지 않던 `EPSILON` 을 `mix-plan.mjs` 에서 named export 합니다(원본 `constants.js` 값 그대로).
6. **보강 테스트 48건 (`test/edge.test.mjs`)**
   - 공개 상수/입력 불변성(깊은 동결 입력), 스키마 경계·오류(배열/원시값 입력, project, clips 원소, 클립 필드 범위, rules 타입/값/미지의 키, ducking 타입/원소/시간/감쇠 경계, `dialogueClipId: null` 정규화, 참조 오류, `normalizeInput` 기본값, `ValidationError` 요약)
   - 규칙 경계(피크 상한 정확히 일치/초과, 페이드 정점 피크, 라우드니스 허용 LU 정확히 일치, 페이드 길이 정확히 일치, 페이드 역전 단일 finding, 무음 기준 정확히 일치/초과, 포함 클립의 무음 판정, 선행 무음, 게인 차이 정확히 일치/초과, 시간순 인접 비교, 비겹침 대사·대사 없음·음악 2개 중 미덕킹만 경고, 비겹침 덕킹 규칙, finding 정렬, 사용자 임계값 반영)
   - 리포트·CLI 경계(JSON 개행/스키마 버전, 마크다운 셀 이스케이프, 프로젝트 없음 문구, `--format=json`, 깨진 JSON, 없는 파일, 알 수 없는 포맷, `assertValidInput` 반환값, 추정 라우드니스 null 비정상 케이스 무크래시)
