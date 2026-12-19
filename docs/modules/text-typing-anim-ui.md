# text-typing-anim-ui 통합 메모

DOM·타이머에 의존하지 않는 순수 타이핑 진행 모듈. 호출자가 `timeMs`를 넘겨 프레임 상태를 조회한다.

## 파일
- `text-typing-anim-ui.mjs` — 타임라인 생성·조회·직렬화
- `text-typing-anim-ui.test.mjs` — `node --test`용 단위 테스트

## 공개 API
- `buildTimeline(config)` → timeline (순수 객체, `version: 1`)
  - `config`: `text`, `mode('auto'|'syllable'|'jamo')`, `charDelayMs`, `totalDurationMs`, `lineReveal('all'|'sequential')`, `lineGapMs`, `holdMs`, `cursor{enabled, blinkPeriodMs, visibleRatio, startVisible}`
  - 결과: `lines[{index, text, startAt, endAt, durationMs, steps[{grapheme, text}]}]`, `stepDelayMs`, `resolvedMode`, `totalSteps`, `durationMs`, `holdEndMs`
- `frameAt(timeline, timeMs)` → `{timeMs, state('typing'|'holding'|'done'), progress, totalSteps, visibleSteps, visibleText, lines, cursor}`
- 세부 조회: `visibleTextAt`, `visibleStepCountAt`, `lineStatesAt`, `cursorStateAt`
- 직렬화: `serializeTimeline(timeline)` / `deserializeTimeline(json)` (버전·형태 검증, 실패 시 throw)
- 유틸: `normalizeConfig`, `splitGraphemes`, `resolveRevealMode`

## 본체 연결 지점
1. 애니메이션 시작 시 `buildTimeline(cfg)`으로 타임라인 생성(또는 저장된 JSON을 `deserializeTimeline`).
2. 프레임 루프에서 경과 시간을 `frameAt(tl, elapsedMs)`에 전달 → `visibleText`를 텍스트 레이어에 반영, `cursor.visible`로 커서 표시, `state === 'done'`이면 정리/다음 동작.
3. AI/레시피 지시는 `config` JSON만 생성해 `buildTimeline`에 전달하면 됨. 직렬화 문자열은 재생성 없이 복원 가능.

## 주의점
- `mode: 'auto'`는 한글 음절이 하나라도 있으면 `jamo`, 아니면 `syllable`로 판정한다. 혼합 텍스트에서 음절 단위를 원하면 `syllable` 명시.
- `totalDurationMs`가 있으면 `charDelayMs`를 무시하고 스케일한다. `sequential`에서는 `lineGapMs * (줄수-1)`을 뺀 예산을 글자 스텝에 분배한다.
- `charDelayMs: 0` 또는 빈 텍스트는 `durationMs: 0`이라 `holdMs` 없이 t=0에 `done`이 될 수 있다. 등장 프레임을 보장하려면 `holdMs` 또는 최소 간격을 설정.
- `holdMs`는 완료 후 유지 구간이며 커서 깜빡임은 상태와 무관하게 `cursor` 설정의 시간 위상만 따른다. 완료 시 커서를 숨기려면 호출부에서 `state` 확인.
- 빈 줄은 `lines`에 포함되며 `sequential`에서도 간격을 소비한다. `visibleText`는 줄 구분을 `\n`으로 유지한다.
- 이모지 ZWJ·결합 문자는 `Intl.Segmenter` 기준 한 글자 단위로 등장하며, 한글 자모 모드는 완성형 음절을 `ㄱ → 가 → 각`처럼 조합 중간형으로 보여준다.
