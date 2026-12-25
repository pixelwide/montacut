# 게이트 자가검증 설계

## 의도와 목표

병합 게이트가 핵심 테스트를 누락하거나 작업 디렉터리에 캐시를 남기지 않도록, 저장소 안에서 실행 가능한 self-check와 증거를 둔다. 기존 두 결함(`tests/**` 테스트 실행 경로, IR roundtrip 캐시 경로)은 회귀하지 않도록 확인한다.

## 범위와 제약

- 저장소 외부의 `/tmp/merge-gate.sh`는 읽기 전용이므로 수정하지 않는다.
- `vitest.config.ts`의 테스트 제외와 `package.json`의 Node 테스트 실행 경로, roundtrip 캐시 경로를 유지한다.
- self-check는 테스트 수 하한, 임시 캐시 격리, 단일 병합 배치 상한, placeholder URL 및 `sha256(example.invalid...)` 표식을 검사한다.
- 결함 주입은 각각 차단 로그를 내고, 정상 실행은 PASS JSON을 남긴다.
- 비밀·인증·결제·개인정보와 MV 제작 파일은 다루지 않는다.

## 접근 방식

1. 외부 게이트를 직접 바꾸는 방식은 원본이 작업공간 밖에 있고 쓰기 권한도 없으므로 제외한다.
2. package scripts만 바꾸는 방식은 검증 기준과 의도적 결함 결과를 남기지 못하므로 제외한다.
3. 저장소 소유 Node self-check를 추가해 설정·캐시·배치·placeholder 조건을 실행 가능하게 검증하고, JSON/log 증거를 보관한다. 기존 명령의 동작은 바꾸지 않는다.

## 구현자 결정

### 병합 배치 기준 (fail-closed)

- 기준 커밋은 짧은 이름이 아닌 전체 참조명 `refs/heads/main`을 먼저 시도하고, 없으면 `refs/remotes/origin/main`으로 폴백한다. 따라서 `main`이라는 태그가 브랜치를 가리거나 짧은 이름 해석을 오염시키지 못한다.
- `git merge-base HEAD <full-ref>` 결과가 40~64자리 16진수 커밋 해시가 아니면 기준 없음으로 본다.
- `git rev-list --count` 출력은 공백 제거 후 `0` 또는 선행 0 없는 십진 정수만 허용한다. 빈 출력(`Number('') === 0`), 음수, 소수, 비정상 문자열은 `null`로 두어 `GATE FAIL: merge batch base unavailable ...`로 차단한다.
- `main`과 `origin/main` 모두 없거나 `rev-list --count`가 실패하면 `0`으로 간주하지 않고 `commits=null`로 두어 차단한다.
- `scripts/gate-selfcheck.test.mjs`는 기준 없는 임시 git 저장소, `origin/main` 폴백, `main` 태그가 있어도 전체 참조명을 사용하는지, 빈 rev-list 출력이 차단되는지 재현 검증한다.

### 테스트 수 하한

- 하한은 현재 기준선에서 수집되는 Vitest 및 Node 테스트 수보다 낮은 보수적 값(`vitest: 20`, `node: 5000`)으로 고정한다.
- Vitest 수는 `vitest list --json`의 실제 수집 테스트 항목 수를 사용한다. 수집이 실패하면 `null`로 두어 하한 검사가 `GATE FAIL`로 닫힌다.
- Node 수는 소스 문자열 정규식 추정치가 아니라 실제 Node 테스트 러너 수집 결과를 사용한다. `node --test --test-reporter=tap "tests/**/*.test.mjs" "tests/**/*.test.js"`를 실행하고 TAP 요약의 `# tests <N>`을 파싱한다.
- Node 테스트 중 일부가 실패해도 TAP 요약이 있으면 수집 수는 읽되, 러너 실행/수집 자체가 실패해 요약이 없거나 비정상 형식이면 `null`로 두어 하한 검사가 `GATE FAIL`로 닫힌다.
- 하한은 최소선 용도이며, 실제 Node 테스트 실행은 `npm test`가 수행한다.

### npm test 연결

- `package.json`에 `pretest: npm run gate:selfcheck`를 두어 병합 게이트의 `npm test`가 본 테스트 전에 self-check를 실행하도록 한다. 기존 `test` 스크립트 문자열 계약(`tests/panel-density.test.js`)은 그대로 유지한다.
- self-check는 `vitest list`, Node 테스트 수집, 정적 배선 검사만 수행하고 `npm test`를 다시 호출하지 않으므로 재귀 실행은 없다.
- `checkExistingWiring`은 `test` 스크립트 또는 `pretest`에 self-check 연결이 빠지면 `GATE FAIL`을 낸다.

### placeholder 검사 (fail-closed)

- 변경 파일 목록은 `git diff --name-only -z --no-renames --diff-filter=ACMRT <base>..HEAD`와 `git status --porcelain=v1 -z`에서 NUL 구분 경로로 읽는다. 한글 등 비ASCII 경로가 git의 따옴표 이스케이프로 읽히지 않던 문제를 없앤다.
- 변경 파일 읽기에 실패하면 빈 문자열로 삼키지 않고 `GATE FAIL: placeholder scan failed to read changed files (...)`로 차단한다.

### 격리 캐시와 증거

- 격리 캐시 검증은 임시 디렉터리의 marker 파일로, 실패 주입은 각 검증 규칙을 독립적으로 위반하게 하여 확인한다.
- 결함 주입은 `low-tests`, `node-collection-fail`, `cache-leak`, `batch-overflow`, `missing-base`, `empty-rev-list`, `placeholder`, `changed-read-fail`을 제공한다.
- `batch-overflow` 주입 시 검사에 사용한 실제 주입값(`commits: 2`)을 JSON에도 그대로 기록한다.
- 정상 실행은 PASS JSON을 남긴다.
