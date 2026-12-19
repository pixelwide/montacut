# 오디오만 내보내기 형식·구간 설정 UI 준비 — 연결 지점

순수 모듈: `monta-export-audio-only-format-ui-prep.mjs` (DOM·플랫폼 API 의존 없음)

## 연결 지점

1. **UI 폼 검증**: 형식(WAV/MP3)·샘플레이트·비트레이트·채널·구간(startMs/endMs, durationMs)·파일명 입력을 `validateAudioOnlyExport(config)`로 검증. 반환 `{ ok, errors, value }`, 오류는 `{ field, code, message }` 배열이므로 필드별 메시지 표시에 그대로 사용.
2. **내보내기 실행 직전**: `resolveEncoder(format, platformEncoderOverrides)`로 인코더 결정. 기본값은 `AUDIO_FORMATS[format].defaultEncoder`(wav: `pcm_s16le`, mp3: `libmp3lame`). 호스트(맥/향후 타 플랫폼)별 인코더 차이는 이 함수의 override 인자로만 주입하고 UI·검증 로직은 건드리지 않는다.
3. **저장/복원(프리셋)**: `serializeAudioOnlyExport(config)` → JSON 문자열(`schema: monta.audioOnlyExport.v1`), `deserializeAudioOnlyExport(json)`로 복원 및 재검증.
4. **AI API·레시피**: `toAudioOnlyOperation(config)` → `{ op: 'export_audio_only', version: 1, params }`. 수신 측은 `fromAudioOnlyOperation(operation)`으로 동일한 `validateAudioOnlyExport` 판정을 거쳐 실행. UI와 API/레시피가 같은 검증기를 공유한다.

## 공개 API 요약

- 상수: `AUDIO_ONLY_SCHEMA`, `AUDIO_ONLY_OPERATION`, `AUDIO_FORMATS`, `ALLOWED_CHANNELS`
- `validateAudioOnlyExport(input) -> { ok, errors, value }`
- `serializeAudioOnlyExport(input) -> string` (실패 시 `AudioOnlyExportError` throw)
- `deserializeAudioOnlyExport(json) -> { ok, errors, value }`
- `toAudioOnlyOperation(input) -> operation` (실패 시 `AudioOnlyExportError` throw)
- `fromAudioOnlyOperation(operation) -> { ok, errors, value }`
- `resolveEncoder(format, encoderOverrides?) -> string`
- `AudioOnlyExportError { code: 'AUDIO_ONLY_EXPORT_INVALID', errors }`

## 규칙 요약

- 허용 샘플레이트: wav `8000,11025,16000,22050,24000,32000,44100,48000,96000` / mp3 `8000,11025,12000,16000,22050,24000,32000,44100,48000`
- 비트레이트(kbps): mp3 `64,96,128,160,192,256,320` 필수 / wav는 무손실이므로 `null` 또는 생략
- 채널: 1 또는 2
- 구간: `startMs` 정수 ≥ 0, `endMs` 정수 > `startMs`, `durationMs`가 있으면 `endMs <= durationMs`
- 파일명: 경로 구분자 금지, 확장자 필수이며 형식과 일치(대소문자 무시, 소문자로 정규화)

## 플랫폼 원칙

맥 기준 개발. 모듈 자체는 순수 JS로 플랫폼 의존이 없고, 인코더 이름 차이만 `resolveEncoder` 경계 뒤에 둔다. 경로 구분자는 파일명 검증에서 금지하므로 OS 차이가 없다.
