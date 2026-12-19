# output-format-settings 통합 노트

산출물: `output-format-settings.mjs` (순수 ESM, DOM/의존성 없음), `output-format-settings.test.mjs` (`node --test`).

## 본체 연결 지점

1. **내보내기 설정 화면**
   - 화면 진입 시 `createOutputFormatStore(savedSettingsOrSerializedString)` 생성.
   - UI 컨트롤은 store 메서드만 호출하고, 렌더링은 `store.getSnapshot()` 결과를 사용.
   - 저장 버튼: `store.serialize()`로 직렬화 후 `store.markSaved()` 호출.
   - 실행 취소/재실행 버튼: `snapshot.canUndo/canRedo`로 활성화, `store.undo()/redo()` 호출.
   - 닫기/이탈 경고: `snapshot.dirty` 사용.
2. **내보내기 실행 파이프라인**
   - `store.getSettings()`의 `width,height,fps,codec,container,bitrateKbps`를 인코더 설정에 전달.
   - 예상 용량 표시는 `snapshot.estimatedFileSize` 또는 `estimateFileSize(settings)` 사용.
3. **API/AI 연동 (DOM 없이 동일 규칙)**
   - 옵션 조회: `store.getOptions()` (프리셋, fps, 코덱/컨테이너 호환표, 상한).
   - 상태 조회: `store.getSnapshot()` (`settings, presetId, aspectRatio, dirty, canUndo, canRedo, estimatedFileSize`).
   - 변경: `store.set({ width, height, fps, codec, container, bitrateKbps, durationSec, aspectRatioLocked })`
     또는 개별 setter / `store.selectPreset(id)`.
   - AI가 임의 JSON을 받은 경우 `parseSettings(input)`으로 검증·보정 후 `store.set(parsed.settings)`.

## 공개 API 요약

- 상수/프리셋: `SETTINGS_VERSION`, `PRESETS`, `listPresets()`, `createSettingsFromPreset(id, opts)`
- 상태 계산: `normalizeSettings`, `applySettingsPatch`, `getAspectRatio`, `resolvePresetId` (`'custom'` 포함)
- 호환성: `validateCompatibility({fps,codec,container})`, `resolveCompatibility(combo, { prefer: 'codec' | 'container' })`
- 용량: `estimateFileSizeBytes`, `estimateFileSize`, `formatFileSize`
- 직렬화: `serializeSettings`, `parseSettings`, `deserializeSettings`
- 스토어: `createOutputFormatStore(initial, { historyLimit = 50 })`
  - `getSettings`, `getSnapshot`, `getOptions`
  - `set`, `setWidth`, `setHeight`, `setAspectRatioLocked`, `setFps`, `setCodec`, `setContainer`, `setBitrateKbps`, `setDurationSec`
  - `selectPreset`, `undo`, `redo`, `markSaved`, `revertToSaved`, `serialize`, `loadSerialized`

## 통합 시 주의점

- **비율 고정**: 잠금 상태에서 한쪽 치수를 바꾸면 현재 `width/height` 비율로 다른 쪽을 계산하고 짝수 픽셀 반올림 후 `[128, 7680]`으로 클램프한다. 둘 다 동시에 넘기면 입력값을 그대로 정규화한다.
- **프리셋 판정**: `width,height,fps,codec,container,bitrateKbps`가 모두 일치해야 해당 프리셋이며, 하나라도 다르면 `custom`. `durationSec`과 `aspectRatioLocked`는 프리셋 판정에 포함되지 않는다.
- **무효 조합 대체**: `setCodec`은 코덱 유지(컨테이너 변경), `setContainer`는 컨테이너 유지(코덱 변경)를 우선한다. fps가 코덱/컨테이너 상한을 넘으면 지원 옵션 중 가장 높은 값으로 내려간다. 모든 대체는 결정적이다.
- **직렬화 버전**: 현재 `version: 1`. 향후 버전/누락/타입 오류는 `parseSettings`가 경고를 남기고 유효한 설정으로 보정하며 예외를 던지지 않는다. `ok === false`여도 `settings`는 항상 사용 가능하다.
- **이력/더티**: `historyLimit` 초과 시 가장 오래된 undo 항목을 버린다. `markSaved()`가 dirty 기준선을 갱신하며, 기준선 이전으로 undo하면 다시 dirty가 된다. 동일 값 변경은 이력을 쌓지 않는다.
- **불변성**: `getSettings()`/`getSnapshot()`은 복사본을 반환하므로 반환 객체를 직접 수정해도 store에 반영되지 않는다.
