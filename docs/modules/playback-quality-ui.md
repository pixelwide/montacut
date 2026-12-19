# playback-quality-ui 통합 지점

DOM/프레임워크 의존 없는 순수 상태 모듈. 본체에서는 상태를 보관하고 결과만 렌더링/디코더에 전달한다.

## 연결 지점

1. **미리보기 플레이어 초기화**: `createState({ sourceWidth, sourceHeight, level, auto, config })`로 상태 생성.
   소스 클립/시퀀스 변경 시 `setSource(state, w, h)` 또는 `applyDirective(state, { type: 'setSource', width, height })`.
2. **해상도 적용**: `getPreview(state)`가 `{ level, baseLevel, width, height, denominator, paused, auto, fullResolutionOnPause }` 반환.
   플레이어/디코더는 `width`/`height`만 사용. 짝수·최소 크기 보장은 모듈이 수행.
3. **재생 통계 공급**: 프레임 콜백에서 `recordSample(state, { totalFrames, droppedFrames, renderMs })` 호출.
   반환 `{ state, changed, direction, inverse, ignored }`에서 `changed`/`direction`이 있으면 상태 교체 후 해상도 재적용.
   `auto:false` 또는 `paused:true`면 표본은 무시(`ignored:true`).
4. **UI/단축키/AI 지시**: 모두 `applyDirective(state, directive)` 또는 `applyRecipe(state, directives)`로 동일 경로 처리.
   지원 directive: `setLevel`(`level`, 선택 `auto`), `setAuto`, `setPaused`, `setSource`, `sample`, `reset`, `restore`.
   반환된 `inverse`를 `undo(state, inverse)`에 넘기면 직전 상태로 복원(되돌리기).
5. **저장/복원**: `serialize(state)` → 문자열, `deserialize(text)` → 상태. `version` 불일치/손상 입력은 `RangeError`.
6. **초기화**: `reset(state, { keepSource: true })`(기본 소스 유지) 또는 `keepSource:false` + 새 소스 크기.

## API 요약

- 상수: `QUALITY_LEVELS`(full/half/quarter/eighth, label·denominator), `DEFAULT_CONFIG`, `SCHEMA_VERSION`
- 계산: `computePreviewSize(w, h, level, config?)`
- 조회: `getPreview(state)`, `getEffectiveLevel(state)`
- 변경: `setLevel`, `setAuto`, `setPaused`, `setSource`, `recordSample`, `reset`, `restore`, `undo`
- 지시: `applyDirective`, `applyRecipe`
- 직렬화: `serialize`, `deserialize`

## 주의점

- 잘못된 단계/치수/설정/표본은 `RangeError`, 타입 오류는 `TypeError`를 던진다. UI에서 잡아 토스트 처리할 것.
- `recordSample`은 `totalFrames === 0`을 예외 없이 무시한다. 자동 조정은 `auto:true`이고 `paused:false`일 때만 동작.
- 자동 하향/상향은 기본 `downConsecutive:2`, `upConsecutive:3`, 임계값 `dropRatioDown:0.1`/`dropRatioGood:0.02`, `slowRenderMs:33`/`fastRenderMs:16`의 히스테리시스 사용. 값은 `config`로 조정 가능(단 `dropRatioGood <= dropRatioDown`, `fastRenderMs <= slowRenderMs`).
- 일시정지 시 `restoreFullOnPause:true`면 유효 해상도는 `full`이지만 `state.level`(재개 후 단계)은 유지된다. `fullResolutionOnPause`로 UI 배지 표시 가능.
- 상태는 불변으로 다뤄 반환된 `state`로 교체할 것. 원본 객체를 직접 수정하지 말 것.
- 상태 스냅샷(`inverse.snapshot`)은 JSON 직렬화 가능하므로 실행 취소 스택에 그대로 보관 가능.
