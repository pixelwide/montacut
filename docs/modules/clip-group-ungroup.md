# clip-group-ungroup 연동 메모

DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈. 모든 명령은 입력을 변경하지 않고 새 상태/결과를 반환하며, 실패는 throw 대신 `{ ok:false, reason:{ code, message, ...details } }`로 돌려준다. 맥 기준 개발 원칙에 맞춰 경로·인코더·단축키 차이는 호출부(UI 어댑터) 경계 뒤에 둔다.

## 데이터 계약

```js
// clip (타임라인 클립)
{ id, track, start, end, locked?, trackLocked?, ... }
// start/end: 타임라인 프레임 숫자(startFrame/endFrame도 허용), 역순 구간은 정규화
// track: 유한 숫자 | 비어 있지 않은 문자열(없으면 0)

// groupState (불변, 평면 그룹만 허용 · 중첩 불가)
{ version: 1, groups: [{ id, clipIds: ['v1', 'a1'] }] }
```

- 클립 순서는 `트랙 → 시작 → 끝 → id` 기준 결정적 정렬.
- 중첩 그룹은 만들지 않는다. 이미 그룹에 속한 클립을 다시 그룹화하면 `NESTED_GROUP`으로 차단한다.
- `clips`는 매 호출마다 전달하며 모듈 내부에서 검증·인덱싱한다.

## 연결 지점

1. **초기화/복원**: `createGroupState()` 또는 저장 값이 있으면 `deserializeState(saved)` 사용(실패 시 `null` → 빈 상태).
2. **그룹 버튼**: `groupClips(state, clips, selectedIds, { id? })` 결과가 `ok`면 `result.state` 채택, 실패 시 `reason.code`로 비활성 사유 표시. 반환된 `bounds`/`tracks`로 그룹 외곽선과 트랙 범위를 그린다.
3. **그룹 해제 버튼**: `ungroupClips(state, clips, groupIdOrClipId)` — 클립 위치·속성은 그대로인 `result.clips`를 채택하고 `result.state`로 그룹만 제거한다.
4. **그룹 드래그 이동**: `moveGroup(state, clips, groupId, delta, { bounds?, lockedClipIds?, lockedTrackIds? })`
   - `delta`는 프레임 단위, `offsets`로 소속 클립 상대 오프셋 유지 확인.
   - `bounds`로 경계 클램프(`delta`/`clamped` 반환).
   - 잠긴 클립/트랙 포함 시 `ok:false`, `reason.code==='LOCKED_CLIP'`, `reason.lockedClipIds`.
   - 다른 클립과 겹치면 `ok:false`, `reason.code==='GROUP_COLLISION'`, `collisions` 반환, `clips`는 원본 유지(맞닿은 경계는 허용).
   - 성공 시 `result.clips`로 클립 목록 교체.
5. **그룹 삭제**: `deleteGroup(state, clips, groupId)` — 잠긴 클립이 있으면 `LOCKED_CLIP`으로 전체 차단. 성공 시 `deletedClipIds`/`remainingClips`와 그룹이 제거된 `state` 반환.
6. **타임라인 렌더(아이콘 중심)**: `computeGroupOverlays(clips, state)` 결과를 그대로 사용.
   - `icon:'group'`, `badge:{ icon:'group', size:'small' }`, `outline:{ style:'thin' }`
   - `startFrame`/`endFrame`/`bounds`, `tracks`, `clipIds`, `clipCount` 포함. 텍스트 라벨 없이 작은 그룹 아이콘과 얇은 외곽선만 표시하는 전제.
7. **저장**: `serializeState(state)` JSON 문자열을 프로젝트/세션에 저장, 복원 시 `deserializeState`.
8. **AI/API·레시피**: `applyRecipe(state, clips, commands)`에 순서형 명령 배열 전달. 첫 실패에서 중단하고 그때까지의 `state`/`clips`/`results` 반환.

```js
import { createGroupState, applyRecipe, computeGroupOverlays } from './clip-group-ungroup.mjs';

const result = applyRecipe(createGroupState(), clips, [
  { action: 'group', groupId: 'g1', clipIds: ['v1', 'a1'] },
  { action: 'moveGroup', groupId: 'g1', delta: 10, bounds: { start: 0, end: 600 } },
  { action: 'ungroup', groupId: 'g1' },
]);
if (result.ok) {
  // result.state, result.clips 채택
  const overlays = computeGroupOverlays(result.clips, result.state);
}
```

지원 명령: `group`, `ungroup`, `moveGroup`, `deleteGroup` (`ACTIONS` 참고).

## API 요약

| 함수 | 용도 |
| --- | --- |
| `createGroupState / normalizeGroupState / indexClips` | 상태 생성·검증 / 클립 인덱스(유효 클립만, 구간 정규화) |
| `groupClips` | 그룹 생성(2개 미만·중복 ID·잠금·중첩·그룹 ID 충돌 차단) + 경계/트랙 계산 |
| `ungroupClips` | 그룹 해제(클립 위치·속성 그대로 복원, 다른 그룹 유지) |
| `moveGroup` | 그룹 이동(상대 오프셋 유지, 잠금 차단, 경계 클램프, 겹침 판정) |
| `deleteGroup` | 그룹 및 소속 클립 일괄 삭제(잠금 차단) |
| `computeGroupBounds / computeGroupOverlays` | 그룹 경계·트랙 목록 / 아이콘·얇은 외곽선 UI 데이터 |
| `getGroupById / getGroupForClip` | 그룹 조회 |
| `serializeState / deserializeState` | 상태 직렬화 왕복(잘못된 입력·중첩·중복은 `null`) |
| `applyCommand / applyRecipe` | 단일 명령 / AI·API 레시피 실행 |
| `STATE_VERSION / REASON_CODES / ACTIONS` | 직렬화 버전 / 사유 코드 / 명령 이름 |

## 주의점

- `moveGroup`의 기본 상한은 `+Infinity`다. 프로젝트 길이 제한이 있으면 `bounds`를 반드시 전달한다.
- 잠금 판정은 `clip.locked`, `clip.lock`, `clip.trackLocked`, 옵션 `lockedClipIds`/`lockedTrackIds`(`lockedTracks`)를 모두 지원한다.
- `deserializeState`는 중첩 멤버, 중복 그룹 id, 2개 미만 그룹, 잘못된 버전/타입을 모두 `null`로 거부한다.
- `applyRecipe`는 명령 배열이 아니거나 중간에 실패하면 성공한 앞 명령까지의 `state`/`clips`와 `results`, `stepIndex`를 돌려준다.
- **export 이름 충돌 확인**: 본체 `scripts/`에 `clip-group-ungroup` 파일/폴더 없음. `createGroupState`, `groupClips`, `ungroupClips`, `moveGroup`, `serializeState`, `applyRecipe` 등은 기존 `clip-link-group-ui`·`monta-clip-group-fold-ui-prep`과 이름이 겹치므로, 단일 배럴로 합칠 때는 모듈별 namespace import 또는 `as` 별칭을 사용한다.
