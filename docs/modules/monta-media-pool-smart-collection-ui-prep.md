# 통합 지점 (monta-media-pool-smart-collection-ui-prep)

순수 모듈: `monta-media-pool-smart-collection-ui-prep.mjs`
DOM·저장소·Node API 의존 없음. UI, AI API, 레시피 러너에서 동일하게 import 가능.

## 데이터 계약

- 자산(asset): `{ id, type?, duration?, width?, height?, used?, tags? }`
  - `id`: trim 후 비어 있지 않은 문자열, 풀 내 유일
  - `type`: `'video' | 'audio' | 'image'` (선택)
  - `duration`(초), `width`/`height`(px): 0 이상의 유한 숫자 (선택)
  - `used`: boolean (선택)
  - `tags`: 문자열 배열, trim + 연속 공백 1칸 + 소문자 정규화 후 중복 제거·사전순 정렬
  - 메타데이터 필드는 **누락 허용**. 누락된 필드는 정규화 결과에서도 유지(기본값을 채우지 않음)
- 규칙(rule): `{ version?, match?, conditions }`
  - `version`: 생략 시 `1`, 다른 값은 `UNSUPPORTED_VERSION`
  - `match`: `'and' | 'or'` (기본 `'and'`), 모든 조건에 일괄 적용
  - `conditions`: 최소 1개 이상 (빈 배열은 `EMPTY_RULE`)
  - 조건 종류:
    - `{ field: 'type', value: 'video'|'audio'|'image' }`
    - `{ field: 'used', value: boolean }`
    - `{ field: 'duration'|'width'|'height', min?, max? }` (0 이상, 최소 하나의 경계 필수, `min <= max`, 경계 포함)
    - `{ field: 'tag', value: string }` (정규화 후 자산 태그에 포함 여부)
- 컬렉션(collection): `{ id, name?, rule }` — `name` 생략 시 `id` 사용
- 정규화된 규칙은 `{ version: 1, match, conditions }` 형태로 고정되어 직렬화 왕복이 안정적이다.

## 판정 규칙

- **메타데이터 누락 시 해당 조건은 불일치(false)** 로 판정한다. 기본값으로 참을 만들지 않는다.
  - 예: `used`가 없는 자산은 `{ field: 'used', value: false }`에 매칭되지 않는다.
  - `or` 규칙에서는 다른 조건이 맞으면 전체 매칭될 수 있다.
- 길이/해상도 구간은 `min <= 값 <= max` (경계 포함).
- 자산은 여러 컬렉션에 동시에 포함될 수 있다(컬렉션 간 중복 제거 없음).
- 컬렉션 `id`는 목록 내 유일해야 한다(`DUPLICATE_COLLECTION`).
- 반환 순서는 입력 자산 순서를 유지한다(결정적).

## API

| 함수 | 결과 |
| --- | --- |
| `normalizeTag(value)` | 정규화 태그 문자열 |
| `normalizeCondition(cond)` | 정규화된 조건 객체 |
| `normalizeRule(rule)` | `{ version: 1, match, conditions }` |
| `normalizeAsset(asset)` | 계약 필드만 보존한 정규화 자산 |
| `normalizePool(assets)` | 정규화 자산 배열, 중복 id 거부 |
| `matchesCondition(asset, cond)` | 단일 조건 boolean |
| `evaluateAsset(asset, rule)` | 규칙 매칭 boolean |
| `evaluateRule(assets, rule)` | 매칭된 정규화 자산 배열 |
| `normalizeCollection(collection)` | 정규화 컬렉션 |
| `evaluateCollections(assets, collections)` | `[{ id, name, assetIds }]` |
| `serializeRule(rule)` / `deserializeRule(json)` | 규칙 JSON 왕복(양쪽 모두 전체 검증) |
| `runCollectionRecipe(assets, recipe)` | `{ op: 'evaluateRule', matches: [id] }` 또는 `{ op: 'evaluateCollections', collections }` |

상수: `RULE_VERSION`, `MEDIA_TYPES`, `MATCH_MODES`, `RANGE_FIELDS`, `CONDITION_FIELDS`, `RECIPE_OPS`.

## 본체 연결 지점

1. **미디어 풀 로드**: `normalizePool(assets)`로 id 중복·잘못된 메타데이터를 사전 거부.
2. **스마트 컬렉션 규칙 편집 UI**: 조건/규칙을 `normalizeRule`로 검증하고, 저장 전 `serializeRule`로 재검증.
3. **컬렉션 목록 갱신**: `evaluateCollections(assets, collections)` 결과의 `assetIds`를 각 컬렉션에 반영.
   - 단일 규칙 미리보기: `evaluateRule(assets, rule)` 또는 `evaluateAsset(asset, rule)`.
4. **저장/복원**: `serializeRule` → 문자열, `deserializeRule` → 정규화 규칙.
5. **AI API / 레시피**: UI가 쓰는 것과 동일한 rule JSON을 `runCollectionRecipe`에 전달.
   - `{ op: 'evaluateRule', rule }`
   - `{ op: 'evaluateCollections', collections }`
   - 지원 op는 `RECIPE_OPS`로 조회, 알 수 없는 op는 `INVALID_RECIPE`.

## 오류 처리

모든 오류는 `SmartCollectionError`이며 `err.code`로 분기한다.

- 규칙: `EMPTY_RULE`, `INVALID_RULE`, `UNSUPPORTED_VERSION`, `INVALID_CONDITION`
- 자산/풀: `INVALID_ASSET`, `INVALID_POOL`, `DUPLICATE_ID`
- 태그: `INVALID_TAG`, `EMPTY_TAG`
- 컬렉션: `INVALID_COLLECTION`, `DUPLICATE_COLLECTION`
- 직렬화/레시피: `INVALID_JSON`, `INVALID_RECIPE`

## 주의점

- 모든 함수는 입력을 변경하지 않고 새 배열/객체를 반환한다.
- `normalizeAsset`은 계약 필드만 보존한다(임의 메타 필드 제거). 파일 경로·썸네일 등은 본체에서 `id` 기준으로 병합할 것.
- 플랫폼 의존 코드 없음(맥 기준 개발, Windows/Linux 이식 시에도 수정 불필요). 경로·인코더·단축키 등 플랫폼 차이는 본체의 교체 가능한 경계에 둔다.
