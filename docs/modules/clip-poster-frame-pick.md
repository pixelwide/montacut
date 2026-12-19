# 통합 노트 — clip-poster-frame-pick.mjs

DOM·I/O·플랫폼 의존 없는 순수 ES 모듈. 클립 트림 구간은 원본 프레임 기준 반열림 `[trimStart, trimEnd)`이며 대표 프레임은 정수 프레임이다. 본체 수정은 하지 않았다.

## 본체 연결 지점

- **클립 모델 변환**: 클립의 `src_range`를 프로젝트 fps 기준 프레임으로 환산해 `{ id, trimStart, trimEnd }`로 전달한다.
- **타임라인/미디어 풀 지정 UI**: 썸네일 위 아이콘 배지만 표시한다. 지정은 `pickPosterFrame(clip, frame)`, 초기화는 `resetPosterPick(clip)`. 기본값(첫 프레임)과 명시 지정은 `kind: 'default' | 'picked'`로 구분하므로 첫 프레임을 명시 지정해도 배지가 보인다. `summarizePosterPick`의 `badge.visible`/`badge.icon`을 사용한다.
- **미디어 풀·타임라인·내보내기 표지 공통 소스**: 세 곳 모두 `resolvePosterFrame` 또는 `resolvePosterFrameForSurface(clip, pick, surface)`를 호출하고, 일괄 검증이 필요하면 `resolvePosterFrameForSurfaces`를 쓴다. 같은 pick이면 항상 같은 `frame`이 나온다.
- **트림/분할 파이프라인**: 트림 확정 후 `applyPosterPickForTrim(currentPick, updatedClip, { onOutOfRange })` 결과의 `pick`을 저장한다. 기본값은 새 첫 프레임으로 재기준화되고, 명시 지정이 구간 밖이면 `clamp`(가장 가까운 경계, 기본 정책) 또는 `reset`(기본값 복귀)으로 판정한다.
- **저장/복원**: `serializePosterPick` / `deserializePosterPick`로 클립 메타데이터에 JSON 왕복 저장한다. 로드 후 클립 범위가 바뀌었으면 `resolvePosterFrame`으로 정합화한다.
- **AI/API 레시피**: `applyPosterPickRecipe(clip, recipe)`가 직접 함수와 같은 판정을 호출한다. 지원 type은 `pick-poster-frame`, `reset-poster-frame`, `reconcile-poster-frame-trim`.

## API 요약

| 함수 | 용도 |
| --- | --- |
| `validatePosterPickClip` / `validatePosterPickFrame` | 클립 트림 구간·프레임 검증 |
| `createDefaultPosterPick` / `pickPosterFrame` / `resetPosterPick` | 기본값·명시 지정·초기화 |
| `isDefaultPosterPick` | 기본값 여부(아이콘 배지 숨김 판단) |
| `applyPosterPickForTrim` | 트림 변경 시 유지·경계 보정·기본값 복귀 판정 |
| `resolvePosterFrame` / `resolvePosterFrameForSurface` / `resolvePosterFrameForSurfaces` | 미디어 풀·타임라인·내보내기 공통 단일 소스 판정 |
| `serializePosterPick` / `deserializePosterPick` | 직렬화 왕복 |
| `applyPosterPickRecipe` | AI/API 레시피 실행 |
| `summarizePosterPick` | UI 요약(프레임·기본값 여부·아이콘 배지) |

## 주의점

- 오류는 `PosterFramePickError.code`로 분기한다: `INVALID_CLIP`, `INVALID_CLIP_ID`, `INVALID_TRIM_RANGE`, `INVALID_FRAME`, `OUT_OF_TRIM_RANGE`, `INVALID_PICK`, `INVALID_PICK_FRAME`, `INVALID_PICK_KIND`, `INVALID_OPTIONS`, `INVALID_TRIM_POLICY`, `PICK_CLIP_MISMATCH`, `INVALID_SURFACE`, `INVALID_JSON`, `INVALID_VERSION`, `INVALID_RECIPE`.
- 지정 입력은 구간 밖이면 클램프하지 않고 `OUT_OF_TRIM_RANGE`로 거부한다. 구간 밖 보정은 트림 변경/정합화(`applyPosterPickForTrim`, `resolvePosterFrame`)에서만 정책에 따라 수행한다.
- 기본 export 이름은 기존 `src/modules/` 모듈들과 충돌하지 않음을 확인했다(`clip-poster-frame-ui.mjs`의 `setPosterFrame` 등과 별개 이름 사용).
