# 통합 가이드 (템플릿·프리셋 라이브러리 패널)

DOM/프레임워크 의존 없는 순수 ES 모듈입니다. 본체 수정 없이 `template-library-ui.mjs`를 복사해 연결합니다.

## 연결 지점

- **패널 UI**: `createLibrary(catalog)`로 상태 생성 → `updateQuery`/`queryCatalog`로 목록 렌더링 → `selectTemplate`/`previewTemplate`/`cancelPreview`/`toggleFavorite`/`markUsed`로 상호작용 → `confirmApply`로 적용 확정.
- **적용 실행부**: `planApply(state, input)` 또는 `state.lastApplied.commands`를 타임라인 편집 커맨드 실행기에 전달.
- **AI API/레시피**: DOM 없이 동일 함수를 호출. 검색은 `updateQuery`+`queryCatalog`, 적용 계획은 `planApply`로 산출하며 `ok:false`의 `reason`을 그대로 안내.
- **저장/복원**: `serializeLibrary(state)` → 문자열 저장, `deserializeLibrary(text)`로 복원(카탈로그·참조 검증 포함).

## API 요약

- `createLibrary(catalog, { pageSize=10, recentLimit=10 })` → state
- `updateQuery(state, patch)` / `resetQuery(state)`
  - patch: `category`, `search`, `aspectRatio`, `sort`(`name`|`recent`), `page`, `pageSize`
- `queryCatalog(state)` → `{ items, total, page, pageSize, totalPages }`
- `selectTemplate(state, id)` / `previewTemplate(state, id)` / `cancelPreview(state)`
- `toggleFavorite(state, id)` / `markUsed(state, id)`
- `planApply(state, { templateId?, targetRange:{start,end,aspectRatio}, slots? })`
  - 성공: `{ ok:true, templateId, commands:[apply-template, ...fill-slot] }`
  - 거부: `{ ok:false, reason:'SLOT_INSUFFICIENT'|'ASPECT_MISMATCH'|'TEMPLATE_NOT_FOUND', ... }`
- `confirmApply(state, input)` — `phase==='preview'`에서만 전이, 성공 시 `phase:'applied'`, `recent` 갱신, `lastApplied` 기록
- `serializeLibrary(state)` / `deserializeLibrary(text)`

## 주의점

- 상태는 불변 객체입니다. 변경이 없으면 **동일한 state 참조**를 반환하므로 UI는 참조 비교로 리렌더를 생략할 수 있습니다.
- id 기반 조작은 없는 템플릿 참조 시 `err.code === 'TEMPLATE_NOT_FOUND'`로 throw, 잘못된 입력은 `INVALID_INPUT`, 카탈로그 중복은 `DUPLICATE_TEMPLATE_ID`로 throw합니다. `planApply`는 도메인 거부를 throw 대신 `{ok:false}`로 반환합니다.
- `templateId`를 생략하면 미리보기 중인 템플릿(`previewId`), 없으면 `selectedId`를 사용합니다.
- `slots`는 필수 슬롯 수 이상이면 되고 초과분은 커맨드에 포함되지 않습니다.
- 미리보기 취소 시 진입 직전의 `phase`/`selectedId`/`previewId`가 복원됩니다.
- `deserializeLibrary`는 `stateVersion`과 참조 id·중복·상한을 검증하며, 실패 시 `INVALID_STATE`/`TEMPLATE_NOT_FOUND` 등을 throw합니다.
