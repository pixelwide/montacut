# clip-duration-numeric-input 통합 메모

## 파일
- `src/modules/clip-duration-numeric-input.mjs` — DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈
- `src/modules/clip-duration-numeric-input.test.mjs` — `node --test` 테스트 (24개 통과)
- 모든 변경 함수는 입력 상태를 변경하지 않고 새 상태를 반환한다. 차단 시 원본 상태 참조를 그대로 돌려주고 `blocked`에 사유를 담는다.

## API 요약
- 상수: `CLIP_DURATION_INPUT_VERSION`, `DEFAULT_FPS`(30), `DURATION_INPUT_FORMATS`, `DURATION_INPUT_REASONS`, `ANCHOR_MODES`(`start`|`end`), `OVERLAP_POLICIES`(`keep-gap`|`push`), `DURATION_BLOCK_REASONS`, `CLAMP_REASONS`
- 입력 파싱: `parseDurationInput(input, { fps, format })`
  - 자동: `"1.5"`/`"1.5s"`=초(소수), `"45f"`=프레임 수, `"00:00:01:15"`=타임코드
  - 명시: `format: 'seconds' | 'frames' | 'timecode'`
  - 성공 `{ ok:true, format, frames, seconds, timecode, normalized, snapped? }`, 실패 `{ ok:false, reason, message }`
- 포맷: `formatDurationTimecode(frames, fps)`
- 상태: `createClipDurationState(initial?)`, `normalizeClipDurationState(state)`
  - `state = { version, fps, anchorMode, overlapPolicy, tracks:[{ id, locked, clips:[{ id, start, duration, sourceStart, sourceDuration, locked }] }], history }`
  - 시간 단위는 초, 모든 구간 계산은 `fps` 정수 프레임 그리드에서 수행. 클립은 `start` 순 정렬.
- 조회: `getDurationTrack(state, trackId)`, `getDurationClip(state, clipId)`
- 미리보기/적용: `planClipDurationChange(state, command)`, `changeClipDuration(state, command)`, `applyDurationTransition`(별칭)
  - `command = { clipId, input, format?, anchorMode?, overlapPolicy? }` (`frames`/`seconds` 직접 전달도 허용)
  - 결과 `{ ok, status:'applied'|'noop'|'blocked'|'undone', state, blocked, change }`
  - `change`: `previous`/`next` 구간(초+프레임), `requestedFrames`, `appliedFrames`, `clamp:{ clamped, reasons, maxFrames }`, `deltaFrames`, `pushed`, `overlaps`, `gapAfter`, `previousGapAfter`, `gapPreserved`, `input` 파싱 결과
- 모드: `setDurationAnchorMode(state, 'start'|'end')`, `setDurationOverlapPolicy(state, 'keep-gap'|'push')`
- 다중 선택/일괄: `applyDurationBatch(state, items)` (개별 `results[]` + `summary`), `applyDurationToSelection(state, { clipIds, input, format?, anchorMode?, overlapPolicy? })`
- 되돌리기: `canUndoClipDuration`, `getClipDurationHistory`, `undoClipDuration`
- AI/API: `executeDurationInputCommand(state, command)` (`setDuration`, `setAnchorMode`, `setOverlapPolicy`, `batch`, `applySelection`, `undo`), `runDurationInputRecipe(state, steps)`
- 직렬화: `serializeClipDurationState(state)`, `deserializeClipDurationState(jsonOrObject)` — 손상/버전 불일치 입력은 `null`

## 동작 규칙
- **입력 구분**: 초는 `fps`로 프레임 반올림(`snapped` 표시), 프레임은 음이 아닌 정수만, 타임코드는 `HH:MM:SS:FF`에서 `FF < fps`·`MM/SS < 60` 검사. 실패 사유는 `DURATION_INPUT_REASONS` 코드로 반환.
- **시작점 고정(`start`)**: 타임라인 `start`와 `sourceStart` 고정, `duration`/`end`/`sourceEnd` 변경. 최대 길이는 `sourceDuration - sourceStart`.
- **끝점 고정(`end`)**: 타임라인 `end`와 `sourceEnd` 고정, `start`/`duration`/`sourceStart` 변경. 최대 길이는 `min(end, sourceEnd)`(타임라인 0 미만·소스 음수 방지).
- **클램프**: 최소 1프레임, 소스 범위/타임라인 시작 범위로 클램프하고 `change.clamp.reasons`에 `MIN_DURATION`/`SOURCE_RANGE`/`TIMELINE_START` 기록.
- **겹침 정책**: `keep-gap`은 뒤 클립을 고정하고 겹치면 `OVERLAP` 차단(덮어쓰기 없음, 원본 상태 유지, `overlaps`·음수 `gapAfter` 보고). `push`는 뒤 클립을 같은 `deltaEndFrames`만큼 이동해 기존 간격을 유지(`gapPreserved`)하고 잠긴 뒤 클립은 `LOCKED_CLIP` 차단.
- **다중 선택**: 항목별로 독립 적용/실패를 기록(`results[i].blocked`)하고 성공 항목만 상태에 커밋. 실패가 있어도 나머지 항목은 계속 진행.

## 본체 연결 지점
1. **초기화**: 타임라인 트랙/클립을 `{ id, locked, clips:[{ id, start, duration, sourceStart, sourceDuration, locked }] }`로 매핑해 `createClipDurationState({ fps, anchorMode, overlapPolicy, tracks })` 호출. 저장 세션은 `deserializeClipDurationState` 우선 사용.
2. **선택 시 수치 필드**: 클립 선택 시에만 작은 입력 필드를 노출하고, 확정 시 `parseDurationInput(raw, { fps })`로 즉시 사유 표시 → `changeClipDuration(state, { clipId, input: raw, format })` 결과를 스토어에 커밋. `result.ok === false`이면 `blocked.code`/`blocked.reason`을 툴팁·배지로 표시하고 `result.state` 유지.
3. **시작/끝 고정 토글**: `setDurationAnchorMode`, 겹침 정책 토글은 `setDurationOverlapPolicy`. 드래그/미리보기는 `planClipDurationChange`의 `next`/`pushed`/`clamp`/`overlaps` 사용.
4. **타임라인 렌더러**: `result.change.next`로 대상 클립 박스 갱신, `pushed`의 `fromStart`/`toStart`로 뒤 클립 이동 애니메이션, `gapAfter.frames < 0`이면 겹침 경고 표시.
5. **다중 선택**: 선택 클립들에 같은 값을 적용할 때 `applyDurationToSelection(state, { clipIds, input })` 호출 후 `results`에서 실패 클립만 개별 표시.
6. **되돌리기**: `undoClipDuration` 또는 `state.history` 스냅샷 사용.
7. **저장/복원**: 프로젝트·세션에 `serializeClipDurationState(state)` 저장, 복원 시 `deserializeClipDurationState`.
8. **AI/API·레시피**: `executeDurationInputCommand`/`runDurationInputRecipe`로 UI와 동일한 순수 전이를 호출하고 각 단계 `ok`/`blocked`를 그대로 보고.

## export 이름 충돌 확인
- 본체(`montacut-publish`)의 `src/`, `engine/`, `desktop/` 전체에서 이 모듈의 export 28개 식별자와 겹치는 기존 선언 없음.
- 기존 본체에 `formatTimecode`가 있어 혼동을 피하기 위해 `formatDurationTimecode`로 구분했다. 본체 `src/modules/` 디렉터리는 현재 없어 파일 경로 충돌도 없다.

## 플랫폼 경계
- 이 모듈에는 경로·인코더·단축키·OS 분기 등 플랫폼 의존 코드가 없다. 맥 전용 부분은 **없음**.
- 시간 계산은 주입된 `fps`만 사용하므로 macOS 어댑터에서 그대로 동작하고, 입력 필드 표시/키보드 단축키/저장 경로는 호스트 UI 어댑터 계층에 둔다.

## 테스트 증거
- 실행: `node --test` (작업 루트)
- 결과: `tests 24`, `pass 24`, `fail 0`
- 범위: 초/프레임/타임코드 파싱 및 거부 사유, 타임코드 포맷, 상태 정규화·검증, 시작점/끝점 고정 구간 계산, 소스·타임라인·최소 1프레임 클램프, keep-gap 겹침 차단·원본 복원, push 간격 유지·잠긴 클립 차단, 끝점 고정 이전 클립 겹침, 일괄/다중 선택 개별 실패 보고, 모드 설정·되돌리기, AI 명령·레시피, 직렬화 왕복, 입력 불변성.
