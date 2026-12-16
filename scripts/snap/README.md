# cb-montasnap — 몬타컷 타임라인 스냅·겹침 해결 검사기 프로토타입

실제 편집기 코드를 건드리지 않고, 클립 이동·트림 시 **스냅 지점 계산**과 **겹침 해결 정책**을 합성 데이터로 검증하는 의존성 없는 Node ESM 순수 모듈입니다. 결과는 제안용이며 검수 후 반영됩니다.

- 런타임 의존성: 없음 (Node 내장 모듈만 사용)
- 테스트: `node --test` (73개)
- 데이터: 전부 합성(synthetic)

## 파일 구조

| 경로 | 역할 |
| --- | --- |
| `src/constants.js` | 트랙 종류, 정책, 최소 길이(100ms), 스냅 사유 라벨·우선순위 |
| `src/validate.js` | 입력 스키마 검증과 한국어 `ValidationError` |
| `src/snap.js` | 스냅 후보 생성, 최근접 후보 선택, 동률 우선순위 |
| `src/overlap.js` | reject / push / trim-neighbor 겹침 해결 |
| `src/move.js` | 이동 요청 오케스트레이션(잠금·음수·스냅·겹침) |
| `src/summary.js` | 정책별 비교 요약 JSON·마크다운 생성 |
| `src/index.js` | 공개 API 재수출 |
| `samples/` | 합성 샘플 3건(JSON) |
| `scripts/generate-summary.js` | `summary.json`, `SUMMARY.md` 생성 스크립트 |
| `summary.json`, `SUMMARY.md` | 정책별 비교표 결과물 |
| `test/` | `node --test` 단위 테스트 5개 파일 + 헬퍼 |
| `test-output.txt` | 테스트 실행 증거 |

## 빠른 사용

```js
import { moveClip } from './src/index.js';

const result = moveClip({
  tracks: [{ id: 'v1', kind: 'video' }],
  clips: [
    { id: 'a', trackId: 'v1', startMs: 0, durationMs: 1000, locked: false },
    { id: 'b', trackId: 'v1', startMs: 1000, durationMs: 1000, locked: false },
  ],
  request: {
    clipId: 'a',
    proposedStartMs: 500,
    snapThresholdMs: 100,
    playheadMs: 0,
    markers: [],
    policy: 'push',
  },
});

console.log(result.ok, result.reason, result.clips);
```

## 입력 스키마

```json
{
  "tracks": [{ "id": "v1", "kind": "video" }],
  "clips": [
    { "id": "a", "trackId": "v1", "startMs": 0, "durationMs": 1000, "locked": false }
  ],
  "request": {
    "clipId": "a",
    "proposedStartMs": 500,
    "snapThresholdMs": 100,
    "playheadMs": 0,
    "markers": [1200],
    "policy": "reject"
  }
}
```

- `tracks[].kind`: `video` | `audio` | `subtitle`
- `clips[].locked`: 생략 시 `false`
- `request.playheadMs`: 생략/null 가능
- `request.markers`: 생략 시 `[]`, 0 이상의 숫자 배열
- `request.policy`: `reject`(기본값) | `push` | `trim-neighbor`
- 구조·타입·음수 클립 시작·duration 0 이하·잘못된 트랙/클립 참조는 한국어 메시지의 `ValidationError`(code 포함)로 거부됩니다.

## 스냅 규칙

후보는 **플레이헤드, 마커, 같은 트랙 다른 클립의 시작/끝, 0 지점**입니다. 이동 클립 자신과 다른 트랙 클립은 제외합니다.

1. `|후보 - proposedStartMs| <= snapThresholdMs`인 후보만 대상으로 합니다.
2. 거리가 가장 가까운 후보를 선택합니다.
3. 동률이면 **플레이헤드 > 마커 > 클립 경계(시작/끝) > 0 지점** 우선순위를 적용합니다.
4. 반환값: `snapped`, `startMs`, `candidateMs`, `deltaMs`(부호 포함), `distanceMs`, `reason`, `reasonLabel`, `clipId`, `edge`.
5. 스냅 후 좌표를 기준으로 겹침 정책을 판정합니다.

## 겹침 해결 정책

| 정책 | 동작 | 거부 조건 |
| --- | --- | --- |
| `reject` | 겹치면 이동 거부, 겹친 클립 id 목록 반환 | 겹치는 클립이 하나라도 있으면 거부(`overlap`) |
| `push` | 겹치는 클립을 최소 이동으로 오른쪽으로 밀고 연쇄 겹침 해결 | 밀어낼 클립이 locked이면 거부(`locked-obstacle`) |
| `trim-neighbor` | 왼쪽 이웃은 끝을, 오른쪽 이웃은 시작을 잘라 맞춤 | 남는 길이 < 100ms(`min-duration`) 또는 이웃 locked(`locked-obstacle`) |

- 잠긴 클립 이동은 스냅 전에 `locked-clip`으로 거부합니다.
- `proposedStartMs < 0`은 `negative-start`로 거부합니다.
- 거부된 결과의 `clips`는 원본 타임라인과 동일하며, 성공 시 `changes`에 이동/트림 내역이 담깁니다.
- 경계가 맞닿은 클립(끝 == 다음 시작)은 겹침으로 보지 않습니다.

## 결과 필드

`ok`, `policy`, `reason`, `message`(한국어), `clipId`, `trackId`, `originalStartMs`, `proposedStartMs`, `targetStartMs`(스냅 반영 목표), `finalStartMs`(거부 시 원래 시작), `durationMs`, `snap`, `overlappingClipIds`, `lockedClipId`, `changes`, `clips`.

## 샘플과 요약 생성

```bash
node scripts/generate-summary.js   # summary.json, SUMMARY.md 재생성
node --test                        # 73개 단위 테스트
```

- `samples/snap-success.json`: 마커 스냅 성공(거리 35ms), 모든 정책 성공
- `samples/push-chain.json`: push 연쇄(clip-b→c→d), reject는 겹침 거부, trim-neighbor는 clip-b 앞부분 트림
- `samples/locked-reject.json`: 잠긴 클립과 충돌, 모든 정책 거부(reject=overlap, push/trim=locked-obstacle)

## 범위와 한계

- 합성 데이터와 순수 함수만 사용하며 파일·네트워크·결제·인증에 접근하지 않습니다.
- 초기 타임라인에 이미 겹침이 있는 비정상 입력은 보정하지 않으며, trim-neighbor에서 남은 겹침이 있으면 `unresolved-overlap`으로 거부합니다.
- 실제 몬타컷 편집기 UI/렌더러/저장소와는 독립된 검사기 프로토타입입니다.

## 본체 통합

2026-12-17 프로토타입(cb-montasnap)에서 scripts/snap/로 통합. 테스트: node --test scripts/snap/
