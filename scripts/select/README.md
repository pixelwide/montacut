# cb-montaselect — 몬타컷 타임라인 선택 집합·다중 선택 연산 정합 검사기 프로토타입

의존성 없는 Node ESM 순수 모듈로, 합성 클립 목록과 연산 시퀀스를 입력받아 각 연산 후의
선택 집합·앵커·그룹 상태를 검사하고 JSON/마크다운으로 결과를 출력한다.
실제 미디어 파일이나 외부 서비스는 사용하지 않는다.

## 실행 방법

```bash
# 전체 단위 테스트 (node --test)
node --test

# 샘플 검사 (마크다운 출력)
node src/cli.js samples/01-single.json

# JSON 출력
node src/cli.js samples/03-range.json --format json

# 마크다운 + JSON 동시 출력, 파일 저장
node src/cli.js samples/07-group-expand.json --format both --out result.txt

# 모듈로 직접 사용
node -e 'import("./src/engine.js").then(async ({ runSequence, formatMarkdown }) => {
  const fs = await import("node:fs");
  const input = JSON.parse(fs.readFileSync("samples/08-locked-block.json", "utf8"));
  console.log(formatMarkdown(runSequence(input)));
})'
```

CLI 종료 코드: 정상(통과/경고) `0`, 전체 상태 오류 `2`, 사용법/파일/JSON 파싱 오류 `1`.

## 입력 구조

```json
{
  "lockedPolicy": "block",
  "clips": [
    { "id": "c1", "track": "V1", "start": 0, "duration": 4, "locked": false, "groupId": "g1" }
  ],
  "operations": [
    { "type": "single", "id": "c1" },
    { "type": "range", "targetId": "c2" }
  ]
}
```

### 클립 필드

| 필드 | 필수 | 설명 |
|---|---|---|
| `id` | 예 | 비어 있지 않은 문자열, 전체 클립에서 유일해야 함 |
| `track` | 예 | 비어 있지 않은 트랙 식별자 문자열 |
| `start` | 예 | 0 이상의 유한 숫자(초) |
| `duration` | 예 | 0보다 큰 유한 숫자(초) |
| `locked` | 아니오 | 불리언, 생략 시 `false` |
| `groupId` | 아니오 | 문자열 또는 `null`, 생략 시 `null` |

입력 검증 오류가 하나라도 있으면 연산을 수행하지 않고 `status: "error"`와 `inputErrors`를 반환한다.
대표 입력 오류 코드: `오류_입력형식`, `오류_잠금정책`, `오류_클립필드`, `오류_중복클립ID`.

### 잠금 정책 (`lockedPolicy`)

| 값 | 동작 |
|---|---|
| `block` (기본) | 잠긴 클립을 선택에서 제외하고 `경고_잠긴클립제외` 발생 |
| `include` | 잠긴 클립을 경고 없이 포함 |
| `warn` | 잠긴 클립을 포함하되 `경고_잠긴클립포함` 발생 |

### 연산 목록

| `type` | 추가 필드 | 동작 |
|---|---|---|
| `single` | `id` | 기존 선택을 대상 하나로 교체, 앵커를 대상으로 이동 |
| `toggle` | `id` | 선택돼 있으면 제거, 아니면 추가, 앵커를 대상으로 이동 |
| `range` | `targetId` | 현재 앵커부터 대상까지 범위 선택으로 교체, 앵커 유지 |
| `selectAll` | 없음 | 모든 클립을 대상으로 선택 교체, 앵커 유지 |
| `clear` | 없음 | 선택과 앵커를 모두 비움 |
| `trackAll` | `track` | 해당 트랙 클립만 선택 교체, 앵커는 트랙 내 첫 선택 클립(없으면 `null`) |
| `groupExpand` | `groupId` | 해당 그룹 클립만 선택 교체, 앵커는 그룹 내 첫 선택 클립(없으면 `null`) |

## 정규 타임라인 순서

- 트랙 순서: `clips` 배열에서 해당 트랙이 **처음 등장한 순서**
- 트랙 내부 순서: `start` 오름차순, 시작 시각이 같으면 `id` 사전순
- 모든 선택 집합 스냅샷과 `added`/`removed`는 이 정규 순서로 정렬된다.

## 판정 규칙

### 범위 선택과 트랙 경계

- 앵커는 직전 `single`/`toggle`이 가리킨 클립이며, `range`는 앵커를 **유지**한다.
- 앵커가 없으면 `오류_앵커없음`, 대상이 없으면 `오류_존재하지않는클립`이며 상태는 변하지 않는다.
- 앵커와 대상의 정규 타임라인 인덱스 사이(양 끝 포함)에 있는 모든 클립이 후보가 된다.
- 같은 트랙이면 두 클립 사이의 같은 트랙 클립만 선택된다.
- 트랙이 다르면 **트랙 경계를 넘는 범위**로 보고, 앵커 트랙의 앵커 이후 클립·중간 트랙 전체·
  대상 트랙의 대상 이전 클립까지 포함한다. 앵커 이전/대상 이후 클립은 제외되며
  `통과_트랙경계범위` 사유가 추가된다.
- 잠금 정책에 따라 후보 중 잠긴 클립이 제외/포함되며 경고가 붙는다.

### 앵커 유지·이동 규칙

| 연산 | 앵커 결과 |
|---|---|
| `single` | 대상 클립 id (잠금으로 선택이 비어도 클릭한 대상으로 이동) |
| `toggle` | 대상 클립 id (제거/차단이어도 대상으로 이동) |
| `range` | 기존 앵커 유지 |
| `selectAll` | 기존 앵커 유지 |
| `clear` | `null` |
| `trackAll` | 해당 트랙에서 정규 순서상 첫 번째로 선택된 클립, 없으면 `null` |
| `groupExpand` | 해당 그룹에서 정규 순서상 첫 번째로 선택된 클립, 없으면 `null` |
| 오류 연산 | 이전 선택·앵커 그대로 유지 |

### 그룹 상태

그룹에 속한 클립마다 선택 여부를 세어 다음 상태를 매 스냅샷에 기록한다.

- `전부`: 그룹의 모든 클립이 선택됨 (`selected === total`)
- `일부`: 일부만 선택됨 (`0 < selected < total`)
- `없음`: 하나도 선택되지 않음 (`selected === 0`)

`groupExpand` 결과가 `일부`이면 `경고_그룹일부선택`, `없음`이면 `경고_그룹선택없음`이 발생한다.
`전부`이면 `통과_그룹전체선택`이 추가된다.

### 오류·경고·통과 분류

- 각 연산은 `reasons: [{ severity, code, message, ... }]`를 가지며 `codes`는 코드 문자열 배열이다.
- 연산 상태는 `error` > `warning` > `pass` 우선순위로 결정된다.
- 오류 연산은 선택 집합과 앵커를 변경하지 않는다.
- 전체 상태는 모든 연산 중 가장 높은 심각도이며, 오류가 없으면 `ok: true`다.
- 입력 검증 오류가 있으면 연산 결과 없이 전체 상태가 `error`, `ok: false`가 된다.

### 사유 코드 목록

| 분류 | 코드 |
|---|---|
| 통과 | `통과_단일선택`, `통과_토글선택_추가`, `통과_토글선택_해제`, `통과_범위선택`, `통과_트랙경계범위`, `통과_전체선택`, `통과_선택해제`, `통과_트랙전체선택`, `통과_그룹확장선택`, `통과_그룹전체선택` |
| 경고 | `경고_잠긴클립제외`, `경고_잠긴클립포함`, `경고_그룹일부선택`, `경고_그룹선택없음` |
| 오류 | `오류_존재하지않는클립`, `오류_존재하지않는트랙`, `오류_존재하지않는그룹`, `오류_앵커없음`, `오류_알수없는연산`, `오류_연산형식`, `오류_입력형식`, `오류_중복클립ID`, `오류_클립필드`, `오류_잠금정책` |

## 출력 구조

### JSON (`formatJson` / `runSequence` 반환값)

```json
{
  "ok": true,
  "status": "pass | warning | error",
  "lockedPolicy": "block",
  "trackOrder": ["V1", "V2"],
  "inputErrors": [],
  "operations": [
    {
      "index": 0,
      "type": "single",
      "op": { "type": "single", "id": "c1" },
      "status": "pass",
      "reasons": [{ "severity": "pass", "code": "통과_단일선택", "message": "..." }],
      "codes": ["통과_단일선택"],
      "selection": ["c1"],
      "anchor": "c1",
      "added": ["c1"],
      "removed": [],
      "lockedExcluded": [],
      "lockedIncluded": [],
      "groupStates": { "g1": { "state": "일부", "selected": 1, "total": 2 } },
      "meta": {},
      "snapshot": {
        "index": 0,
        "type": "single",
        "status": "pass",
        "codes": ["통과_단일선택"],
        "selection": ["c1"],
        "anchor": "c1",
        "groups": { "g1": { "state": "일부", "selected": 1, "total": 2 } }
      }
    }
  ],
  "snapshots": [],
  "summary": {
    "operationCount": 1,
    "pass": 1,
    "warning": 0,
    "error": 0,
    "inputErrorCount": 0,
    "finalSelection": ["c1"],
    "finalAnchor": "c1",
    "finalGroups": {}
  }
}
```

- `snapshots`는 각 연산 직후의 선택 집합·앵커·그룹 상태만 담은 축약 배열이다.
- `operations[].meta`에는 범위 정보(`range`), 그룹 정보(`group`), 트랙/클립 id 등 연산별 부가 정보가 들어간다.
- 입력 오류 시에는 `operations`와 `snapshots`가 빈 배열이고 `inputErrors`에 상세가 담긴다.

### 마크다운 (`formatMarkdown`)

- 전체 상태, 잠금 정책, 트랙 순서, 연산 수 통계, 최종 선택/앵커/그룹 상태
- 입력 오류 목록(있는 경우)
- 연산별 요약 표: 인덱스, 연산, 상태, 사유 코드, 선택 집합, 앵커, 그룹 상태
- 연산별 판정 상세: 사유 메시지, 추가/제거, 그룹 상태, 스냅샷 JSON 코드 블록

## 합성 샘플

| 파일 | 시나리오 | 기대 상태 |
|---|---|---|
| `samples/01-single.json` | 단일 선택 | 통과 |
| `samples/02-toggle.json` | 토글 추가·해제 | 통과 |
| `samples/03-range.json` | 같은 트랙/트랙 경계 범위 | 통과 |
| `samples/04-select-all.json` | 전체 선택(`include`) | 통과 |
| `samples/05-clear.json` | 선택 해제 | 통과 |
| `samples/06-track-all.json` | 트랙 전체 선택 | 통과 |
| `samples/07-group-expand.json` | 그룹 확장·부분 선택 | 경고 |
| `samples/08-locked-block.json` | 잠긴 클립 차단 | 경고 |
| `samples/09-unknown-id.json` | 존재하지 않는 id 오류 | 오류 |
| `samples/10-duplicate-id.json` | 중복 id 입력 오류 | 오류 |

## 테스트

`node --test`로 75개 테스트를 실행한다. 입력 검증, 각 연산, 범위/트랙 경계, 잠금 정책,
그룹 상태, 출력 포맷, CLI, 샘플 10건을 검증한다.

## 한계

- 프로토타입이며 합성 데이터만 다룬다. 실제 미디어 디코딩·렌더링·저장은 하지 않는다.
- 클립 추가/삭제/이동/잠금 변경 연산은 없고, 입력 시점의 정적 클립 목록만 사용한다.
- 트랙 순서는 별도 트랙 메타데이터가 아니라 `clips` 배열의 첫 등장 순서로 결정된다.
- 범위 선택의 트랙 경계 정책은 "정규 타임라인 순서상 양 끝 포함" 한 가지로 고정되어 있으며
  UI별 다른 정책(트랙별 클램프 등)은 옵션으로 분리되어 있지 않다.
- 실행 취소/다시 실행, 다중 사용자, 성능 최적화, 대용량 타임라인은 고려하지 않았다.
- 결과는 제안용이며 검수 후 반영을 전제로 한다.
