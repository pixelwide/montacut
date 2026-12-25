# 게이트 자가검증 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 저장소 소유 게이트 self-check와 결함 차단 및 정상 PASS JSON 증거를 제공한다.

**Architecture:** Node 스크립트가 저장소 설정을 검사하고 격리 캐시/배치/placeholder 조건을 평가한다. 독립적인 주입 모드로 각 차단 규칙을 검증하고 JSON 결과를 기록한다.

**Tech Stack:** Node.js ESM, `node:test`, Vitest 설정.

**Spec:** `docs/superpowers/specs/2026-12-25-gate-selfcheck-design.md`

## Global Constraints

- main 수정/push 금지, `gpt/gate-selfcheck-fix2`에서 작성자 pixelwide로 커밋.
- `package-lock.json` 보존, MV 제작 파일 미수정.
- 민감정보 금지.

## Review Focus

- Vitest/Node 테스트 수가 기준선 아래면 실패해야 한다: self-check 테스트가 하한 위반 주입과 실제 수집 실패를 검사한다.
- 캐시가 저장소 안으로 향하면 실패해야 한다: 격리 경로 테스트가 확인한다.
- 병합 배치 상한을 넘기면 실패해야 한다: 상한 초과 주입이 차단 로그를 확인한다.
- placeholder URL/SHA가 들어오면 실패해야 한다: fixture 주입 탐지와 한글 경로 NUL 읽기/읽기 실패 차단이 확인한다.
- 각 주입 실패는 exit 1과 구체적인 `GATE FAIL` 사유를 내야 한다: CLI 스모크 체크가 JSON에 결과를 남긴다.

---

### Task 1: self-check 규칙 및 CLI

**Files:**
- Create: `scripts/gate-selfcheck.mjs`
- Create: `scripts/gate-selfcheck.test.mjs`
- Modify: `package.json`

- [x] 테스트에 테스트 하한, 임시 캐시, 병합 배치 상한, placeholder 검출, 주입 CLI 동작을 작성한다.
- [x] `node --test scripts/gate-selfcheck.test.mjs`가 새 규칙 부재로 실패하는지 확인한다.
- [x] self-check를 구현하고 `npm run gate:selfcheck`를 배선한다.
- [x] 타깃 테스트와 self-check를 다시 실행한다.
- [x] 후속 수정: `main`/`origin/main` 기준 실패 시 fail-closed, 기준 없는 저장소 재현 테스트 추가.
- [x] 후속 수정: Vitest는 `vitest list --json` 실제 수집 수, Node는 `node --test --test-reporter=tap` 실제 수집 수 사용(조회 실패 시 null 차단).
- [x] 후속 수정: `pretest`로 `npm test`에 `gate:selfcheck` 연결 및 배선 검사 추가.
- [x] 2차 수정: 기준 참조를 전체 참조명(`refs/heads/main`, `refs/remotes/origin/main`)으로 지정해 태그 오인 차단.
- [x] 2차 수정: `rev-list --count` 빈/비정상 출력 차단.
- [x] 2차 수정: placeholder 변경 경로를 `-z` NUL 구분으로 읽고 파일 읽기 실패 시 차단.
- [x] 2차 수정: `batch-overflow` 주입 시 JSON `commits`에 실제 주입값 기록.

### Task 2: 결함 주입 증거와 정상 JSON

**Files:**
- Create: `evidence/gate-selfcheck/fail-*.log`
- Create: `evidence/gate-selfcheck/pass.json`

- [x] 각 결함 주입이 차단 로그와 비정상 종료를 내는지 실행한다.
- [x] 정상 입력으로 PASS JSON을 생성한다.
- [x] 테스트 결과와 `git diff --check`를 확인하고 요청된 파일만 커밋한다.
- [x] 후속 수정: `missing-base` 주입 차단 로그를 추가한다.
- [x] 2차 수정: `node-collection-fail`, `empty-rev-list`, `changed-read-fail` 주입 차단 로그를 추가한다.
