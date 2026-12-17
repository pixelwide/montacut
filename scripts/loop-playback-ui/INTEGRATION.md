# loop-playback-ui 통합 메모

순수 모듈(`loop-playback-ui.mjs`, DOM/타이머 의존 없음). 본체 타임라인 재생 루프에서 프레임 단위로 호출한다.

## 연결 지점
- 재생 틱마다: `const d = loop.onPlayhead(currentFrame)` → `d.action === 'loop'`이면 플레이어를 `d.nextFrame`으로 시크, `'stop'`이면 정지, `'continue'`면 계속.
- 인/아웃 UI 드래그 확정: `loop.setRange(inFrame, outFrame)`, 프레임 스텝 버튼: `nudgeIn/nudgeOut(±1)`.
- 프리롤/포스트롤 입력: `setPreroll(frames)` / `setPostroll(frames)`, 반복 횟수: `setMaxLoops(null|Infinity|n)`.
- 구간 해제: `clearRange()`, 초기화: `reset()`.
- 되돌리기: 각 변경 메서드가 돌려주는 `undo` 토큰을 `applyUndo(token)`에 넘기거나, `runRecipe` 사용 시 `undo()` 스택 사용.
- 저장/복원: `toJSON()` / `LoopPlayback.fromJSON(json)` (version 1, `Infinity`는 문자열로 인코딩).
- AI 지시: `runRecipe([{type:'setRange',inFrame,outFrame}, {type:'setPreroll',frames}, {type:'onPlayhead',frame}, ...])`.

## 주의점
- 구간은 반열린 `[inFrame, outFrame)`. `inFrame < outFrame` 필수, 0 길이/정수 아님은 `RangeError`.
- 범위는 타임라인 `[0, timelineFrames]`로 클램프, 끝을 넘는 아웃은 `timelineFrames`로 잘림.
- 재생 창은 `[max(0, in-preroll), min(timelineFrames, out+postroll))`. 루프 복귀 지점은 프리롤이 포함된 `startFrame`.
- `endFrame` 이상 도달 시 루프 판정. `maxLoops`는 완료 재생 횟수 기준이며 `stop` 시 `finished=true`, `nextFrame=endFrame`.
- `setRange`/nudge는 `playhead`를 새 창의 `startFrame`으로 리셋하고 반복 카운터를 초기화한다. `setPreroll` 등 옵션 변경도 카운터만 초기화한다.
- `reset()`은 생성자 초기 옵션(프리롤/포스트롤/maxLoops)으로 되돌리고 구간은 해제한다. undo 토큰으로 직전 상태 복원 가능.
