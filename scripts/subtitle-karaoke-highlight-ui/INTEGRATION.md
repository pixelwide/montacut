# INTEGRATION

## 연결 지점 (본체)
- 자막 렌더러: 단어별 span/텍스트 노드 생성 시 `buildHighlightState(words, currentTimeSec, { preset })` 결과를 사용.
  - `state.words[i].state` → `past | current | next | future` 클래스/스타일 매핑
  - `state.words[i].fill` → 현재 단어 채움 비율(0~1), `progress`와 동일
  - `state.words[i].color`, `state.preset` → CSS 변수/인라인 색상 주입
  - `state.sentenceProgress` → 문장 단위 진행 바/스크러버 표시용
- 재생 루프: `requestAnimationFrame` 또는 timeupdate에서 초 단위 현재 시각을 그대로 전달(변환 불필요).
- 저장/불러오기: 프로젝트 JSON에 `serializeHighlight({ words, preset })` 문자열 저장 → 로드 시 `deserializeHighlight` 후 `buildHighlightState`.
- AI/API·레시피 지시: DOM 없이 `normalizeWords` + `buildHighlightState`만으로 계산 가능. 프리셋은 `isValidPreset`/`getPreset`으로 검증, 잘못된 이름은 `presetFallback: true`와 함께 `fill`로 폴백.

## API 요약
- `normalizeWords(words)` → `{ text, start, end }[]` (초 단위, 정렬·겹침/역전/음수 보정, 빈 단어 제거)
- `buildHighlightState(words, timeSec, { preset })` → `{ phase, index, progress, sentenceProgress, preset, presetFallback, words[] }`
- `PRESETS`, `DEFAULT_PRESET`, `isValidPreset`, `getPreset`, `resolvePreset`
- `serializeHighlight({ words, preset })` / `deserializeHighlight(json)`

## 주의점
- 시각 단위는 **초**(ms 아님). ms를 쓰는 본체라면 `/1000` 후 전달.
- 경계 규칙: 맞닿은 단어(`prev.end === next.start`)에서 다음 단어가 current. 마지막 단어 `end`는 포함(progress 1). 0길이 단어는 해당 시각에만 current(progress 1). 첫 단어 시작 전 `phase='before'`, 마지막 끝 이후 `phase='after'`(index -1).
- `normalizeWords`는 입력을 변형하지 않고 새 배열을 반환. 겹침은 앞 단어의 `end`를 다음 단어 `start`로 잘라 해결하므로 원본 타이밍이 필요하면 보존본을 따로 유지.
- 비유한(NaN 등) 시각은 0으로 처리. 음수 시각은 '시작 전'으로 간주.
- 프리셋 검증 실패는 예외가 아니라 `fill` 폴백 + `presetFallback` 플래그로 알린다.
- 파일: `subtitle-karaoke-highlight-ui.mjs`, 테스트 `node --test subtitle-karaoke-highlight-ui.test.mjs`.
