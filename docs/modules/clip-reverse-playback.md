# 통합 가이드 — clip-reverse-playback

DOM 의존 없는 순수 ESM 모듈. 타임라인 편집 UI, AI API, 레시피 실행기가 같은 판정 함수를 공유한다.

## 본체 연결 지점

- **클립 속성 패널(역재생 토글)**: 클릭 시 `toggleReversePlayback(clipSettings)` 호출. 두 번 토글하면 원래 구간·설정이 그대로 복원된다.
- **타임라인·프리뷰**: `buildReverseClipPlan(settings)`의 `outputFrameCount`/`durationMs`로 클립 길이를 정하고, 플레이헤드 위치는 `mapReverseTimelineToSource(plan, timelineMs)`로 원본 `sourceFrame`·`sourceTimeMs`·`direction`을 조회한다.
- **클립 위 표시**: `plan.indicator`가 `null`이 아니면 작은 역재생 아이콘만 표시한다(`{ icon: 'reverse', labelKey: 'clip.reverse' }`).
- **오디오**: `plan.audio`(`mode`, `gain`, `reversed`)를 사용하고, `excludeFromSoundAlignment`가 `true`면 사운드 위치 정렬 대상에서 제외한다.
- **AI API·레시피**: `evaluateReversePlayback(settings)` 한 번으로 `{settings, plan, audio, excludeFromSoundAlignment, indicator}`를 얻는다. 저장/복원은 `serializeReversePlaybackState` / `deserializeReversePlaybackState` 사용.

## 공개 API

| 함수 | 설명 |
| --- | --- |
| `normalizeReverseClipSettings(input)` | 기본값 적용·검증. 허용 키: `startMs`, `endMs`, `speed`, `frameRate`, `audio`, `reversed`, `timelineStartMs` |
| `toggleReversePlayback(input, overrides?)` | `reversed` 반전. `overrides`는 `audio`/`speed`만 허용, 소스 구간 불변 |
| `decideReverseAudio({reversed, audio, hasAudio?})` | 오디오 처리 판정(`mode`, `gain`, `reversed`, `excludeFromSoundAlignment`, `reason`) |
| `buildReverseClipPlan(settings)` | 프레임 기반 재생 플랜 |
| `mapReverseTimelineToSource(plan, timelineMs)` | 절대 타임라인 위치 → `{outputFrame, sourceFrame, sourceTimeMs, direction, audio}` |
| `evaluateReversePlayback(settings)` | UI/API/레시피용 통합 판정 번들 |
| `serializeReversePlaybackState(settings)` | `version: 1` 포함 JSON 문자열 |
| `deserializeReversePlaybackState(json)` | JSON 파싱·버전 확인·검증 |

## 주의점

- 프레임 계산은 `frameRate` 기준 정수 프레임 인덱스이며, 한 프레임도 없는 구간(빈 구간)은 거부된다.
- `speed`는 0보다 커야 한다. 1 미만은 프레임 반복, 1 초과는 프레임 건너뜀. 출력 프레임 수는 `ceil(sourceFrames / speed)`.
- 역재생 시 첫 출력 프레임은 `endFrame - 1`, 마지막 출력 프레임은 소스 구간 안의 유효 프레임으로 클램프된다.
- `timelineMs`가 클립 구간 `[timelineStartMs, timelineStartMs + durationMs)` 밖이면 `RangeError`.
- `audio` 기본값은 `'mute'`. 역재생 중에는 `'mute'`/`'reverse'` 모두 `excludeFromSoundAlignment: true`.
- 기존 `monta-clip-reverse-playback-ui.mjs`(export 7개)와 export 이름 겹침 없음.
