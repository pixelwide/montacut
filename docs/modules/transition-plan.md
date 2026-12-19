# INTEGRATION — 몬타컷 전환 계획 모듈 연결 지점

본체(`~/montacut-publish/`)는 읽기만 했고 수정하지 않았다. 이 폴더의 `transition-plan.mjs`를
본체 `scripts/transition/`로 복사해 쓰는 것을 전제로 한다.

## 모듈 요약

- `validateTransition(input)` — kind(`dissolve`/`crossfade`→`dissolve`, `fade_in`, `fade_out`, `wipe`, `slide`),
  `durationFrames`(≥1 정수), `direction`(`left|right|up|down`, 와이프/슬라이드만), `easing`
  (`linear|ease_in|ease_out|ease_in_out`) 검증·정규화. 잘못된 입력은 `TypeError`/`RangeError`.
- `transitionConsumption(frames, alignment)` / `boundaryOverlapInterval({boundaryFrame, durationFrames, alignment})`
  — `center|start|end` 정렬별 핸들 소비와 반열린 구간 `[startFrame, endFrame)` 계산.
  center 홀수 프레임 여분은 오른쪽(뒤 클립)이 소비.
- `maxHandleFrames` / `fitTransitionToHandles(input, {leftHandleFrames, rightHandleFrames, leftClipFrames, rightClipFrames, clipDurationFrames, alignment, minFrames})`
  — 핸들·클립 길이 부족 시 길이를 줄이고 `durationFrames`, `shrunk`, `feasible`, `reason`
  (`ok`, `shrunk_for_handles`, `shrunk_for_clip`, `no_capacity`, `below_min_frames`) 반환.
- `buildRenderFilterPlan(input, {fps, boundaryFrame, alignment, clipDurationFrames})`
  — ffmpeg 필터 계획. dissolve/wipe/slide는 `xfade`(`fade`, `wipeleft/right/up/down`,
  `slideleft/right/up/down`)와 `offset`(초), fade_in/out은 `fade=t=in|out:st=..:d=..`.
- `planTransition(input, context)` — 위 단계를 한 번에 묶은 통합 진입점.
- `intersectIntervals(a, b)` — 인접 전환 구간 겹침 검사용(맞닿음은 `null`).

## 1) InspectorPanel 전환 섹션

- 파일: `src/components/editor/InspectorPanel.svelte` (현재 전환 UI 없음, 클립 선택 `primaryClip`만 있음).
- `primaryClip.transition_in` / `transition_out`(`src/lib/editor/types.ts`의 `JsonTransition`)을 읽어
  종류·길이(프레임)·방향·이징 드래프트를 표시하고, `fitTransitionToHandles`로 미리보기 축소 결과를
  보여준 뒤 `onCommand`의 기존 클립 갱신 경로로 저장한다.
- 주의: 현재 `JsonTransition`은 `{kind, duration, spans_adjacent_frames, approved}`만 있고
  `direction`/`easing`이 없다. UI에서 방향·이징을 저장하려면 `types.ts`에 필드를 추가하고
  아래 엔진 모델에도 같이 반영해야 한다(엔진 `Transition`은 `deny_unknown_fields`).

## 2) 엔진 Transition 모델

- 파일: `engine/crates/montacut-ir/src/model.rs`의 `Transition` / `TransitionKind`.
- 현재 `TransitionKind`는 `dissolve`, `wipe`, `fade_in`, `fade_out` 4종이며 `slide`가 없다.
  `Slide` 변형 추가(또는 `wipe`+방향으로 매핑)와 `direction`/`easing` 옵션 필드 추가가 필요하다.
- `duration`은 `RationalTime`이므로 프레임 입력은 `timebase=fps`로 변환하고,
  `spans_adjacent_frames`와 `fitTransitionToHandles` 결과(`durationFrames`)를 일치시킨다.
- `approved`는 겹침 허용 전환 플래그이므로, 핸들 부족 축소 시 `approved` 유지 여부를 정책으로 정한다.
- 관련 검증: `engine/crates/montacut-ir/src/validate.rs`의 전환 커버리지 검사.

## 3) render_host / 렌더 파이프라인 반영

- 파일: `desktop/src/render_host.rs` (현재 `transition_in/out` 중 `FadeIn`/`FadeOut`만 오디오
  엔벨로프로 적용, 디졸브/와이프/슬라이드는 미적용).
- 프리뷰: `buildRenderFilterPlan`의 `interval`/`offsetFrames`로 컷 경계 오버랩 구간을 잡고,
  `dissolve`/`wipe`/`slide`는 두 클립 합성, `fade_in`/`fade_out`은 현재 오디오 엔벨로프와 동일 규칙 유지.
- 내보내기: `engine/crates/montacut-media/src/recipe.rs`(`VideoSegmentPlan`에는 현재 전환 필드 없음,
  `AudioSegmentPlan`의 `fade_in_samples`/`fade_out_samples`만 존재)에 전환 계획을 전달하고,
  `engine/crates/montacut-media/src/render.rs`의 비디오 필터 그래프에서 `concat` 대신 경계별
  `xfade` 필터(`filterString`, `durationSeconds`, `offsetSeconds`)를 삽입한다.
- 현재 오디오 페이드는 `afade=t=in|out:...:curve=tri`로 고정되어 있으므로, 이징을 오디오에도
  반영하려면 `easing` 매핑을 별도로 맞춘다.
- `xfade`의 `offset`은 첫 입력 기준 초 단위이며, 이 모듈은 `boundaryFrame` 기준으로
  `center/start/end` 정렬 오프셋을 계산한다. 실제 타임라인 시작 오프셋(클립이 0프레임이 아닌 경우)은
  호출부에서 더해줘야 한다.
