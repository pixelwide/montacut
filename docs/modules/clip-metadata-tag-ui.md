# 통합 메모 — clip-metadata-tag-ui

순수 모듈(DOM/파일 I/O 없음). 본체에서는 클립 상태 정규화·일괄 편집·태그 자동완성·직렬화 지점에만 연결한다.

## 연결 지점

- **클립 로드/저장**: `normalizeClips(clips)`로 읽기 정규화, `serializeClips`/`deserializeClips`로 저장·복원(스키마 `version: 1`).
- **편집 UI 상태**: 클립 단건 편집은 `normalizeClip` 또는 `normalizeTitle`/`normalizeTags`/`normalizeMemo`/`normalizeRating`/`normalizeFavorite`로 필드별 검증.
- **다중 선택 일괄 편집**: `applyBulkEdit(clips, selectedIds, operation)` → `{ clips, diff, inverse, missing }`.
  - operation: `addTags` / `removeTags` / `replaceTags`(`tags`), `setRating`(`rating`), `setFavorite`(`favorite`), `titleAffix`(`prefix`/`suffix`).
  - UI 확인 창은 `diff`, 실행 취소는 `applyInverse(clips, inverse)` 사용.
- **태그 입력 자동완성**: `getTagUsage(clips)`(사용 횟수), `suggestTags(clips, query, { limit })`(접두 일치 우선).
- **AI/API·레시피 연동**: operation 객체와 selectedIds를 그대로 JSON으로 주고받아 호출 가능. DOM 의존 없음.

## 주의점

- 모든 함수는 입력을 변경하지 않고 새 배열/객체를 반환한다(클립 메타데이터는 동결).
- 상한: `LIMITS`(title 120, tag 30, tags 20, memo 1000). 잘못된 타입은 `TypeError`, 범위/상한 초과는 `RangeError`.
- 평점은 0~5 정수만 허용(소수·NaN·문자열 거부). 즐겨찾기는 boolean만.
- 태그는 소문자화·공백 정리·중복 제거, 빈 태그는 버린다. `replaceTags`는 목록 전체 교체다.
- 선택에 없는 클립 id는 오류가 아니라 `missing` 배열로 반환되고 무시된다. 중복 선택 id는 한 번만 처리.
- 변경이 없는 클립은 `diff`/`inverse.entries`에 포함되지 않는다. 빈 선택은 무변경 no-op.
- `applyInverse`는 현재 라이브러리에 없는 id를 `missing`으로 보고하고 나머지만 복원한다.
- 정렬·필터·검색, 색상 레이블, 대표 프레임은 이 모듈 범위 밖이며 클립 메타데이터만 다룬다.
