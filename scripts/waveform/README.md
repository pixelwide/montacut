# Waveform peaks

오디오 샘플 배열(모노)을 구간별 min/max 피크로 다운샘플하고, 정규화와 dB 변환을 제공하는 순수 ES 모듈입니다. 입력 배열을 변경하지 않으며 Node 내장 API만 사용합니다.

## API (`peaks.mjs`)

- `computePeaks(samples, { buckets?, bucketSize? })`
  - `samples`: 숫자 배열 또는 numeric typed array. 모든 샘플은 유한한 숫자여야 합니다.
  - `buckets`: 목표 구간 수(기본값 `100`, 양의 정수). 구간 크기는 `ceil(length / buckets)`이며, 샘플 수보다 많으면 샘플당 1구간으로 제한됩니다.
  - `bucketSize`: 구간당 샘플 수(양의 정수). `buckets`와 동시에 지정할 수 없습니다.
  - 반환: `[{ start, end, min, max }]`. `start`는 포함, `end`는 미포함 샘플 인덱스입니다.
  - 빈 입력은 `[]`를 반환합니다.
- `normalizePeaks(peaks, { target? })`
  - 전체 최대 절대 진폭이 `target`(기본 `1`)이 되도록 min/max를 같은 비율로 스케일합니다.
  - 무음(모두 0)은 0으로 유지합니다. 새 객체 배열을 반환합니다.
- `amplitudeToDb(amplitude, { floorDb? })`
  - `20 * log10(|amplitude|)`로 변환하고 `floorDb`(기본 `-120`, 0 이하)에서 클램프합니다.
  - 진폭 0은 `floorDb`를 반환합니다.
- `peaksToDb(peaks, { floorDb? })`
  - 각 피크를 `{ start, end, minDb, maxDb }`로 변환합니다. dB 변환은 부호를 잃습니다.

잘못된 타입은 `TypeError`, 유효하지 않은 값/옵션은 `RangeError`를 던집니다.

## 사용 예

```js
import { computePeaks, normalizePeaks, peaksToDb } from './peaks.mjs';

const peaks = normalizePeaks(computePeaks(samples, { buckets: 800 }));
const dbPeaks = peaksToDb(peaks, { floorDb: -96 });
```

## 테스트

```sh
node --test scripts/waveform/peaks.test.mjs
```

## LOD (줌 단계별 파형 해상도)

2026-12-17 프로토타입(montacut-waveform-lod-zoom-v2-20261217)에서 scripts/waveform/lod.mjs로 통합. 테스트: node --test scripts/waveform/
