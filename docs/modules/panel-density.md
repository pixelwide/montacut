# 몬타컷 속성·설정 패널 밀도·텍스트 정리 UI 연결 가이드

모듈 위치: `src/modules/panel-density/`
테스트: `node --test` (루트 `package.json`의 `npm test`)

2026-12-19 사장님 지시(깔끔한 디자인, 텍스트 위주 화면 제거)에 따라 속성·설정 패널의 밀도 모델, 접힌 고급 섹션, 툴팁·도움말 분리, 공통 여백·정렬 토큰, 접기 상태 저장·복원을 순수 모듈로 제공한다.

## 1. 모듈 구성

| 파일 | 역할 |
| --- | --- |
| `tokens.js` | 간격 단계(`SPACING_STEPS`/`SPACING`), 라벨 폭(`LABEL_WIDTH`), 행 높이(`ROW_HEIGHT`), 정렬(`ALIGNMENT`), 밀도 프리셋(`DENSITY_PRESETS`) |
| `panels.js` | 속성(`property`)·설정(`settings`) 패널 정의. 핵심 `core` 섹션과 접힌 `advanced` 섹션, 짧은 라벨·툴팁·도움말 문장 |
| `collapse-state.js` | 패널·섹션 접기 상태 기본값·정규화·토글, 직렬화/역직렬화, 저장소 어댑터(`createCollapseStateStore`) |
| `platform.js` | 맥 기준 플랫폼 경계(단축키 표기, 툴팁 지연, 오버레이 스크롤바, 경로 구분자, 맥 전용 기능 목록) |
| `density-model.js` | 패널 정의 + 접기 상태 + 밀도 프리셋 + 플랫폼 어댑터를 합친 렌더링용 모델(`buildPanelModel`, `buildAllPanelModels`, `getFieldHelpText`) |
| `index.js` | 배럴 export (이름 충돌 없음 테스트로 검증) |

## 2. 토큰 계약 (화면에 하드코딩 금지)

- 간격: `SPACING_STEPS = [4, 8, 12, 16, 24]` 안의 값만 사용한다. `SPACING`의 의미 토큰(`panelPadding`, `sectionGap`, `fieldGap`, `labelGap`, `helpIndent`, `sectionHeaderGap`, `controlGap`)도 모두 이 단계에서 파생한다.
- 라벨 폭: `LABEL_WIDTH = { compact: 56, default: 72, wide: 96 }`. 필드 정의의 `labelWidth`는 이 값 중 하나를 그대로 쓴다.
- 행 높이: `ROW_HEIGHT = { compact: 24, default: 32, relaxed: 40 }`.
- 정렬: `ALIGNMENT = { label: 'start', control: 'start', numeric: 'end', row: 'center', sectionHeader: 'space-between', help: 'start' }`. 숫자 입력 컨트롤만 `numeric` 정렬을 쓴다.
- 밀도 프리셋: `compact`/`default`/`relaxed`. 알 수 없는 값은 `default`로 복귀한다(`resolveDensityPreset`).

## 3. 상태 형태

```js
{
  version: 1,
  panels: { property: false, settings: false }, // true = 패널 접힘
  sections: {
    property: { basic: false, advanced: true }, // true = 섹션 접힘
    settings: { general: false, advanced: true },
  },
}
```

- 기본값은 `getDefaultCollapseState()`: 패널은 펼침, `core` 섹션은 펼침, `advanced` 섹션은 접힘.
- 모든 변경 함수(`setPanelCollapsed`, `togglePanelCollapsed`, `setSectionCollapsed`, `toggleSectionCollapsed`)는 입력을 변경하지 않고 정규화된 새 상태를 반환한다.
- `normalizeCollapseState`는 누락·손상·미지 패널/섹션을 기본값으로 복구하고, `boolean` 또는 `{ collapsed: boolean }` 형태를 모두 받아들인다.
- `serializeCollapseState`/`deserializeCollapseState`는 JSON 라운드트립이며 손상된 문자열은 기본값으로 복구한다.
- `createCollapseStateStore({ storage, key })`는 `getItem/setItem/removeItem` 저장소를 주입받는다. 저장소가 없거나 예외를 던져도 기본값/정규화 상태로 안전하게 동작한다. 기본 키는 `montacut.panel-density.collapse.v1`.

## 4. 본체 연결 지점

1. **패널 렌더러 (속성·설정 공통)**
   - 저장소에서 `createCollapseStateStore({ storage: localStorage }).load()`로 접기 상태를 복원하고, 없으면 `getDefaultCollapseState()`를 쓴다.
   - `buildPanelModel(panelId, { collapseState, density, platform, openHelpFieldIds })` 결과를 렌더링한다.
   - `model.collapsed`가 `true`이면 패널 본문을 접고 헤더만 표시한다. 헤더 클릭 시 `togglePanelCollapsed` 후 `serializeCollapseState`로 저장한다.
   - `model.sections`를 순서대로 렌더링한다. `section.collapsed`가 `true`이면 섹션 헤더만 표시하고 `section.items` 본문은 숨긴다. 섹션 헤더 클릭 시 `toggleSectionCollapsed` 후 저장한다.
   - 각 항목은 `item.label`, `item.tooltip`(짧은 툴팁), `item.labelWidth`, `item.rowHeight`, `item.fieldGap`, `item.alignment`을 그대로 사용한다. 화면 컴포넌트에서 px 값을 직접 쓰지 않는다.

2. **긴 설명 → 툴팁·도움말 분리**
   - 기본 화면에는 `item.label`만 표시한다. `item.inlineDescription`은 항상 `null`이다.
   - 호버/포커스 시 `item.tooltip`을 플랫폼 지연(`model.platform.tooltipDelayMs`) 뒤에 표시한다.
   - 도움말 버튼 클릭 시 해당 필드 id를 `openHelpFieldIds`에 넣어 모델을 다시 만들거나 `getFieldHelpText(panelId, fieldId)`로 도움말 패널 내용(`label`, `tooltip`, `help`)을 표시한다. `item.helpVisible`로 열림 상태를 확인한다.

3. **밀도 전환**
   - 설정 화면의 밀도 선택은 `buildPanelModel(panelId, { density })`에 `compact`/`default`/`relaxed`를 전달한다. 토큰 밖 값은 만들지 않는다.
   - 기본값은 `default`이며, 모든 간격·행 높이는 `model.tokens`에서 가져온다.

4. **접기 상태 저장·복원**
   - 상태 변경 직후 `store.save(nextState)`를 호출한다.
   - 초기화/복원 시 `store.load()`를 사용한다. `store.reset()`은 기본 상태로 되돌리고 저장 키를 삭제한다.
   - 패널별 상태는 `panels[panelId]`, 섹션별 상태는 `sections[panelId][sectionId]`로 분리되어 속성 패널과 설정 패널이 서로 간섭하지 않는다.

5. **플랫폼 경계**
   - 단축키 표기, 툴팁 지연, 스크롤바 스타일, 경로 구분자는 `getPlatformAdapter(platform)` 값만 사용한다. UI 컴포넌트에서 `⌘`, `600`, `overlay`, `/` 등을 직접 하드코딩하지 않는다.
   - 현재 지원 플랫폼은 `darwin`뿐이며 다른 플랫폼은 `UnsupportedPlatformError`를 던진다.
   - 맥 전용 표시·목록화가 필요한 화면은 `MAC_ONLY_FEATURES`를 사용한다(오버레이 스크롤바, 도움말 태그 지연, 수정자 기호, 공개 화살표).
   - Windows/Linux 어댑터는 `platform.js`의 `createPlatformAdapter`에 추가한다(현재 빌드·테스트 범위 아님).

## 5. 스크린샷 판정 체크리스트

스크린샷 리뷰 시 아래 항목을 순서대로 확인한다.

- **텍스트 과다 제거**
  - 속성·설정 패널 첫 화면에 긴 설명 문장이 인라인으로 보이지 않는가.
  - 각 항목 라벨이 짧은 단어(예: `X`, `회전`, `자동 저장`, `미리보기`)로 유지되는가.
  - 긴 설명은 툴팁 또는 도움말 패널에서만 확인되는가.
- **핵심/고급 위계**
  - 첫 화면에는 핵심 항목만 보이고 `고급 변형`/`고급 설정` 섹션은 접혀 있는가.
  - 고급 섹션을 펼쳤을 때만 앵커·혼합 모드·하드웨어 가속·캐시 항목이 나타나는가.
  - 섹션 헤더의 공개 화살표 방향이 접힘/펼침 상태와 일치하는가.
- **여백·정렬 일관성**
  - 속성 패널과 설정 패널의 패널 패딩·섹션 간격·필드 간격이 동일한 토큰 값으로 보이는가.
  - 라벨 폭이 필드별 토큰(`compact`/`default`/`wide`)에 맞고 컨트롤 시작선이 정렬되는가.
  - 숫자 입력 컨트롤만 오른쪽 정렬이고 나머지 컨트롤은 왼쪽 정렬인가.
  - 행 높이가 선택한 밀도(`compact`/`default`/`relaxed`)와 일치하는가.
- **접기 상태 저장·복원**
  - 패널/섹션을 접거나 편 뒤 새로고침해도 상태가 유지되는가.
  - 속성 패널의 접기 상태가 설정 패널 상태를 바꾸지 않는가.
  - 저장값이 손상되어도 기본 상태(핵심 펼침, 고급 접힘)로 복구되는가.
- **플랫폼 표시**
  - 단축키가 맥 기호(`⌘⌥P`, `⌘/`)로 표시되는가.
  - 오버레이 스크롤바 기준으로 패널 오른쪽 여백이 계산되어 스크롤바에 라벨/컨트롤이 가리지 않는가.
