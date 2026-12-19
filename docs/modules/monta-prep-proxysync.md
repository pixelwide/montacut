# INTEGRATION — 몬타컷 프록시 오디오 채널·싱크 정합 모듈 통합 준비

원본 `~/cb-work/montacut-proxy-audio-sync-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-proxysync/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/proxy-sync/`)

- `scripts/proxy-sync/constants.mjs` — 상태(`통과`/`경고`/`오류`), 한국어 사유 코드, 기본 정책, 검사 키·이름
- `scripts/proxy-sync/timecode.mjs` — 타임코드 파싱·포맷·차이 계산
- `scripts/proxy-sync/validate.mjs` — 입력·정책 검증, 기본 정책 병합, 빈 입력 처리
- `scripts/proxy-sync/checks.mjs` — 길이·프레임레이트·샘플레이트·채널·타임코드·프레임 정렬·무음 패딩 검사 7종
- `scripts/proxy-sync/analyzer.mjs` — 단일/일괄 분석, 상태 집계, 마크다운 보고서 생성
- `scripts/proxy-sync/index.mjs` — 공개 API 재수출
- `scripts/proxy-sync/cli.mjs` — CLI (내장 샘플 실행, 선택적 입력 JSON 파일 분석, `--json`/`--help`)

### 검증·참고 자료 (이 폴더 기준)

- `test/helpers.mjs` — 테스트용 합성 메타 생성 헬퍼
- `test/timecode.test.mjs` — 타임코드 파싱·비교 테스트
- `test/validate.test.mjs` — 입력·정책 검증 테스트
- `test/checks.test.mjs` — 개별 검사 함수 테스트
- `test/analyzer.test.mjs` — 분석기·집계·마크다운 테스트
- `test/samples.test.mjs` — 합성 샘플 12건 및 일괄 분석 테스트
- `test/cli.test.mjs` — CLI 스모크·오류 테스트
- `samples/samples.mjs` — 합성 샘플 12건(기대 판정·사유 코드 포함)
- `package.json` — ESM 설정, `test`/`samples`/`samples:json`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 7개(`scripts/proxy-sync/*.mjs`) → 본체 `scripts/proxy-sync/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 샘플을 함께 넣을 경우 `samples/samples.mjs` → 본체 샘플 디렉터리(예: `samples/samples.mjs`)로 복사
  - `cli.mjs` 는 `../../samples/samples.mjs` 를 상대 import 하므로 `scripts/proxy-sync/` 와 `samples/` 의 상대 위치를 유지해야 합니다.
  - CLI 를 본체에서 쓰지 않고 라이브러리 API만 쓸 경우 `samples/samples.mjs` 없이도 `scripts/proxy-sync/*.mjs` 는 동작합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `scripts` 의 경로만 참고:
  - `"test": "node --test"`
  - `"samples": "node scripts/proxy-sync/cli.mjs"`
  - `"check": "node scripts/proxy-sync/cli.mjs --json"`
- 본체가 모듈을 직접 import 할 경우 본체도 `"type": "module"` 이어야 합니다.

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **97 tests / 97 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - `node --test` 보고 기준 테스트 함수 96개 + `test/helpers.mjs` 1개
  - 원본 77건(테스트 함수 76 + 헬퍼 1)에서 경계·오류 테스트 20건 보강
- CLI 스모크 확인:
  - `node scripts/proxy-sync/cli.mjs` → 합성 샘플 12건 마크다운 요약, 종료 코드 0
  - `node scripts/proxy-sync/cli.mjs --json` → 합성 샘플 12건 JSON, 종료 코드 0
  - `node scripts/proxy-sync/cli.mjs <입력.json> --json` → 케이스 1건(객체) 또는 일괄(배열) JSON, 종료 코드 0
  - `--help` → 사용법 출력, 종료 코드 0
  - 알 수 없는 옵션·없는 입력 파일·JSON 파싱 실패 → 종료 코드 2
- 합성 샘플 12건 일괄 결과: 전체 판정 `오류`, 케이스 통과 3 / 경고 1 / 오류 8, 항목 통과 63 / 경고 1 / 오류 8

## 엔진 연계점 (`montacut-media` `proxy.rs`)

이 모듈은 실제 미디어를 디코딩하지 않고 **메타데이터 JSON만** 검사합니다. 따라서 `proxy.rs` 연계는 프록시 생성·프로빙 단계에서 메타데이터를 모아 넘기는 방식이 가장 단순합니다.

1. **입력 수집 (`proxy.rs`)**
   - 원본·프록시 각각의 프로브 결과에서 아래 필드를 채워 케이스 객체를 만듭니다.
     - 필수: `durationMs`, `frameRate`, `audioSampleRate`, `channelCount`, `channelLayout`(문자열 배열, 길이는 `channelCount`와 동일·중복 불가), `startTimecode`(`HH:MM:SS:FF` 또는 `HH:MM:SS;FF`)
     - 선택: `sampleCount`(1 이상 정수, 없으면 `round(durationMs × audioSampleRate / 1000)`으로 추정)
     - 선택: `policy`(누락 키는 기본값 `maxOffsetMs=5`, `maxDurationDiffMs=20`, `maxSampleRoundingSamples=1`, `frameRateTolerance=0.001`, `silencePaddingThresholdMs=0.5`)
   - 케이스에는 `id`, `label`을 넣으면 결과에 그대로 반환됩니다.
2. **호출 방법**
   - 단건: 케이스 객체 1건을 JSON 파일로 저장하고
     `node scripts/proxy-sync/cli.mjs <case.json> --json` 실행 → `analyzeCase` 결과 JSON을 표준출력으로 수신.
   - 일괄: 케이스 객체 배열을 JSON 파일로 저장하고 같은 명령 실행 → `analyzeBatch` 결과 JSON(`overallStatus`, `summary`, `results`) 수신.
   - Node 프로세스 왕복을 줄이려면 여러 프록시를 배열로 한 번에 넘기는 일괄 호출을 권장합니다.
   - CLI 종료 코드는 분석이 완료되면 판정과 무관하게 `0`, 사용법/입력/파싱 오류면 `2`입니다. 판정은 JSON의 `status`(단건) 또는 `overallStatus`(일괄)로 판단하세요.
3. **결과 매핑 (`proxy.rs`)**
   - 단건 결과: `status`(`통과`/`경고`/`오류`), `counts`, `items[]`(`check`, `name`, `status`, `code`, `message`, `details`), `metrics`.
   - 엔진 정책에 따라 `status === '오류'`는 프록시 생성 실패/재시도, `'경고'`는 경고 로그·후처리로 매핑합니다.
   - 대표 활용 지점:
     - `무음_패딩_필요` → `details.paddingNeededMs`, `details.paddingNeededSamples`로 무음 패딩량 결정
     - `채널_다운믹스_정상`/`채널_다운믹스_누락`/`채널_순서_불일치` → 프록시 오디오 채널 레이아웃 검증
     - `프레임_경계_비정렬`/`타임코드_불일치` → 프록시 컷·시작점 정합 검증
     - `샘플레이트_반올림_오차`/`샘플_수_불일치` → 샘플레이트 변환·샘플 수 검증
   - 한국어 `status`/`code` 문자열은 공개 계약이므로 엔진 매핑 시 그대로 사용하거나 코드표를 두고 매핑하세요.

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체에서 직접 import 하려면 `"type": "module"` 이 필요합니다.
- 공개 API(`index.mjs` 의 `analyzeCase`, `analyzeBatch`, `renderMarkdownReport`, `summarize`, `validateInput`, `normalizePolicy`, `isPlainObject`, `parseTimecode`, `formatTimecode`, `timecodeDiffMs`, `timecodeDiffFrames`, `check*` 7종, `resolveSampleCount`, `round6`, 상수 `STATUS`/`CODES`/`DEFAULT_POLICY`/`POLICY_KEYS`/`REQUIRED_MEDIA_FIELDS`/`CHECK_KEYS`/`CHECK_NAMES`)는 원본과 동일하게 유지했습니다.
- CLI 종료 코드는 원본 `run-samples.js` 와 같이 분석 완료 시 항상 `0` 입니다(오류 판정 시 `1` 을 반환하는 다른 준비 모듈 CLI와 다름). 오류 판정 여부는 JSON `status`/`overallStatus` 로 확인하세요.
- `cli.mjs` 는 내장 샘플 경로로 `../../samples/samples.mjs` 를 사용합니다. 파일 배치를 바꾸면 import 경로를 조정하세요.
- 테스트는 `import.meta.url` 기준 상대 경로를 사용하므로 어느 디렉터리에서 실행해도 동작합니다. 단, `test/` 와 `samples/` 의 상대 위치는 유지해야 합니다.
- 합성 데이터만 사용하며 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다.
- 원본의 한계는 그대로 유지됩니다:
  - 실제 미디어 파일을 디코딩하지 않고 메타데이터만 검사(무음 구간 실제 존재, 파형 클리핑, 실제 다운믹스 행렬 정확성 미검증)
  - `channelLayout` 문자열 레이블 규약(`L`, `R`, `C`, `LFE`, `Ls`, `Rs`, `M` 등) 전제, 스테레오 다운믹스는 `L→R`, 모노는 `M`/`C`만 정상
  - 드롭 프레임 표기(`;`)는 허용하지만 29.97fps 드롭 프레임 보정 없이 명목 시간으로 근사
  - 24시간 랩어라운드, 음수 타임코드, 23.976/29.97fps 정밀 시계열 차이 미처리
  - 프레임 경계 정렬은 프록시 `durationMs`만 검사(실제 오디오 시작 샘플 오프셋은 별도 메타 없으면 미판단)
  - `sampleCount` 미제공 시 길이·샘플레이트 추정값 사용
  - 무음 패딩량은 길이 부족분 계산값이며 재인코딩 결과 보장 안 함
  - 결과는 검수 전 제안용

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/*.js` → `scripts/proxy-sync/*.mjs` (파일명 유지, 확장자만 변경)
   - `scripts/run-samples.js` → `scripts/proxy-sync/cli.mjs`
   - `samples/samples.js` → `samples/samples.mjs`
   - `test/*.js` → `test/*.mjs`, 모든 상대 import 를 `.mjs` 로 변경하고 `../src/index.js` → `../scripts/proxy-sync/index.mjs`
   - `package.json`: `main`/`exports` 를 `scripts/proxy-sync/index.mjs` 로, `engines.node >= 20`, `samples`/`samples:json`/`check` 스크립트 경로 갱신
2. **버그 수정**
   - `analyzeBatch`: 희소 배열에서 `map` 이 빈 슬롯을 건너뛴 뒤 `for...of` 가 `undefined` 를 만나 `TypeError` 를 내던 문제를 `Array.from` 으로 수정했습니다. 이제 빈 슬롯도 `입력_누락` 오류 케이스로 분석되어 `summary.totalCases` 와 결과 수가 일치합니다.
   - `analyzeCase` / `analyzeBatch`: `options` 에 `null` 등 객체가 아닌 값을 넘기면 `options.id`/`options.idPrefix` 접근에서 예외가 나던 문제를 비객체 옵션 기본값 처리로 수정했습니다.
   - `checkPadding`: 두 길이가 부동소수점 오차 수준(약 `1e-13ms`)으로 다를 때 `paddingNeededMs` 는 반올림해 `0` 인데 `paddingNeededSamples` 는 `1` 로 계산되던 불일치를 `EPSILON` 이내 차이를 `0` 으로 처리해 수정했습니다.
3. **CLI 확장(원본 동작 유지)**
   - 기본 실행은 원본 `run-samples.js` 와 동일하게 내장 합성 샘플 12건을 분석해 마크다운/JSON으로 출력합니다.
   - 선택적 입력 JSON 파일 경로(객체 1건 → `analyzeCase`, 배열 → `analyzeBatch`)와 `--help` 를 추가해 `proxy.rs` 등 엔진에서 임의 메타데이터를 넘길 수 있게 했습니다.
   - 사용법/입력/파싱 오류는 종료 코드 `2`, 분석 완료는 판정과 무관하게 `0` 입니다.
4. **테스트 보강 (20건 추가)**
   - 분석기: `options=null` 방어, 희소 배열 일괄 분석, 빈 배열 집계·마크다운, `idPrefix` 적용 범위
   - 검사: 무음 패딩 부동소수점 미세 차이 0 처리, 30fps 프레임 경계 5ms 경계값, 동일 샘플레이트 양쪽 편차 오류
   - 검증: 문자열 입력, `original`/`proxy` 배열, 정책 `null`/배열, `channelLayout` 공백 원소, 공백 포함 타임코드
   - 타임코드: 앞뒤 공백 무시, 29.97fps 드롭 표기 프레임 29 허용
   - CLI: 샘플 JSON/마크다운 출력, 입력 파일 단건 분석, 알 수 없는 옵션·없는 파일 종료 코드 2
