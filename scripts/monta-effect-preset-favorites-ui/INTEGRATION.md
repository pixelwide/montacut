# 통합 메모 (monta-effect-preset-favorites-ui)

DOM·저장소 의존 없는 순수 모듈. 본체 수정 없음.

## 본체 연결 지점

1. **프리셋 목록 로딩 직후**: `createPresetCatalog(presets, { state })`
   - `presets`: `{ id, name, category, kind?: 'effect'|'transition', ... }[]`
   - `state`: 저장된 객체 또는 `serialize()` 문자열. 알 수 없는 id·잘못된 값은 무시.
   - 중복 id가 있으면 `PresetCatalogError`(`DUPLICATE_PRESET_ID`)를 던지므로 로딩 단계에서 1회 검증 겸용.
2. **즐겨찾기 버튼**: `catalog.toggleFavorite(id)` / `catalog.setFavorite(id, bool)` → 현재 상태 반환.
3. **프리셋 적용 시**: `catalog.recordUse(id)` 후 `catalog.serialize()`를 기존 저장소에 기록.
4. **목록 렌더링**: `catalog.query({ kind, category, q, favoritesOnly, sort, reverse })`
   - `sort`: `default | favorites | frequency | name | category`, 동률 시 이름·id 오름차순으로 결정적.
   - `q`: 이름 부분 일치, 대소문자 무시.
   - 반환 항목은 frozen 객체.
5. **AI/API 지시**: `catalog.applyRecipe([{ type, ... }])` 또는 `{ actions: [...] }`
   - `favorite.toggle`, `favorite.set`(value), `usage.record`(count).
   - 적용 후 스냅샷 반환. 상태 변경은 `serialize()`로 영속화.

## 주의점

- 상태 저장/복원은 `serialize()` ↔ `{ state: json }` 또는 `parseState(json, ids)` 사용.
- `usage`는 1 이상의 정수만 유지(소수는 내림), `favorites`는 중복 제거.
- 정렬 비교는 `localeCompare`가 아닌 코드포인트 비교라 환경 간 결과가 동일.
- 에러는 `PresetCatalogError.code`로 분기: `DUPLICATE_PRESET_ID`, `UNKNOWN_PRESET_ID`, `INVALID_STATE`, `INVALID_SORT`, `INVALID_RECIPE`, `INVALID_COUNT`.
- UI 프레임워크에서는 `snapshot()`을 구독/렌더 트리거로 사용하고, 모듈 내부 상태를 직접 변형하지 말 것.
