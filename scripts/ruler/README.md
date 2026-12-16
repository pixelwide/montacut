# 몬타컷 타임라인 룰러 눈금·타임코드 라벨 밀도 검사기 (프로토타입)

합성 줌/프레임레이트 설정으로 타임라인 룰러의 주·보조눈금 간격, 픽셀 최소 간격,
타임코드 라벨 겹침, 드롭프레임 표기(`;`)를 검사하는 순수 함수 모듈입니다.
외부 의존성·네트워크·파일 I/O 없이 Node.js 표준 모듈만 사용합니다.

## 파일
- `ruler-density.mjs` — 구현(순수 함수)
- `ruler-density.test.mjs` — 테스트 (`node:test`)
- `test-output.txt` — 테스트 실행 로그
- `RESULT.md` — 작업 결과 요약

## 실행
```bash
cd "$HOME/cb-work/montacut-ruler-label-density-20261217"
node --test ruler-density.test.mjs
```

## API
### `formatTimecode(frame, fps, dropFrame = false)`
프레임 번호를 `HH:MM:SS:FF`(비드롭) 또는 `HH:MM:SS;FF`(드롭)로 변환합니다.
지원 fps: `23.976, 24, 25, 29.97, 30, 50, 59.94, 60`.
드롭프레임은 `29.97`, `59.94`만 지원합니다. 잘못된 입력은 `code`가 붙은 예외를 던집니다.

### `checkDropFrameNotation(labels, { dropFrame })`
임의의 타임코드 라벨 배열에서 형식과 프레임 구분자(`:`/`;`)를 검사합니다.

### `buildRuler(config)`
룰러 리포트를 반환합니다. 입력은 변경하지 않습니다.
```js
import { buildRuler } from './ruler-density.mjs';

const report = buildRuler({
  fps: 29.97,
  dropFrame: true,
  pixelsPerSecond: 200,   // 줌
  viewportWidthPx: 900,
  startFrame: 0,
  majorIntervalSeconds: 1,
  minorIntervalFrames: 15,
  minMajorSpacingPx: 40,
  minMinorSpacingPx: 4,
  minLabelGapPx: 4,
  labelWidthPx: 84,       // 합성 라벨 폭
  maxTicks: 2000,
});
// report.ok, report.errors, report.warnings, report.items,
// report.spec, report.ticks, report.labels
```
각 항목은 `{ code, severity: 'error' | 'warning', message, details }` 형태입니다.

## 사유 코드
오류:
- `INVALID_FPS`, `UNSUPPORTED_FPS`, `INVALID_ZOOM`, `INVALID_VIEWPORT`
- `INVALID_START_FRAME`, `INVALID_MAJOR_INTERVAL`, `INVALID_MINOR_INTERVAL`
- `INVALID_MIN_SPACING`, `INVALID_LABEL_WIDTH`, `INVALID_DROPFRAME`, `INVALID_MAX_TICKS`
- `DROPFRAME_UNSUPPORTED_FPS`, `MINOR_LARGER_THAN_MAJOR`
- `MINOR_SPACING_BELOW_MIN`, `MAJOR_SPACING_BELOW_MIN`
- `LABEL_OVERLAP`, `DROPFRAME_NOTATION_MISSING`, `NON_DROPFRAME_NOTATION_INVALID`, `INVALID_TIMECODE_LABEL`

경고:
- `TICK_INTERVAL_MISMATCH` (보조눈금이 주눈금을 나누지 못함)
- `LABEL_GAP_BELOW_MIN` (겹치지 않으나 최소 간격 미만)
- `LABEL_CLIPPED_AT_EDGE`, `NO_LABELS_IN_VIEWPORT`, `TICK_LIMIT_EXCEEDED`

## 한계
- 합성 데이터 전용 프로토타입이며 실제 렌더러 폰트/글리프 폭을 측정하지 않습니다.
  라벨 폭은 `labelWidthPx` 고정값으로 가정합니다.
- 라벨은 왼쪽 정렬 기준으로 계산하며, 실제 UI의 패딩·아이콘·고대비 모드 등은 반영하지 않습니다.
- 드롭프레임은 표준 29.97/59.94 규칙만 구현했고, 23.976 드롭프레임 등 비표준 조합은 오류 처리합니다.
- 24시간 초과 타임코드 랩어라운드, 가변 프레임레이트(VFR), 오디오 파형/마커 레이어는 다루지 않습니다.
- `maxTicks` 초과 시 눈금을 잘라내므로 그 이후 구간은 검사하지 않습니다.

## 본체 통합

2026-12-17 프로토타입(montacut-ruler-label-density-20261217)에서 scripts/ruler/로 통합. 테스트: node --test scripts/ruler/
