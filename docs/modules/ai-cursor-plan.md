# 몬타컷 AI 가상 커서 계획 — 연동 문서

의존성 없는 Node ESM 순수 모듈입니다. AI 작업 단위(작업 ID·라벨·목표 좌표·시각)를
**가상 커서(색·라벨·목표 좌표·이동 경로·속도·시간)** 계획으로 변환합니다.
같은 입력은 배열 순서와 무관하게 항상 같은 결과를 냅니다(결정적 경로·결정적 순서).
실제 OS 마우스 조작이나 파일/네트워크/환경 변수 접근은 하지 않습니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `ai-cursor-plan.mjs` | 순수 변환 모듈 (`buildCursorPlan`, `runSamples` 등) |
| `ai-cursor-plan.test.mjs` | `node --test` 테스트 16건 |
| `INTEGRATION.md` | 본 문서 (입력/출력 계약 및 연동 절차) |

## 실행

```bash
node --test
```

Node 18+ ESM 환경이면 별도 설치 없이 동작합니다. 본체 코드는 수정하지 않습니다.

## API

```js
import { buildCursorPlan, runSamples } from './ai-cursor-plan.mjs';

const plan = buildCursorPlan(input);
if (!plan.ok) {
  // plan.status === '오류', plan.issues / plan.reasonCodes 표시
}
```

보조 export:

- `DEFAULT_POLICY`: 기본 정책 값
- `DEFAULT_CANVAS`: 기본 캔버스 크기(1920×1080)
- `DEFAULT_PALETTE`, `MAX_CURSORS`: 기본 커서 색상 팔레트 8색, 커서 상한 8
- `compareTasks(a, b)`: 정규화된 작업 비교자 (`atMs` → `sequence` → `id`)
- `hash32(str)`: 경로 곡률 시드용 FNV-1a 32비트 해시
- `normalizeHexColor(value)`: `#rgb`/`#rrggbb` → 소문자 6자리 색상(형식 오류면 `null`)
- `SYNTHETIC_SAMPLES`, `runSamples()`: 합성 샘플 5건과 요약 결과

## 입력 스키마

```js
{
  canvas: {                       // 선택
    width: 1920,                  // 0보다 큰 숫자 (기본 1920)
    height: 1080                  // 0보다 큰 숫자 (기본 1080)
  },
  policy: {                       // 선택
    maxCursors: 4,                // 커서 개수 상한, 1..8 정수 (기본 4)
    minSpeedPxPerSec: 120,        // 최소 속도 (기본 120)
    maxSpeedPxPerSec: 2400,       // 최대 속도 (기본 2400)
    defaultSpeedPxPerSec: 800,    // 작업별 속도 미지정 시 기본값 (기본 800)
    pathSteps: 12,                // 이동 경로 샘플 구간 수, 2..64 정수 (기본 12)
    curveStrength: 0.18,          // 경로 곡률 세기, 0..0.5 (기본 0.18)
    taskGapMs: 120,               // 같은 커서의 연속 작업 사이 간격 ms (기본 120)
    minDurationMs: 120,           // 0보다 먼 거리 이동의 최소 소요 ms (기본 120)
    startPoint: { x: 0, y: 0 },   // 모든 커서의 시작 좌표 (기본 0,0, 캔버스 안)
    palette: ['#4f8cff', ...]     // 커서 색상 팔레트 (기본 8색)
  },
  tasks: [
    {
      id: 't1',                   // 필수, 고유 문자열
      label: '클립 선택',           // 선택, 표시 라벨 (없으면 id)
      target: { x: 400, y: 300 }, // 필수, 캔버스 안의 목표 좌표 (x/y 별칭도 허용)
      atMs: 0,                    // 선택, 0 이상. 작업 정렬/시작 하한 시각 (기본 0)
      sequence: 1,                // 선택, 숫자. 같은 atMs 안에서 우선 정렬
      speedPxPerSec: 800,         // 선택, 허용 속도 범위 안의 이동 속도
      color: '#4f8cff'            // 선택, 해당 커서 색상 덮어쓰기 (#rgb/#rrggbb)
    }
  ]
}
```

- 모든 시간 단위는 밀리초(ms), 좌표/거리 단위는 픽셀(px)입니다.
- `target`은 `{ x, y }` 객체 또는 작업 최상위 `x`, `y` 필드로 줄 수 있습니다.
- `tasks`가 없거나 빈 배열이면 커서 0개짜리 정상 계획(`ok: true`)을 반환합니다.
- 비밀·개인정보(파일 경로, 사용자 이름 등)는 `label`에 넣지 않거나 UI 표시용으로만 사용하세요.

## 결정적 규칙

1. **작업 정렬**: `atMs` 오름차순 → `sequence` 오름차순(없으면 맨 뒤) → `id` 사전순
   (코드 유닛 비교, 로케일 비의존). 입력 배열 순서는 결과에 영향을 주지 않습니다.
2. **커서 배정**: 정렬된 작업을 `index % maxCursors` 순서로 커서 레인에 순환 배정합니다.
   커서 수는 `min(작업 수, maxCursors)`이며, 작업 수가 상한을 넘으면 `커서_상한_적용` 경고와
   `summary.capped: true`를 남기고 기존 커서를 재사용합니다(작업 유실 없음).
3. **커서 색상**: 해당 레인의 첫 번째 색상 지정 작업 색상이 있으면 그 색(정규화)을 쓰고,
   없으면 `policy.palette[index % palette.length]`를 씁니다.
4. **경로**: 시작점에서 목표점까지 2차 베지어 곡선을 `pathSteps` 구간으로 샘플링합니다.
   제어점의 좌우 방향과 세기는 `hash32("cursorId|taskId|from|to")`로 결정되므로 같은 입력이면
   항상 같은 경로가 나옵니다. 제어점은 캔버스 안으로 클램프되어 경로 전체가 캔버스 안에 머뭅니다.
   `curveStrength: 0`이면 직선 경로가 됩니다.
5. **속도/시간**: `distancePx = hypot(dx, dy)`,
   `durationMs = max(distancePx / speedPxPerSec * 1000, minDurationMs)` (거리 0이면 0).
   `startMs = max(커서의 이전 종료 + taskGapMs, atMs)`.
6. **좌표/시각 반올림**: 출력 좌표·거리·시각은 소수 셋째 자리까지 반올림하며 `-0`은 `0`으로
   정규화합니다(결정적 JSON 직렬화).
7. **타임라인 정렬**: 모든 이동을 `startMs` → `endMs` → `cursorIndex` → `taskId` 사전순으로 정렬합니다.
8. **오류 정렬**: 오류를 경고보다 먼저, `code` → `taskId` → `message` 순으로 정렬합니다.
   `reasonCodes`는 정렬된 `issues`에서 중복 제거한 순서입니다.

## 출력 스키마

```js
{
  ok: true,                       // 오류가 없으면 true (경고는 ok 유지)
  status: '통과' | '경고' | '오류',
  issues: [{ level: '오류' | '경고', code, message, taskId? }],
  reasonCodes: ['...'],           // 중복 제거된 사유 코드
  canvas: { width: 1920, height: 1080 },
  cursorCount: 3,
  cursors: [
    {
      id: 'cursor-1',
      index: 0,
      color: '#4f8cff',
      label: '커서 1',
      taskIds: ['t1'],
      labels: ['클립 선택'],
      startMs: 0,
      endMs: 625,
      totalDistancePx: 500,
      totalMoveDurationMs: 625,
      moves: [
        {
          cursorId: 'cursor-1',
          cursorIndex: 0,
          color: '#4f8cff',
          taskId: 't1',
          label: '클립 선택',
          from: { x: 0, y: 0 },
          to: { x: 400, y: 300 },
          distancePx: 500,
          speedPxPerSec: 800,
          durationMs: 625,
          startMs: 0,
          endMs: 625,
          durationClamped: false,
          path: [
            { x: 0, y: 0, t: 0, atMs: 0 },
            // ... 총 pathSteps + 1 개, 마지막 점은 to / endMs 와 정확히 일치
            { x: 400, y: 300, t: 1, atMs: 625 }
          ]
        }
      ]
    }
  ],
  timeline: [
    // 모든 커서의 moves 를 startMs → endMs → cursorIndex → taskId 순으로 평탄화한 배열
  ],
  summary: {
    taskCount: 3,
    cursorCount: 3,
    maxCursors: 4,
    capped: false,
    totalDistancePx: 1500,
    totalMoveDurationMs: 1800,
    makespanMs: 3000,
    pathSteps: 12
  }
}
```

- `path[i].t`는 0..1 진행률, `path[i].atMs`는 해당 점의 계획 시각입니다.
  첫 점은 `from`/`startMs`, 마지막 점은 `to`/`endMs`와 정확히 같습니다.
- `durationClamped`는 최소 이동 시간(`minDurationMs`) 보정이 적용됐는지 나타냅니다.
- `moves`와 `timeline`의 이동 객체는 같은 내용이며, 모두 JSON 직렬화 가능합니다.
- 오류가 있으면 `ok: false`, `status: '오류'`이며 `cursors`/`timeline`은 빈 배열입니다.
  `issues`와 `reasonCodes`로 원인을 표시하세요.

## 사유 코드

| 코드 | 수준 | 의미 |
| --- | --- | --- |
| `빈_입력` | 오류 | 입력이 객체가 아님 |
| `캔버스_설정_오류` | 오류 | `canvas`가 객체가 아니거나 `width`/`height`가 0 이하/비숫자 |
| `정책_설정_오류` | 오류 | 정책 값/범위/팔레트/시작점 오류 (`maxCursors`는 1..8 정수) |
| `작업_목록_오류` | 오류 | `tasks`가 배열이 아님 |
| `작업_ID_오류` | 오류 | 작업 ID가 비어 있지 않은 문자열이 아님 |
| `작업_ID_중복` | 오류 | 작업 ID 중복 (ID당 1회 보고) |
| `작업_필드_오류` | 오류 | `label`/`atMs`/`sequence` 등 필드 형식/범위 오류 |
| `목표_좌표_오류` | 오류 | 목표 좌표가 유한한 x, y 숫자가 아님 |
| `좌표_범위_초과` | 오류 | 목표 좌표가 캔버스 `[0, width] × [0, height]` 밖 |
| `속도_오류` | 오류 | 작업 속도가 0 이하/비숫자 |
| `속도_범위_초과` | 오류 | 작업 속도가 정책 허용 범위 밖 |
| `색상_형식_오류` | 오류 | 작업 `color`가 `#rgb`/`#rrggbb` 형식이 아님 |
| `커서_상한_적용` | 경고 | 작업 수가 `maxCursors`를 넘어 기존 커서에 순환 배정됨 |

## 본체 연동 절차

1. **작업 어댑터**: 본체의 AI 작업 로그를 아래 형태로 매핑합니다.
   - 작업 단위마다 고유 `id`, 선택 `label`, 캔버스 좌표 `target: { x, y }`, 선택 `atMs`/`sequence`/`speedPxPerSec`/`color`
   - 캔버스 크기는 미리보기/플레이어 뷰포트 크기를 그대로 전달합니다(좌표계 일치 필수).
   - `atMs`는 작업이 발생한 프로젝트/재생 시각을 ms로 전달합니다.
2. **계획 생성**: `buildCursorPlan(input)`을 호출합니다. 입력은 변경되지 않으므로 원본 상태를 그대로 넘겨도 됩니다.
3. **오류 처리**: `plan.ok === false`이면 `plan.issues`의 `level/code/message`를 토스트/로그에 표시하고
   커서 애니메이션을 시작하지 않습니다. `status === '경고'`이면 계획은 유효하므로 재생하되
   `reasonCodes`(예: 커서 상한 재사용)를 안내합니다.
4. **커서 렌더링**: `plan.cursors`를 커서별로 렌더링합니다.
   - `color`, `label`로 커서 외형/이름을 결정합니다.
   - 각 `move`의 `startMs`/`endMs` 사이에서 `path` 점들을 `atMs`에 맞춰 보간하며 이동합니다.
   - `path` 점은 이미 캔버스 안으로 클램프되어 있으므로 별도 좌표 보정이 필요 없습니다.
   - `durationClamped`가 `true`인 이동은 속도보다 최소 시간 보정이 우선된 이동입니다.
5. **타임라인 소비**: 전체 재생/스크럽 UI는 `plan.timeline`을 시간순으로 소비하면 됩니다.
   각 이동은 `cursorId`/`color`/`taskId`/`label`을 포함하므로 커서 상태를 재구성할 수 있습니다.
6. **재계획**: 작업이 추가/수정되면 다시 `buildCursorPlan`을 호출해 계획을 교체합니다.
   같은 입력이면 항상 같은 계획이므로 캐시 키로 입력 해시를 써도 됩니다.

### 최소 연동 예시

```js
import { buildCursorPlan } from './ai-cursor-plan.mjs';

function toCursorPlan(viewport, aiTasks) {
  const input = {
    canvas: { width: viewport.width, height: viewport.height },
    policy: { maxCursors: 4 },
    tasks: aiTasks.map((t) => ({
      id: t.id,
      label: t.title,
      atMs: t.atMs,
      target: { x: t.x, y: t.y },
      speedPxPerSec: t.speedPxPerSec,
    })),
  };
  return buildCursorPlan(input);
}

const plan = toCursorPlan(viewport, aiTasks);
if (plan.ok) {
  for (const cursor of plan.cursors) {
    renderCursor(cursor.color, cursor.label, cursor.moves); // moves[].path 를 atMs 로 재생
  }
} else {
  showIssues(plan.issues);
}
```

## 주의사항

- 본 모듈은 순수 함수만 사용하며 파일/네트워크/환경 변수/OS 마우스에 접근하지 않습니다.
  실제 마우스 포인터 이동은 본체 렌더러가 `plan`을 소비해 처리하세요.
- 커서 개수는 `maxCursors`(최대 8)로 제한됩니다. 작업이 많으면 커서가 재사용되며
  각 커서 안의 이동은 `taskGapMs` 간격을 두고 순차 실행됩니다. 동시에 보이는 커서 수는
  `cursorCount` 이하입니다.
- 경로는 결정적 2차 베지어 곡선이며 물리 시뮬레이션이 아닙니다. 속도는 직선 거리 기준
  `distancePx / speedPxPerSec`로 계산하므로 곡선을 따라가는 실제 호 길이와는 약간 다를 수 있습니다.
- 좌표/시각은 소수 셋째 자리로 반올림되므로 아주 미세한 비교에는 허용 오차를 두세요.
- 입력의 `target`/`startPoint`가 캔버스 밖이면 오류이며, 경로 제어점만 캔버스 안으로 클램프됩니다.
