# 통합 가이드 (motion-tracking-ui)

DOM·UI 의존 없는 순수 상태/연산 모듈. 본체에서는 `motion-tracking-ui.mjs`만 import 해서 사용한다.

## 본체 연결 지점
- **상태 보관**: 편집 세션의 프로젝트 상태에 `tracking` 슬롯으로 `createState()` 결과를 저장. 모든 변경 함수는 `{ state, inverse }`를 반환하므로 반환된 `state`로 교체.
- **되돌리기**: 각 연산의 `inverse`를 히스토리에 push, undo 시 `applyInverse(current, inverse)` 결과로 교체. `noop` 역연산은 변화 없음.
- **저장/불러오기**: 프로젝트 직렬화 시 `serialize(state)`, 로드 시 `deserialize(json)`. 버전 불일치/중복 키/잘못된 범위는 throw.
- **AI/레시피**: `createPoint` → `setTrackingRange` → `startAnalysis`/`updateAnalysisProgress`/`finishAnalysis` → `correctKey`/`upsertKey` → `attachTarget` → `resolveTarget` 순으로 DOM 없이 호출 가능.
- **렌더러/미리보기**: 특정 프레임의 부착 대상 최종값은 `resolveTarget(point, targetType, targetId, frame, { clamp })` 사용. 추적 포인트 자체 위치는 `getPathAt(point, frame, { clamp })`.
- **마스크/블러/키프레임 모듈과의 경계**: 이 모듈은 추적 포인트·경로·부착 계산만 담당. 마스크 편집, 블러 추적, 키프레임 UI는 대상 id만 연결하고 자체 상태를 유지.

## 공개 API 요약
- 포인트: `createState`, `createPoint`, `deletePoint`, `renamePoint`, `setTrackingRange`
- 분석: `startAnalysis`, `updateAnalysisProgress`, `finishAnalysis`, `cancelAnalysis`
- 경로: `upsertKey`, `correctKey`, `removeKey`, `getPathAt`, `getLowConfidenceRanges`
- 부착: `attachTarget`, `detachTarget`, `removeTarget`, `resolveTarget`
- 경계/직렬화: `serialize`, `deserialize`, `resetState`, `applyInverse`
- 상수: `VERSION`, `DIRECTIONS`, `TARGET_TYPES`, `STATUSES`, `LOW_CONFIDENCE`

## 통합 시 주의점
- 상태는 불변 갱신이다. 반환된 `state`를 반드시 사용하고 원본을 직접 수정하지 말 것.
- 프레임/구간은 0 이상 정수. 키 프레임은 `[start, end]` 밖이면 throw.
- 구간 밖 조회는 기본 `clamp: true`(구간 끝으로 클램프 후 첫/마지막 키 값), `clamp: false`는 `null`.
- 수동 보정 키(`manual: true`)는 같은 프레임의 자동 키를 항상 우선하며, 자동 키 갱신은 수동 키를 덮지 않는다(`noop`).
- 재분석(`startAnalysis`)은 자동 키·실패 구간을 지우고 수동 키는 보존한다.
- `resolveTarget`: 오프셋은 px 가산, `linkScale`/`linkRotation`이 참일 때만 경로의 크기/회전을 적용. 부착 없음/경로 없음/범위 밖(`clamp:false`)은 `null`.
- 대상 삭제 시 `removeTarget`을 호출해 모든 포인트에서 연결을 제거하고, 반환된 `inverse`로 undo 복원.
- `createPoint` undo 시 `nextId`는 단조 증가 유지(중복 id 방지).
