# 몬타컷 AI 실시간 보기 계획 — 연동 문서

의존성 없는 Node ESM 순수 모듈입니다. AI 작업 이벤트(클립 선택·자르기·전환·자막·색보정)를
**재생 순서**, **속도 배율**, **하이라이트 대상**으로 변환합니다. 같은 입력은 배열 순서와 무관하게
항상 같은 결과를 냅니다(결정적 순서).

## 파일

| 파일 | 역할 |
| --- | --- |
| `ai-live-view-plan.mjs` | 순수 변환 모듈 (`buildLiveViewPlan`, `runSamples` 등) |
| `ai-live-view-plan.test.mjs` | `node --test` 테스트 16건 |
| `INTEGRATION.md` | 본 문서 (입력/출력 계약 및 연동 절차) |

## 실행

```bash
node --test
```

Node 18+ ESM 환경이면 별도 설치 없이 동작합니다. 본체 코드는 수정하지 않습니다.

## API

```js
import { buildLiveViewPlan, runSamples } from './ai-live-view-plan.mjs';

const plan = buildLiveViewPlan(input);
if (!plan.ok) {
  // plan.status === '오류', plan.issues / plan.reasonCodes 표시
}
```

보조 export:

- `DEFAULT_POLICY`: 기본 정책 값
- `EVENT_TYPE_RANK`: 동시각 이벤트 정렬용 유형 순위
- `normalizeEventType(type)`: 유형 별칭 정규화 (`'클립 선택'` → `'clip.select'`)
- `compareEvents(a, b)`: 정규화된 이벤트 비교자
- `SYNTHETIC_SAMPLES`, `runSamples()`: 합성 샘플 5건과 요약 결과

## 입력 스키마

```js
{
  projectId: 'proj-1',            // 선택, 비어 있지 않은 문자열
  policy: {                       // 선택
    defaultSpeed: 1,              // 기본 배율 (기본 1)
    minSpeed: 0.25,               // 최소 배율 (기본 0.25)
    maxSpeed: 4,                  // 최대 배율 (기본 4)
    transitionDefaultSec: 0.5,    // 전환 길이 미지정 시 기본값 (기본 0.5)
    timeToleranceSec: 1e-6        // 시간 비교 허용 오차 (기본 1e-6)
  },
  clips: [
    {
      id: 'c1',                   // 필수, 고유 문자열
      label: '오프닝',             // 선택, 표시 이름 (없으면 id)
      startSec: 0,                // 필수, 0 이상. 타임라인 정렬 키
      durationSec: 10,            // 필수, 0보다 큼. 원본 미디어 전체 길이
      sourceInSec: 0,             // 선택, 초기 잘라내기 시작 (기본 0)
      sourceOutSec: 10,           // 선택, 초기 잘라내기 끝 (기본 durationSec)
      speed: 1                    // 선택, 초기 배율 (기본 policy.defaultSpeed)
    }
  ],
  events: [
    {
      id: 'e1',                   // 필수, 고유 문자열
      type: 'clip.select',        // 필수, 아래 유형/별칭 참고
      atSec: 0,                   // 선택, 0 이상. 이벤트 정렬 기준 시각 (기본 0)
      sequence: 1,                // 선택, 숫자. 같은 atSec 안에서 우선 정렬
      clipId: 'c1',               // 유형별 필수/선택
      // ... 유형별 필드
    }
  ]
}
```

### 이벤트 유형과 필드

| 정규 유형 | 별칭 예시 | 필드 | 변환 결과 |
| --- | --- | --- | --- |
| `clip.select` | `select`, `Clip Select`, `클립 선택` | `clipId`(필수), `speed`(선택) | 클립 선택 표시, 배율 덮어쓰기, 클립 구간 하이라이트 |
| `trim` | `clip.trim`, `cut`, `자르기` | `clipId`(필수), `inSec`/`outSec` 또는 `startSec`/`endSec`(원본 초) | 원본 구간 변경(마지막 이벤트 승리), 재생 길이 재계산 |
| `transition` | `전환` | `fromClipId`/`toClipId`(또는 `from`/`to`), `kind`(`dissolve`\|`fade`\|`wipe`\|`cut`), `durationSec` | 인접 경계 전환 창/메타데이터, 전환 하이라이트 |
| `subtitle` | `sub`, `자막` | `text`(필수), `startSec`/`endSec` 또는 `atSec`+`durationSec` (재생 타임라인 초) | 자막 구간, 겹치는 클립 연결, 자막 하이라이트 |
| `color` | `color.grade`, `colorgrade`, `색보정` | `clipId`(선택, 없으면 전역), `preset`/`lut`, `adjustments`(또는 `params`, 숫자 객체) | 클립별/전역 색보정 병합(마지막 값 승리), 색보정 하이라이트 |

- `atSec`은 이벤트 처리 순서를 정하는 AI 작업 시각이며, 자막에서 `startSec`/`endSec`가 없을 때는 시작 시각으로도 쓰입니다.
- 모든 시간 단위는 초(sec)입니다.
- `adjustments`는 키별로 병합되며 같은 키는 나중 이벤트가 이깁니다. `preset`/`lut`도 나중 값이 이깁니다.
- 같은 클립에 `trim`이 여러 번 오면 마지막 `trim`의 `[inSec, outSec]`이 최종 구간입니다.

## 결정적 순서 규칙

1. **이벤트 정렬**: `atSec` 오름차순 → `sequence` 오름차순(없으면 맨 뒤) → 유형 순위(`clip.select` < `trim` < `transition` < `subtitle` < `color`) → `id` 사전순(코드 유닛 비교, 로케일 비의존).
2. **재생 순서**: 클립을 `startSec` 오름차순 → `id` 사전순으로 정렬한 뒤, 자르기/배율을 적용한 재생 길이로 0초부터 순차 배치합니다.
3. **하이라이트 정렬**: `startSec` → `endSec` → `priority` 내림차순 → 종류 순위(`clip` < `trim` < `color` < `transition` < `subtitle`) → `eventId` 사전순.
4. **오류 정렬**: 오류를 경고보다 먼저, `code` → `eventId` → `clipId` → `message` 순. `reasonCodes`는 정렬된 `issues`에서 중복 제거한 순서입니다.
5. 입력 배열 순서는 결과에 영향을 주지 않습니다. 입력 객체/배열은 변경하지 않습니다.

## 변환 규칙 요약

- **재생 세그먼트**: `sourceDuration = sourceOutSec - sourceInSec`, `durationSec = sourceDuration / speed`.
  세그먼트는 `order`(1부터), `startSec`/`endSec`(재생 타임라인), `sourceInSec`/`sourceOutSec`, `speed`,
  `color`, `eventIds`, `transitionIn`/`transitionOut`을 가집니다.
- **전환**: `fromClipId`와 `toClipId`는 재생 순서에서 인접해야 합니다. 창은 경계 시각 중심으로
  `durationSec/2`씩 확장하며 인접 클립 범위로 자릅니다. `kind: 'cut'`은 길이 0입니다.
  같은 경계(`from->to`)에 전환이 중복되면 오류입니다.
- **자막**: 재생 타임라인 기준 `[startSec, endSec)`이며, 시작 시각이 속한 세그먼트의 `clipId`에 연결됩니다.
  경계 시각에 정확히 시작하면 다음 세그먼트에 연결됩니다.
- **색보정**: 클립별 병합 결과는 세그먼트 `color`에, `clipId` 없는 전역 색보정은 `globalColor`에 담깁니다.
- **배율 요약**: `speed.multipliers`(클립별), `speed.unique`(오름차순 고유 배율),
  `speed.weightedAverage`(전체 원본 길이 합 / 전체 재생 길이 합)를 제공합니다.
- **하이라이트**: 모든 이벤트가 하나 이상의 하이라이트를 만듭니다.
  `targetType`은 `clip` | `transition` | `subtitle` | `global`, `priority`는 클립 선택 1, 자르기/색보정 2, 전환/자막 3입니다.

## 출력 스키마

```js
{
  ok: true,                       // 오류가 없으면 true (경고는 ok 유지)
  status: '통과' | '경고' | '오류',
  issues: [{ level: '오류' | '경고', code, message, eventId?, clipId? }],
  reasonCodes: ['...'],           // 중복 제거된 사유 코드
  projectId: 'proj-1' | null,
  playback: {
    order: [
      {
        order: 1, clipId: 'c1', label: '오프닝',
        timelineStartSec: 0, startSec: 0, endSec: 10, durationSec: 10,
        sourceInSec: 0, sourceOutSec: 10, sourceDurationSec: 10,
        speed: 1, selected: true, trimEventId: null,
        color: null | { preset, lut, adjustments, eventIds },
        eventIds: ['e1'],
        transitionIn: null | { eventId, kind, durationSec, fromClipId },
        transitionOut: null | { eventId, kind, durationSec, toClipId }
      }
    ],
    totalDurationSec: 10,
    clipOrder: ['c1']
  },
  speed: {
    multipliers: [{ clipId, speed, sourceDurationSec, playbackDurationSec }],
    unique: [1],
    weightedAverage: 1
  },
  highlights: [
    {
      eventId: 'e1', kind: 'clip' | 'trim' | 'color' | 'transition' | 'subtitle',
      targetType: 'clip' | 'transition' | 'subtitle' | 'global',
      targetId: 'c1', clipId: 'c1' | null, clipIds: ['c1'],
      startSec: 0, endSec: 10, label: '클립 선택: 오프닝',
      priority: 1, actionAtSec: 0,
      // 선택 필드: sourceInSec/sourceOutSec (clip/trim)
    }
  ],
  transitions: [{ eventId, fromClipId, toClipId, kind, durationSec, atSec, startSec, endSec, label }],
  subtitles: [{ eventId, text, startSec, endSec, clipId, label }],
  colorGrades: [{ eventId, clipId, targetType, preset, lut, adjustments, label }],
  globalColor: null | { preset, lut, adjustments, eventIds },
  eventOrder: ['e1']             // 정규 정렬된 이벤트 ID 순서
}
```

오류가 있으면 `ok: false`, `status: '오류'`이며 `playback.order` 등 계획 배열은 빈 값으로 돌려줍니다.
`issues`와 `reasonCodes`로 원인을 표시하세요.

## 사유 코드

| 코드 | 수준 | 의미 |
| --- | --- | --- |
| `빈_입력` | 오류 | 입력이 객체가 아님 |
| `프로젝트_ID_오류` | 오류 | `projectId`가 비어 있지 않은 문자열이 아님 |
| `정책_설정_오류` | 오류 | 정책 값/범위 오류 |
| `클립_없음`, `클립_목록_오류`, `클립_필드_오류`, `클립_ID_오류`, `클립_ID_중복` | 오류 | 클립 정의 오류 |
| `이벤트_목록_오류`, `이벤트_필드_오류`, `이벤트_ID_오류`, `이벤트_ID_중복`, `이벤트_유형_오류` | 오류 | 이벤트 공통 오류 |
| `클립_참조_오류` | 오류 | 없는 클립 참조 |
| `배율_오류`, `배율_범위_초과` | 오류 | 배율이 0 이하이거나 허용 범위 밖 |
| `자르기_범위_오류` | 오류 | `0 <= in < out <= durationSec` 위반 |
| `전환_참조_오류`, `전환_종류_오류`, `전환_길이_오류`, `전환_인접_오류`, `전환_길이_초과`, `전환_중복` | 오류 | 전환 정의/배치 오류 |
| `자막_텍스트_오류`, `자막_시간_오류`, `자막_범위_초과` | 오류 | 자막 텍스트/시간 오류 |
| `자막_범위_보정` | 경고 | 자막 끝이 허용 오차 안에서 전체 길이를 넘어 보정됨 |
| `색보정_설정_오류` | 오류 | 색보정 설정이 비었거나 숫자가 아님 |

## 본체 연동 절차

1. **이벤트 어댑터**: 본체의 AI 작업 로그를 아래 형태로 매핑합니다.
   - 클립 목록: 타임라인 클립의 `id`, `startSec`, `durationSec`, `sourceInSec`, `sourceOutSec`, `speed`
   - AI 작업: `{ id, type, atSec, clipId/fromClipId/toClipId, ... }` (한국어 유형 그대로 전달해도 정규화됨)
   - 비밀·개인정보(파일 경로, 사용자 이름 등)는 이벤트/클립 `label`에 넣지 않거나 UI 표시용으로만 사용
2. **계획 생성**: `buildLiveViewPlan(input)`을 호출합니다. 입력은 변경되지 않으므로 원본 상태를 그대로 넘겨도 됩니다.
3. **오류 처리**: `plan.ok === false`이면 `plan.issues`의 `level/code/message`를 토스트/로그에 표시하고 재생을 시작하지 않습니다.
   `status === '경고'`이면 계획은 유효하므로 재생하되 `reasonCodes`를 안내합니다.
4. **재생 순서**: `plan.playback.order`를 순서대로 재생합니다. `startSec`/`endSec`은 0초부터 이어지는
   재생 타임라인이며 `sourceInSec`/`sourceOutSec`과 `speed`로 실제 미디어 구간·배속을 설정합니다.
5. **속도 배율**: 세그먼트별 `speed`를 플레이어 배속에 적용하고, 요약 UI에는 `plan.speed.weightedAverage`와
   `plan.speed.unique`를 표시합니다.
6. **하이라이트**: `plan.highlights`를 재생 시각 순으로 소비합니다.
   - `kind === 'clip'` → 클립 선택 강조
   - `kind === 'trim'` → 잘라내기 결과 구간 강조
   - `kind === 'transition'` → 경계 전환 오버레이 (`plan.transitions`의 `kind`/`durationSec` 사용)
   - `kind === 'subtitle'` → 자막 오버레이 (`plan.subtitles`의 `text` 사용)
   - `kind === 'color'` → 색보정 적용 표시 (`plan.playback.order[].color` 또는 `plan.globalColor` 사용)
7. **재생 중 편집 반영**: 이벤트가 추가/수정되면 다시 `buildLiveViewPlan`을 호출해 계획을 교체합니다.
   같은 입력이면 항상 같은 계획이므로 캐시 키로 입력 해시를 써도 됩니다.

### 최소 연동 예시

```js
import { buildLiveViewPlan } from './ai-live-view-plan.mjs';

function toLiveView(project, aiEvents) {
  const input = {
    projectId: project.id,
    clips: project.clips.map((c) => ({
      id: c.id,
      label: c.name,
      startSec: c.startSec,
      durationSec: c.durationSec,
      sourceInSec: c.sourceInSec ?? 0,
      sourceOutSec: c.sourceOutSec ?? c.durationSec,
      speed: c.speed ?? 1,
    })),
    events: aiEvents,
  };
  return buildLiveViewPlan(input);
}

const plan = toLiveView(project, aiEvents);
if (plan.ok) {
  renderTimeline(plan.playback.order);   // 재생 순서/구간/배속
  renderHighlights(plan.highlights);     // 하이라이트 대상/창
} else {
  showIssues(plan.issues);
}
```

## 주의사항

- 본 모듈은 순수 함수만 사용하며 파일/네트워크/환경 변수에 접근하지 않습니다.
- 전환은 재생 세그먼트 길이를 줄이지 않고 경계 창(`startSec`/`endSec`)과 메타데이터로만 표현합니다.
  실제 크로스페이드 오버랩 렌더링은 본체 렌더러에서 `transitionOut`/`transitionIn`을 보고 처리하세요.
- 자막/전환 시간은 **최종 재생 타임라인** 기준입니다. 자르기·배율이 바뀌면 전체 길이가 달라지므로
  자막이 전체 길이를 넘으면 `자막_범위_초과` 오류가 납니다.
- 입력의 클립/이벤트 순서는 결과에 영향을 주지 않지만, 같은 클립에 대한 `trim`/`color`/`clip.select`는
  위 정렬 규칙에 따른 마지막 이벤트가 최종값이 됩니다.
