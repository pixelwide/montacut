# 몬타컷 비트 싱크 컷 연결 지점 (INTEGRATION)

이 폴더의 `beat-sync.mjs`는 순수 함수만 제공한다(파일·타임라인 상태 접근 없음).
본체에서는 아래 두 지점에만 연결하면 된다.

## 1. 비트 마커 → `beats` 입력

- 타임라인/오디오 마커에서 비트 시각(초)을 읽어 `beats` 배열로 전달한다.
- 숫자 배열 또는 `{ time }` 객체 배열 모두 허용한다. 정렬·중복 제거는 `validateBeats`가 수행한다.
- BPM 그리드로 생성한 비트도 동일하게 초 단위 숫자로 전달한다.
- 비트가 없으면 빈 배열을 넘긴다(예외 아님, 후보 0개).

## 2. 솔버 후보 → `generateCandidateCuts` / `planBeatSyncCuts`

```js
import { generateCandidateCuts, planBeatSyncCuts } from './beat-sync.mjs';

// 후보 컷 시각만 필요할 때
const candidateTimes = generateCandidateCuts({
  beats,                  // 비트 마커 시각(초)
  cuts: existingCutTimes, // 선택: 기존 컷 경계(허용 오차 내 스냅)
  duration,               // 타임라인 길이(초)
  minClipLength,          // 최소 클립 길이(초, 예: 2~3프레임)
  tolerance,              // 스냅 허용 오차(초, 기본 0.05)
  lockedRegions,          // 잠근 구간 [[start, end], ...] 또는 [{start, end}]
});

// 상세 계획(원본 시각, 델타, 비트 인덱스, 잠금 여부)이 필요할 때
const plan = planBeatSyncCuts({ beats, cuts: existingCutTimes, duration, minClipLength, tolerance, lockedRegions });
// plan.cuts[i] = { time, original, delta, beatIndex, source: 'locked'|'snapped'|'beat', locked }
```

- `lockedRegions` 안의 비트는 후보에서 제외되고, 잠긴 기존 컷은 스냅·최소 길이 정리에서도 그대로 보존된다.
- 겹치거나 맞닿은 잠금 구간은 자동 병합된다.
- 최소 클립 길이는 시작(0)·끝(`duration`) 경계와 컷 사이 간격 모두에 적용된다.
- 솔버는 `candidateTimes`를 후보 노드/경계로만 쓰고, 최종 채택은 기존 솔버 규칙에 맡긴다.

## 3. 주의

- `tolerance`는 스냅 판정에만 쓰며, 비트 후보 자체는 비트 시각 그대로 생성된다.
- 잠긴 컷끼리 `minClipLength`보다 가까우면 둘 다 보존된다(잠금 우선).
- 본 모듈은 상태를 저장하지 않으므로 호출부에서 타임라인 상태를 읽어 인자로 넘기고 결과를 커밋하면 된다.
