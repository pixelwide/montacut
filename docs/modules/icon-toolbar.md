# 몬타컷 아이콘 중심 툴바·메뉴 위계 UI 연결 가이드

모듈 위치: `src/modules/icon-toolbar/`
테스트: `node --test` (루트 `package.json`의 `npm test`)

## 1. 모듈 구성

| 파일 | 역할 |
| --- | --- |
| `action-ids.js` | 안정 동작 id 계약 (`ACTION_IDS`, 주요/보조 id 목록) |
| `actions.js` | 동작 카탈로그(짧은 라벨·`ariaLabel`·툴팁·아이콘·단축키 토큰·레거시 라벨 매핑) |
| `icons.js` | 24x24 공통 규격 아이콘 path 세트와 `hasIcon`/`getIcon` |
| `platform.js` | 맥 기준 플랫폼 경계(단축키 표기·가속키·메뉴 role·맥 전용 기능 목록) |
| `toolbar-model.js` | 상단 툴바 모델(주요 7동작 노출 + 보조 동작 더보기 접기) |
| `menu-model.js` | 좌측 메뉴 모델과 텍스트 전용 메뉴 → 아이콘 항목 치환 매핑 |
| `recipes.js` | AI/API용 동작 카탈로그와 레시피 → `actionId` 단계 정규화 |
| `index.js` | 배럴 export (이름 충돌 없음 테스트로 검증) |

## 2. 본체 연결 지점

1. **상단 툴바 렌더러**
   - `buildToolbarModel({ platform })` 결과의 `groups`를 주요 동작 영역으로 렌더링한다.
   - 각 항목은 `iconSpec`(viewBox/paths)과 `label`(짧은 라벨), `showLabel: true`를 사용한다.
   - `overflow`는 더보기 버튼(아이콘 `more`, 라벨 숨김)으로 렌더링하고, 펼침 상태에 `overflow.items`를 메뉴로 노출한다.
   - 각 버튼에는 `toAriaAttributes(item)` 결과(`aria-label`, `title`)를 그대로 붙인다.
   - 클릭 시 `item.actionId`를 본체 동작 디스패처에 전달한다. 라벨 문자열로 분기하지 않는다.

2. **좌측 메뉴 렌더러**
   - 기본 구성은 `buildSideMenuModel({ platform })`의 `groups`를 사용한다.
   - 기존 텍스트 전용 메뉴 배열이 있으면 `mapLegacyMenuItems(legacyItems, { platform })` 또는 `buildSideMenuModel({ platform, legacyItems })`로 치환한다.
   - `mapped: false` 항목은 기본 아이콘(`menu-item`)으로 표시되며, 어떤 레거시 라벨이 매핑되지 않았는지 `unmappedCount`로 확인할 수 있다.
   - 패널 항목은 `menuItemType: 'panel'`, 동작 항목은 `actionId`를 디스패처 키로 사용한다.

3. **동작 디스패처 / AI·API 레시피**
   - 본체 동작 핸들러 키를 `ACTION_IDS` 값과 1:1로 맞춘다.
   - AI/API 입력은 `resolveActionId(input)`으로 id 또는 한국어 라벨을 모두 안정 id로 정규화한다.
   - 레시피 실행은 `buildActionRecipe(recipeIdOrActionIds, { platform })`의 `steps[].invoke.actionId`를 순서대로 호출한다.
   - 외부에 노출할 도구 목록은 `getActionCatalog({ platform })`을 사용한다.

4. **플랫폼 경계**
   - 단축키 표시/가속키/메뉴 role은 `getPlatformAdapter(platform)`만 사용한다. UI 컴포넌트에서 `⌘` 등을 직접 하드코딩하지 않는다.
   - 현재 지원 플랫폼은 `darwin`뿐이며, 다른 플랫폼은 `UnsupportedPlatformError`를 던진다.
   - 맥 전용 표시·목록화가 필요한 화면은 `MAC_ONLY_FEATURES`를 사용한다.
   - Windows/Linux 어댑터는 `platform.js`의 `createPlatformAdapter`에 추가한다(현재 빌드·테스트 범위 아님).

## 3. 동작 id 계약 (변경 금지)

주요 동작: `import`, `play`, `split`, `align-sound`, `subtitle`, `export`, `save`
보조 동작(더보기): `undo`, `redo`, `zoom-in`, `zoom-out`, `fit-timeline`, `toggle-snap`, `fullscreen`, `settings`, `shortcuts`

## 4. 스크린샷 판정 체크리스트

스크린샷 리뷰 시 아래 항목을 순서대로 확인한다.

- **메뉴 위계**
  - 상단 툴바에서 주요 7동작(가져오기·재생·분할·사운드 정렬·자막·내보내기·저장)이 한눈에 보이는가.
  - 보조 동작(되돌리기·확대/축소·맞춤·스냅·전체 화면·설정·단축키)은 더보기 안에만 있는가.
  - 좌측 메뉴가 편집 패널과 프로젝트 동작(저장·내보내기)으로 구분되어 보이는가.
- **여백**
  - 아이콘 버튼 간 간격이 균일하고, 그룹 사이 간격이 항목 간 간격보다 넓어 그룹이 구분되는가.
  - 툴바 상·하 여백과 좌측 메뉴 좌우 여백이 화면 가장자리에서 답답하지 않은가.
  - 짧은 라벨이 아이콘 아래에서 잘리거나 줄바꿈되지 않는가.
- **정렬**
  - 아이콘 중심선과 라벨 중심선이 각 버튼에서 일치하는가.
  - 툴바 그룹 간 아이콘 높이와 베이스라인이 흔들리지 않는가.
  - 좌측 메뉴 아이콘 열과 라벨 시작선이 모든 항목에서 동일한가.
- **텍스트 과다**
  - 툴바/좌측 메뉴에 긴 문장형 라벨이나 텍스트만 있는 항목이 남아 있지 않은가.
  - 라벨은 짧은 명사형(6자 내외)이며, 상세 설명은 툴팁으로만 노출되는가.
  - 더보기 버튼에 텍스트가 과하게 붙어 있지 않은가.
- **아이콘 일관성**
  - 모든 아이콘이 같은 굵기·라운드·24x24 그리드 계열로 보이는가.
  - 같은 동작은 툴바와 좌측 메뉴에서 같은 아이콘을 쓰는가(예: 내보내기, 자막).
  - 아이콘만 있고 `aria-label`/툴팁이 빠진 버튼이 없는가.
- **접근성·단축키 표시**
  - 맥 기준 단축키 표기(⌘O, ⌘S, ⌘E 등)가 툴팁에 일관되게 보이는가.
  - 아이콘 전용 버튼(더보기 등)에 접근성 라벨과 툴팁이 있는가.
