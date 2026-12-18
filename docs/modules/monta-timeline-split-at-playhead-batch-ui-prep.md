# 연동 메모 (monta-timeline-split-at-playhead-batch-ui-prep.mjs)

DOM·프레임워크 의존 없는 순수 ESM 모듈(175줄). 재생헤드 분할의 결정 규칙만 담당하며 UI·렌더링·키보드 처리는 본체에 맡긴다. UI와 AI/API가 같은 `splitAtPlayhead`·`executeCommand`·`runRecipe`를 사용한다.

## 상태 모델
```js
{
  tracks: [{ id, locked?, clips: [{ id, start, duration, sourceStart?, ...기타 필드 보존 }] }],
  playhead: number,          // 초 단위, >= 0
  selectedClipIds: string[],
}
```
- `sourceStart`(원본 미디어 오프셋)는 분할 시 왼쪽은 유지, 오른쪽은 `원본 + 왼쪽 길이`로 자동 이동한다.
- `name`·`kind` 등 알 수 없는 클립/트랙 필드는 그대로 보존된다.

## API
- `createState(state?)` / `normalizeState(state)` — 검증·정규화. 누락 필드는 기본값(`tracks=[]`, `playhead=0`, `selectedClipIds=[]`, `locked=false`, `sourceStart=0`), 잘못된 타입·음수·0 길이·중복 id는 예외로 거부.
- `classifySplit(track, clip, playhead, options?)` — `{ canSplit, reason, leftDuration?, rightDuration? }`.
  - 사유 우선순위: `locked` > `out-of-range` > `near-boundary` > `too-short`.
  - `options`: `{ minDuration = 0.1, boundaryEpsilon = 1e-6 }`.
- `splitAtPlayhead(state, options?)` — `{ state, undo, applied, skipped }`.
  - `options`: `{ mode: 'selected' | 'all', playhead?, selectedClipIds?, minDuration?, boundaryEpsilon? }`.
  - `selected`: `selectedClipIds`에 포함된 클립만 판정(비선택 클립은 `skipped`에도 안 넣음). `all`: 모든 트랙의 모든 클립 판정(잠긴 트랙은 `locked`로 skipped).
  - 분할 시 왼쪽 클립은 원본 id 유지, 오른쪽은 `${id}__split`(충돌 시 `__split2`, `__split3`…).
  - 분할 성공이 없으면 `undo`는 `null`.
- `undoSplit(state, undo)` — `undo`의 `splits`를 역순으로 적용해 분할 직전 상태 복원. 좌/우 클립을 제거하고 원본 클립을 원래 위치에 되돌린다.
- `serializeState(state)` / `deserializeState(jsonOrObject)` — 버전(`STATE_VERSION=1`) 포함 JSON 왕복. 손상 JSON·버전 불일치·스키마 불량은 예외 대신 `null`.
- `executeCommand(state, command)` — 명령 `{ type }`:
  - `splitAtPlayhead` (`mode`, `playhead`, `selectedClipIds`, `minDuration`, `boundaryEpsilon`)
  - `setPlayhead` (`playhead`)
  - `setSelection` (`selectedClipIds`)
  - `undoSplit` (`undo`)
  - 반환은 항상 `{ state, undo, applied, skipped }`. 알 수 없는 `type`은 예외.
- `runRecipe(state, steps)` — 명령 배열 순차 실행. 마지막 분할의 `undo`와 누적 `applied`/`skipped` 반환.
- 상수: `STATE_VERSION`, `MODES`, `REASONS`, `DEFAULT_OPTIONS`.

## 본체 연결 지점
1. **초기화**: 타임라인 트랙·클립·재생헤드·선택 상태를 그대로 `createState`에 전달(또는 저장된 프로젝트면 `deserializeState`).
2. **분할 버튼/단축키**: `splitAtPlayhead(state, { mode })`. 선택 모드면 `selectedClipIds`가 상태에 있으므로 그대로 동작. 결과의 `state`를 타임라인 상태로 교체하고 `applied`/`skipped`로 토스트·사유 표시.
3. **사유 표시**: `skipped[].reason`을 `REASONS` 상수와 비교해 메시지 매핑(잠긴 트랙·범위 밖·경계 근처·최소 길이).
4. **되돌리기**: `splitAtPlayhead`가 돌려준 `undo`를 히스토리 스택에 push. 실행 취소 시 `undoSplit(currentState, undo)` 또는 `executeCommand(state, { type: 'undoSplit', undo })`. `undo`는 JSON 직렬화 가능한 평범한 객체이므로 세션 저장에도 사용 가능.
5. **저장/복원**: `serializeState` 결과를 저장하고 복원 시 `deserializeState`. `null`이면 기본 상태로 폴백.
6. **AI/API·레시피**: UI 버튼과 동일하게 `executeCommand`/`runRecipe`에 `splitAtPlayhead` 명령을 전달. 예: `[{ type: 'setPlayhead', playhead: 5 }, { type: 'splitAtPlayhead', mode: 'selected', minDuration: 0.2 }]`.

## 주의점
- `near-boundary`는 재생헤드가 클립 시작/끝에서 `boundaryEpsilon` 이내인 경우(정확히 경계 포함). `too-short`는 어느 한쪽 구간이 `minDuration` 미만인 경우.
- `out-of-range`는 클립 구간 밖(엄격히 `< start` 또는 `> end`).
- 최소 길이·경계값은 호출부에서 프로젝트 fps/프레임 단위에 맞춰 `minDuration`/`boundaryEpsilon`으로 넘긴다.
- 이 모듈은 분할 판정·구간 계산만 다루며, 렌더링·클립 드래그·선택 UI·오디오 페이드 재계산은 본체 또는 별도 모듈의 책임이다.
- **플랫폼 원칙**: 이 모듈은 순수 계산이라 플랫폼 의존 코드가 없다. 맥 기준 개발이며 경로·인코더·단축키 차이는 본체의 교체 가능한 경계 뒤에 둔다. 맥 전용 UI 단축키 매핑(예: ⌘B 분할)은 본체 어댑터 한곳에 모아 표시한다. Windows/Linux 빌드·테스트는 현재 범위 밖.
