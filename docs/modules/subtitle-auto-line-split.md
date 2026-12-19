# INTEGRATION — subtitle-auto-line-split

순수 ESM 모듈(`src/modules/subtitle-auto-line-split.mjs`). DOM·프레임워크·플랫폼 API 의존 없음(맥/윈도우 공통).
시간 단위는 ms, 상태는 `{ schemaVersion, config, cues }` JSON으로 직렬화 가능.

## 본체 연결 지점

- **자동 정리 버튼(아이콘 1개)**: 현재 타임라인 자막 큐 배열을 `planAutoLineSplit({ config, cues })`에 넘기고,
  결과 `cues`로 큐 목록을 교체한다. 각 큐는 `keep`(그대로) / `wrap`(줄바꿈만) / `split`(두 큐로 분할) / `empty`로 처리된다.
- **분할 시 시간 처리**: `planAutoLineSplit`이 내부에서 `allocateSplitTiming`을 호출해
  글자 수 비례 시간 배분 → `minDisplayMs` 보장(부족 시 앞뒤 빈 간격으로 확장) → 인접 큐 겹침 방지까지 끝낸 `startMs`/`endMs`를 돌려준다.
  UI는 결과 큐를 그대로 반영하면 되고 별도 겹침 보정이 필요 없다.
- **미리보기/판정만 필요할 때**: `analyzeSubtitleLineSplit(text, config)`로 `action`/`lines`/`split` 제안만 조회(상태 변경 없음).
- **설정 저장·복원**: `serializeAutoLineSplitState(state)` / `deserializeAutoLineSplitState(json)`.
- **AI/API·레시피**: `describeAutoLineSplitApi()`로 스펙 조회, `applyAutoLineSplitRecipe(state, name, overrides?)`로
  `shorts`/`longform`/`english-heavy` 프리셋 적용, `planAutoLineSplitRecipe(state, name, overrides?)`로 판정 실행.
  UI 버튼과 AI 호출이 같은 `planAutoLineSplit` 순수 함수를 공유한다.

## API

- 상수: `AUTO_LINE_SPLIT_SCHEMA_VERSION`, `AUTO_LINE_SPLIT_DEFAULT_CONFIG`, `AUTO_LINE_SPLIT_RECIPES`
- 설정: `normalizeAutoLineSplitConfig(input?) -> config`
  - `maxCharsPerLine`(가중 글자 수, 기본 32), `maxLines`(기본 2), `koreanWeight`(2), `latinWeight`(1),
    `minDisplayMs`(800), `allowExtendForMinDuration`(true), `durationWeight`(`chars`|`width`)
- 글자 폭: `measureSubtitleWeight(text, config?) -> number`, `toSubtitleGraphemes(text) -> string[]`
- 줄바꿈: `wrapSubtitleText(text, config?) -> { lines, widths, wrappedText, overflow, splitSuggested, warnings }`
  - 단어 경계 유지, 2줄이면 균형 분할, 단어 하나가 한 줄을 넘을 때만 `WORD_TOO_LONG` 경고와 함께 그래핌 강제 분할
- 분할 판정: `analyzeSubtitleLineSplit(text, config?) -> { action, lines, wrappedText, split, warnings }`
  - `split`: `{ before, after, beforeLines, afterLines, balanceScore, fitsTwoCues, wordCut }`
  - `findSubtitleSplitPoint(text, config?) -> split | null`
- 시간 배분: `allocateSplitTiming({ startMs, endMs }, [part1Text, part2Text], { config, prevEndMs?, nextStartMs? })`
  - 반환: `{ startMs, endMs, durationMs, parts: [{ startMs, endMs, durationMs }], warnings }`
  - 경고 코드: `TIMING_EXTENDED`, `MIN_DISPLAY_UNMET`, `NEIGHBOR_OVERLAP_TRIMMED`, `NO_ROOM_BETWEEN_NEIGHBORS`
- 상태/실행: `createAutoLineSplitState(cues?, config?)`, `normalizeAutoLineSplitState(state)`,
  `normalizeAutoLineSplitCue(cue)`, `planAutoLineSplit(stateOrCues, configOverrides?) -> { config, cues, actions, warnings, summary }`
- 레시피/API: `applyAutoLineSplitRecipe`, `planAutoLineSplitRecipe`, `describeAutoLineSplitApi`
- 직렬화: `serializeAutoLineSplitState(state) -> json`, `deserializeAutoLineSplitState(json) -> state`

## 검증

```sh
node --test
```

- 결과: 27 tests, 27 pass, 0 fail (`src/modules/subtitle-auto-line-split.test.mjs`)
- 본체 `monta-media-manager`의 `scripts/`·`src/` export 이름과 충돌 없음 확인.
