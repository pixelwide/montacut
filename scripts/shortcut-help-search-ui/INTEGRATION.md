# 단축키 도움말 검색·분류 UI 통합 메모

## 연결 지점

- 대상: 본체의 단축키 도움말 패널/모달 (단축키 목록을 렌더링하는 지점)
- 방식: DOM/프레임워크 의존 없는 순수 ESM 모듈. 본체에서는 목록 데이터를 넘기고 반환값만 렌더링한다.
- 파일: `shortcut-help-search-ui.mjs` (테스트: `node --test shortcut-help-search-ui.test.mjs`)

## 데이터 형태

```js
{ id, name, description, keys, category }
// category: 'edit' | 'playback' | 'timeline' | 'file' | 'other'
// keys: 'Shift+Meta+Z' 형태로 정규화되어 반환됨
```

## 공개 API

- `CATEGORIES`, `FALLBACK_CATEGORY` — 분류 정의(id/label), 미지 분류는 `other`(기타)
- `normalizeKeyCombo(input)` — 수식키 순서 `Ctrl+Alt+Shift+Meta+Key` 고정, 대소문자/별칭 통일
- `normalizeCategory(value)` / `getCategory(id)` — 분류 id·한글 라벨 수용, 미지 값은 `other`
- `normalizeShortcut(entry, index)` / `normalizeShortcuts(list)`
- `findDuplicateShortcuts(list)` — `[{ combo, shortcuts }]`
- `searchShortcuts(list, { query, category })` — 이름·설명 대소문자 무시 검색 + 분류 필터
- `groupByCategory(list, { query, category })` — `[{ category, shortcuts }]`, 빈 그룹 제외
- `buildShortcutHelpView(list, { query, category })` — `{ total, matched, groups, duplicates }` (UI/AI 레시피용 단일 호출)
- `serializeShortcuts(list)` / `deserializeShortcuts(text)` — JSON 왕복, 깨진 입력은 `[]`

## 사용 레시피

```js
import { buildShortcutHelpView, serializeShortcuts, deserializeShortcuts } from './shortcut-help-search-ui.mjs';

const view = buildShortcutHelpView(shortcuts, { query: inputValue, category: selectedCategory });
// view.groups를 순서대로 렌더링, view.duplicates로 충돌 경고 표시
const saved = serializeShortcuts(shortcuts);
const loaded = deserializeShortcuts(saved);
```

## 통합 시 주의점

- `category` 필터에 `'all'`/`''`/`'전체'`를 넘기면 전체 조회. 그 외 알 수 없는 값은 `other`로 폴백한다.
- 빈 검색어/공백 검색어는 전체 통과. 검색 대상은 `name`과 `description`만이다(키 문자열 미포함).
- 수식키 정규화 순서는 `Ctrl → Alt → Shift → Meta → Key`이며 표시 문구도 이 순서를 쓴다.
- `id`가 없는 입력은 순번 기반 `shortcut-N`으로 채워진다. 안정적 id가 필요하면 원본에 `id`를 넣어 전달할 것.
- 반환 객체는 새 객체이므로 원본 목록을 직접 변형하지 않는다.
