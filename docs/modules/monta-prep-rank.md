# INTEGRATION — 몬타컷 후보 랭킹 모듈 통합 준비

원본 `~/cb-work/cb-montarank/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-rank/`)에 본체 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/rank/`)

- `scripts/rank/constants.mjs` — 랭킹 가중치, 경고 임계값, 결정적 비교·반올림 유틸
- `scripts/rank/reason-codes.mjs` — 오류/경고/통과 사유 코드와 한국어 메시지
- `scripts/rank/validate.mjs` — 입력 검증 (클립, 목표 구성, 잠금 구간, proposals 형식)
- `scripts/rank/ranking.mjs` — 클립 점수 분해 및 결정적 후보 랭킹
- `scripts/rank/locks.mjs` — 잠금 겹침 검사, 빈 구간 계산, 제안 검증
- `scripts/rank/compare.mjs` — 몽타주 안 지표 계산 및 A/B 비교표
- `scripts/rank/report.mjs` — 오류/경고/통과 분류, JSON·마크다운 렌더링
- `scripts/rank/scenario.mjs` — 시나리오 실행 파이프라인
- `scripts/rank/cli.mjs` — 샘플 실행 CLI
- `scripts/rank/index.mjs` — 공개 API 재수출 (통합용 진입점)

### 검증·참고 자료 (이 폴더 기준)

- `test/helpers.mjs` — 테스트용 합성 입력 헬퍼
- `test/ranking.test.mjs` — 점수 분해·중복 페널티·결정성 테스트
- `test/locks.test.mjs` — 잠금 구간·빈 구간·제안 검증 테스트
- `test/validate.test.mjs` — 입력 검증 경계·오류 테스트
- `test/compare.test.mjs` — 몽타주 안 지표·A/B 비교 테스트
- `test/report.test.mjs` — 분류·마크다운·JSON 렌더링 테스트
- `test/samples.test.mjs` — 합성 샘플 9건 실행·결정성 테스트
- `test/cli.test.mjs` — CLI 출력·종료 코드 테스트
- `samples/*.json` — 합성 샘플 9건 (`s01` ~ `s09`, 원본과 동일)
- `out/*.json`, `out/*.md` — 샘플 실행 결과 (참고용, 통합 시 복사 불필요)
- `package.json` — ESM 설정, `test`/`samples`/`check` 스크립트
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **111 tests / 111 pass / 0 fail** (Node v26.8.1, 의존성 없음)
  - 원본 68건에서 경계·오류 테스트 43건 보강
- 샘플 회귀 확인: 9개 샘플 모두 원본 `runScenario()` 결과와 JSON 문자열 단위로 동일
- CLI 스모크 확인:
  - `node scripts/rank/cli.mjs samples/s01-normal-ranking.json --json` → 정상 JSON 출력, 종료 코드 0
  - `node scripts/rank/cli.mjs --all --out out` → 샘플 9건 요약 출력 및 `out/` 생성, 종료 코드 0
  - `node scripts/rank/cli.mjs samples/s01-normal-ranking.json --out` → 값 누락 오류, 종료 코드 2
  - 없는 샘플 파일 → 읽기 오류, 종료 코드 2

## 통합 시 복사 위치

- 구현 모듈 10개(`scripts/rank/*.mjs`) → 본체 `scripts/rank/` 로 복사
- 테스트를 함께 넣을 경우 `test/*.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
- 샘플을 함께 넣을 경우 `samples/*.json` → 본체 샘플 디렉터리(예: `samples/`)로 복사
- 본체 `package.json` 은 덮어쓰지 말고 `scripts` 의 `check` 경로만 참고:
  - `"check": "node scripts/rank/cli.mjs samples/s01-normal-ranking.json"`
  - 테스트는 기존과 같이 `node --test`

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API(`index.mjs` 의 `WEIGHTS`, `THRESHOLDS`, `round6`, `compareId`, `REASON_CODES`,
  `makeFinding`, `validateInput`, `rankClips`, `scoreClip`, `computeDiversityPenalty`,
  `jaccardSimilarity`, `computeFreeRegions`, `validateProposal`, `validateProposals`,
  `validateProposalFindings`, `intervalsOverlap`, `computePlanMetrics`, `comparePlans`,
  `collectRequiredTags`, `sortClipIds`, `classifyFindings`, `renderResultMarkdown`,
  `renderResultJson`, `runScenario` 등)는 원본과 동일하게 유지했습니다.
- CLI 는 `scripts/rank/cli.mjs` 기준으로 프로젝트 루트(`../../`)의 `samples/` 를 찾습니다.
  본체에서 샘플 디렉터리 위치가 다르면 `cli.mjs` 의 `samplesDir` 계산을 맞춰야 합니다.
- CLI 종료 코드 규칙: 0 정상 실행, 1 샘플 없음, 2 인자/파일 읽기 오류.
- 테스트는 `import.meta.url` 기준 상대 경로를 사용하므로 어느 디렉터리에서 실행해도
  샘플·CLI 경로가 맞습니다. 단, 테스트와 `samples/` 는 같은 상대 위치(`test/` 와 `samples/`)에
  있어야 합니다.
- 합성 데이터만 사용하며 외부 네트워크·인증·결제·개인정보는 사용하지 않습니다.
- 원본의 한계는 그대로 유지됩니다: 합성 데이터 기반이며 실제 영상 분석·렌더링 없음,
  잠금 구간은 몽타주 타임라인 기준 반열린 구간이고 잠금끼리 겹침은 오류, 자동 채움은
  빈 구간 표시·검증만 수행, 길이 경고는 허용 오차 없음, 중복도는 클립 ID 중복과 인접
  클립의 장소·인물 겹침만 집계.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `src/*.js` → `scripts/rank/*.mjs` (파일명 유지, 확장자만 변경)
   - `test/*.js` → `test/*.mjs`, 모든 상대 import 를 `.mjs` 로 변경
   - `package.json` name 을 `montacut-rank` 로, `engines.node >= 20`, `check` 스크립트 추가
   - `scripts/rank/index.mjs` 공개 API 재수출 추가
   - `scripts/rank/cli.mjs` 의 `rootDir` 를 `../..` 로 수정 (원본은 `src/` 기준 `..` 였음)
2. **버그 수정**
   - `validateProposal`: 존재하지 않는 `lockId` 를 가리키는 `move` 제안이 좌표 검사 없이
     `PROPOSAL_ALLOWED` 로 통과하던 문제를 수정해 `ERR_INPUT` 으로 차단합니다.
   - `validateProposal`: 배열 등 객체가 아닌 제안을 `ERR_INPUT` 으로 처리하도록 보강했습니다.
   - `validateProposals`: 배열이 아닌 입력에서 `.map` 예외가 나던 문제를 빈 결과로 처리하도록 수정했습니다.
   - `validateInput` / `runScenario`: `proposals` 가 배열이 아니면 `runScenario` 의 `.map` 에서
     예외가 나던 문제를 `ERR_INPUT` 사유 코드로 처리하도록 수정했습니다.
   - `computePlanMetrics`: `plan.items` 가 배열이 아니면 순회 중 예외가 나던 문제를 빈 계획으로
     처리하도록 수정하고, `target` 누락 시에도 안전하게 계산하도록 보강했습니다.
   - `renderLocksMarkdown`: 제안 결과에 `conflicts` 가 없어도 렌더링이 예외 없이 동작하도록 보강했습니다.
   - `cli.mjs`: `--out` 뒤 값이 없거나 다음 인자가 옵션인 경우 조용히 무시하던 문제를
     종료 코드 2 오류로 수정했습니다. 없는/깨진 샘플 파일도 예외 스택 대신 종료 코드 2로 처리합니다.
3. **테스트 보강 (43건 추가)**
   - 잠금: 존재하지 않는 잠금 ID 이동, 좌표 생략 이동, 비객체/배열 제안, 비배열 제안 목록,
     빈 구간 삭제 허용, 범위 초과·0길이 제안, 타임라인 끝 잠금·길이 0 빈 구간
   - 랭킹: 품질 0~1 클램프, 빈 인물 자카드, null 인접 클립, 음의 0 방지
   - 검증: `proposals`/`locks` 비배열, 잠금 사유 공백·ID 중복, 타임라인 양끝 경계,
     구간 ID 중복, 희망 길이 0, 목표 길이 0, 빈 클립 ID, 음수 시작, NaN 품질
   - 비교: 비배열 `plan.items`, null 아이템, 요구 태그 없는 목표, 빈 계획 잠금 누락,
     좌표 없는 아이템, 이동+겹침 동시 검출
   - 리포트: 빈 사유, 비교 없음, 파이프·줄바꿈 이스케이프, `conflicts` 누락 제안 표
   - 시나리오: 비배열 `proposals`, null 제안 항목, 목표 길이 미달 경고, `plans.B` 단독,
     계획 내 알 수 없는 클립
   - CLI: JSON 단일 출력, `--all` 요약, `--out` 값 누락 2종, 없는 파일 오류
