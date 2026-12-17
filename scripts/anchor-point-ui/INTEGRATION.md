# anchor-point-ui 통합 메모

DOM/프레임워크 의존 없는 순수 ES 모듈. 본체 연결 지점과 API만 정리한다.

## 좌표·변환 규약
- 앵커: 정규화 `{x, y}` ∈ [0,1], `(0,0)` 좌상단·`(1,1)` 우하단, `(0.5,0.5)` 중앙.
- `anchorToPixels`는 클립 **중심 기준** 로컬 픽셀 오프셋 `((x-0.5)*width, (y-0.5)*height)`.
- 월드 앵커 = `position + R(rotation)·S(scale)·anchorPx`. 회전은 도(deg), 시계방향 양수, 360도 배수는 0으로 정규화.
- `scale`은 숫자(균일) 또는 `{x,y}`(비균일).

## API
| 함수 | 용도 |
| --- | --- |
| `ANCHOR_PRESETS`, `ANCHOR_NAMES`, `getAnchorPreset(name)` | 9방향 프리셋 |
| `normalizeAnchor(input, {clamp=true})`, `isAnchorInRange(input)` | 검증·클램프(기본 클램프, `clamp:false`면 RangeError) |
| `normalizeRotation(deg)` | 각도 정규화(0~360) |
| `anchorToPixels(anchor, size)` | 중심 기준 픽셀 좌표(크기 0 이하면 `{0,0}`) |
| `computeAnchorDelta(from, to, {size, rotation, scale})` | 앵커 변경 시 `position` 보정량 |
| `applyAnchorChange(clip, nextAnchor, {keyframePolicy})` | 새 클립 + `delta` + `undo` 반환(원본 불변) |
| `revertAnchorChange(clip, undo)` | `undo`로 앵커·위치·키프레임 복원 |
| `serializeAnchorState(clip)`, `deserializeAnchorState(json)` | 상태 JSON 왕복(검증·정규화 포함) |

## 키프레임 정책
- 기본 `shift`: `keyframes`에 `position` 키가 하나라도 있으면 모든 위치 키프레임에 `delta`를 더하고 `clip.position`은 유지. 없으면 `clip.position`만 이동.
- `keep`: 키프레임은 그대로 두고 `clip.position`만 이동.
- `undo`에 `clipId`, 이전 앵커, `-delta`, 정책이 담기므로 실행 취소 스택에 그대로 push/pop하면 된다. `clipId`가 다르면 오류.

## 본체 연결 지점
- 클립 속성 패널: 프리셋 9버튼 + 좌표 입력 → `normalizeAnchor` → `applyAnchorChange`.
- 프리뷰/캔버스: 회전·확대 핸들 계산 시 `anchorToPixels`를 중심 오프셋으로 사용.
- Undo/Redo 스택: `applyAnchorChange`의 `undo` 저장, `revertAnchorChange`로 복원.
- AI API/레시피: `{type:'setAnchor', clipId, anchor:'top-left' | {x,y}, keyframePolicy?}` 형태로 직렬화 없이 직접 호출 가능.
- 프로젝트 저장/불러오기: `serializeAnchorState`/`deserializeAnchorState`로 앵커 관련 필드만 왕복.

## 주의점
- 좌표는 클립 중심 기준이며 화면 좌상단 기준과 혼동하지 말 것.
- 앵커 변경은 위치만 보정한다. 자르기·모션 추적·키프레임 시간 재배치는 범위 밖.
- `applyAnchorChange`는 얕은 복사본을 반환한다. 클립의 다른 중첩 필드는 공유되므로 본체에서 불변 업데이트할 것.
- 범위 밖 좌표는 기본 클램프되며, 엄격 검증이 필요하면 `normalizeAnchor(..., {clamp:false})`를 사용.
- 크기 0 클립은 보정량이 `{0,0}`이 되어 안전하게 통과한다.
