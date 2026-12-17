# cb-montainout — 몬타컷 인아웃·선택 구간 내보내기 정합 검사기 프로토타입

의존성 없는 Node ESM 순수 모듈입니다. 합성 타임라인 데이터만으로 인/아웃 구간·선택 범위 내보내기의 정합성을 검사하고, 내보내기 계획 JSON과 마크다운 요약을 만듭니다. 실제 미디어 파일을 읽거나 인코딩하지 않습니다.

## 실행 방법

```bash
# 전체 단위 테스트 (node --test)
node --test
# 또는
npm test

# 전체 합성 샘플 마크다운 요약
node src/cli.js

# 샘플 목록
node src/cli.js --list

# 특정 샘플 JSON 계획
node src/cli.js --sample normal-inout --json

# 특정 샘플 마크다운 요약
node src/cli.js --sample subtitle-misaligned --markdown
```

- Node.js 20 이상 (개발/검증 환경: v26.8.1)
- 외부 패키지 없음 (`dependencies` 없음)

## 파일 구성

| 경로 | 역할 |
| --- | --- |
| `package.json` | ESM 설정, `test` 스크립트 |
| `src/codes.js` | 한국어 사유 코드(`CODES`), 심각도/상태 라벨, 이슈 생성기 |
| `src/frames.js` | 반개구간 `[start, end)` 유틸리티(포함/겹침/교차/병합/빈틈/핸들 확장) |
| `src/checker.js` | 핵심 검사기 `checkExport(input)` — 검증·구간 확정·정합 검사·계획 조립 |
| `src/format.js` | `formatPlanJson(plan)`, `formatPlanMarkdown(plan)` |
| `src/samples.js` | 합성 샘플 12건과 `getSample(id)` |
| `src/index.js` | 공개 API 재수출 |
| `src/cli.js` | 샘플 실행 CLI |
| `test/frames.test.js` | 프레임 구간 유틸리티 테스트 |
| `test/checker.test.js` | 판정 규칙·샘플·경계 조건 테스트 |
| `test/format.test.js` | JSON/마크다운/CLI 테스트 |

## 입력 구조

`checkExport(input)`에 아래 형태의 일반 객체를 전달합니다. 모든 구간은 **반개구간 `[start, end)`**(시작 프레임 포함, 끝 프레임 제외)이며 단위는 정수 프레임입니다.

```js
{
  id: 'normal-inout',          // 선택: 계획/요약에 표시할 이름
  fps: 30,                     // 선택: 초 단위 환산용 메타데이터
  totalFrames: 900,            // 필수: 타임라인 총 길이(1 이상 정수)
  mode: 'inout',               // 필수: 'full' | 'inout' | 'selection'
  inFrame: 120,                // inout/selection 필수: 인 지점(포함)
  outFrame: 300,               // inout/selection 필수: 아웃 지점(제외)
  handleFrames: 0,             // 선택: 핸들 여유 프레임(0 이상 정수, 기본 0)
  includeAudio: true,          // 선택: 오디오 포함 여부(기본 true)
  includeSubtitles: true,      // 선택: 자막 포함 여부(기본 true)
  selectedClipIds: ['v-2'],    // selection 모드에서 선택한 영상 클립 ID 목록
  tracks: [
    {
      id: 'v1',
      type: 'video',           // 'video' | 'audio' | 'subtitle'
      clips: [
        { id: 'v-1', start: 0, end: 450 },
        { id: 'v-2', start: 450, end: 900, silent: false } // silent는 오디오 클립용
      ]
    }
  ]
}
```

- `full` 모드에서는 `inFrame`/`outFrame`과 `handleFrames`를 무시하고 `[0, totalFrames)` 전체를 사용합니다.
- `includeAudio: false`이면 오디오 클립을 출력에서 제외하고 오디오 관련 검사(누락/불일치/무음)를 생략합니다. 자막도 동일합니다.
- `tracks[].type`이 video/audio/subtitle이 아닌 트랙은 무시합니다.
- 클립 `silent: true`는 오디오 클립이 무음임을 나타내는 합성 플래그입니다.

## 출력 구조 (`checkExport` 반환 계획 JSON)

```json
{
  "id": "normal-inout",
  "mode": "inout",
  "status": "pass",
  "fps": 30,
  "timeline": { "totalFrames": 900 },
  "requested": {
    "inFrame": 120,
    "outFrame": 300,
    "handleFrames": 0,
    "includeAudio": true,
    "includeSubtitles": true
  },
  "range": {
    "requested": { "start": 120, "end": 300 },
    "selection": null,
    "final": { "start": 120, "end": 300 },
    "outputFrames": 180,
    "outputSeconds": 6,
    "handle": {
      "requested": 0,
      "appliedStart": 0,
      "appliedEnd": 0,
      "clampedStart": false,
      "clampedEnd": false
    }
  },
  "selection": null,
  "output": {
    "start": 120,
    "end": 300,
    "frames": 180,
    "seconds": 6,
    "clips": {
      "video": [],
      "audio": [],
      "subtitle": []
    }
  },
  "issues": [],
  "summary": { "errors": 0, "warnings": 0, "status": "pass" }
}
```

- `status`: 오류가 하나라도 있으면 `error`, 오류는 없고 경고가 있으면 `warning`, 둘 다 없으면 `pass`.
- `issues[]`: `{ code, severity, message, details? }`. `code`는 한국어 사유 코드, `severity`는 `error`/`warning`, `message`는 한국어 설명, `details`는 관련 구간/빈틈/클립 정보입니다.
- `output.clips.*[]`: 최종 구간 `[start, end)`로 잘린 클립 목록. `originalStart`/`originalEnd`에 원본 구간이 보존됩니다.
- `output.frames`와 `range.outputFrames`가 예상 출력 길이(프레임)이며, `fps`가 양수일 때 `seconds`도 제공합니다.
- `selection`은 `selection` 모드에서만 객체이며 요청/일치/포함 클립과 선택 스팬을 담습니다. 그 외에는 `null`.

### 사유 코드 목록

| 코드 | 심각도 | 의미 |
| --- | --- | --- |
| `인아웃_역전` | 오류 | 인 프레임이 아웃 프레임보다 크거나 같음 |
| `프레임_범위_이탈` | 오류 | 인/아웃 지점이 `[0, totalFrames]`를 벗어남 |
| `프레임_값_오류` | 오류 | 인/아웃/핸들 값이 0 이상 정수가 아님 |
| `타임라인_길이_오류` | 오류 | `totalFrames`가 1 이상 정수가 아님 |
| `클립_구간_오류` | 오류 | 클립 구간이 0 이하이거나 정수가 아니거나 타임라인을 초과 |
| `모드_오류` | 오류 | `mode`가 `full`/`inout`/`selection`이 아님 |
| `선택_클립_없음` | 오류 | 선택 모드인데 `selectedClipIds`가 비어 있음 |
| `선택_클립_미존재` | 오류 | 선택한 클립 ID를 영상 트랙에서 찾지 못함 |
| `선택_구간_겹침_없음` | 오류 | 선택한 클립 중 인/아웃 구간과 겹치는 클립이 없음 |
| `선택_클립_부분_포함` | 경고 | 선택한 클립이 인/아웃 구간에 일부만 포함되어 잘림 |
| `선택_클립_범위_이탈` | 경고 | 선택한 클립이 인/아웃 구간과 전혀 겹치지 않아 제외됨 |
| `핸들_경계_초과` | 경고 | 핸들 확장이 타임라인 경계를 넘어 잘림 |
| `빈_구간` | 경고 | 최종 구간에 영상 클립이 없거나 영상이 비어 있는 빈틈이 있음 |
| `무음_구간` | 경고 | 최종 구간에 겹치는 오디오 클립이 모두 `silent: true`임 |
| `오디오_누락` | 경고 | 오디오 포함인데 최종 구간에 오디오 클립이 없음 |
| `오디오_구간_불일치` | 경고 | 오디오 클립이 최종 구간을 완전히 덮지 못해 빈틈이 있음 |
| `자막_누락` | 경고 | 자막 포함인데 최종 구간에 자막 클립이 없음 |
| `자막_구간_불일치` | 경고 | 자막 클립이 최종 구간을 완전히 덮지 못해 빈틈이 있음 |
| `출력_길이_없음` | 오류 | 확정된 최종 구간 길이가 0 이하 |

## 판정 규칙

1. **프레임 경계**: 모든 구간은 반개구간 `[start, end)`입니다. `containsFrame(range, frame)`은 `frame >= start && frame < end`이며, 길이는 `end - start`입니다. `a.end === b.start`인 인접 클립은 겹치지도, 빈틈이 있지도 않습니다.
2. **인/아웃 검증**: `inout`/`selection` 모드에서 인/아웃은 0 이상 정수여야 하고, `inFrame < outFrame`, `outFrame <= totalFrames`여야 합니다. 위반 시 해당 오류 코드를 기록하고 요청 구간을 확정하지 않습니다.
3. **모드별 기준 구간**
   - `full`: `[0, totalFrames)`.
   - `inout`: `[inFrame, outFrame)`.
   - `selection`: `[inFrame, outFrame)`과 선택한 영상 클립 각각의 교집합을 구합니다. 겹치지 않는 선택 클립은 `선택_클립_범위_이탈` 경고로 제외하고, 일부만 겹치면 `선택_클립_부분_포함` 경고를 남깁니다. 포함된 클립이 하나도 없으면 `선택_구간_겹침_없음` 오류입니다. 선택 스팬은 포함된 클립 교집합들의 최소 시작 ~ 최대 끝(연속 범위)입니다.
4. **핸들 확장**: `full`을 제외한 모드에서 기준 구간(선택 모드는 선택 스팬)을 좌우로 `handleFrames`만큼 확장하고 `[0, totalFrames]`로 클램프합니다. 클램프가 발생하면 `핸들_경계_초과` 경고를 남기고, 실제 적용된 좌우 확장량을 `range.handle.appliedStart/appliedEnd`에 기록합니다.
5. **출력 클립 산출**: 최종 구간 `[final.start, final.end)`과 각 클립의 교집합을 취합니다. `selection` 모드의 영상은 선택된 클립만 대상으로 하며, 원본 클립 구간과 최종 구간의 교집합을 사용합니다(핸들 확장분 포함). 오디오/자막은 포함 옵션이 켜진 경우 전체 클립을 대상으로 합니다.
6. **영상 빈 구간**: 최종 구간 대비 출력 영상 클립 커버리지의 빈틈을 계산합니다. 빈틈이 있으면 `빈_구간` 경고와 `details.gaps`를 기록합니다.
7. **오디오 정합**: 오디오 포함 시, 겹치는 클립이 없으면 `오디오_누락`, 커버리지 빈틈이 있으면 `오디오_구간_불일치`, 겹치는 클립이 모두 무음이면 `무음_구간` 경고를 기록합니다.
8. **자막 정합**: 자막 포함 시, 겹치는 클립이 없으면 `자막_누락`, 커버리지 빈틈이 있으면 `자막_구간_불일치` 경고를 기록합니다.
9. **예상 출력 길이**: `final.end - final.start`(프레임). `fps`가 양수이면 초 단위를 소수 셋째 자리까지 반올림해 함께 제공합니다.

## 합성 샘플 (12건)

| ID | 시나리오 | 예상 상태 | 핵심 사유 |
| --- | --- | --- | --- |
| `normal-inout` | 정상 인/아웃 | 통과 | 없음, 출력 180프레임 |
| `inverted-inout` | 인아웃 역전 | 오류 | `인아웃_역전` |
| `selection-partial-overlap` | 선택 부분 겹침 | 경고 | `선택_클립_부분_포함`, `[200,500)`으로 잘림 |
| `empty-segment` | 빈 구간 | 경고 | `빈_구간`, `오디오_누락` |
| `handle-boundary-exceed` | 핸들 경계 초과 | 경고 | `핸들_경계_초과`, `[0,130)`으로 클램프 |
| `subtitle-misaligned` | 자막 어긋남 | 경고 | `자막_구간_불일치` |
| `full-mode` | 전체 모드 | 통과 | 없음, 출력 720프레임 |
| `frame-boundary` | 프레임 경계 | 통과 | `[100,200)` 반개구간 일관성 |
| `out-of-range` | 아웃 범위 이탈 | 오류 | `프레임_범위_이탈` |
| `silence-only` | 무음만 남는 구간 | 경고 | `무음_구간` |
| `no-selected-clips` | 선택 클립 없음 | 오류 | `선택_클립_없음` |
| `audio-misaligned` | 오디오 어긋남 | 경고 | `오디오_구간_불일치` |

## 한계

- 합성 데이터 전용 프로토타입입니다. 실제 미디어 디코딩, 코덱/컨테이너, 키프레임 정렬, 렌더링 결과 검증은 하지 않습니다.
- 선택 모드의 출력 구간은 선택 클립들의 **연속 스팬**입니다. 떨어진 선택 클립 사이의 빈틈은 별도 편집 없이 포함되며 `빈_구간` 경고로 드러납니다.
- 자막/오디오 정합은 최종 구간에 대한 **빈틈(미커버 구간) 검사** 기준입니다. 자막이 구간 밖으로 삐져나오는 경우는 최종 구간으로 잘리며 경고하지 않습니다.
- 자막은 대사가 없는 구간도 빈틈으로 간주하므로, 실제 자막 트랙에서는 구간 전체 커버리지를 전제로 한 경고가 발생할 수 있습니다.
- `fps`는 초 환산용 메타데이터이며 프레임 타임베이스 변환(드롭프레임 등)은 다루지 않습니다.
- 영상 클립끼리의 겹침(오버랩)은 오류/경고로 판정하지 않고 각 클립을 잘라 나열합니다.
- 결과는 제안용이며 검수 후 반영을 전제로 합니다.
