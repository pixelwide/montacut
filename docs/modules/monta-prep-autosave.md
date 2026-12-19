# INTEGRATION — 몬타컷 자동저장·복구 무결성 모듈 통합 준비

원본 `~/cb-work/cb-montaautosave/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-autosave/`)에 본체 `scripts/autosave/` 신규 후보용 통합 준비본을 만들었습니다.
본체 main 은 직접 수정·커밋·배포하지 않았습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/autosave/`)

- `scripts/autosave/constants.mjs` — 한국어 사유 코드, 상태, 기본 정책, 메시지
- `scripts/autosave/validate.mjs` — 최상위 입력 정규화·검증
- `scripts/autosave/integrity.mjs` — 스냅샷 구조/체크섬/스키마/미디어 검사, 경고·이상 검출, ISO 시각 파싱
- `scripts/autosave/retention.mjs` — 최근 N개 유지 및 시간 간격 솎기 보관 정책
- `scripts/autosave/planner.mjs` — 복구 후보 순위, 제외/경고/분류, 복구 계획 JSON 생성
- `scripts/autosave/markdown.mjs` — 마크다운 요약 렌더러
- `scripts/autosave/cli.mjs` — CLI (파일/표준입력, JSON/마크다운, `--out`)
- `scripts/autosave/index.mjs` — 공개 API 재수출 진입점

### 검증·참고 자료 (이 폴더 기준)

- `test/validate.test.mjs` — 원본 입력 정규화·검증 테스트 12건 유지
- `test/integrity.test.mjs` — 원본 무결성·경고·이상 검출 테스트 23건 유지
- `test/retention.test.mjs` — 원본 보관 정책 테스트 11건 유지
- `test/planner.test.mjs` — 원본 복구 계획·분류·요약 테스트 16건 유지
- `test/markdown.test.mjs` — 원본 마크다운 출력 테스트 12건 유지
- `test/samples.test.mjs` — 원본 합성 샘플 회귀 테스트 12건 유지
- `test/cli.test.mjs` — 원본 CLI 테스트 13건 유지
- `test/edge-cases.test.mjs` — 경계·오류·버그 수정 회귀 테스트 24건 추가
- `helpers/fixtures.mjs` — 테스트용 합성 스냅샷 팩토리 (원본 `tests/helpers.js`)
- `samples/autosave/*.json` — 원본 합성 샘플 10건 (내용 변경 없음)
- `package.json` — ESM 설정, `exports`, `test: node --test`, `engines.node >= 20`
- `README.md` — 통합본 경로에 맞춘 사용법·입력/출력 구조·판정 규칙
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **123 tests / 123 pass / 0 fail** (Node v26.8.1, 외부 의존성 없음)
  - 원본 99건 유지 + 경계·오류·버그 수정 회귀 24건 추가
- 샘플 10건 회귀 테스트 모두 통과 (원본 시나리오 결과 동일)
- CLI 스모크 확인:
  - `node scripts/autosave/cli.mjs samples/autosave/normal.json --format json` → JSON 계획, 종료 코드 0
  - `node scripts/autosave/cli.mjs samples/autosave/latest-corrupt-fallback.json --format markdown` → 마크다운 요약, 종료 코드 0
  - `node scripts/autosave/cli.mjs --help` → 사용법, 종료 코드 0
  - `--format`/`--out` 값 누락, 잘못된 JSON, 없는 파일, 스키마 검증 실패 → 오류 코드 1

## 통합 시 복사 위치

- 구현 모듈 8개(`scripts/autosave/*.mjs`) → 본체 `scripts/autosave/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트 import 가 `../scripts/autosave/*.mjs`, 헬퍼가 `../helpers/fixtures.mjs`,
    샘플이 `../samples/autosave/` 상대 경로이므로 본체에서도
    `test/`, `scripts/autosave/`, `helpers/`, `samples/autosave/` 의 상대 위치를 유지해야 합니다.
- `helpers/fixtures.mjs` → 본체 `helpers/fixtures.mjs` 로 복사
- `samples/autosave/*.json` → 본체 `samples/autosave/` 로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부만 확인.
  `exports` 에 노출하려면 `"./scripts/autosave/index.mjs"` 또는 원하는 하위 경로를 추가합니다.
- 테스트는 기존과 같이 `node --test` 로 실행
- CLI 경로는 `node scripts/autosave/cli.mjs <입력 JSON | -> [--format json|markdown] [--out <file>]`

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 판정 로직·임계값·기본 정책은 원본과 동일하게 유지했습니다:
  - 기본 정책 `keepRecent=5`, `minIntervalMinutes=30`
  - 기본 지원 스키마 버전 `[1, 2]`
  - 제외 사유 4종(`구조_손상`, `체크섬_불일치`, `스키마_비호환`, `미디어_누락`) 누적
  - 경고 4종(`수동저장보다_오래됨`, `리비전_역행`, `시각_역행`, `중복_ID`)은 제외하지 않음
  - 후보 정렬 `createdAt` 내림차순 → `projectRevision` 내림차순 → 입력 인덱스 오름차순
  - 보관 정책 최신 `keepRecent`개 유지 후 직전 유지 스냅샷과 `minIntervalMinutes` 이상 차이면 유지
  - 전체 상태 우선순위 `오류 > 경고 > 통과`, 빈 목록은 `빈_목록` 알림 + `오류`
  - 출력 JSON 키 구조와 한국어 상태/사유 코드 동일
- 입력 배열 순서를 자동저장 생성 순서로 간주해 시각·리비전 역행을 검사합니다.
  시각과 리비전이 모두 유효한 스냅샷만 비교 사슬에 포함되며, 제외된 스냅샷도 필드가 유효하면 사슬에 포함됩니다.
- 수동 저장 비교 요약(`summary.manualSave`)은 전역 `lastManualSaveRevision` 기준이며,
  스냅샷별 `lastManualSaveRevision` 은 해당 스냅샷의 경고 판정에 우선 적용됩니다(원본 동작 유지).
- 합성 메타데이터만 다루며 실제 미디어 파일·체크섬 계산·영속 저장소·외부 네트워크·인증·결제·개인정보를 사용하지 않습니다.
- 보관 정책은 삭제 후보 계산만 하며 실제 파일 삭제를 수행하지 않습니다.
- 원본 한계도 유지됩니다: 스냅샷 내부 페이로드 미검증, VFR/대용량 목록 최적화 미포함, 결과는 검수 전 제안용.

## 원본과 달라진 점

1. **경로·확장자·import 및 샘플 위치 정리**
   - 원본 `src/*.js` → `scripts/autosave/*.mjs` (파일명 유지, 확장자 변경)
   - 원본 `index.js` → `scripts/autosave/index.mjs`
   - 원본 `src/cli.js` → `scripts/autosave/cli.mjs` (사용법 경로 갱신)
   - 테스트 `tests/*.test.js` → `test/*.test.mjs`, import 를 `../scripts/autosave/*.mjs` 로 변경
   - 원본 `tests/helpers.js` → `helpers/fixtures.mjs`
   - 원본 `samples/*.json` → `samples/autosave/*.json` (내용 동일, 본체 샘플 이름 충돌 방지)
   - `package.json` 신규 작성 (`montacut-autosave-integrity`, `type: module`, `exports`, `engines.node >= 20`)
   - `README.md` 를 통합본 경로에 맞게 갱신
2. **버그 수정 (정상 판정·임계값 변경 없음)**
   - `integrity`: `parseIsoTimestamp` 가 달력상 존재하지 않는 날짜(`2026-02-30`, `2026-04-31`, 평년 `02-29`)와
     범위 밖 시각(`24:00:00`, `10:60:00`, 오프셋 `+24:00`/`+09:60`)을 `Date.parse` 롤오버로 통과시키던 문제를
     성분·윤년 검증으로 수정했습니다. 이제 이런 `createdAt` 은 구조 손상으로 제외됩니다.
     유효한 ISO 8601 시각(윤년 2월 29일, `Z`, `±HH:MM` 오프셋 포함) 판정은 원본과 동일합니다.
   - `cli`: `--out` 뒤 값이 없을 때(예: `in.json --out`) 조용히 표준출력으로 넘어가던 문제를
     오류 메시지와 종료 코드 1로 수정했습니다. `--format` 값 누락도 명시적 오류 메시지로 처리합니다.
   - `markdown`: 요약 줄의 추천 스냅샷 ID 가 `cell()` 이스케이프를 거치지 않아 ID에 줄바꿈/파이프가 있으면
     마크다운 줄이 깨지던 문제를 수정했습니다(표 셀은 원본부터 이스케이프).
3. **테스트 보강 (24건 추가, 총 123건)**
   - 공개 API 재수출 확인, ISO 달력·윤년·오프셋·범위 경계
   - 희소 `snapshots` 배열 빈 슬롯, `policy` null/소수/NaN, `projectId: null`
   - 스냅샷별 수동 저장 리비전·`corrupted`·미디어 수 구조 오류
   - 공백 트림 중복 ID, 제외 스냅샷 포함 역행 사슬, 시각 무효 스냅샷 건너뛰기
   - `keepRecent` 이하 전부 유지, 동일 시각·리비전 인덱스 순위, 경고 후보 추천, 후보 없음 수동 저장 요약,
     전부 손상 시 보관 삭제 사유 누적
   - 마크다운 줄바꿈 셀 처리, CLI `--format`/`--out` 값 누락·다중 입력·출력 파일 쓰기 실패
