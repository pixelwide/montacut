# 몬타컷 클립 그룹·잠금 전파 정합 검사기 프로토타입

의존성 없는 Node.js ESM 순수 모듈로 만든 합성 타임라인 정합 검사기다.
클립 그룹 이동/트림, 클립 삭제, 잠금 토글, 그룹 해제, 개별 클립 이동 요청을 받아
그룹 오프셋 보존·잠금 차단·링크 오디오 동반 이동·경계/겹침 충돌·불변식을 검사하고,
적용 결과 JSON 또는 마크다운 요약을 출력한다.

합성 데이터만 사용하며 결과는 제안용이다.

## 실행

```bash
# 전체 단위 테스트 (node:test)
node --test

# 샘플 12건 평가 + out/ 결과 파일 생성
node scripts/run-samples.js
# 또는 npm run samples

# 단일 입력 파일 평가 (JSON 출력)
node src/cli.js samples/01-normal-group-move.json --format json

# 단일 입력 파일 평가 (마크다운 출력)
node src/cli.js samples/01-normal-group-move.json --format markdown
```

Node 20+ (개발 환경 Node 26.8.1)에서 동작하며 외부 패키지는 사용하지 않는다.

## 파일 구성

| 경로 | 역할 |
| --- | --- |
| `src/reasons.js` | 사유 코드와 한국어 메시지 |
| `src/model.js` | 타임라인 정규화, 구조 검증, 레이아웃 불변식 검사 |
| `src/checker.js` | 연산 평가 및 원자적 적용, 결과 객체 생성 |
| `src/markdown.js` | 결과의 마크다운 요약 변환 |
| `src/cli.js` | JSON 입력 파일 CLI |
| `scripts/run-samples.js` | 샘플 일괄 실행 및 `out/` 산출 |
| `samples/*.json` | 합성 샘플 12건 (각 파일에 `expected` 포함) |
| `test/*.test.js` | node:test 단위 테스트 |

## 입력 구조

입력 JSON 은 `{ "timeline": {...}, "operation": {...} }` 형태다.

### timeline

```json
{
  "tracks": [
    { "id": "video-1", "name": "Video 1", "length": 30 }
  ],
  "clips": [
    {
      "id": "v1",
      "trackId": "video-1",
      "start": 2,
      "duration": 4,
      "groupId": "g1",
      "locked": false,
      "linkedAudioId": "a1"
    }
  ],
  "groups": [
    { "id": "g1", "clipIds": ["v1"] }
  ]
}
```

- 트랙 유효 범위는 `[0, length]` 이다. 클립은 `0 <= start` 이고 `start + duration <= length` 여야 한다.
- 클립 필드: `id`, `trackId`(`track` 별칭 허용), `start`, `duration`, `groupId`(기본 `null`),
  `locked`(기본 `false`), `linkedAudioId`(기본 `null`).
- `groups` 는 선택 항목이다. 생략하면 클립의 `groupId` 로 그룹을 도출한다.
  명시하면 구성원 목록의 정합성(빈 그룹, 중복 소속, 존재하지 않는 클립 참조,
  클립 `groupId` 와의 불일치)을 검사한다.
- `linkedAudioId` 는 같은 타임라인의 다른 클립을 가리켜야 하며 자기 자신은 안 된다.
  링크는 한 단계만 따라가며, 링크 오디오의 트랙은 이동하지 않고 시작 시간만 동반 이동한다.

### operation

| `type` | 필드 | 의미 |
| --- | --- | --- |
| `group.move` | `groupId`, `deltaStart`, `deltaTrack`(정수, 기본 0) | 그룹 전체를 같은 델타로 이동 |
| `group.trim` | `groupId`, `edge`(`start`/`end`), `delta`(0 아님) | 그룹 경계 트림 |
| `clip.delete` | `clipId` | 개별 클립 삭제 |
| `lock.toggle` | `clipId`, `locked`(선택 불리언) | 잠금 설정 또는 토글 |
| `group.ungroup` | `groupId` | 그룹 해제 |
| `clip.move` | `clipId`, `deltaStart`, `deltaTrack`(정수, 기본 0) | 그룹 해제된 개별 클립 이동 |

`clip.move` 는 지시서의 5개 연산에 더해 "그룹 해제 후 개별 연산 허용"을 검증하기 위한 확장 연산이다.

## 판정 규칙

### 그룹 이동 (`group.move`)

- 그룹의 모든 클립이 같은 `deltaStart`/`deltaTrack` 만큼 이동하므로 상대 오프셋이 보존된다.
- 그룹 밖의 링크 오디오는 `deltaStart` 만큼 동반 이동한다(경고 `LINKED_AUDIO_MOVED`).
  링크 오디오가 이미 그룹 안에 있으면 중복 이동하지 않는다.
- 링크 오디오가 잠겨 있으면 오류 `LOCKED_LINKED_AUDIO` 로 차단한다.
- 그룹 구성원 중 하나라도 잠겨 있으면 오류 `LOCKED_CLIP_BLOCKS_GROUP` 로 차단한다.
- 이동 결과가 음수 시작(`NEGATIVE_START`), 트랙 경계 초과(`TRACK_BOUNDARY_EXCEEDED`),
  같은 트랙 겹침(`OVERLAP_CONFLICT`), 트랙 이동 범위 초과(`TRACK_SHIFT_OUT_OF_RANGE`)이면 오류다.

### 그룹 트림 (`group.trim`)

- `edge: "start"`: 그룹 최소 시작을 가진 선두 클립(들)의 길이를 `delta` 만큼 줄이고,
  그룹의 모든 클립을 `delta` 만큼 이동한다. 선두 클립의 끝은 유지되고 나머지 클립은 상대 오프셋을 유지한다.
  그룹 밖 링크 오디오도 `delta` 만큼 동반 이동한다.
- `edge: "end"`: 그룹 최대 끝을 가진 후미 클립(들)의 길이를 `delta` 만큼 늘린다. 시작 이동은 없다.
- 결과 길이가 0 이하이면 `TRIM_INVALID_DURATION`, 잠긴 클립이 있으면 `LOCKED_CLIP_BLOCKS_GROUP`.
- 트림 결과도 이동과 동일한 레이아웃 불변식을 검사한다.

### 잠금 (`lock.toggle`, `clip.delete`, `clip.move`)

- `group.move`/`group.trim` 은 잠긴 클립이 하나라도 있으면 차단된다.
- `clip.delete` 와 `clip.move` 는 대상 클립이 잠겨 있으면 `LOCKED_CLIP` 오류다.
- `group.ungroup` 은 타이밍을 바꾸지 않으므로 잠긴 클립이 있어도 허용된다.
- 그룹 소속 클립을 잠그면 경고 `GROUP_LOCK_IMPACT` 를 낸다.
- 그룹 소속 클립은 `clip.move` 로 개별 이동할 수 없고 `CLIP_IN_GROUP` 오류가 난다.
  `group.ungroup` 후에는 개별 이동이 허용된다.

### 삭제 (`clip.delete`)

- 대상 클립을 제거하고 경고 `CLIP_DELETED` 를 낸다.
- 삭제된 클립을 가리키던 다른 클립의 `linkedAudioId` 를 `null` 로 만들고
  `LINKED_AUDIO_DETACHED` 경고를 낸다. 삭제 대상이 링크 오디오를 가지고 있던 경우에도 같은 경고를 낸다.
- 그룹의 마지막 구성원이 삭제되면 그룹이 제거되고 `GROUP_REMOVED_EMPTY` 경고를 낸다.

### 그룹 해제 (`group.ungroup`)

- 구성원의 `groupId` 를 `null` 로 만들고 그룹을 제거하며 `GROUP_DISSOLVED` 경고를 낸다.
- 해제 후에는 개별 `clip.move`, `clip.delete`, `lock.toggle` 이 가능하다.

### 구조 오류와 원자성

- 빈 그룹(`EMPTY_GROUP`), 중복 소속(`DUPLICATE_MEMBERSHIP`), 존재하지 않는 클립 참조(`UNKNOWN_CLIP_REF`),
  존재하지 않는 그룹/트랙/링크 오디오 참조, 클립-그룹 불일치, 중복 ID 등은 입력 검증 단계에서 오류로 처리한다.
- 연산은 원자적이다. 오류가 하나라도 있으면 `applied: false` 이고 `after` 는 `before` 와 동일하다(부분 적용 금지).
- 성공 시에도 적용 후 타임라인에 대해 겹침 없음·음수 시작 없음·트랙 경계 준수를 다시 검사한다.

### 상태 분류

- `error`: 오류가 1개 이상. `applied: false`.
- `warning`: 오류는 없고 경고가 1개 이상. `applied: true`.
- `pass`: 오류·경고 모두 없음. `applied: true`.
- `reasonCode` 는 첫 번째 오류, 없으면 첫 번째 경고, 둘 다 없으면 `PASS` 다.
- 모든 사유 코드와 한국어 설명은 `src/reasons.js` 에 있다.

## 출력 구조

`evaluateOperation(timeline, operation)` 및 CLI JSON 출력은 다음 필드를 가진다.

```json
{
  "operation": { "type": "group.move", "groupId": "g1", "deltaStart": 5, "deltaTrack": 0 },
  "status": "pass",
  "applied": true,
  "reasonCode": "PASS",
  "message": "연산이 정상 적용되었습니다.",
  "errors": [],
  "warnings": [],
  "before": { "tracks": [], "clips": [], "groups": [] },
  "after": { "tracks": [], "clips": [], "groups": [] },
  "changedClipIds": ["v1", "v2"],
  "summary": {
    "errorCount": 0,
    "warningCount": 0,
    "beforeClipCount": 2,
    "afterClipCount": 2,
    "beforeGroupCount": 1,
    "afterGroupCount": 1
  }
}
```

- 각 오류/경고 항목은 `{ code, message, ... }` 이며 `clipId`, `clipIds`, `groupId`, `trackId` 등
  관련 식별자를 함께 담는다.
- `after` 의 `groups` 는 클립의 `groupId` 에서 도출하며 빈 그룹은 제거한다.
- `formatMarkdown(result)` 는 상태·판정 코드·적용 여부·오류/경고 목록·변경 클립·전후 요약·
  적용 후 클립/그룹 표·연산 요청 JSON 을 포함한 마크다운을 반환한다.

## 샘플

`samples/` 에 합성 샘플 12건이 있다.

1. `01-normal-group-move.json` — 정상 그룹 이동
2. `02-locked-group-move.json` — 잠금 차단 및 부분 적용 금지
3. `03-linked-audio-move.json` — 링크 오디오 동반 이동
4. `04-overlap-conflict.json` — 겹침 충돌
5. `05-ungroup.json` — 그룹 해제
6. `06-empty-group.json` — 빈 그룹
7. `07-duplicate-membership.json` — 중복 소속
8. `08-boundary-exceeded.json` — 트랙 경계 초과
9. `09-after-ungroup-clip-move.json` — 그룹 해제 후 개별 이동
10. `10-trim-normal.json` — 정상 그룹 트림
11. `11-trim-invalid-duration.json` — 트림 결과 길이 0 이하
12. `12-delete-clip.json` — 클립 삭제

`node scripts/run-samples.js` 는 각 샘플의 `expected` 와 실제 판정을 비교해 콘솔에 요약을 출력하고,
`out/*.result.json`, `out/results.json`, `out/summary.md` 를 생성한다.

## 한계

- 합성 타임라인 전용이며 실제 몬타컷 프로젝트/미디어 파일과 연동하지 않는다.
- 트랙은 단일 시간축 `[0, length]` 만 지원하고 트랙별 오프셋·중첩 트랙·전환 효과는 모델링하지 않는다.
- 링크 오디오는 한 단계 참조만 따르며, 오디오 자체의 길이 조정이나 파형/페이드 전파는 다루지 않는다.
- 그룹 트림은 시작/끝 경계 단위의 단순 규칙만 구현하며, 내부 클립 경계 트림이나 리플 편집은 지원하지 않는다.
- 겹침 검사는 같은 트랙의 반열린 구간 `[start, start+duration)` 기준이다. 끝과 시작이 맞닿으면 겹치지 않는다.
- 연산 기록(undo/redo), 다중 연산 배치, 동시성 충돌 해결은 범위 밖이다.
- 결과는 제안용이며 검수 후 반영을 전제로 한다.
