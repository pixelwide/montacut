# 몬타컷 스토리보드 썸네일 그리드 계획기

클립 목록(합성 데이터)에서 스토리보드 썸네일 추출 시점과 그리드 배치(행·열·페이지 분할)를 계획하고,
너무 짧은 클립·중복 시점·페이지 경계 누락을 검사하는 순수 함수 모듈입니다.
외부 의존성·네트워크 호출 없음, Node.js 20+ (ESM).

## 파일 구성
- `scripts/storyboard/planner.mjs` — 구현 (순수 함수)
- `scripts/storyboard/index.mjs` — 공개 API 재수출
- `test/planner.test.mjs` — `node:test` 테스트 35개
- `package.json` — `npm test` 스크립트
- `INTEGRATION.md` — 통합 안내·변경점

## 사용법

```js
import { planStoryboard, validatePlan, summarizeIssues } from './scripts/storyboard/index.mjs';

const plan = planStoryboard({
  options: { fps: 30, cols: 4, rows: 3, thumbsPerClip: 3, minClipSec: 1, minGapSec: 0.5, maxPages: 0 },
  clips: [
    { id: 'c1', startTimecode: '00:00:00:00', durationSec: 12, sceneTag: 'intro' },
    { id: 'c2', startSec: 12, durationSec: 0.4, sceneTag: 'flash' },
  ],
});

// plan.pages[]      : { page, rows, cols, capacity, usedCells, emptyCells, isPartial, cells[] }
// plan.thumbnails[] : { clipId, sceneTag, thumbIndex, cellIndex, cellInPage, page, row, col,
//                       relFrames, relSec, absFrames, atSec, timecode }
// plan.issues[]     : { severity: 'error'|'warning', code, message, ...상세 }
// plan.stats        : { clipCount, thumbnailCount, pageCount, errorCount, warningCount }

const check = validatePlan(plan);   // { ok, issues, errorCount, warningCount }
const summary = summarizeIssues(plan.issues); // { errors, warnings, byCode }
```

실행:

```bash
node --test       # 또는 npm test
```

### 입력
- `clips[].id`: 문자열(없으면 `clip-N`). 중복 시 오류.
- `clips[].startTimecode`: `"HH:MM:SS:FF"` (fps 기준, ff < fps) 또는 `startSec`(초). 둘 다 없으면 0초.
- `clips[].durationSec`: 양수(초).
- `clips[].sceneTag`: 문자열(없으면 `untagged` + 경고).
- `options`: `fps`(30), `cols`(4), `rows`(3), `thumbsPerClip`(3), `minClipSec`(1), `minGapSec`(0.5), `maxPages`(0=무제한).

### 계획 규칙
- 썸네일 시점: 클립 내부 등간격 `(i+1)/(n+1)` (n=1이면 중앙). 프레임 단위 반올림.
- `minGapSec`보다 간격이 좁아지면 개수를 줄이고 `WARN_THUMBS_REDUCED`.
- 배치는 클립 입력 순서대로 전역 인덱스 0..N-1을 채우고, `page = floor(idx / (rows*cols))`,
  페이지 내 위치로 `row`/`col`을 계산. 페이지는 `capacity` 단위로 분할.

### 사유 코드
| 구분 | 코드 | 의미 |
|---|---|---|
| error | `ERR_INVALID_OPTION` | 옵션 값이 잘못됨 (cols/rows/fps/용량 등) |
| error | `ERR_NO_CLIPS` | 클립 목록이 비어 있음 |
| error | `ERR_DUPLICATE_CLIP_ID` | 클립 id 중복 |
| error | `ERR_INVALID_DURATION` | durationSec이 양수가 아니거나 숫자가 아님, 프레임 범위 초과 |
| error | `ERR_INVALID_TIMECODE` | startTimecode/startSec 형식·범위·오버플로 오류 |
| error | `ERR_CLIP_TOO_SHORT` | `durationSec < minClipSec` (썸네일 미생성) |
| error | `ERR_CELL_MISMATCH` | 썸네일/페이지의 그리드 좌표 불일치 (`validatePlan`) |
| error | `ERR_PAGE_EMPTY` | 내용이 있어야 할 페이지가 비어 있음 (`validatePlan`) |
| error | `ERR_PAGE_BOUNDARY_GAP` | 페이지 셀 누락·불연속 (경계 누락) (`validatePlan`) |
| error | `ERR_PAGE_COVERAGE` | 페이지 수/셀 합계와 썸네일 수 불일치 (`validatePlan`) |
| error | `ERR_THUMB_OUT_OF_RANGE` | 썸네일 시점이 클립 범위 밖이거나 relFrames 불일치 (`validatePlan`) |
| error | `ERR_UNKNOWN_CLIP` | 썸네일이 계획에 없는 클립 참조 (`validatePlan`) |
| warning | `WARN_MISSING_SCENE_TAG` | sceneTag 없음 → `untagged` |
| warning | `WARN_THUMBS_REDUCED` | minGapSec 때문에 썸네일 개수 축소 |
| warning | `WARN_DUPLICATE_TIMESTAMP` | 같은/근접(1프레임 이상 `minGapSec` 미만) 시점 중복 |
| warning | `WARN_CLIP_SPLIT_PAGE` | 한 클립의 썸네일이 여러 페이지에 걸침 |
| warning | `WARN_PAGE_LIMIT_EXCEEDED` | 페이지 수가 `maxPages` 초과 |

## 한계
- 합성 데이터 전용 모듈: 실제 영상 디코딩·썸네일 이미지 생성·파일 I/O 없음.
- 타임코드는 non-drop-frame 가정이며, 29.97/23.976 같은 비정수 fps 보정 없음.
- 썸네일 시점은 균등 분할만 지원(장면 전환/모션 기반 선택 없음).
- 클립은 타임라인 순서대로 입력된다고 가정(자동 정렬 없음). 겹치는 클립의 중복 시점은 경고만 하고 제거하지 않음.
- `validatePlan`은 계획 구조와 시점 유효성만 재검사하며, 원본 클립 입력과의 전체 재계산 대조는 하지 않음.
- 페이지 경계 누락 검사는 "페이지 내 셀 0..n-1 연속성 + 기대 셀 수" 기준이며, 렌더링 결과 검증은 아님.
