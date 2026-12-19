# 클립 볼륨 키프레임 곡선 편집 모듈 통합 가이드

산출물
- `monta-clip-volume-keyframe-ui-prep.mjs` — DOM/플랫폼 의존 없는 순수 ES 모듈 (142줄)
- `monta-clip-volume-keyframe-ui-prep.test.mjs` — `node --test` 테스트 8건 전원 통과 (140줄)
- 검증: `node --test` (맥, Node v26.8.1에서 실행)

## 데이터 모델
- 트랙: `{ durationMs, keyframes: [{ timeMs, db, easing }] }`
- `timeMs`: 0 이상 `durationMs` 이하(경계 포함) 밀리초
- `db`: `-60 ~ +12` dB. 추가/이동/생성 시 범위 밖은 클램프, NaN·Infinity·비숫자는 거부
- `easing`: `'linear'` | `'smooth'` (기본 `'linear'`). 해당 키프레임에서 **다음** 키프레임까지의 구간에 적용
- 모든 연산은 원본을 변경하지 않고 새 트랙을 반환(불변)

## 규칙
- **정렬/중복**: 항상 `timeMs` 오름차순 유지. 같은 시점이 겹치면 마지막 쓰기 승리(추가·이동 모두 교체)
- **샘플링 (`sampleDb`)**:
  - 빈 트랙 = `0 dB`
  - 첫 키프레임 이전 = 첫 값 유지(hold), 마지막 이후 = 마지막 값 유지
  - 키프레임 시점 = 정확히 해당 dB
  - 구간 내부: `linear`는 선형, `smooth`는 smoothstep `u²(3-2u)` (오버슈트 없음, 단조)
  - 조회 시점이 클립 밖이면 `[0, durationMs]`로 클램프
- **클립 길이 변경 (`resizeClip`)**: 새 길이 이하(경계 포함) 키프레임은 그대로 유지, 초과분은 잘라냄. 길이 연장 시 기존 키프레임은 위치 그대로 유지(끝 구간은 마지막 값 hold)
- **삭제/이동**: 없는 시점을 대상으로 하면 `RangeError`
- **직렬화**: `{ version: 1, durationMs, keyframes: [[timeMs, db, easing], ...] }` JSON. `deserialize`는 잘못된 JSON, 버전 불일치, 행 구조 오류, 시점/ dB 범위 이탈, 알 수 없는 easing을 거부. 중복 시점은 정규화

## UI 연결 예시
```js
import { createTrack, addKeyframe, moveKeyframe, sampleDb, resizeClip } from './monta-clip-volume-keyframe-ui-prep.mjs';

let track = createTrack({ durationMs: clip.durationMs, keyframes: clip.volumeKeyframes ?? [] });
track = addKeyframe(track, { timeMs: 120, db: -6, easing: 'smooth' });
track = moveKeyframe(track, 120, 240, { db: -3 });
const gain = sampleDb(track, playheadMs); // 렌더/미리듣기 시 클립별 샘플링
track = resizeClip(track, newClipDurationMs); // 클립 트림/연장 시 호출
clip.volumeKeyframes = track.keyframes; // 저장은 serialize(track) 사용 권장
```

## AI API / 레시피 연산
`applyOps(track, ops)`로 동일 연산을 선언형으로 지시할 수 있다(순차 적용, 원본 불변, 미지 op 거부).
```json
[
  { "op": "add", "timeMs": 0, "db": 0 },
  { "op": "add", "timeMs": 500, "db": -10, "easing": "smooth" },
  { "op": "move", "timeMs": 500, "toTimeMs": 600, "db": -12 },
  { "op": "remove", "timeMs": 0 },
  { "op": "resize", "durationMs": 550 }
]
```
- `add`: `timeMs`, `db`, 선택 `easing`
- `move`: `timeMs`, `toTimeMs`, 선택 `db` (기존 easing 유지)
- `remove`: `timeMs`
- `resize`: `durationMs`

## 플랫폼 원칙 (맥 기준)
- 모듈은 순수 ES 모듈로 DOM·Node API·경로·인코더·단축키 의존이 전혀 없다. 플랫폼 의존 코드 없음(교체 경계 불필요).
- 맥 전용 부분: 테스트 실행 환경뿐(`node --test`, Node v26.8.1). Windows/Linux 빌드·테스트는 이번 범위에서 수행하지 않음.
- 본체 main 수정·병합·push 없음. 새 검사기 프로토타입·유료 작업·배포 없음.
