# 키프레임 복사·붙여넣기 UI 통합 메모

대상: `keyframe-copy-paste-ui.mjs` (순수 모듈, DOM/본체 의존 없음)

## 본체 연결 지점

1. **복사 (선택 키프레임 → 클립보드)**
   - 타임라인/키프레임 패널의 복사 액션에서 선택 키프레임 배열과 속성 필터를 `createClipboard(keyframes, { properties, sourceClipId })`로 전달.
   - 결과를 `serializeClipboard()`로 문자열화해 앱 내부 클립보드 또는 AI 레시피/붙여넣기 JSON에 저장.
   - 원본 클립 id는 `sourceClipId`로만 보관하고, 키프레임 `id`는 페이로드에서 제거됨(대상 클립 id 충돌 방지).

2. **붙여넣기 (클립보드 → 대상 클립)**
   - 플레이헤드 기준: `anchor: PASTE_ANCHORS.PLAYHEAD`, `playheadTime`.
   - 대상 클립 시작 기준: `anchor: PASTE_ANCHORS.CLIP_START`, `clip: { id, start, end }`.
   - 원본 시간 유지: `anchor: PASTE_ANCHORS.ORIGINAL` (대상 `clip` 범위 밖 항목은 `excluded`).
   - 충돌 정책 `conflictPolicy`: `overwrite`(기본) / `skip` / `shift`(+`shiftStep`).
   - 값 변환: `valueScale`, `invert`. `properties`로 붙여넣을 속성만 제한 가능.
   - 반환된 `keyframes`를 대상 클립 상태에 커밋하고 `inserted`/`overwritten`/`skipped`/`excluded`로 UI 피드백.

3. **되돌리기**
   - 붙여넣기 결과의 `undo`(`targetClipId`, `inserted` 키 목록, `overwritten` 원본 키프레임 전체)를 히스토리 스택에 저장.
   - 실행 취소 시 `revertPaste(currentKeyframes, undo)` 결과를 커밋.

4. **AI/레시피 연동**
   - 레시피에는 `serializeClipboard()` 문자열과 `pasteKeyframes` 옵션 JSON만 전달하면 DOM 없이 동일 연산 재현 가능.
   - `deserializeClipboard()`가 버전·필드 검증을 수행하므로 외부 입력은 반드시 이 함수를 거칠 것.

## API 요약

- `createClipboard(keyframes, { properties?, originTime?, sourceClipId? })`
- `serializeClipboard(clipboard)` / `deserializeClipboard(jsonOrObject)`
- `pasteKeyframes(existingKeyframes, clipboard, options)` → `{ keyframes, inserted, overwritten, skipped, excluded, undo }`
- `revertPaste(keyframes, undo, { epsilon? })` → 복원된 keyframes
- 상수: `CLIPBOARD_VERSION`, `PASTE_ANCHORS`, `CONFLICT_POLICIES`

## 통합 시 주의점

- 시간 단위는 모듈 전체에서 하나로 통일(초 또는 프레임). `clip.start`/`end`, `playheadTime`, `shiftStep`도 같은 단위 사용.
- 클립 범위는 `start`/`end` 양끝 포함이며, 비교에는 `epsilon`(기본 `1e-6`) 허용 오차 적용.
- 반환 `keyframes`는 `(time, property)` 오름차순 정렬본이며, 입력 배열/클립보드는 변경하지 않음.
- 붙여넣은 키프레임에는 새 `id`가 없으므로 본체에서 id가 필요하면 커밋 시 부여할 것.
- `shift` 정책은 충돌 시 뒤쪽(+`shiftStep`)으로 빈 슬롯을 찾고, 클립 범위를 벗어나면 `excluded` 처리.
- `valueScale`/`invert` 적용 시 숫자가 아닌 값은 TypeError를 던짐(변환 옵션이 기본값이면 값 그대로 유지).
