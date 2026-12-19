# INTEGRATION — 몬타컷 출력 파일명 충돌 모듈 통합 준비

원본 `~/cb-work/montacut-output-filename-collision-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-outname/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/export/`)

- `scripts/export/constants.mjs` — 사유 코드 15종, 한국어 라벨/메시지, 기본 정책, 프리셋 확장자, 예약어 패턴
- `scripts/export/filename.mjs` — 확장자 분리, 코드 포인트 절단, 경로/키 정규화, 충돌 분류, 금지 문자 정규식, 길이 맞춤, 정책 병합
- `scripts/export/analyzer.mjs` — `analyze()`, `formatMarkdown()`, `formatJson()` — 충돌·덮어쓰기·정규화·예약어·길이·확장자 판정 및 결정적 접미사 제안
- `scripts/export/index.mjs` — 공개 API 재수출
- `scripts/export/cli.mjs` — JSON 입력 → JSON/마크다운 출력 CLI (`--input`, `--format`, `--output`, `--fail-on-error`)

### 검증·참고 자료 (이 폴더 기준)

- `test/filename.test.mjs` — 헬퍼 단위 테스트 16개 (원본 유지)
- `test/analyzer.test.mjs` — 판정 규칙 단위 테스트 40개 (원본 유지)
- `test/samples.test.mjs` — 샘플·CLI 통합 테스트 8개 (경로만 조정)
- `test/edge.test.mjs` — 경계·오류 테스트 21개 (보강)
- `samples/sample-input.json` — 합성 샘플 입력 (작업 11건, 기존 파일 3건)
- `samples/sample-output.json` — 샘플 JSON 결과 (생성물, 테스트로 최신 코드와 일치 검증)
- `samples/sample-summary.md` — 샘플 마크다운 요약 (생성물, 테스트로 최신 코드와 일치 검증)
- `package.json` — ESM 설정 및 `test`/`check`/`sample:*` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 5개(`scripts/export/*.mjs`) → 본체 `scripts/export/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 샘플을 함께 넣을 경우 `samples/*` → 본체 샘플 디렉터리(예: `samples/`)로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `scripts` 의 `check` 경로만 참고:
  - `"check": "node scripts/export/cli.mjs --input samples/sample-input.json --format markdown"`
  - 테스트는 기존과 같이 `node --test`

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **85 tests / 85 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 64건 + 경계·오류 테스트 21건 보강
- CLI 스모크 확인:
  - `node scripts/export/cli.mjs --input samples/sample-input.json --format markdown` → 정상 출력, 종료 코드 0
  - `node scripts/export/cli.mjs --input samples/sample-input.json --format json` → 정상 JSON 출력, 종료 코드 0
  - `node scripts/export/cli.mjs --input samples/sample-input.json --format json --fail-on-error` → 오류 작업 존재로 종료 코드 1
  - 옵션 누락·알 수 없는 옵션·지원하지 않는 형식·입력 JSON 오류 → 종료 코드 2
- 샘플 결과물(`sample-output.json`, `sample-summary.md`)은 현재 코드 결과와 일치함을 테스트로 확인했습니다.

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API(`index.mjs` 의 `analyze`, `formatJson`, `formatMarkdown`, `resolvePolicy`, `REASON`, `DEFAULT_POLICY` 등)는 원본과 동일하게 유지했습니다.
- CLI 사용법 경로는 `node scripts/export/cli.mjs ...` 로 바뀌었습니다. 종료 코드는 0(정상/경고, 또는 `--fail-on-error` 미지정), 1(`--fail-on-error`로 오류 작업 감지), 2(사용법·입력 오류)입니다.
- 테스트는 `import.meta.url` 기준 상대 경로를 사용하므로 어느 디렉터리에서 실행해도 샘플·CLI 경로가 맞습니다. 단, 테스트와 `samples/` 는 같은 상대 위치(`test/` 와 `samples/`)에 있어야 합니다.
- `test/edge.test.mjs` 의 CLI `--output`/오류 입력 테스트는 `os.tmpdir()` 아래에 임시 디렉터리를 만들어 사용하며, 삭제는 하지 않습니다.
- 합성 데이터만 사용하며 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다. 실제 파일시스템 스캔·파일 이동/삭제/덮어쓰기는 수행하지 않습니다.
- 원본의 한계는 그대로 유지됩니다: 길이는 UTF-16 코드 단위가 아닌 유니코드 코드 포인트 수 기준, 그래프 클러스터 단위 절단 미보장, 로케일별 대소문자 폴딩 미지원, Windows 예약어는 `CON`/`PRN`/`AUX`/`NUL`/`COM1~9`/`LPT1~9`만 검사, `outputDir` 자체의 금지 문자·예약어·길이는 미검사, 확장자 불일치는 경고만 남기고 자동 변경하지 않음, 접미사는 증가식만 지원, 병렬 렌더·외부 파일 변경 경쟁 조건 미반영.
- `maxFilenameLength` 가 확장자 길이보다 작으면 확장자를 보존하는 현재 정책상 파일명이 제한을 넘을 수 있습니다(예: 제한 2자, `.mp4`).

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/*.mjs` → `scripts/export/*.mjs` (파일명 유지, 위치만 이동)
   - `test/*.mjs` → `test/*.mjs`, 모든 상대 import 를 `../scripts/export/index.mjs` 로 변경
   - `test/samples.test.mjs` 의 CLI 경로를 `scripts/export/cli.mjs` 로 변경
   - `package.json` name 을 `montacut-output-filename-collision-check` 로, `exports`·`check`·`sample:*` 경로 갱신, `engines.node >= 20` 추가
   - CLI 주석·사용법 경로를 `scripts/export/cli.mjs` 로 변경
2. **버그 수정**
   - `analyze`: 희소 `jobs` 배열에서 `forEach` 가 빈 슬롯을 건너뛰어 `summary.total` 과 실제 분석 작업 수가 어긋나던 문제를 `Array.from(jobs).forEach` 로 수정해 빈 슬롯도 `job-N` 대체 ID의 작업으로 분석합니다.
   - `resolvePolicy`: `suffix.start` 가 `0` 이나 음수 정수일 때 `-0`, `--1` 같은 접미사가 나오던 문제를 양의 정수 검사(`positiveInteger`, 기본값 2)로 수정했습니다. `start: 1` 은 유효하게 유지합니다.
   - `normalizeKey` / `filenameLimitForDir`: `policy` 가 `null` 이거나 객체가 아닐 때 예외가 나던 문제를 기본 정책 폴백으로 수정했습니다(`fitFilename` 도 함께 안전해짐).
   - CLI `parseArgs`: `--input`/`--output`/`--format` 뒤 값이 없을 때 조용히 표준입력·표준출력·기본 형식으로 처리되던 문제를 수정해 한국어 오류와 종료 코드 2를 반환합니다.
   - CLI 입력 검증: 입력 JSON이 객체가 아니거나 `jobs`/`existingFiles` 가 배열이 아닌 경우, JSON 파싱 실패·입력 파일 읽기 실패·지원하지 않는 형식을 사용법/입력 오류(종료 코드 2)로 구분했습니다. `--fail-on-error` 의 종료 코드 1은 유지합니다.
3. **테스트 보강 (21건 추가)**
   - 희소 `jobs` 배열, 객체가 아닌 작업 항목, 빈 작업 ID, 잘못된 기존 파일 항목
   - 점만 있는 파일명, 끝 점/공백 제거 비활성화, 예약어+끝 점 조합
   - 덮어쓰기 허용 정책에서의 대소문자 충돌, `caseInsensitive: false` 기존 파일 비교, `unicodeNormalization: NFD` 충돌
   - 제어 문자 치환, 금지 문자 정규식 특수 문자 이스케이프, 알 수 없는 프리셋+빈 파일명
   - `suffix.start` 경계값(`0`, 음수, 문자열, `1`), `policy: null` 헬퍼 폴백, 빈 작업 목록 마크다운
   - CLI `--help`, 옵션 값 누락, 알 수 없는 옵션, 지원하지 않는 형식, 잘못된 JSON/구조, `--output` 파일 쓰기
