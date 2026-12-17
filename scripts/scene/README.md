# cb-montascene

몬타컷 자동 장면 분할·컷 후보 계획 검사기 프로토타입입니다.
의존성 없는 Node ESM 순수 모듈이며, 합성 프레임 지표 시계열만으로 장면 목록과 컷 후보 사유, 마크다운 요약을 생성합니다.

## 실행

```bash
# 단위 테스트 (Node 내장 test runner만 사용)
node --test

# 합성 샘플 16건 재생성 (결정적)
node scripts/generate-samples.js
```

`package.json`의 `npm test`는 `node --test`와 동일합니다. 무거운 빌드나 외부 패키지는 사용하지 않습니다.

## 사용 예

```js
import fs from 'node:fs';
import { analyzeMontage, renderMarkdown } from './src/index.js';

const input = JSON.parse(
  fs.readFileSync('./samples/clean-hard-cuts.json', 'utf8'),
);
const result = analyzeMontage(input);
console.log(renderMarkdown(result));
```

`analyzeMontage(input, overrides?)`의 `overrides`는 `input.settings`보다 우선합니다.

## 입력 스키마

```json
{
  "id": "sample-id",
  "title": "샘플 제목",
  "description": "설명(선택)",
  "settings": {
    "minSceneSec": 1.5,
    "maxSceneSec": 12,
    "sensitivity": 0.5
  },
  "frames": [
    {
      "t": 0.0,
      "hist": 0.06,
      "audio": 0.25,
      "face": true,
      "object": false,
      "motion": 0.08
    }
  ]
}
```

- `frames`: 최소 1개. `t`는 0 이상의 유한한 숫자(초)이며 중복 불가. 정렬되지 않아도 내부에서 시각 오름차순으로 정렬합니다.
- `hist`, `audio`, `motion`: 유한한 숫자. 0~1 범위로 클램프합니다.
  - `hist`: 직전 프레임 대비 히스토그램 거리(해당 프레임 값)
  - `audio`: 오디오 에너지(직전 프레임과의 차이를 컷 신호로 사용)
  - `motion`: 모션량(해당 프레임 값)
- `face`, `object`: 불리언 또는 숫자(0.5 이상이면 존재로 간주).
- `settings`: 모두 선택. 기본값은 아래 표 참고.

### 설정 기본값 (`DEFAULT_SETTINGS`)

| 키 | 기본값 | 의미 |
|---|---:|---|
| `minSceneSec` | 1.5 | 최소 장면 길이(초) |
| `maxSceneSec` | 12 | 최대 장면 길이(초) |
| `sensitivity` | 0.5 | 컷 민감도(0~1, 높을수록 임계값 하락) |
| `transitionMinFrames` | 3 | 페이드/디졸브로 볼 최소 연속 프레임 수 |
| `transitionMinHist` | 0.12 | 전환 프레임 최소 히스토그램 거리 |
| `transitionMinMotion` | 0.1 | 전환 프레임 최소 모션량 |
| `transitionMinTotalHist` | 0.45 | 전환 구간 누적 히스토그램 거리 최소값 |
| `transitionMaxPeakHist` | 0.65 | 전환 프레임 단일 피크 상한(하드 컷과 구분) |
| `transitionMergeGapSec` | 1.0 | 페이드 아웃/인 사이 조용한 간격 병합 한도(초) |
| `mergeGapSec` | 0.4 | 근접 컷 후보 병합 간격(초) |
| `silenceThreshold` | 0.08 | 무음으로 볼 오디오 에너지 상한 |
| `silenceMinSec` | 0.3 | 무음 구간 최소 길이(초) |
| `silenceAlignSec` | 0.5 | 무음 경계 정렬 허용 거리(초) |

## 판정 알고리즘 요약

1. **프레임 정규화**: 시각 정렬·중복 검사, 지표 0~1 클램프, 존재 여부 정규화.
2. **컷 점수 계산**: `0.38*hist + 0.24*motion + 0.18*|Δaudio| + 0.20*presenceChange`.
   `presenceChange`는 얼굴/객체 변화 각각 0.5씩입니다.
3. **임계값**: `cut = 0.46 - 0.30*sensitivity`, 약한 피크 기준 `weak = cut * 0.5`.
4. **전환 구간(페이드/디졸브)**: `hist`가 중간 범위이고 `motion`이 있는 프레임이
   `transitionMinFrames` 이상 이어지고 누적 `hist`가 기준을 넘으면 전환으로 판정합니다.
   구간 내부의 국소 피크는 `TRANSITION_FALSE_POSITIVE`로 제외하고, 구간 경계에
   단일 전환 컷 후보를 만듭니다. 조용한 간격으로 분리된 페이드 아웃/인은 하나의
   `TRANSITION_FADE`로 병합하며 경계는 간격 내 최저 활동 프레임에 둡니다.
5. **무음 구간과 정렬**: `audio <= silenceThreshold`가 `silenceMinSec` 이상 이어지는
   구간을 검출하고, 하드 컷 후보가 `silenceAlignSec` 이내면 가까운 무음 경계로
   스냅합니다(`SILENCE_ALIGNED`, `snappedFrom` 기록).
6. **근접 컷 병합**: `mergeGapSec` 이내 후보는 점수가 높은 쪽만 남기고 나머지는
   `MERGED_CLOSE_CUTS`로 병합 처리합니다.
7. **최소 길이 미만 장면 병합**: 인접 경계 중 점수가 낮은(약한) 경계를 제거해
   짧은 장면을 이웃 장면과 병합합니다(`SHORT_SCENE_MERGED`).
8. **최대 길이 초과 분할**: 최대 길이를 넘는 장면은 중앙 영역의 기존 저신뢰 피크를
   승격하거나 중앙 프레임에 강제 분할 컷을 만듭니다(`MAX_LENGTH_SPLIT`).
   분할 결과가 최소 길이보다 짧으면 `UNDER_MIN_AFTER_MAX_SPLIT` 경고를 남깁니다.
9. **과분할 경고**: 초기 수용 컷이 3개 이상이면서 컷 밀도가 높거나 근접/최소 길이
   병합이 2건 이상이면 `OVERSEGMENTATION` 경고를 생성합니다.

## 출력 스키마

`analyzeMontage` 반환값:

- `id`, `title`, `description`, `duration`, `settings`, `thresholds`
- `scenes[]`: `index`, `start`, `end`, `duration`, `startFrame`, `endFrame`,
  `representativeFrame`(인덱스·시각·얼굴/객체·모션·오디오·히스토그램·salience),
  `confidence`, `reasons[]`, `reasonCodes[]`
- `candidates[]`: `frameIndex`, `t`, `score`, `confidence`, `status`
  (`accepted`/`merged`/`rejected`), `kind`(`hard_cut`/`transition`/`forced_split`),
  `source`, `synthetic`, `promotedByMaxLength`, `reasons[]`, `reasonCodes[]`,
  선택적으로 `mergedInto`, `snappedFrom`
- `warnings[]`: `code`, `label`, `severity`, `detail`(필요 시 `metrics`)
- `stats`: 프레임 수, 초기/최종 컷 수, 전환·무음 구간, 병합·분할 건수, 과분할 여부 등

`renderMarkdown(result)`는 장면 목록, 컷 후보, 사유 코드 설명, 경고, 통계를
포함한 검수용 마크다운 문자열을 반환합니다.

## 한국어 사유 코드

| 코드 | 라벨 | 요약 |
|---|---|---|
| `CUT_HIST_SPIKE` | 히스토그램 급변 | 히스토그램 거리 급증 |
| `CUT_MOTION_SPIKE` | 모션 급증 | 모션량 급증 |
| `CUT_AUDIO_TRANSIENT` | 오디오 에너지 급변 | 오디오 에너지 변화 급증 |
| `CUT_PRESENCE_CHANGE` | 얼굴/객체 존재 변화 | 얼굴·객체 존재 플립 |
| `CUT_COMBINED_SIGNAL` | 복합 신호 컷 | 단일 지표 없이 복합 점수로 수용 |
| `TRANSITION_DISSOLVE` | 디졸브 구간 병합 | 완만한 다중 프레임 변화 병합 |
| `TRANSITION_FADE` | 페이드 구간 병합 | 페이드 아웃/인 병합 |
| `TRANSITION_FALSE_POSITIVE` | 전환 구간 내 오검출 억제 | 전환 내부 피크 제외 |
| `MERGED_CLOSE_CUTS` | 근접 컷 병합 | 근접 후보 중 점수 높은 쪽 유지 |
| `SHORT_SCENE_MERGED` | 최소 길이 미만 장면 병합 | 짧은 장면을 이웃과 병합 |
| `MAX_LENGTH_SPLIT` | 최대 길이 초과 분할 | 최대 길이 초과 장면 분할 |
| `SILENCE_ALIGNED` | 무음 경계 정렬 | 무음 경계로 컷 스냅 |
| `BELOW_THRESHOLD` | 컷 점수 기준 미달 | 약한 피크 제외 |
| `CLIP_EDGE` | 클립 경계 겹침 | 시작·끝 프레임 컷 제외 |
| `SHORT_CLIP` | 클립이 최소 장면 길이보다 짧음 | 단일 장면 유지 |
| `UNDER_MIN_AFTER_MAX_SPLIT` | 최대 길이 분할 후 최소 길이 미달 | 분할 조각이 최소 길이 미만 |
| `OVERSEGMENTATION` | 과분할 경고 | 컷 밀도·병합 과다 |

## 합성 샘플 16건

`scripts/generate-samples.js`가 결정적으로 생성하며 `samples/`에 JSON으로 저장되어 있습니다.

| 파일 | 시나리오 |
|---|---|
| `clean-hard-cuts.json` | 3초 간격 하드 컷 3장면 |
| `dissolve-transition.json` | 디졸브 구간 내부 피크 억제와 단일 전환 컷 |
| `fade-out-in-silence.json` | 페이드 아웃/인과 무음 간격 병합 |
| `silence-aligned-cut.json` | 무음 경계로 컷 스냅 |
| `oversegmented-fast-cuts.json` | 0.75초 간격 빠른 컷 7개와 과분할 경고 |
| `short-scene-merge.json` | 0.75초 짧은 장면을 약한 경계 제거로 병합 |
| `max-length-split.json` | 최대 길이 초과 장면 중앙 강제 분할 |
| `presence-change-cut.json` | 얼굴/객체 존재 변화만으로 컷 검출 |
| `motion-spike-cut.json` | 모션 급증만으로 컷 검출 |
| `audio-transient-cut.json` | 오디오 에너지 급변만으로 컷 검출 |
| `noisy-low-confidence.json` | 임계값 미달 약한 피크 3개 제외 |
| `close-double-cut.json` | 0.3초 간격 이중 컷 병합 |
| `static-blip.json` | 정적 영상 약한 블립 1개 |
| `sensitivity-low.json` | 낮은 민감도에서 중간 컷 제외 |
| `sensitivity-high.json` | 높은 민감도에서 중간 컷 수용 |
| `quiet-ambient-cut.json` | 전체 무음에 가까운 환경의 시각 컷 검출 |

## 테스트

`test/planner.test.js`에 `node --test` 단위 테스트 39개가 있습니다.
설정 검증, 프레임 정규화, 신호 계산, 사유 카탈로그, 16개 샘플 전수 검증,
하드 컷·디졸브·페이드·무음 정렬·근접 병합·최소 길이 병합·최대 길이 분할·
과분할 경고·민감도·엣지 케이스·마크다운·결정성을 확인합니다.

## 범위와 한계

- 합성 데이터만 사용하며 외부 계정·결제·토큰·네트워크에 접근하지 않습니다.
- 결과는 제안용이며 실제 편집 전 검수·반영이 필요합니다.
- 오디오 에너지와 시각 지표 외의 색온도·장면 의미·음성 인식 등은 입력에 없으므로
  휴리스틱은 제공된 지표와 설정에만 의존합니다.
