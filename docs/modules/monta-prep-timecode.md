# INTEGRATION — 몬타컷 타임코드·드롭프레임 모듈 통합 준비

원본 `~/cb-work/cb-montatimecode/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-timecode/`)에 본체 `scripts/edl/timecode.mjs` 확장용 통합 준비본을 만들었습니다.
본체 main 은 직접 수정·커밋하지 않았습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/edl/`)

- `scripts/edl/timecode.mjs` — 본체 기존 `scripts/edl/timecode.mjs` 를 확장한 드롭프레임 타임코드 모듈.
  - 기존 EDL API 유지: `parseTimecode(text, { fps, dropFrame })`, `formatTimecode(frame, { fps, dropFrame })`,
    `framesPerDay(fps, boolean)`, `dropFramesPerMinute(nominalFps)`, `resolveTimecodeRate`,
    `isValidTimecode`, `TC_*` 오류 코드, `timecodeToFrames`/`framesToTimecode` 별칭 동일성
  - 원본 프로토타입 API 추가: `validateTimecode`, `parseTimecode(input, fps, { dropFrame })`,
    `framesToTimecode(frame, fps, { dropFrame })`, `framesPerDay(fps, { dropFrame })`,
    `dropFramesPerMinute(fpsLabelOrDescriptor)`, `frameToSeconds`, `secondsToFrame`,
    `framesToDurationMs`, `timecodeToSeconds`
- `scripts/edl/fps.mjs` — 지원 fps 카탈로그(7종)와 유리수 정규화, `FpsError`, `describeFps`
- `scripts/edl/mapping.mjs` — 소스→타임라인 프레임 매핑(`nearest`/`floor`/`ceil`), 중복·누락·드리프트·최대 정렬 오차
- `scripts/edl/audio.mjs` — 오디오 샘플 경계 정합 계산
- `scripts/edl/policy.mjs` — 정책 기본값과 검증
- `scripts/edl/analyzer.mjs` — 타임라인 전체 분석, 클립별 검사·판정·권장 계획 생성
- `scripts/edl/report.mjs` — JSON 결과를 마크다운 검사 요약으로 렌더링
- `scripts/edl/cli.mjs` — JSON 입력 CLI (`--format markdown|json`, `--out`, `--help`)
- `scripts/edl/timecode-index.mjs` — 새 공개 API 재수출 진입점(기존 `scripts/edl/index.mjs` 와 충돌하지 않도록 별도 파일)

### 검증·참고 자료 (이 폴더 기준)

- `test/fps.test.mjs` — 원본 11건 유지
- `test/timecode.test.mjs` — 원본 21건 유지
- `test/mapping.test.mjs` — 원본 11건 유지
- `test/audio-policy.test.mjs` — 원본 10건 유지
- `test/analyzer-report.test.mjs` — 원본 15건 유지
- `test/samples.test.mjs` — 원본 8건 유지
- `test/edl-compat.test.mjs` — 기존 본체 EDL `timecode.mjs` API 호환 테스트 4건 추가
- `test/edge-cases.test.mjs` — 경계·오류·버그 수정 회귀 테스트 12건 추가
- `test/cli.test.mjs` — CLI 스모크·오류 테스트 3건 추가
- `samples/*.json` — 원본 합성 샘플 5건 (수정 없음)
- `examples/*` — 원본 샘플별 plan/summary 생성 결과 (수정 없음, 샘플 테스트에서 동일성 검증)
- `package.json` — ESM 설정, `test: node --test`, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **95 tests / 95 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - 원본 76건 유지 + 호환/경계/버그수정/CLI 보강 19건
- 샘플 5건 분석 결과가 원본 `examples/` 의 JSON·마크다운과 모두 일치합니다.
- 기존 본체 EDL 호환 확인: 본체 `scripts/edl/edl.mjs` 와 `edl.test.mjs`(38건)를 임시 디렉터리에서
  이 준비본의 `timecode.mjs`/`fps.mjs` 와 함께 실행해 **38 tests / 38 pass / 0 fail** 을 확인했습니다.
- CLI 스모크 확인:
  - `node scripts/edl/cli.mjs samples/01-same-fps-25.json` → 마크다운 요약, 종료 코드 0
  - `node scripts/edl/cli.mjs samples/01-same-fps-25.json --json` → JSON 계획, 종료 코드 0
  - `node scripts/edl/cli.mjs samples/02-23976-to-2997df.json --format json` → `overallStatus=warning`, 중복 60
  - `--help` → 사용법, 종료 코드 0
  - 입력 누락·옵션 값 누락·알 수 없는 인자 → 오류 메시지, 종료 코드 1

## 통합 시 복사 위치

- `scripts/edl/timecode.mjs` → 본체 `scripts/edl/timecode.mjs` 를 **교체**
  - 기존 `scripts/edl/edl.mjs` 와 `scripts/edl/index.mjs` 는 수정 없이 그대로 동작합니다.
- 나머지 구현 모듈 8개(`fps.mjs`, `mapping.mjs`, `audio.mjs`, `policy.mjs`, `analyzer.mjs`, `report.mjs`,
  `cli.mjs`, `timecode-index.mjs`) → 본체 `scripts/edl/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트 import 가 `../scripts/edl/timecode-index.mjs` 상대 경로이므로 테스트와 `scripts/edl/` 의
    상대 위치를 유지해야 합니다.
  - `test/samples.test.mjs` 와 `test/cli.test.mjs` 는 루트의 `samples/`, `examples/` 를 사용하므로
    함께 넣으려면 `samples/*.json` 과 `examples/*` 도 본체 루트의 같은 위치에 복사하세요.
- 본체 `scripts/edl/index.mjs` 에 새 API를 노출하려면 기존 EDL export 는 그대로 두고 아래처럼 추가합니다:
  ```js
  export * from './timecode-index.mjs';
  ```
  또는 새 API가 필요한 코드에서 `scripts/edl/timecode-index.mjs` 를 직접 import 합니다.
  (기존 `index.mjs` 가 이미 `timecode.mjs` 의 이름을 재수출하므로, 중복 이름이 문제되면
  기존 timecode 재수출 블록을 `timecode-index.mjs` 기준으로 바꾸거나 새 이름만 명시 재수출하세요.)
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인. 테스트는 기존과 같이 `node --test`
  (본체 예: `npm run test:scripts`).

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- **`timecode.mjs` 는 두 API를 오버로드로 함께 제공합니다.** 호출 시그니처에 따라 동작이 갈립니다.
  - 기존 EDL 스타일: `parseTimecode(text, { fps, dropFrame })`, `formatTimecode(frame, { fps, dropFrame })`,
    `framesPerDay(fps, boolean)`, `dropFramesPerMinute(nominalNumber)` → `TC_*` 오류 코드,
    드롭프레임 입력에서 `:` 구분자도 허용
  - 프로토타입 분석 스타일: `parseTimecode(text, fps, { dropFrame })`,
    `framesToTimecode(frame, fps, { dropFrame })`, `framesPerDay(fps, { dropFrame })`,
    `dropFramesPerMinute('29.97')` → `DROPPED_FRAME_NUMBER` 등 프로토타입 오류 코드,
    드롭프레임은 `;` 구분자만 허용
  - `TimecodeError` 생성자는 `(message, code)` 와 `(code, message, details)` 둘 다 지원합니다.
  - `timecodeToFrames === parseTimecode`, `framesToTimecode === formatTimecode` 별칭 동일성은 유지됩니다.
- `fps.mjs` 카탈로그는 분석기용 7종(`23.976/24/25/29.97/30/59.94/60`)만 지원합니다.
  기존 EDL 타임코드 변환은 `resolveTimecodeRate` 로 1..99 명목 fps(예: 50fps)를 계속 지원합니다.
- 판정 로직·임계값·정책 기본값은 원본과 동일하게 유지했습니다:
  `toleranceFrames=1`, `allowDuplicates=true`, `allowDrops=true`, `audioSampleRate=48000`,
  `audioToleranceSamples=null`(프레임 허용 오차에서 환산), 드리프트 비교 `toleranceFrames + 1e-9`,
  상태 우선순위 `error > warning > pass`, 권장 조치 `pass→accept / warning→review / error→fix`.
  결과 JSON의 `schemaVersion: 1`, `generator: 'cb-montatimecode/0.1.0'` 도 원본과 동일합니다.
- `policy` 에서 명시적 `undefined` 필드는 이제 미지정으로 보고 기본값을 사용합니다.
- `analyzer` 에서 잘못된 `strategy` 는 원본과 같이 `MappingError(INVALID_STRATEGY)` 로 전파됩니다
  (`AnalyzerInputError` 로 감싸지 않음).
- CLI 종료 코드는 원본과 같이 오류 시 `1` 입니다(사용법 오류도 `1`, 별도 `2` 없음).
- 합성 메타데이터만 다루며 실제 미디어 파일·외부 네트워크·인증·결제·개인정보를 사용하지 않습니다.
- 원본 한계는 그대로 유지됩니다: 균일 프레임레이트 가정, VFR·컨테이너 타임스탬프·오디오 리샘플링 품질 미모델링,
  `nearest` 결정론적 최근접 매핑, 결과는 검수 전 제안용.

## 원본과 달라진 점

1. **경로·확장자·import 및 본체 `timecode.mjs` 확장**
   - 원본 `src/*.js` → `scripts/edl/*.mjs` (파일명 유지, 확장자 변경)
   - 원본 `src/timecode.js` 기능을 본체 기존 `scripts/edl/timecode.mjs` 에 병합해 이중 시그니처로 확장
     (기존 EDL API·오류 코드·별칭 동일성 유지, 프로토타입 API 추가)
   - 원본 `src/index.js` → `scripts/edl/timecode-index.mjs` 로 재수출 진입점 구성
   - 원본 `src/cli.js` → `scripts/edl/cli.mjs` (사용법 경로 갱신, `--format`/`--out` 값 누락 검사 추가)
   - 테스트 `test/*.test.js` → `test/*.test.mjs`, import 를 `../scripts/edl/timecode-index.mjs` 로 변경
   - `package.json` 신규 작성 (`montacut-edl-timecode-check`, `type: module`, `engines.node >= 20`)
   - `samples/`, `examples/` 는 원본을 그대로 복사(내용 변경 없음)
2. **버그 수정 (정상·경계 판정 임계값 변경 없음)**
   - `analyzer`: `timelineStartTimecode: null` 이 명시 시작으로 취급되어 `INVALID_FORMAT` 오류가 나던 문제를
     수정했습니다. 이제 `null`/`undefined` 는 미지정(순차 배치)으로 처리합니다(README 스키마 예시와 일치).
   - `analyzer`: 희소 `clips` 배열에서 `forEach` 가 빈 슬롯을 건너뛰어 클립 수와 검사 결과가 조용히
     누락되던 문제를 `Array.from` 으로 수정했습니다. 빈 슬롯은 `INVALID_CLIP` 오류가 됩니다.
   - `policy`: 부분 정책에서 `{ toleranceFrames: undefined }` 처럼 명시적 `undefined` 필드가 기본값을
     덮어써 오류가 나던 문제를 수정했습니다. 이제 `undefined` 는 미지정으로 보고 기본값을 유지하며,
     알 수 없는 추가 키는 무시합니다.
   - `report`: `statusLabel` 이 프로토타입 키(`constructor`, `toString` 등)를 객체 조회로 찾아 함수를
     반환하던 문제를 `Object.hasOwn` 검사로 수정했습니다.
   - `cli`: `--format`/`--out` 뒤 값이 없을 때(예: `--out` 이 마지막 인자) 조용히 잘못 처리되던 문제를
     수정해 오류 메시지와 종료 코드 1로 처리합니다.
3. **테스트 보강 (19건 추가, 총 95건)**
   - 기존 EDL API 호환 4건: 옵션 객체 시그니처, 23.976/50/60·유리수 fps, `framesPerDay`/`dropFramesPerMinute`
     기존 시그니처, 별칭 동일성·`TC_*` 오류 코드
   - 경계·회귀 12건: `timelineStartTimecode: null`, 희소 clips, 잘못된 전략, DF 기본 시작·24시간 랩어라운드,
     정책 null/undefined/추가 키, `statusLabel` 프로토타입 키, fps 잘못된 객체, 24시간 경계·비문자열 검증,
     초/프레임 비유한값·반올림, 1프레임/floor 매핑, 오디오 허용 경계·비유한/비정수 입력
   - CLI 3건: `--help`, 샘플 마크다운/JSON 출력, 입력·옵션 값 누락·알 수 없는 인자 오류
