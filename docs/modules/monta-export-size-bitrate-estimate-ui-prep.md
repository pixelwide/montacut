# MontaCut 내보내기 예상 크기·비트레이트 모듈 통합 지점

## API
- `recommendedBitrateKbps({ width, height, fps, codec?, quality? })` → 권장 비트레이트(kbps). 해상도(픽셀 면적)·fps(24/30/60) 표 사이 선형 보간, 코덱 효율·품질 배율 적용.
- `estimateExport({ durationSec, width, height, fps, codec?, quality?, videoBitrateKbps?, audioKbps?, containerOverhead? })`
  → `{ videoBitrateKbps, audioKbps, totalBitrateKbps, videoBytes, audioBytes, overheadBytes, bytes, megabytes }`
- `invertToTargetSize({ targetMB, durationSec, width, height, fps, codec?, audioKbps?, containerOverhead? })`
  → `{ targetMB, durationSec, totalBitrateKbps, videoBitrateKbps, audioKbps, minVideoBitrateKbps, belowMinQuality, achievable, warning }`
- `buildInverseCommand(params, { input?, output?, platform? })` → `{ ...inverse, encoder, args }` (ffmpeg 인자 배열, 기본 `platform: 'darwin'`)
- `normalizeSettings(input)` / `serializeSettings(settings)` / `deserializeSettings(json)` → 검증·직렬화 왕복
- `CODECS`(h264/hevc/av1/vp9), `QUALITY_LEVELS`(low/medium/high), `BITRATE_TABLE`, `PLATFORM_CODEC_ENCODERS`, `ACTIONS`, `dispatch(action, payload)`

## 연결 지점
1. **내보내기 설정 패널**: 길이·해상도·fps·코덱·품질 상태를 `normalizeSettings`로 검증하고 `estimateExport` 결과를 예상 크기(`megabytes`)·총 비트레이트로 표시.
2. **목표 용량 역산 UI**: `targetMB` 입력 시 `invertToTargetSize`를 호출하고 `videoBitrateKbps`·`belowMinQuality`·`warning`을 표시. `achievable === false`이면 비트레이트 배정 불가 안내.
3. **명령 미리보기/실행**: `buildInverseCommand`의 `args`를 그대로 인코더 명령으로 표시·전달. 인코더 이름은 `PLATFORM_CODEC_ENCODERS` 경계에만 존재하므로 플랫폼 추가 시 이 표만 확장.
4. **설정 저장/복원**: `serializeSettings` 결과를 저장, `deserializeSettings`로 복원(왕복 동일). `videoBitrateKbps: null`은 자동(권장값), `targetMB: null`은 역산 미사용.
5. **AI API/레시피**: `dispatch('estimateExport', payload)`, `dispatch('invertToTargetSize', payload)`, `dispatch('buildInverseCommand', payload)` 등 DOM 없이 동일 연산 호출. 알 수 없는 액션은 `RangeError`.
6. **에러 처리**: 잘못된 입력(0 이하 길이/목표 용량, NaN, 정수 아닌 해상도, fps 범위 초과, 알 수 없는 코덱/품질)은 `TypeError`/`RangeError`를 던지므로 UI에서 메시지 표시.

## 주의
- 순수 ESM, DOM/Node API 의존 없음. 브라우저·워커·Node 모두 import 가능.
- 크기 단위는 1024 기준 MB(`megabytes`, `targetMB`), 비트레이트는 kbps(1000 bit/s) 기준.
- 권장 비트레이트 표는 임시 권장값이며 실제 인코더 결과와 오차가 있으므로 UI에 "예상" 표기 권장.
- 플랫폼 의존 코드는 `PLATFORM_CODEC_ENCODERS` 한 곳에만 두며 기본값은 맥(`darwin`). Windows/Linux 인코더 매핑은 추후 이 표에 추가.
- 테스트: `node --test monta-export-size-bitrate-estimate-ui-prep.test.mjs`
