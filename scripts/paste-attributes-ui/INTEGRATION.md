# paste-attributes-ui 통합 안내

순수 ESM 모듈(`paste-attributes-ui.mjs`)로 DOM·프레임워크 의존이 없습니다. 본체 수정 없이 import 해서 사용합니다.

## 데이터 형태

```js
// 속성 묶음 (bundle)
{
  version: 1,
  sourceClipId: 'clip-a',
  copiedAt: '2025-01-02T03:04:05.000Z',
  categories: [
    { id: 'transform', label: '변형', value: { x, y, scale, keyframes? }, included: true },
    // id: transform | crop | color | effects | audio | speed
  ],
}

// 붙여넣기 대상 설명 (target descriptor)
{
  id: 'clip-b',
  locked: false,                    // 잠긴 클립 제외
  supportedCategories: ['transform'], // 선택: 범주 화이트리스트
  supportedEffects: ['blur'],       // 선택: 효과 화이트리스트
  unsupportedEffects: ['glow'],     // 선택: 효과 블랙리스트
}

// 클립 (적용 대상)
{ id: 'clip-b', attributes: { transform: {...}, speed: 1, ... } }
```

`effects` 값은 배열(`[{ id }]`) 또는 `{ items: [...] }` 형태를 지원하며, 대상의 `supportedEffects`/`unsupportedEffects`로 호환 불가 효과를 제외합니다.

## API

- `ATTRIBUTE_CATEGORIES`, `BUNDLE_VERSION`, `PasteAttributesError`
- `createAttributeBundle({ sourceClipId, categories, copiedAt? })` — 묶음 생성·검증(중복/미지 범주 거부)
- `createBundleFromClip(clip, { included?, copiedAt? })` — 클립 attributes에서 알려진 범주만 추출
- `setCategoryIncluded(bundle, categoryId, included)` — 범주 포함 여부 불변 토글
- `normalizeBundle(bundle, opts?)` — 검증·정규화·깊은 복사
- `createPastePlan({ bundle, targets, selection? })` — 대상별 적용 가능/사유·필터된 값이 담긴 계획 생성
  - `selection`: 생략 시 묶음의 `included`, 배열(선택 범주 id), 객체(`{ categoryId: boolean }` 덮어쓰기)
  - 빈 선택은 오류 없이 `selectedCategoryIds: []` / 대상 `applicable: false` 계획을 만든다
- `applyPasteToClip({ clip, plan, targetId?, options? })` — 선택 범주만 불변 덮어쓰기, `{ clip, changed, diff }` 반환
  - `options.preserveKeyframes` 기본 `true`: 기존 대상 객체의 `keyframes` 필드를 보존
  - 변경 없음이면 입력 `clip`과 같은 객체 참조 반환
  - `diff`: `{ changed, changedCategories, before, after }` (변경된 범주만)
- `applyPasteBatch({ clips, plan, options? })` — 대상별 적용, 부분 실패 시 성공분 유지
  - 반환: `{ clips, results, failures, snapshot }`
  - `results[].status`: `applied` | `unchanged` | `skipped` | `failed`
  - `failures[]`: `{ targetId, error: { code, message } }`
- `createSnapshot(clips)` / `restoreSnapshot(snapshot)` — 전체 취소용 깊은 복사 스냅샷
- `serializeBundle(bundle)` / `deserializeBundle(json)` — 버전 검증 포함 왕복 직렬화
- `serializePlan(plan)` / `deserializePlan(json)` — 계획 왕복 직렬화

## 본체 연결 지점

1. **복사 액션(인스펙터/클립 컨텍스트 메뉴)**: 현재 클립을 `createBundleFromClip(clip)`으로 묶음화하고, 사용자가 체크한 범주는 `setCategoryIncluded`로 반영합니다.
2. **붙여넣기 UI(대상 선택·범주 토글)**: 대상 클립 메타데이터(잠금 여부, 지원 범주, 효과 호환 목록)를 target descriptor로 전달해 `createPastePlan`을 호출하고, 토글 변경 시 다시 호출합니다. 계획의 `categories[].applicable/reason/note`로 비활성 사유와 제외 효과를 표시합니다.
3. **적용/실행 취소**: 단일 대상은 `applyPasteToClip`, 다중 대상은 `applyPasteBatch`를 사용하고 `result.clips`를 상태에 반영합니다. 전체 취소는 `restoreSnapshot(result.snapshot)` 결과를 상태에 되돌립니다. 적용 전 차이는 `diff`/`result.diff`로 요약 표시합니다.
4. **AI API·레시피**: `serializeBundle`/`deserializeBundle`로 묶음을 주고받고, 대상 설명·선택 범주로 `createPastePlan`을 서버/클라이언트 어디서든 동일하게 생성할 수 있습니다. 계획 자체도 `serializePlan`/`deserializePlan`으로 전달 가능합니다.

## 주의점

- 모든 반환은 입력을 변이하지 않습니다. 값은 JSON 직렬화 가능해야 합니다.
- 중복 대상·중복 범주·알 수 없는 범주·원본 id 누락은 `PasteAttributesError`를 던집니다. 오류 코드: `MISSING_SOURCE`, `DUPLICATE_CATEGORY`, `UNKNOWN_CATEGORY`, `CATEGORY_NOT_IN_BUNDLE`, `DUPLICATE_TARGET`, `INVALID_CATEGORY`, `INVALID_BUNDLE`, `INVALID_TARGET`, `INVALID_SELECTION`, `INVALID_CLIP`, `INVALID_PLAN`, `TARGET_NOT_IN_PLAN`, `INVALID_SNAPSHOT`, `SERIALIZATION_ERROR`, `UNSUPPORTED_BUNDLE_VERSION`.
- 자기 자신(`sourceClipId`와 같은 대상)과 잠긴 클립은 오류가 아니라 계획에서 `applicable: false` + `self-target`/`locked-clip` 사유로 제외됩니다.
- 일괄 처리에서 대상 클립 누락/손상은 `failures`로 반환되고 나머지 대상은 계속 적용됩니다.
