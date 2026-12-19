# marker-chapter-ui 통합 메모

DOM·상태관리 의존 없는 순수 모듈입니다. 시간 단위는 **초(second)**, 타임라인 범위는 `[0, duration]`입니다. 모든 함수는 입력을 변경하지 않으며, `plan*` 함수가 반환한 계획은 호출부에서 실행합니다.

## 파일
- `marker-chapter-ui.mjs` — 모델·챕터·선택/이동/삭제/복제 계획·패널 상태
- `marker-chapter-ui.test.mjs` — `node --test marker-chapter-ui.test.mjs`

## 본체 연결 지점

### 1) 마커 모델 (`src` 타임라인 스토어 / 마커 CRUD)
- `createMarker(input, { duration, existingMarkers })` — 새 마커 생성(결정적 id).
- `normalizeMarker`, `normalizeMarkers(markers, { duration, mergeDuplicates, mergeBy })` — 클램프·정렬·동일 시점/구간 중복 병합.
- `sortMarkers(markers, { direction })`, `mergeDuplicateMarkers(markers, { mergeBy })`.
- `markerStart(marker)`, `markerEnd(marker)` — point/range 공통 시간 접근.

### 2) 챕터 목록 / 유튜브 텍스트 (챕터 패널·내보내기)
- `buildChapters(markers, { duration, minChapterLength, kinds, includeRanges, mergeShort })`
  - point 마커(+ `kind: 'chapter'` range 마커)를 경계로 사용, 0초 챕터 자동 보장, 최소 길이 미만은 이전(첫 챕터면 다음)과 병합.
- `buildChapterPlan(markers, { duration, minChapterLength, minChapters })` — `{ chapters, text, lines, valid, issues }`.
- `formatYouTubeChapters(chapters)` / `formatChapterText`, `formatTimestamp(seconds)`.
- 유효성 코드: `invalid_duration`, `too_few_chapters`, `first_chapter_not_zero`, `chapter_too_short`.

### 3) 선택·이동·삭제·복제 (타임라인/패널 커맨드)
- `planSelection(currentSelectedIds, action, { markers })`
  - `action.type`: `replace | select | add | toggle | remove | clear | all | range`.
- `planMove({ markers, selectedIds, delta, playhead, clipBoundaries, snapThreshold, snapEnabled, duration, anchorId })`
  - 스냅 대상: 플레이헤드, 클립 경계, 선택되지 않은 다른 마커(구간은 start/end 양끝).
  - 반환: `{ operations, delta, requestedDelta, clamped, snap, selectedIds, anchorId }`.
  - 그룹 전체가 `[0, duration]` 안에 들어가도록 delta 보정.
- `planDelete({ markers, selectedIds })`, `planDuplicate({ markers, selectedIds, offset, duration, idFactory })`.
- `applyMarkerPlan(markers, plan)` — 계획 실행 편의 함수(새 배열 반환). 호스트가 자체 커맨드/undo를 쓸 경우 `operations`만 소비.

### 4) 마커 패널 표시 상태 (React/Vue 등 뷰 레이어)
- `getPanelState({ markers, playhead, query, kinds, sortDirection, activeTolerance, selectedIds })`
  - 반환: `markers`(= `visibleMarkers`, `isActive`/`isSelected` 포함), `activeMarker`, `activeMarkerId`, `activeMarkerIds`, `counts`, `totalCount`, `visibleCount`, `hasVisible`.
- `findActiveMarker(markers, playhead, { tolerance })`, `isMarkerActive(marker, playhead, { tolerance })`.

## 주의점
- **duration 필수 전달**: 클램프·챕터·스냅 그룹 보정에 사용됩니다. 없으면 마커 최대 시점으로 추정하거나 무제한으로 동작합니다.
- **순수 함수**: `plan*`은 마커를 직접 수정하지 않습니다. 호스트 스토어에 `applyMarkerPlan` 결과나 `operations`를 반영하세요.
- **id 결정성**: `createMarker`/`planDuplicate`는 난수 없이 id를 만듭니다. 서버 id 체계가 있으면 `input.id` 또는 `idFactory`를 주입하세요.
- **중복 병합 기본 키**: `type+위치+kind`. 다른 종류까지 병합하려면 `mergeBy: 'geometry'`.
- **스냅 후 클램프**: 스냅이 타임라인 경계 클램프로 다시 보정되면 `snap.clamped === true`로 표시됩니다.
- **챕터 최소 길이**: `buildChapters` 기본 10초, 병합 후에도 챕터가 1개면 길이 조건은 면제되지만 `buildChapterPlan`에서 `too_few_chapters` 이슈가 납니다.
- **단위**: 모든 시간은 초. 밀리초 타임라인을 쓴다면 호출부에서 변환하세요.
