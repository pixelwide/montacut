# clip-link-group-ui 통합 가이드

`clip-link-group-ui.mjs`는 DOM/프레임워크 의존 없는 순수 모듈입니다. 타임라인 UI 핸들러와 AI API/레시피가 같은 함수를 호출합니다.

## 데이터 계약

```js
// clip (기존 타임라인 클립과 동일)
{ id, track, start, end, locked?, trackLocked?, ... } // start/end: 초, track: number|string

// linkState (불변)
{ pairs: [{ a: 'a1', b: 'v1' }] } // 1:1 쌍, 항상 정렬됨

// groupState (불변)
{ groups: [{ id: 'g1', clipIds: ['v1', 'a1'] }] } // 평면 그룹, 중첩 불가

// selection (clip-selection.mjs와 호환)
{ selectedIds: ['v1', 'a1'], anchorId: 'v1' } // 또는 id 배열
```

- 모든 명령은 입력을 변경하지 않고 새 상태/결과를 반환합니다.
- 실패·비활성 사유는 throw 대신 `{ code, message, ... }` reason 객체로 반환합니다 (`REASON_CODES` 참고).
- 중첩 그룹은 **거부** 규칙입니다. 이미 그룹에 속한 클립을 다시 그룹화하면 `CLIP_ALREADY_GROUPED`.
- 편집 전파는 링크·그룹을 고정점까지 확장합니다. 잠긴 클립/트랙이 하나라도 포함되면 `ok:false`, `appliedIds:[]` (부분 적용 금지).

## 연결 지점

1. **상태 보관**: `createLinkState()`, `createGroupState()`로 초기 상태를 만들고 각 명령의 반환 상태로 교체합니다.
2. **클립 선택**: 기존 `clip-selection.mjs`의 `selectClip`/`setSelection` 결과 id에 `expandSelectionWithLinks(linkState, clips, selection)`를 적용해 링크 동반 선택을 합칩니다.
3. **링크 버튼**: `getActionAvailability(...).link`로 활성/비활성 사유를 표시하고, 활성 시 `linkClips(linkState, clips, a, b)`.
4. **링크 해제**: `unlinkWithSelection(linkState, selection, clipId)` — 링크만 제거하고 현재 개별 선택은 유지합니다.
5. **그룹 버튼**: `getActionAvailability(...).group` 확인 후 `groupClips(groupState, clips, selectedIds)`. 해제는 `ungroupClips(groupState, clips, groupIdOrClipId)` — 클립 순서/트랙은 변경하지 않습니다.
6. **그룹 드래그**: `moveGroup(groupState, clips, groupId, delta, { bounds: { start, end } })`
   - `delta`는 초 단위, 경계로 클램프된 값은 결과의 `delta`/`clamped`에 반환
   - 비그룹 클립과 같은 트랙에서 겹치면 `ok:false`, `reason.code==='GROUP_COLLISION'`, `collisions` 반환, `clips`는 원본 유지
7. **트림/분할/삭제**: `planEditPropagation('trim'|'split'|'delete', targetIds, clips, linkState, groupState, { lockedTrackIds, lockedTracks, lockedClipIds })`
   - `targetIds`/`companionIds`로 동반 편집 대상 산출, `appliedIds`가 실제 적용 대상
   - 삭제는 `applyPropagatedDelete(...)`로 클립·링크·그룹 상태를 원자적으로 정리
8. **화면 렌더링**: `computeScreenState(clips, selection, linkState, groupState)`가 `clipBadges`, `groupBoundaries`, `actions`를 한 번에 산출합니다.
   - 배지: `badgeStage` (`none|link|group|both`), `badgeLevel` (0/1/2)
   - 그룹 경계: `start/end`, `trackStart/trackEnd`, `tracks`, `trackRanges`

## API 요약

| 함수 | 용도 |
| --- | --- |
| `createLinkState / linkClips / unlinkClips / getLinkedCompanion` | 링크 상태 생성·쌍 링크·해제·조회 |
| `unlinkWithSelection / expandSelectionWithLinks` | 해제 시 선택 유지 / 링크 동반 선택 집합 |
| `createGroupState / groupClips / ungroupClips` | 그룹 생성·해제 (중첩 거부, 순서/트랙 보존) |
| `getGroupForClip / getGroupById / getGroupClips` | 그룹 조회 |
| `moveGroup` | 그룹 이동(경계 클램프 + 충돌 판정) |
| `collectPropagationTargets / planEditPropagation` | 편집 동반 대상 확장 + 잠금 차단 계획 |
| `applyPropagatedDelete` | 전파 삭제 원자 적용 및 링크/그룹 정리 |
| `getClipBadges / getGroupBoundaries / getActionAvailability` | 화면 상태 구성 요소 |
| `computeScreenState` | 화면 상태 전체 스냅샷 |
| `compareClips / indexClips` | 결정적 정렬/인덱스 |

## AI/API 사용 예

```js
import {
  createLinkState, linkClips, createGroupState, groupClips,
  planEditPropagation, computeScreenState,
} from './clip-link-group-ui.mjs';

let links = createLinkState();
let groups = createGroupState();
links = linkClips(links, clips, 'v1', 'a1').state;
groups = groupClips(groups, clips, ['v2', 'a2']).state;

const plan = planEditPropagation('trim', ['v1'], clips, links, groups, {
  lockedTrackIds: [],
});
const screen = computeScreenState(clips, { selectedIds: ['v1'] }, links, groups);
```

## 주의점

- `clips`는 매 호출마다 전달하며 내부에서 검증·정렬 인덱스를 매번 만듭니다. 대량 클립이면 호출부 캐시 래퍼를 권장합니다.
- `moveGroup`의 기본 상한은 `+Infinity`이므로 프로젝트 길이 제한이 필요하면 반드시 `bounds`를 전달하세요.
- `applyPropagatedDelete`는 삭제 후 멤버가 2개 미만인 그룹을 자동 해제합니다.
- `planEditPropagation`은 분할 시점 계산 자체는 하지 않습니다(대상 산출까지 담당). 실제 트림/분할 좌표 계산은 기존 `clip-trim-ripple.mjs`와 조합하세요.
- 잠금 판정은 `clip.locked`/`clip.lock`, `clip.trackLocked`, 옵션 `lockedTrackIds`/`lockedTracks`, `lockedClipIds`를 지원합니다.
