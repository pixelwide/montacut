# clip-color-label-ui 통합 메모

순수 모듈(무 DOM, 무 의존성). 상태는 항상 불변 객체로 다루고 연산 결과의 새 상태로 교체한다.

## 연결 지점
- 팔레트: `DEFAULT_PALETTE` 또는 `createState({ labels, assignments, sources })`로 초기 상태 구성.
- 클립 메타: `sources`는 `{ clipId: sourceId }` 매핑. 타임라인 클립 목록에서 동기화한다.
- 적용/해제: `applyLabel(state, clipIds, labelId, { propagate })` / `clearLabel(state, clipIds, { propagate })` → `{ state, undo }`.
  - UI 일괄 지정·해제 버튼과 AI/레시피 액션 모두 같은 함수를 호출.
  - `propagate: true`면 같은 `sourceId`의 모든 클립에 함께 적용. `options.sources`로 임시 매핑 병합 가능.
- 되돌리기: 반환된 `undo`를 히스토리에 쌓고 `undo(state, undoInfo)`로 역적용. 이후 편집과 충돌한 클립은 건너뛴다.
- 레이블 관리: `createLabel`, `renameLabel`(지정 유지), `removeLabel`(해당 지정 해제).
- 집계/필터/강조: `countByLabel(state, visibleClipIds?)`, `filterClips(state, clipIds, { labelIds, mode })`, `getClipLabel`, `isHighlighted`.
- 저장/복원: `serializeState` / `deserializeState` (version 1, 알 수 없는 레이블 지정 시 예외). 초기화는 `resetState(state, { keepLabels })`.

## 주의점
- 알 수 없는 레이블 id는 적용·이름변경·삭제·필터에서 예외를 던진다. UI에서 먼저 `state.labels`로 검증할 것.
- `clipIds`는 문자열 배열만 허용, 중복·빈 값은 정규화된다. 빈 선택은 상태를 바꾸지 않고 `changes: []` undo를 반환.
- 상태의 `labels`/`assignments`/`sources` 키 순서가 직렬화 왕복에 보존되므로 deep equal 비교가 성립한다.
- 색상은 `#rgb`/`#rrggbb`만 허용하고 소문자 6자리로 정규화된다.
- 클립 선택·그룹/잠금·메타데이터 태그 검색은 이 모듈 범위 밖이며, 호출 측에서 `clipIds`를 넘겨 조합한다.
