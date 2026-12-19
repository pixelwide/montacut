# INTEGRATION — 몬타컷 내보내기 복구 모듈 통합 준비

원본 `~/cb-work/montacut-export-recovery/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-exportrecovery/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/export/`)

- `scripts/export/recovery-schema.mjs` — 입력 스키마 검증(한국어 오류 메시지), 정규화, 기본 정책
- `scripts/export/recovery-rules.mjs` — 검사 규칙 10종(차단/경고, 구간 ID 포함)과 백오프 계산
- `scripts/export/recovery-inspector.mjs` — 판정 조합, 재사용/재렌더 목록, 지표·절감률·백오프, JSON 결과, 마크다운 리포트
- `scripts/export/recovery-index.mjs` — 공개 API 재수출(통합 진입점)
- `scripts/export/recovery-cli.mjs` — 샘플 JSON → 마크다운/JSON 출력 CLI

### 검증·참고 자료 (이 폴더 기준)

- `test/schema.test.mjs` — 스키마 검증 테스트 20개 (원본 유지, import 경로만 조정)
- `test/rules.test.mjs` — 규칙 양성/음성·경계값 테스트 21개 (원본 유지, import 경로만 조정)
- `test/inspector.test.mjs` — 판정·리포트·샘플 테스트 14개 (원본 유지, import 경로만 조정)
- `test/edge.test.mjs` — 경계·오류 테스트 16개 (보강)
- `test/cli.test.mjs` — CLI 스모크·종료 코드 테스트 6개 (보강)
- `helpers/fixtures.mjs` — 테스트 입력 생성 도우미 (확장자만 `.mjs` 로 변경)
- `samples/partial-recovery.json` — 합성 샘플 1 (부분 복구 가능)
- `samples/hash-changed.json` — 합성 샘플 2 (해시 변경으로 재사용 불가)
- `samples/retry-exceeded.json` — 합성 샘플 3 (재시도 초과)
- `package.json` — ESM 설정, `exports`, `test`/`report`/`report:json` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 통합 시 복사 위치

- 구현 모듈 5개(`scripts/export/recovery-*.mjs`) → 본체 `scripts/export/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - `test/edge.test.mjs`·`test/cli.test.mjs` 는 `helpers/fixtures.mjs` 와 `samples/` 를 상대 경로로 참조합니다.
  - `test/cli.test.mjs` 는 `../package.json` 도 스키마 오류 입력으로 사용하므로 테스트와 `package.json` 의 상대 위치를 유지해야 합니다.
- 샘플을 함께 넣을 경우 `samples/*.json` → 본체 샘플 디렉터리(예: `samples/`)로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 과 `exports` 경로만 참고:
  - `"exports": "./scripts/export/recovery-index.mjs"`
  - 테스트는 기존과 같이 `node --test`

## 출력 파일명 준비본(`monta-prep-outname`)과의 파일명 겹침 점검

`monta-prep-outname` 의 복사 대상 `scripts/export/` 파일 목록과 비교했습니다.

| 이 준비본 (`scripts/export/`) | `monta-prep-outname` (`scripts/export/`) | 겹침 |
| --- | --- | --- |
| `recovery-schema.mjs` | `analyzer.mjs`, `cli.mjs`, `constants.mjs`, `filename.mjs`, `index.mjs` | 없음 |
| `recovery-rules.mjs` | 위 5개 | 없음 |
| `recovery-inspector.mjs` | 위 5개 | 없음 |
| `recovery-index.mjs` | 위 5개 | 없음 |
| `recovery-cli.mjs` | 위 5개 | 없음 |

- 원본 파일명(`schema.js`, `rules.js`, `inspector.js`, `index.js`, `cli.js`)을 그대로 `.mjs` 로만 바꾸면 `index.mjs`·`cli.mjs` 가 `monta-prep-outname` 과 겹치므로, 5개 모듈 모두 `recovery-` 접두사를 붙였습니다.
- 기계 점검 결과(`comm -12`) 겹치는 파일명 0건입니다.

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **77 tests / 77 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 55건 유지 + 경계·오류 16건 + CLI 6건 보강
- CLI 스모크 확인:
  - `node scripts/export/recovery-cli.mjs samples/partial-recovery.json` → 마크다운 리포트 정상 출력, 종료 코드 0
  - `node scripts/export/recovery-cli.mjs samples/hash-changed.json --format=json` → JSON 정상 출력, 종료 코드 0
  - 인자 없음·지원하지 않는 형식·없는 파일 → 종료 코드 2
  - 스키마에 맞지 않는 JSON 입력 → 종료 코드 1

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API 이름과 반환 구조·규칙 코드·기본 정책은 원본과 동일하게 유지했습니다(`recovery-index.mjs` 에서 `inspectExport`, `buildRecoveryPlan`, `renderMarkdownReport`, `validateInput`, `validateJob`, `validatePolicy`, `normalizeJob`, `normalizePolicy`, `evaluateRules`, `computeBackoffSeconds`, `RULE_CODES`, `REUSE_BLOCK_CODES`, `STRUCTURE_BLOCK_CODES`, `CHUNK_STATUSES`, `DEFAULT_POLICY`, `ExportRecoveryValidationError` 재수출).
- CLI 사용법 경로는 `node scripts/export/recovery-cli.mjs <JSON> [--format=markdown|json]` 로 바뀌었습니다. 종료 코드는 0(정상), 1(입력 검증 오류), 2(사용법·파일 읽기·JSON 파싱·지원하지 않는 형식 오류)입니다.
- 테스트는 `import.meta.url` 기준 상대 경로를 사용하며, CLI 테스트는 `process.execPath` 로 별도 Node 프로세스를 실행합니다. 임시 파일 생성·삭제·외부 네트워크 호출은 하지 않습니다.
- 합성 데이터만 사용하며 실제 몬타컷 프로젝트 파일·비밀·개인정보는 사용하지 않았습니다.
- 원본의 한계는 그대로 유지됩니다: 합성 스키마 기반이며 실제 엔진·청크 저장 형식과 미연결, 체크섬은 문자열 동등 비교만 수행, 구간은 반개구간 `[startFrame, endFrame)` 가정, 가변 프레임레이트·오디오/자막 트랙 독립 실패 미모델링, `attempts` 는 최초 시도 포함, 완료율 경고는 구간 개수 기준, 백오프는 지수 증가·상한만 계산(지터 없음), 절감률은 프레임 수 기준.
- `buildRecoveryPlan(job, policy)` 는 원본과 같이 정규화된 `job`/`policy` 를 직접 받는 저수준 API입니다. 외부 입력은 `inspectExport` 또는 `validateInput` 을 거쳐 사용하세요.

## 원본과 달라진 점

1. **경로·확장자·파일명·import 정리**
   - `src/schema.js` → `scripts/export/recovery-schema.mjs`
   - `src/rules.js` → `scripts/export/recovery-rules.mjs`
   - `src/inspector.js` → `scripts/export/recovery-inspector.mjs`
   - `src/index.js` → `scripts/export/recovery-index.mjs`
   - `src/cli.js` → `scripts/export/recovery-cli.mjs`
   - 파일명 겹침 방지를 위해 `index.mjs`·`cli.mjs` 대신 `recovery-index.mjs`·`recovery-cli.mjs` 로 명명했습니다.
   - `test/*.test.js` → `test/*.test.mjs`, `helpers/fixtures.js` → `helpers/fixtures.mjs`, 모든 상대 import 를 `../scripts/export/recovery-*.mjs` 로 변경
   - `package.json` 에 `exports`, `report`/`report:json` 스크립트, `engines.node >= 20` 추가
   - CLI 주석·사용법 경로를 `scripts/export/recovery-cli.mjs` 로 변경
2. **버그 수정**
   - `validateJob`: 희소 `chunks` 배열에서 `forEach` 가 빈 슬롯을 건너뛰어 검증을 통과한 뒤 규칙 평가에서 `undefined.status` 예외가 나던 문제를 인덱스 루프로 수정했습니다. 이제 빈 슬롯을 `job.chunks[i]` 오류로 보고합니다.
   - `normalizeJob`: `Array.from` 으로 희소 배열을 순회하고 `checksum` 누락을 `null` 로 정규화해 직접 호출 시에도 안전하게 했습니다.
   - `normalizePolicy`: `null`·비객체 정책이나 `reuse: null` 에서 속성 접근 예외가 나던 문제를 기본값 폴백으로 수정했습니다.
   - `validatePolicy`: `backoffBaseSeconds`/`backoffMaxSeconds` 중 한쪽만 지정된 경우 기본값과의 대소 관계를 검사하지 않던 문제를 수정했습니다. 이제 예를 들어 `backoffBaseSeconds: 301`(기본 상한 300) 또는 `backoffMaxSeconds: 14`(기본 기본값 15)도 오류로 처리합니다.
   - `recovery-cli`: 지원하지 않는 `--format` 검사를 입력 읽기·검증 뒤에 하던 문제를 수정해, 형식 오류가 항상 종료 코드 2로 먼저 처리되게 했습니다.
3. **테스트 보강 (22건 추가)**
   - 희소 `chunks` 배열, `null`/문자열 구간 항목, 빈 체크섬 목록 키와 빈 `failureCode`
   - 정책 백오프 누락 필드와 기본값 비교, 완료율 기준값 0/1 경계, `reuse: null`, `normalizePolicy` 비객체 입력, `normalizeJob` 체크섬 정규화
   - 백오프 음수/큰 지수와 0 기본값, `pending` 구간, 체크섬 목록 미존재 항목 허용, 범위 초과 구조 무효
   - 재시도 차단과 구조 무효 동시 발생 시 우선순위, 중복 사유 제거, 완료율 기준값 0, 구조 무효 리포트 출력
   - CLI 마크다운/JSON 출력, 인자 없음, 지원하지 않는 형식 우선 처리, 없는 파일, 스키마 오류 입력의 종료 코드
