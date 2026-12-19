# INTEGRATION — 몬타컷 화자 구간 모듈 통합 준비

원본 `~/cb-work/cb-montaspeaker/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-speaker/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/speaker/`)

- `scripts/speaker/schema.mjs` — 입력 스키마 검증·정규화, `DEFAULT_POLICY`, `SchemaError`
- `scripts/speaker/checks.mjs` — 판정 규칙(사유 코드·심각도, 시간/단어/겹침/동시발화/컷경계/화자전환/저신뢰/빈텍스트/중복ID)
- `scripts/speaker/report.mjs` — `analyze()`, JSON·마크다운 보고서 생성, 화자별 통계
- `scripts/speaker/index.mjs` — 공개 API export
- `scripts/speaker/cli.mjs` — CLI (`--format md|json`, `--out`), 종료 코드 0/1/2

### 검증·참고 자료 (이 폴더 기준)

- `test/helpers.mjs` — 테스트용 합성 입력 헬퍼
- `test/schema.test.mjs`
- `test/checks.test.mjs`
- `test/report.test.mjs`
- `test/samples.test.mjs`
- `test/cli.test.mjs`
- `samples/*.json` — 합성 샘플 10건 (normal, time-inversion, same-speaker-overlap, simultaneous-speech, word-range-overflow, cut-boundary-crossing, low-confidence, empty-text, rapid-transition, out-of-timeline)
- `package.json` — ESM 설정 및 `test`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 5개(`scripts/speaker/*.mjs`) → 본체 `scripts/speaker/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 샘플을 함께 넣을 경우 `samples/*.json` → 본체 샘플 디렉터리(예: `samples/`)로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `scripts` 의 `check` 경로만 참고:
  - `"check": "node scripts/speaker/cli.mjs"`
  - 테스트는 기존과 같이 `node --test`

## 테스트 결과

- 실행 명령: `node --test`
- 결과: **92 tests / 92 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 75건(테스트 함수 74 + 헬퍼 1)에서 경계·오류 테스트 17건 보강
- CLI 스모크 확인:
  - `node scripts/speaker/cli.mjs samples/normal.json --format json` → 정상 JSON 출력, 종료 코드 0
  - `node scripts/speaker/cli.mjs samples/empty-text.json` → 오류 판정, 종료 코드 1
  - 인자/입력 오류 → 종료 코드 2

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API(`index.mjs` 의 `analyze`, `formatJson`, `formatMarkdown`, `normalizeInput`, `DEFAULT_POLICY`, `SchemaError`, 각 `check*` 함수 등)는 원본과 동일하게 유지했습니다.
- `TOOL_NAME = 'cb-montaspeaker'`, `TOOL_VERSION = '0.1.0'` 은 보고서 출력 호환을 위해 원본 그대로 두었습니다. 본체 명칭에 맞춰 바꿀 경우 보고서 `meta.tool` 및 관련 테스트를 함께 확인하세요.
- CLI 사용법 경로는 `node scripts/speaker/cli.mjs ...` 로 바뀌었습니다. 종료 코드 규칙(0 통과/경고, 1 오류 판정, 2 입력/사용법 오류)은 동일합니다.
- 테스트는 `process.cwd()` 대신 `import.meta.url` 기준 상대 경로를 사용하므로 어느 디렉터리에서 실행해도 샘플·CLI 경로가 맞습니다. 단, 테스트와 `samples/` 는 같은 상대 위치(`test/` 와 `samples/`)에 있어야 합니다.
- 합성 데이터만 사용하며 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다.
- 원본의 한계는 그대로 유지됩니다: 단어 겹침/0길이 단어 별도 규칙 없음, 화자 전환은 정렬된 인접 세그먼트 기준, 3명 이상 동시 겹침은 화자 쌍별 구간으로 산출, 중복 세그먼트 ID 는 ID 기반 이슈 매핑이 같은 ID 세그먼트들에 동일 적용.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/*.js` → `scripts/speaker/*.mjs`
   - `test/*.js` → `test/*.mjs`
   - 모든 상대 import 를 `.mjs` 로 변경
   - `package.json` name 을 `montacut-speaker` 로, `check` 스크립트를 `node scripts/speaker/cli.mjs` 로 변경
   - CLI 주석·사용법 문구의 경로를 `scripts/speaker/cli.mjs` 로 변경
2. **테스트 경로 독립성**
   - CLI/샘플 테스트가 `process.cwd()` 대신 테스트 파일 위치 기준(`import.meta.url`)으로 경로를 계산하도록 변경
   - CLI 임시 디렉터리를 `test/` 아래에 만들도록 변경
3. **버그 수정**
   - `checkSegmentBasics`: 타임라인 범위 검사를 세그먼트 시작/종료의 최소·최대로 계산하도록 수정. 시간 역전 세그먼트가 타임라인 밖에 있는 경우(예: `12000→11000`, duration `10000`) 기존에는 `SEGMENT_TIME_INVERTED` 만 냈지만 이제 `SEGMENT_OUT_OF_TIMELINE` 도 함께 냅니다.
   - `checkWords`: 단어 범위 검사를 단어 시작/종료의 최소·최대로 계산하도록 수정. 역순 단어가 세그먼트 오른쪽 밖으로 걸친 경우(예: 세그먼트 `1000~3000`, 단어 `4000~2500`) 기존에는 `WORD_TIMESTAMP_REVERSED` 만 냈지만 이제 `WORD_TIMESTAMP_OUT_OF_RANGE` 도 함께 냅니다.
   - `checkSimultaneousSpeech`: 동시 발화 구간 병합을 화자 쌍별로 모아서 수행하도록 수정. 기존에는 정렬된 쌍 목록에서 바로 이전 구간만 비교해, 다른 화자 쌍 구간이 사이에 끼면 같은 화자 쌍의 겹치는 구간이 합쳐지지 않았습니다.
   - `checkSameSpeakerOverlaps` / `checkSpeakersAndTransitions`: `sourceIndex` 가 없는 직접 호출에서도 정렬 비교가 `NaN` 이 되지 않도록 `sourceIndex ?? 0` 폴백 추가.
4. **테스트 보강 (17건 추가)**
   - 컷 경계 허용 오차 정확히 일치, 타임라인 양끝 정확히 일치, 시간 역전+타임라인 초과 동시 검출
   - 단어 세그먼트 경계 정확히 일치, 역순+범위 초과 동시 검출, 빈 단어 목록 지표
   - 다른 화자 쌍이 끼어든 동시 발화 구간 병합
   - 전환 윈도우 경계 포함, 길이 0 이하 세그먼트 전환 제외
   - 중복 ID 없음, 스키마 NaN/Infinity·텍스트 타입·단어 필드 누락·정책 추가 경계값
   - 빈 세그먼트 목록 보고서/마크다운, 0 이하 세그먼트 통계 제외, 중복 ID 보고서 판정
   - CLI 경고 판정 종료 코드 0, 옵션 누락/불필요 인자 오류
