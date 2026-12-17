# 몬타컷 타임라인 복사·붙여넣기·복제 연산 정합 검사기 프로토타입

의존성 없는 Node.js ESM 순수 모듈로 만든 합성 타임라인 정합 검사기다.
합성 타임라인 클립 목록과 클립보드 페이로드, 붙여넣기 요청을 입력받아
겹침·잠긴 트랙 침범·음수 프레임·소스 구간 역전·그룹 관계·삽입 리플 이동량·
덮어쓰기 분할 구간·ID 충돌·클립보드 만료/빈 페이로드를 검사하고,
오류/경고/통과 판정과 사유 코드(한국어), 연산 후 타임라인 요약을 JSON 또는 마크다운으로 출력한다.

합성 데이터만 사용하며 결과는 제안용이다(검수 후 반영 전제).

## 실행

```bash
# 전체 단위 테스트 (node:test)
node --test

# 샘플 12건 일괄 평가 + out/ 결과 파일 생성
node scripts/run-samples.js
# 또는 npm run samples

# 단일 입력 파일 평가 (JSON 출력)
node src/cli.js samples/01-overwrite-pass.json --format json

# 단일 입력 파일 평가 (마크다운 출력)
node src/cli.js samples/10-overwrite-split-warning.json --format markdown
```

Node 20+ (개발 환경 Node 26.8.1)에서 동작하며 외부 패키지는 사용하지 않는다.

## 파일 구성

| 경로 | 역할 |
| --- | --- |
| `package.json` | ESM 설정 및 `test`, `samples` 스크립트 |
| `src/reasons.js` | 사유 코드와 한국어 메시지 |
| `src/model.js` | 타임라인 정규화, 구조 검증, 요약, 구간 병합/차감/겹침 유틸 |
| `src/checker.js` | 붙여넣기 연산 평가, 모드별 후보 타임라인 구성, 판정 생성 |
| `src/markdown.js` | 평가 결과의 마크다운 요약 변환 |
| `src/expectations.js` | 샘플 `expected`와 결과 비교 |
| `src/cli.js` | JSON 입력 파일 CLI (`--format json|markdown`) |
| `scripts/run-samples.js` | 샘플 일괄 실행 및 `out/` 산출 |
| `samples/*.json` | 합성 샘플 12건 (각 파일에 `expected` 포함) |
| `test/*.test.js` | node:test 단위 테스트 |
| `test-support/helpers.js` | 테스트용 합성 데이터 헬퍼 |
| `README.md` | 사용법·입출력 구조·판정 규칙·한계 |
| `DONE.md` | 완료 보고 |

## 입력 구조

입력 JSON 은 `{ "timeline": {...}, "clipboard": {...}, "request": {...} }` 형태다.
모든 프레임/소스 값은 정수 프레임이다.

### timeline

```json
{
  "tracks": [
    { "id": "video-1", "name": "Video 1", "locked": false },
    { "id": "video-2", "name": "Video 2", "locked": true }
  ],
  "clips": [
    {
      "id": "a1",
      "trackId": "video-1",
      "start": 0,
      "end": 10,
      "sourceIn": 0,
      "sourceOut": 10,
      "groupId": null,
      "locked": false
    }
  ]
}
```

- `start`/`end`: 타임라인 프레임 구간 `[start, end)`. `end > start` 여야 한다.
- `sourceIn`/`sourceOut`: 원본 소스 구간. `sourceIn < sourceOut` 여야 한다.
- `groupId`: 같은 그룹으로 묶인 클립은 같은 문자열 ID를 가진다. 없으면 `null`.
- `locked`(트랙): `true` 이면 해당 트랙은 잠긴 트랙으로 붙여넣기 침범 시 오류.
- `locked`(클립): `true` 이면 덮어쓰기/리플로 변경될 때 오류.

### clipboard

```json
{
  "clips": [
    {
      "id": "c1",
      "trackId": "video-1",
      "start": 0,
      "end": 10,
      "sourceIn": 100,
      "sourceOut": 110,
      "groupId": null,
      "locked": false
    }
  ],
  "anchorFrame": 0,
  "copiedAt": 1000,
  "expiresAt": 5000
}
```

- `clips`: 복사된 클립 목록. 비어 있거나 없으면 `EMPTY_CLIPBOARD`.
- `anchorFrame`: 붙여넣기 기준 앵커 프레임. 요청의 `targetFrame` 이 이 앵커에 대응한다.
- `copiedAt`: 복사 시각(epoch ms, 숫자). 필수.
- `expiresAt`(선택): 만료 시각(epoch ms). `now > expiresAt` 이면 만료.
- `ttlMs`(선택): 복사 후 유효 시간(ms). `now - copiedAt > ttlMs` 이면 만료.
- `clips[].trackId` 는 타임라인의 트랙 ID를 참조한다(트랙 오프셋 계산 기준).

### request

```json
{
  "targetFrame": 10,
  "trackOffset": 0,
  "mode": "overwrite",
  "idRule": { "strategy": "suffix", "suffix": "-p" },
  "now": 2000
}
```

- `targetFrame`: 앵커를 옮길 대상 프레임. 이동량 `delta = targetFrame - anchorFrame`.
- `trackOffset`(기본 0): 붙여넣을 트랙 인덱스 오프셋(정수). 범위를 벗어나면 `TRACK_SHIFT_OUT_OF_RANGE`.
- `mode`: `overwrite` | `ripple-insert` | `duplicate`.
- `idRule`: 새 클립 ID 생성 규칙.
  - `{ "strategy": "suffix", "suffix": "-copy" }` (기본값: suffix `-copy`)
  - `{ "strategy": "prefix", "prefix": "copy-" }`
  - `{ "strategy": "template", "template": "{id}_{index}" }` (`{id}`, `{index}`, `{n}` 치환, index는 1부터)
  - `{ "strategy": "keep" }` (원본 ID 유지 → 기존 타임라인에 같은 ID가 있으면 충돌)
- `now`(선택): 만료 판정 시각(epoch ms). `pastedAt` 도 동일하게 인정.
  없으면 `copiedAt` 을 기준 시각으로 사용한다.

## 판정 규칙

### 공통 좌표 변환

- `delta = targetFrame - anchorFrame`
- 붙여넣은 클립: `start' = start + delta`, `end' = end + delta`, `sourceIn/sourceOut` 유지
- 트랙: `targetTrackIndex = sourceTrackIndex + trackOffset`
- 새 ID는 `idRule` 로 생성하며, 기존 타임라인 클립 ID 또는 다른 생성 ID와 겹치면 `ID_COLLISION`.

### 모드별 동작

1. **overwrite (덮어쓰기)**
   - 같은 트랙에서 붙여넣은 구간들이 기존 클립을 덮는다.
   - 기존 클립과 겹치면 겹친 구간을 제거하고 남은 구간을 계산한다.
     - 완전히 덮이면 제거(`removed`)
     - 한쪽만 남으면 트림(`trimmed`, 소스 구간은 1:1 프레임 매핑으로 보정)
     - 가운데가 덮여 두 구간이 남으면 분할(`split`, 첫 조각은 원래 ID 유지, 추가 조각은 `<id>__split2`, `<id>__split3` …)
   - 분할이 발생하면 `CLIP_SPLIT` 경고가 붙고 `checks.overwrite.affected[].remainingSegments` 에 남은 구간이 기록된다.
   - 잠긴 기존 클립이 제거/트림/분할되면 `LOCKED_CLIP_INTRUSION`.

2. **ripple-insert (삽입 리플)**
   - 붙여넣은 클립들의 전체 구간 `[insertionStart, insertionEnd)` 와 길이 `span` 을 계산한다.
   - 영향 트랙(붙여넣은 클립이 놓인 트랙)에서:
     - `end <= insertionStart` 인 클립은 유지
     - `start >= insertionStart` 인 클립은 `+span` 이동
     - `start < insertionStart < end` 로 삽입 지점을 가로지르는 클립은 `RIPPLE_CROSSING_CLIP`
   - 이동한 모든 클립의 이동량이 `span` 과 같은지 `checks.ripple.shiftConsistent` 로 검증한다.
   - 잠긴 기존 클립이 이동하면 `LOCKED_CLIP_INTRUSION`.

3. **duplicate (복제)**
   - 기존 클립을 변경하지 않고 새 ID의 클립을 추가한다.
   - 추가 후 같은 트랙에서 겹치면 `OVERLAP_CONFLICT`.

### 사후 검사

- **겹침**: 같은 트랙에서 `a.start < b.end && b.start < a.end` 이면 `OVERLAP_CONFLICT` (경계가 맞닿은 것은 허용).
- **잠긴 트랙 침범**: 붙여넣은 클립의 대상 트랙이 `locked` 이면 `LOCKED_TRACK_INTRUSION`.
- **음수 프레임**: 타임라인/클립보드/붙여넣은 클립의 프레임이 0 미만이면 `NEGATIVE_FRAME`.
- **소스 구간 역전**: `sourceIn >= sourceOut` 이면 `SOURCE_RANGE_INVERTED`.
- **그룹 관계**:
  - 붙여넣은 클립이 같은 `groupId` 를 가지면 모두 같은 `delta` 로 이동해야 하며, 아니면 `GROUP_OFFSET_BROKEN`.
  - 기존 그룹 구성원이 제거되거나 분할되면 `GROUP_RELATION_BROKEN`.
  - 기존 그룹 구성원의 시작점 이동량이 서로 달라지면(트림/리플 등) `GROUP_RELATION_BROKEN`.
  - 붙여넣은 그룹 ID가 기존 그룹 ID와 같으면 그룹이 합쳐지며 `GROUP_MERGED` 경고.
- **ID 충돌**: 기존 클립 ID 또는 생성 ID 중복 시 `ID_COLLISION`.
- **클립보드**: 비어 있으면 `EMPTY_CLIPBOARD`, `now > expiresAt` 또는 `now - copiedAt > ttlMs` 이면 `CLIPBOARD_EXPIRED`.
- **원자성**: 오류가 하나라도 있으면 `applied=false` 이고 `after` 는 `before` 와 동일하다. 경고만 있으면 적용된다(`applied=true`, `status="warning"`).

### 판정 상태

| status | 조건 |
| --- | --- |
| `pass` | 오류·경고 없음 |
| `warning` | 오류 없음, 경고 있음 |
| `error` | 오류 하나 이상 (`applied=false`) |

### 사유 코드

| 코드 | 수준 | 의미 |
| --- | --- | --- |
| `PASS` | pass | 정상 적용 |
| `INVALID_TIMELINE` | error | 타임라인 구조 오류 |
| `INVALID_TRACK` | error | 트랙 구조 오류 |
| `DUPLICATE_TRACK_ID` | error | 트랙 ID 중복 |
| `INVALID_CLIP` | error | 클립 구조 오류 |
| `DUPLICATE_CLIP_ID` | error | 클립 ID 중복 |
| `UNKNOWN_TRACK_REF` | error | 존재하지 않는 트랙 참조 |
| `INVALID_CLIP_NUMBER` | error | 프레임 값이 정수가 아님 |
| `INVALID_CLIP_RANGE` | error | `end <= start` |
| `NEGATIVE_FRAME` | error | 음수 프레임 |
| `SOURCE_RANGE_INVERTED` | error | `sourceIn >= sourceOut` |
| `EMPTY_CLIPBOARD` | error | 빈 클립보드 페이로드 |
| `INVALID_CLIPBOARD` | error | 클립보드 구조 오류 |
| `CLIPBOARD_EXPIRED` | error | 클립보드 만료 |
| `INVALID_REQUEST` | error | 붙여넣기 요청 오류 |
| `INVALID_ID_RULE` | error | ID 생성 규칙 오류 |
| `ID_COLLISION` | error | ID 충돌 |
| `TRACK_SHIFT_OUT_OF_RANGE` | error | 트랙 오프셋 범위 초과 |
| `LOCKED_TRACK_INTRUSION` | error | 잠긴 트랙 침범 |
| `LOCKED_CLIP_INTRUSION` | error | 잠긴 클립 변경 |
| `OVERLAP_CONFLICT` | error | 같은 트랙 겹침 |
| `RIPPLE_CROSSING_CLIP` | error | 삽입 지점을 가로지르는 클립 |
| `RIPPLE_SHIFT_MISMATCH` | error | 리플 이동량 불일치 |
| `GROUP_OFFSET_BROKEN` | error | 붙여넣은 그룹 오프셋 깨짐 |
| `GROUP_RELATION_BROKEN` | error | 기존 그룹 관계 깨짐 |
| `CLIP_SPLIT` | warning | 덮어쓰기로 클립 분할 |
| `GROUP_MERGED` | warning | 기존 그룹과 합쳐짐 |

## 출력 구조

`evaluatePaste({ timeline, clipboard, request })` 결과(CLI JSON 출력)는 다음 형태다.

```json
{
  "status": "pass | warning | error",
  "reasonCode": "PASS",
  "message": "한국어 설명",
  "applied": true,
  "operation": {
    "mode": "overwrite",
    "targetFrame": 10,
    "trackOffset": 0,
    "idRule": { "strategy": "suffix", "suffix": "-p" },
    "delta": 10,
    "now": 2000
  },
  "errors": [{ "code": "...", "message": "..." }],
  "warnings": [{ "code": "...", "message": "..." }],
  "checks": {
    "clipboard": { "empty": false, "expired": false, "clipsCount": 1, "anchorFrame": 0, "delta": 10 },
    "overlap": { "ok": true, "pairs": [] },
    "lockedTracks": { "ok": true, "hits": [] },
    "lockedClips": { "ok": true, "hits": [] },
    "negativeFrames": { "ok": true, "hits": [] },
    "sourceRange": { "ok": true, "hits": [] },
    "groups": { "ok": true, "preserved": [], "broken": [], "merged": [] },
    "ripple": {
      "mode": false, "insertionStart": null, "insertionEnd": null, "span": null,
      "expectedShift": null, "shifted": [], "shiftConsistent": true, "mismatches": []
    },
    "overwrite": { "affected": [], "splitCount": 0, "trimmedCount": 0, "removedCount": 0 },
    "ids": { "ok": true, "generated": [], "collisions": [] }
  },
  "pasted": [
    { "id": "c1-p", "sourceId": "c1", "trackId": "video-1", "start": 10, "end": 20,
      "sourceIn": 100, "sourceOut": 110, "groupId": null, "locked": false }
  ],
  "before": { "clipCount": 4, "trackCount": 2, "groupCount": 0, "tracks": [], "clips": [], "groups": [] },
  "after": { "clipCount": 4, "trackCount": 2, "groupCount": 0, "tracks": [], "clips": [], "groups": [] },
  "summary": {
    "pastedCount": 1, "pastedAppliedCount": 1, "generatedIdCount": 1,
    "splitCount": 0, "trimmedCount": 0, "removedCount": 1, "shiftedCount": 0,
    "clipCountBefore": 4, "clipCountAfter": 4, "errorCount": 0, "warningCount": 0
  }
}
```

- `before`/`after`: 트랙 수·클립 수·그룹 수와 정렬된 클립/트랙/그룹 요약. 오류 시 `after` 는 `before` 와 같다.
- `pasted`: 요청으로 생성된 붙여넣기 클립(오류 시에도 계산 가능한 경우 포함). `pastedCount` 는 생성 시도 수, `pastedAppliedCount` 는 실제 적용 수.
- 마크다운 출력은 동일 결과를 요약 표와 사유 목록으로 렌더링하며, `checks.overwrite.affected` 의 분할 구간과 `checks.ripple.shifted` 의 이동 내역을 표로 보여준다.

## 샘플

| 파일 | 시나리오 | 기대 판정 |
| --- | --- | --- |
| `01-overwrite-pass.json` | 정상 덮어쓰기(전체 덮어쓰기) | pass / `PASS` |
| `02-ripple-insert-pass.json` | 삽입 리플(뒤 클립 +5) | pass / `PASS` |
| `03-duplicate-pass.json` | 복제(겹침 없음) | pass / `PASS` |
| `04-overlap-error.json` | 겹침 | error / `OVERLAP_CONFLICT` |
| `05-locked-track-error.json` | 잠금 트랙 침범 | error / `LOCKED_TRACK_INTRUSION` |
| `06-group-broken-error.json` | 그룹 깨짐 | error / `GROUP_RELATION_BROKEN` |
| `07-id-collision-error.json` | ID 충돌 | error / `ID_COLLISION` |
| `08-empty-clipboard-error.json` | 빈 클립보드 | error / `EMPTY_CLIPBOARD` |
| `09-expired-clipboard-error.json` | 클립보드 만료 | error / `CLIPBOARD_EXPIRED` |
| `10-overwrite-split-warning.json` | 덮어쓰기 부분 겹침 분할 | warning / `CLIP_SPLIT` |
| `11-negative-frame-error.json` | 음수 프레임 | error / `NEGATIVE_FRAME` |
| `12-source-inverted-error.json` | 소스 구간 역전 | error / `SOURCE_RANGE_INVERTED` |

## 한계

- 합성 데이터 전용 프로토타입이며 실제 몬타컷 서비스·포맷과 연동하지 않는다.
- 프레임 값은 정수만 지원한다(비정수는 오류). 타임라인/소스 프레임 매핑은 1:1로 가정하므로
  클립 길이와 소스 구간 길이가 다른 경우 트림/분할 시 소스 구간이 클립 길이에 맞춰 재계산된다.
- 클립보드의 `trackId` 는 대상 타임라인의 트랙 ID와 일치해야 한다(타 트랙 목록 프로젝트 간 매핑은 지원하지 않음).
- 리플 삽입은 삽입 구간 전체 길이를 하나의 `span` 으로 보고 영향 트랙의 뒤 클립을 일괄 이동한다.
  삽입 지점을 가로지르는 클립은 분할하지 않고 오류로 처리한다.
- 덮어쓰기 분할로 새로 생긴 조각 ID(`__splitN`)는 기존 ID와 충돌하지 않도록 번호를 올려 회피한다.
- 그룹 관계는 `groupId` 문자열과 구성원의 상대 시작점 오프셋으로만 판정하며, 링크 오디오·키프레임 등
  다른 속성의 동반 이동은 다루지 않는다.
- 잠금은 트랙 단위(`tracks[].locked`)와 클립 단위(`clips[].locked`)만 지원한다.
- 클립보드 만료 판정은 `request.now`(또는 `pastedAt`)가 없으면 `copiedAt` 을 현재 시각으로 간주한다.
- 출력은 제안용이며 실제 반영은 검수 후 이루어진다.
