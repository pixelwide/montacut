# INTEGRATION — 몬타컷 색공간·감마 정합 모듈 통합 준비

원본 `~/cb-work/montacut-colorspace-gamma-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-colorspace/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/color/`)

- `scripts/color/constants.mjs` — 허용 값, 별칭, 사유 코드·한국어 메시지
- `scripts/color/normalize.mjs` — 프로젝트/클립 정규화, 정책 판정 헬퍼
- `scripts/color/analyzer.mjs` — 클립별 규칙 판정, 변환 계획 생성, 프로젝트 분석
- `scripts/color/report.mjs` — JSON/마크다운 렌더러
- `scripts/color/index.mjs` — 공개 API 재수출
- `scripts/color/cli.mjs` — CLI (`--format json|markdown`, `--out`, `--help`)

### 검증·참고 자료 (이 폴더 기준)

- `test/helpers.mjs` — 테스트용 합성 입력 헬퍼
- `test/rules.test.mjs` — 판정 규칙·정규화 경계 테스트
- `test/plan.test.mjs` — 변환 계획 단위 테스트
- `test/report.test.mjs` — 리포트/CLI 테스트
- `test/samples.test.mjs` — 합성 샘플 테스트
- `samples/*.json` — 합성 샘플 8건 (`01` ~ `08`)
- `package.json` — ESM 설정 및 `test`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 6개(`scripts/color/*.mjs`) → 본체 `scripts/color/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 샘플을 함께 넣을 경우 `samples/*.json` → 본체 샘플 디렉터리(예: `samples/`)로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `scripts` 의 `check` 경로만 참고:
  - `"check": "node scripts/color/cli.mjs samples/01-normal-bt709.json --format markdown"`
  - 테스트는 기존과 같이 `node --test`

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **82 tests / 82 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 69건(테스트 함수 68 + `test/helpers.mjs` 1)에서 경계·오류 테스트 13건 보강
- CLI 스모크 확인:
  - `node scripts/color/cli.mjs samples/01-normal-bt709.json --format json` → 정상 JSON 출력, 종료 코드 0
  - `node scripts/color/cli.mjs samples/02-log-conversion-missing.json` → 오류 판정, 종료 코드 1
  - 인자/입력 오류 → 종료 코드 2

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API(`index.mjs` 의 `analyzeProject`, `analyzeClip`, `analyzeClipReasons`,
  `buildConversionPlan`, `statusFromReasons`, `normalizeProject`, `normalizeClip`,
  `normalizeColorspace`, `normalizeTransfer`, `renderJson`, `renderMarkdown`,
  `KNOWN_*`, `REASON_*`, `SEVERITY`, `STATUS_LABELS`, `VALID_BIT_DEPTHS` 등)는
  원본과 동일하게 유지했습니다.
- CLI 사용법 경로는 `node scripts/color/cli.mjs ...` 로 바뀌었습니다. 종료 코드 규칙
  (0 통과/경고, 1 오류 판정, 2 입력/사용법 오류)은 동일합니다.
- 테스트는 `import.meta.url` 기준 상대 경로를 사용하므로 어느 디렉터리에서 실행해도
  샘플·CLI 경로가 맞습니다. 단, 테스트와 `samples/` 는 같은 상대 위치(`test/` 와 `samples/`)에
  있어야 합니다.
- 합성 데이터만 사용하며 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다.
- 원본의 한계는 그대로 유지됩니다: 실제 영상 픽셀·ICC/LUT·메타데이터 박스를 디코딩하지 않고
  합성 메타데이터만 검사, 색공간·전송함수 조합의 물리적 타당성 미검사, 범위 변환 횟수 미추적,
  정책은 문자열 존재 여부만 확인, 프로젝트 내보내기 `bitDepth` 자체의 유효성은 별도 검증하지 않음.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/*.js` → `scripts/color/*.mjs` (파일명 유지, 확장자만 변경)
   - `bin/montacut-colorspace-check.js` → `scripts/color/cli.mjs`
   - `tests/*.js` → `test/*.mjs`, 모든 상대 import 를 `.mjs` 로 변경
   - `package.json` 에 `engines.node >= 20`, `test: node --test`, `check` 경로 갱신
   - CLI 사용법 문구를 `node scripts/color/cli.mjs ...` 로 변경
2. **버그 수정**
   - `analyzeProject`: 희소 배열 `clips` 에서 `map`/`filter` 가 빈 슬롯을 건너뛰어
     `summary.total` 과 실제 분석 클립 수가 어긋나고 `renderMarkdown` 이 `undefined` 클립에서
     예외를 내던 문제를 `Array.from` 으로 수정해 빈 슬롯도 `clip-N` 대체 ID의 클립으로 분석합니다.
   - `normalizeColorspace` / `normalizeTransfer`: 별칭 객체 조회가 프로토타입 키
     (`constructor`, `toString` 등)를 반환해 정규화 결과가 함수가 되고 변환 계획의
     `source.colorspace`/`source.transfer` 가 JSON 직렬화에서 사라지던 문제를
     `Object.hasOwn` 검사로 수정했습니다.
   - `normalizeProject`: `project` 가 객체가 아니거나 `export` 가 배열인 경우에도
     예외 없이 기본값으로 정규화하도록 보강했습니다.
   - CLI `parseArgs`: `--format` 또는 `--out` 뒤 값이 없는 경우 `--out` 이 조용히
     표준출력으로 처리되던 문제를 수정해 종료 코드 2와 한국어 오류를 반환합니다.
3. **테스트 보강 (13건 추가)**
   - 객체가 아닌 클립·필수 메타데이터 전부 누락 클립
   - 색공간/전송함수 대소문자·공백 정규화, 프로토타입 키 비별칭 처리
   - `normalizeProject` 비객체/배열 입력 기본값, 전송함수 추론
   - 정책 `off`/대소문자 변형, HDR 메타 빈 값/비어 있지 않은 문자열
   - 희소 `clips` 배열 분석·마크다운 렌더링
   - CLI `--out`/`--format` 값 누락, 알 수 없는 옵션, 없는 입력 파일, 잘못된 입력 구조
