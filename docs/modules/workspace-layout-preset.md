# INTEGRATION — workspace-layout-preset

편집 화면 패널 레이아웃 프리셋(편집·색상·오디오 + 사용자 프리셋) 저장·전환·복원 계산을 담당하는 순수 모듈.
`workspace-layout-preset.mjs` / `workspace-layout-preset.test.mjs` (node --test, 37 tests 통과).
DOM·저장소·프레임워크·플랫폼 의존 없음(맥 전용 코드 없음, 경로/인코더/단축키 차이 없음).

## 상태 형태

```js
layout = {
  version: 1,
  slots: { left: 0.2, right: 0.22, bottom: 0.28 }, // 창 대비 슬롯 비율, 중앙 스테이지는 나머지
  panels: {
    media:      { visible: true,  slot: 'left',   ratio: 1 },
    inspector:  { visible: true,  slot: 'right',  ratio: 1 },
    color:      { visible: false, slot: 'right',  ratio: 0.45 },
    timeline:   { visible: true,  slot: 'bottom', ratio: 1 },
    audioMixer: { visible: false, slot: 'bottom', ratio: 0.4 },
  },
}

library = { version: 1, activePresetId: 'builtin:edit', presets, order, nextUserIndex }
state   = { library, layout }
```

- 패널: `LAYOUT_PANELS` = `media, inspector, color, timeline, audioMixer`. 프리뷰(중앙 스테이지)는 항상 표시되는 암묵 영역.
- 슬롯: `LAYOUT_SLOTS` = `left, right, bottom`. 같은 슬롯의 **보이는** 패널 ratio 합은 1.
- 숨긴 패널은 슬롯·ratio를 보존(복원용, 합계 계산 제외).
- 기본 프리셋 3종: `builtin:edit`(편집), `builtin:color`(색상), `builtin:audio`(오디오). 아이콘 토큰은 `LAYOUT_PRESET_ICONS`.
- 사용자 프리셋 id는 `user:N` (결정적 증가, 저장/복원 후에도 충돌 없음).

## API

| 함수 | 용도 |
| --- | --- |
| `createLayoutPreset(ref='edit')` | 내장 프리셋 레이아웃 생성(이름·라벨·별칭 허용, 미지 값은 edit) |
| `createDefaultLayout()` | edit 프리셋 레이아웃 |
| `normalizePresetLayout(layout)` | 널 항목·알 수 없는 패널·잘못된 슬롯/비율·비율 합계 이상 보정 |
| `setLayoutPanelVisible` / `toggleLayoutPanel` | 표시/숨김 (숨김 시 ratio 보존) |
| `setLayoutPanelRatio(layout, panel, ratio)` | 같은 슬롯의 보이는 패널끼리 비율 재분배 |
| `setLayoutPanelSlot(layout, panel, slot)` | 패널을 좌/우/하단으로 이동, 대상 슬롯 비율 재분배 |
| `setSlotRatio(layout, slot, ratio)` | 슬롯 비율 조정(상한/하한 보정) |
| `createPresetLibrary()` | 내장 3종 + 빈 사용자 목록 |
| `listLayoutPresets(library)` | `{ id, kind, name, label, active }[]` |
| `listPresetButtons(library)` | 아이콘 버튼용 `{ id, kind, label, icon, ariaLabel, active, canRename, canDelete }[]` |
| `resolveLayoutPreset(library, ref)` | id/이름/라벨/별칭으로 프리셋 조회(없으면 null) |
| `activatePreset(library, ref)` | 활성 프리셋 변경(새 library 반환) |
| `saveUserPreset(library, name, layout, { activate })` | 현재 레이아웃을 사용자 프리셋으로 저장 |
| `renameUserPreset(library, ref, newName)` | 사용자 프리셋 이름 변경(내장은 불가) |
| `deleteUserPreset(library, ref)` | 사용자 프리셋 삭제(활성이면 `builtin:edit`로 복귀) |
| `diffLayouts(before, after)` | 패널/슬롯 변경 목록 계산 |
| `planPresetSwitch(layout, library, ref)` | 전환 계획 `{ presetId, icon, changed, before, after, panelStates, changes, slotRatioChanges }` |
| `switchPreset(state, ref)` | 활성 프리셋 + 레이아웃 적용 `{ library, layout, plan }` |
| `planWindowResize(layout, viewport)` | 창 크기별 픽셀 rect 계산 + 최소 크기 보정 `{ viewport, center, slots, panels, effectiveRatios, adjusted, adjustments }` |
| `serializePresetLayout` / `deserializePresetLayout` | 레이아웃 JSON 직렬화/복원(손상 시 edit) |
| `serializeLayoutPresetLibrary` / `deserializeLayoutPresetLibrary` | 프리셋 목록 직렬화/복원(잘못된 항목·중복 이름/ID 정리) |
| `serializeWorkspaceLayout` / `deserializeWorkspaceLayout` | 프로젝트 저장용 `{ library, layout }` 직렬화/복원 |
| `applyLayoutRecipe(layout, recipe, library?)` | AI/레시피로 레이아웃 계산 |
| `applyWorkspaceRecipe(state, recipe)` | AI/레시피로 프리셋 저장·전환·이름변경·삭제 + 레이아웃 계산 |

에러 코드(`error.code`): `LAYOUT_PRESET_ERROR_CODES` = `INVALID_NAME`, `DUPLICATE_NAME`, `UNKNOWN_PRESET`, `BUILTIN_PRESET_IMMUTABLE`.
정규화/리사이즈/레시피는 던지지 않고 보정하며, 사용자 조작 API(`save/rename/delete/activate/planPresetSwitch`)만 명시적 `Error`를 던진다.

## 최소 크기 / 리사이즈

- `LAYOUT_PANEL_MIN_SIZE`: media 180×120, inspector 200×140, color 200×140, timeline 160×120, audioMixer 160×140 (px)
- `LAYOUT_STAGE_MIN_SIZE`: 중앙 스테이지 240×180
- `planWindowResize`는 비율을 우선 유지하고 최소 크기에 걸린 항목만 고정한 뒤 나머지를 비율대로 재분배(water-fill).
  - `panels[panel]` = `{ visible, slot, x, y, width, height }` (숨김 패널은 0 크기)
  - `slots.left/right/bottom` = `{ active, x, y, width, height, ratio, minSize }`
  - `adjusted`/`adjustments`로 보정 여부·대상 보고; 창이 너무 작으면 최소값을 비례 축소
  - 잘못된 viewport(널/음수/NaN)는 `LAYOUT_PRESET_LIMITS.defaultViewport`(1280×720)로 대체

## AI 레시피 예시

```js
applyLayoutRecipe(layout, 'color');
applyLayoutRecipe(layout, [
  { type: 'hide', panel: 'media' },
  { type: 'show', panel: 'color' },
  { type: 'ratio', panel: 'color', ratio: 0.3 },
  { type: 'slotratio', slot: 'bottom', ratio: 0.5 },
]);
applyLayoutRecipe(layout, { preset: 'audio', panels: { inspector: { visible: true, slot: 'right' } } }, library);

applyWorkspaceRecipe(state, [
  { type: 'save', name: '내 편집 레이아웃' },
  { type: 'show', panel: 'color' },
  { type: 'ratio', panel: 'color', ratio: 0.3 },
]);
applyWorkspaceRecipe(state, '색상'); // 프리셋 전환
applyWorkspaceRecipe(state, [{ type: 'switch', name: '내 편집 레이아웃' }]);
applyWorkspaceRecipe(state, [{ type: 'rename', id: 'user:1', newName: '새 이름' }]);
applyWorkspaceRecipe(state, [{ type: 'delete', name: '새 이름' }]);
```

- 레이아웃 스텝: `preset|apply|switch`, `reset`, `show`, `hide`, `toggle`, `ratio|setRatio`, `slot|move`, `slotRatio`.
- 워크스페이스 스텝: `preset|switch|activate|apply`, `save|saveLayout`(`name`, 선택 `layout`, `activate`), `rename`(`newName`), `delete|remove`, 그 외는 레이아웃 스텝.
- 레시피는 방어적: 알 수 없는 프리셋/패널/스텝·잘못된 값은 건너뛰고 예외를 던지지 않는다.

## 본체 연결 지점

1. **로드**: 프로젝트 파일의 레이아웃 필드를 `deserializeWorkspaceLayout(saved)`로 복원, 없으면 `createPresetLibrary()` + `createLayoutPreset()`.
2. **저장**: 프로젝트 저장 시 `serializeWorkspaceLayout({ library, layout })` 결과를 프로젝트 JSON에 포함.
3. **아이콘 툴바**: `listPresetButtons(library)`를 아이콘 버튼으로 렌더(내장: scissors/palette/waveform, 사용자: bookmark). 클릭 시 `switchPreset(state, button.id)` → 반환된 `{ library, layout }`로 교체하고 `plan.changed`/`plan.icon`으로 전환 피드백. 길게 누르기/우클릭 메뉴는 `canRename`/`canDelete`로 노출.
4. **현재 레이아웃 저장**: 툴바 저장 버튼 → 이름 입력 → `saveUserPreset(library, name, layout, { activate: true })` → `serializeWorkspaceLayout`으로 영속화. 이름 오류는 `error.code`로 메시지 분기.
5. **패널 토글/드래그/스플리터**: `setLayoutPanelVisible`/`toggleLayoutPanel`, `setLayoutPanelSlot`, `setLayoutPanelRatio`, `setSlotRatio` 결과를 `layout`에 반영.
6. **렌더**: 패널 컨테이너는 `layout.panels[panel].visible`로 마운트하고, 창 크기 변경 시 `planWindowResize(layout, { width, height })`의 `panels[panel]`/`slots`/`center` 픽셀 rect를 적용. 리사이즈 이벤트는 디바운스 후 호출하고, `adjusted`면 필요 시 슬롯 스플리터 최소 폭 안내에 사용.
7. **AI 브리지**: 명령/레시피 JSON을 `applyWorkspaceRecipe(state, recipe)` 또는 `applyLayoutRecipe(layout, recipe, library)`에 그대로 전달하고 반환된 상태를 저장. `planPresetSwitch`의 `after`/`changes`는 미리보기·되돌리기 계획에 사용.

## export 이름 충돌 확인

본체 `scripts/**/*.mjs`의 기존 export 40개 이름과 비교해 충돌 0건.
기존 `workspace-panel-layout-ui`, `workspace-dock-ui`, `split-pip-layout-ui`와 겹치는 일반 이름(`normalizeLayout`, `setPanelVisible`, `serializeLayout` 등)은 `normalizePresetLayout`, `setLayoutPanelVisible`, `serializePresetLayout`처럼 도메인 접두어로 구분했다.

## 주의

- 모든 연산은 불변(입력 미변경, 새 객체 반환). `layout`/`library`는 매 변경 후 `serializeWorkspaceLayout`으로 저장.
- `normalizePresetLayout`은 알 수 없는 패널을 버리고, 알 수 없는 슬롯/비율은 기본값으로 대체하며, 슬롯 비율 합이 `maxHorizontalSlotTotal(0.75)`/`maxBottomSlotRatio(0.65)`를 넘으면 축소한다.
- 숨긴 패널 ratio는 `0.05..0.95`로 클램프되어 보존된다(단일 보이는 패널은 1).
- 프리셋 이름은 앞뒤 공백 제거, 최대 60자, 내장 이름/라벨/별칭과 대소문자 무시 중복 금지.
- 프리셋 추가/제거 시 패널 집합(`LAYOUT_PANELS`)·최소 크기(`LAYOUT_PANEL_MIN_SIZE`)를 함께 확장할 것.
