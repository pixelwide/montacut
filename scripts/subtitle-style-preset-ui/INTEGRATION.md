# subtitle-style-preset-ui 통합 메모

순수 모듈( DOM/저장소/React 의존 없음). 파일:
- `subtitle-style-preset-ui.mjs` — 상태·검증·계획·적용·되돌리기·직렬화
- `subtitle-style-preset-ui.test.mjs` — `node --test subtitle-style-preset-ui.test.mjs`

## 상태 형태
```js
state = {
  presets: [{ id, name, style }],
  subtitles: [{ id, speakerId, style, overrides? }], // effective = { ...style, ...overrides }
}
style = { fontFamily, fontSize, textColor, backgroundColor, outlineColor, outlineWidth, position }
```
- `style`: 자막 기본 스타일, `overrides`: 개별 자막 덮어쓰기(부분 객체).
- 색상은 `#RRGGBB` 또는 `#RRGGBBAA`(소문자 정규화), `fontSize` 8~200, `outlineWidth` 0~20, `position`은 `POSITIONS` 9종.
- 프리셋 `id`는 `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/`, 이름은 1~60자.

## API
- `validateStyle(style)` / `validatePreset(preset)` → `errors[{ field, code }]` (빈 배열이면 정상)
- `createDefaultPresets()` → 기본 프리셋 3종 새 복사본 (`DEFAULT_PRESETS`는 동결 원본)
- `createPreset({ id?, name, style })` → `{ ok, preset }` | `{ ok:false, errors }`
- `clonePreset(presets, id, newName?)` → `{ ok, preset, presets }`; 이름 중복 시 `"이름 (2)"` 자동 부여, id도 유일화
- `renamePreset(presets, id, newName)` → `{ ok, preset, presets }`; 중복 이름은 `duplicate_name` 거부
- `planPresetApply(state, { presetId, scope, preserveOverrides? })` → `{ ok, plan }`
  - `scope`: `{ type:'selected', subtitleIds }` | `{ type:'speaker', speakerIds }` (또는 `speakerId`) | `{ type:'all' }`
  - `plan`: `{ presetId, scope, preserveOverrides, matchedCount, changes[{ subtitleId, changedFields, before, after }], inverse }`
- `applyPreset(state, request)` → `{ ok, state, plan }` (원본 불변, 새 state 반환)
- `revertPresetApply(state, plan.inverse)` → `{ ok, state, restoredCount }` (실행 취소용)
- `serializePresets(presets)` → JSON 문자열(`{ version:1, presets }`)
- `deserializePresets(raw)` → `{ ok, presets }` | `{ ok:false, errors }` (버전·형식·검증·중복 id/이름 거부)

## 본체 연결 지점
1. 자막 스타일 UI: `state.presets`를 목록/편집 폼에 바인딩, 저장 시 `createPreset`/`renamePreset`/`clonePreset` 결과로 교체.
2. 일괄 적용 버튼/단축키: 현재 선택 자막 id → `scope:{type:'selected'}`, 화자 필터 → `speaker`, 전체 → `all`. `preserveOverrides` 토글은 "개별 스타일 덮어쓰기 유지" 옵션에 연결.
3. 미리보기/확인 다이얼로그: `planPresetApply`의 `changes`(변경 필드·before/after)만 표시하고, 확정 시 `applyPreset` 또는 `plan`으로 상태 반영.
4. 되돌리기 스택: `plan.inverse`를 저장했다가 `revertPresetApply`로 복원. 자막 삭제 후 되돌리면 `subtitle_not_found` 오류 가능.
5. 영속화/내보내기: `serializePresets`/`deserializePresets` 결과를 저장. 실패 시 `errors`를 UI에 노출.
6. AI/레시피 연동: DOM 없이 `planPresetApply`/`applyPreset`에 동일 request 객체를 전달. 결과 `ok:false`의 `errors[].code`로 안내.

## 주의점
- 모든 함수는 불변 갱신이며 원본 `state`를 수정하지 않음. 반환된 `state`로 교체할 것.
- `preserveOverrides` 기본값은 `true`. `false`면 대상 자막의 `overrides`를 비우고 `style`을 프리셋으로 덮음.
- 빈 선택/없는 자막 id는 오류가 아니라 `ok:true`, `matchedCount:0`, `changes:[]`로 처리.
- 없는 프리셋 id는 `preset_not_found`, 잘못된 scope는 `invalid_scope`, 상태 내 잘못된 프리셋은 `invalid_preset`.
- 직렬화 버전(`SCHEMA_VERSION=1`)이 다르면 `invalid_format`으로 거부. 마이그레이션은 호출부 책임.
