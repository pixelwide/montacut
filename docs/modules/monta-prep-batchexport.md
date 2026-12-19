# INTEGRATION — 몬타컷 배치 내보내기 작업 그래프 모듈 통합 준비

원본 `~/cb-work/montacut-batch-export-graph-v2-20261217/` 는 읽기만 했고 수정하지 않았습니다.
이 폴더(`~/cb-work/monta-prep-batchexport/`)에 본체 `scripts/export/` 통합용 준비본을 만들었습니다.

## 파일 목록

### 본체에 복사할 구현 모듈 (`scripts/export/`)

- `scripts/export/graph-validator.mjs` — 작업 그래프 검사·실행 계획·동시성 검사·통합 검증 구현
  - `SEVERITY`, `REASON`, `STATUS` 상수와 `inspectGraph`, `planBatch`, `checkConcurrency`, `validateBatch` 공개
  - 외부 의존성·파일 I/O·네트워크·시간 호출 없는 순수 함수
- `scripts/export/graph-validator-index.mjs` — 공개 API 재수출(통합 진입점)

### 검증·참고 자료 (이 폴더 기준)

- `test/graph-validator.test.mjs` — `node:test` 테스트 30개 (원본 17개 유지 + 경계·오류 13개 보강)
- `package.json` — ESM 설정, `exports`, `test` 스크립트, `engines.node >= 20`
- `INTEGRATION.md` — 이 문서

## 테스트 결과

- 실행 명령: `node --test` (또는 `npm test`)
- 결과: **30 tests / 30 pass / 0 fail** (Node.js v26.8.1, 의존성 없음)
  - 원본 테스트 17건은 import 경로만 `../scripts/export/graph-validator.mjs` 로 바꿔 그대로 유지
  - 경계·오류 테스트 13건 보강 (아래 "테스트 보강" 참고)
- 원본과 판정 동일성 확인:
  - 정상·순환·격리·완료/실패 중복·동시성 초과·추적 경고·잘못된 상한·잘못된 배치 등 합성 배치 8건에 대해
    원본 `validateBatch` 결과 JSON과 준비본 결과 JSON을 비교 → **8건 모두 동일(차이 0)**.
  - 버그 수정은 아래 "원본과 달라진 점"의 비정상 입력 경로에만 영향을 주며, 정상·경계 입력의 판정과 임계값은 바뀌지 않습니다.

## 통합 시 복사 위치

- 구현 모듈 2개(`scripts/export/graph-validator.mjs`, `scripts/export/graph-validator-index.mjs`)
  → 본체 `scripts/export/` 로 복사
  - 파일명이 `index.mjs` 가 아니라 `graph-validator-index.mjs` 인 이유는 같은 `scripts/export/` 를 쓰는
    `monta-prep-outname`(`index.mjs`, `cli.mjs` 등)과 `monta-prep-exportrecovery`(`recovery-*.mjs`)의 파일명과
    겹치지 않게 하기 위해서입니다.
  - 본체에 이미 `scripts/export/index.mjs` 가 있다면 덮어쓰지 말고 아래 재수출을 병합하거나
    `graph-validator-index.mjs` 를 그대로 추가하세요:
    ```js
    export {
      SEVERITY,
      REASON,
      STATUS,
      inspectGraph,
      planBatch,
      checkConcurrency,
      validateBatch,
    } from './graph-validator.mjs';
    ```
- 테스트를 함께 넣을 경우 `test/graph-validator.test.mjs` → 본체 테스트 디렉터리(예: `test/`)로 복사
  - 테스트의 import 경로가 `../scripts/export/graph-validator.mjs`, `../scripts/export/graph-validator-index.mjs`
    이므로 본체에서도 테스트 디렉터리와 `scripts/export/` 의 상대 위치를 유지해야 합니다.
- 본체 `package.json` 은 덮어쓰지 말고 `"type": "module"` 여부와 아래 `exports` 경로만 참고:
  - `"exports": "./scripts/export/graph-validator-index.mjs"`
  - 테스트는 기존과 같이 `node --test`

## 주의점

- 의존성 없는 Node ESM(>=20)입니다. 본체도 `"type": "module"` 이어야 합니다.
- 공개 API 이름·반환 구조·사유 코드·임계값(`maxConcurrency` 1 이상 정수, 동시성 초과는 활성 수가 상한을
  초과할 때마다 1건)은 원본과 동일하게 유지했습니다. 새 사유 코드는 추가하지 않았습니다.
- 경고(`severity: 'warning'`)는 `ok` 에 영향을 주지 않습니다. 경고 차단이 필요하면 호출부에서
  `warnings.length === 0` 을 함께 확인해야 합니다.
- `trace` 가 없거나 배열이 아니면 동시성 위반은 검사되지 않습니다(잘못된 `maxConcurrency` 오류는 보고).
- 순환 탐지는 각 순환을 정규화해 중복 보고를 줄이지만, 한 노드가 여러 순환에 속한 경우 모든 단순 순환을
  열거하지 않을 수 있습니다(순환 membership 기준 격리에는 영향 없음).
- `completedIds`/`failedIds` 가 배열이 아니면 빈 목록으로, `deps` 가 배열이 아니면 빈 의존성으로 취급합니다(원본 동작 유지).
- 중복 `start` 는 활성 수를 증가시키지 않지만, 이미 상한을 넘은 상태에서 `start` 이벤트가 오면 원본과 같이
  위반을 1건 더 기록합니다.
- DFS 는 재귀 구현이므로 수만 작업 이상의 깊은 그래프에서는 성능·스택 최적화가 되어 있지 않습니다(원본과 동일).
- 합성 데이터만 사용하며 실제 몬타컷 프로젝트 파일·비밀·개인정보·외부 네트워크를 사용하지 않았습니다.

## 원본과 달라진 점

1. **경로·확장자·import 정리**
   - `graph-validator.mjs` → `scripts/export/graph-validator.mjs`
   - `graph-validator.test.mjs` → `test/graph-validator.test.mjs`
   - 테스트 import 를 `../scripts/export/graph-validator.mjs` 로 변경
   - 공개 API 재수출용 `scripts/export/graph-validator-index.mjs` 추가
   - `package.json` 신규 작성 (`montacut-batch-export-graph`, `type: module`, `exports`, `engines.node >= 20`, `test`)
   - 구현 로직·상수·메시지·반환 필드는 위 버그 수정 외에는 원본과 동일

2. **버그 수정**
   - **순환 정규화 키 충돌**: `canonicalCycleKey` 가 id를 `'->'` 로 이어 붙여 키를 만들어, id에 `'->'` 가
     포함되면 서로 다른 순환이 같은 키로 충돌해 두 번째 순환이 누락되고 `cycleJobIds` 에서 빠졌습니다.
     정규화된 회전 배열을 `JSON.stringify` 한 키로 바꿔 서로 다른 순환을 모두 보고하도록 수정했습니다.
     (일반 id의 순환 보고 결과는 동일)
   - **희소 `trace` 배열 예외**: `trace.map(...)` 은 빈 슬롯을 보존하고 `sort` 후 `for...of` 에서 `undefined`
     이벤트를 구조 분해할 때 `TypeError` 가 났습니다. `Array.from` 으로 모든 슬롯을 순회하고 `null`/비객체
     이벤트는 `{}` 로 안전하게 처리해 `W_UNKNOWN_TRACE_EVENT` 경고로 보고합니다.
   - **`checkConcurrency` 상한 검증 순서**: `trace` 가 배열이 아니면 `maxConcurrency` 검증 전에 조기 반환해
     잘못된 상한(`0`, 소수 등)을 조용히 놓쳤습니다. 상한을 먼저 검증하도록 수정했습니다.
     `validateBatch` 는 이미 상한 오류를 따로 넣으므로 중복 오류가 생기지 않습니다.
   - **`inspectGraph` 직접 호출 방어**: 비배열·희소 배열·잘못된 작업 항목에서 예외가 나던 문제를 정규화로
     방어했습니다. 중복 id는 첫 항목을 사용하고 중복 의존성은 한 번만 검사합니다(`planBatch` 경유 결과는 동일).
   - **`knownJobIds` 입력 방어**: `checkConcurrency` 의 `knownJobIds` 로 `Set` 외에 배열·`null`·비배열도
     안전하게 처리하도록 보강했습니다(원본은 배열 전달 시 `.has` 호출에서 예외).

3. **테스트 보강 (13건 추가, 총 30건)**
   - `null`/비객체 배치·그래프 입력 안전 처리, 희소 `jobs` 와 잘못된 작업 항목 `E_INVALID_JOB` 집계
   - `deps` 비배열·비문자 항목 무시와 중복 의존성 1회 보고
   - id에 `'->'` 포함 시 서로 다른 순환 2개 구분 보고와 전체 격리
   - `trace` 없음/비배열에서도 잘못된 동시성 상한 오류 보고
   - 희소 `trace` 배열과 `null`/비객체 이벤트 경고 처리, 알 수 없는 이벤트 유형 전용 경고
   - `seq` 누락·비유한 값 입력 순서 fallback, 동률 `seq` 입력 순서 유지
   - 중복 `start` 의 활성 수 비증가와 상한 초과 상태 위반 기록
   - 완료 작업의 알 수 없는 의존성보다 완료 우선(하위 격리 미전파)
   - `knownJobIds` `Set`/배열/`null` 처리, `inspectGraph` 직접 호출 중복 정리, index 재수출 확인
