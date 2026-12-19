# AI 레시피 패치 부분 적용·충돌 표시 UI 통합 지점

대상 모듈: `monta-ai-recipe-patch-apply-ui-prep.mjs` (DOM·IO 의존 없음, 순수 함수)
테스트: `node --test monta-ai-recipe-patch-apply-ui-prep.test.mjs` (8개 전원 통과)

## 데이터 모델

- **타임라인**: `{ duration, clips: [{ id, start, duration, text?, volume? }] }`
  - 프레임은 0 이상 정수, `start + duration <= timeline.duration`.
  - `text` 기본 `''`(최대 200자), `volume` 기본 `1`(0~2, 유한수).
- **패치 항목** `items[]` — `id`는 고유 문자열:
  - `{ id, type: 'move', clipId, start }` — 클립 시작 위치 변경
  - `{ id, type: 'trim', clipId, duration }` — 클립 길이 변경
  - `{ id, type: 'text', clipId, text }` — 텍스트 변경
  - `{ id, type: 'volume', clipId, volume }` — 볼륨 변경
- **잠금 구간** `locks: [{ start, end, label? }]` — `[start, end)` 수동 잠금 프레임 구간.
- **수동 수정 보존** `manualEdits: [{ clipId, field }]` — `field`는 `start|duration|text|volume`.
- `createPatch({ timeline, items, locks?, manualEdits? })`가 전체 검증·정규화 후 깊은 freeze된 패치를 반환.

## 본체 연결 지점

1. **AI API/MCP/레시피 → 패치 생성**: 응답의 편집 목록을 `items`로 매핑해 `createPatch` 호출.
   - 검증 실패는 `PatchError.code`로 분기:
     `INVALID_TIMELINE`, `INVALID_CLIP`, `DUPLICATE_ID`, `TIME_RANGE`,
     `VALUE_RANGE`, `UNKNOWN_CLIP`, `INVALID_ITEM`, `INVALID_LOCK`, `INVALID_MANUAL_EDIT`, `INVALID_PATCH`.
   - 같은 클립에 `move`+`trim`이 함께 있으면 합산 결과(`move.start + trim.duration <= duration`)도 검증.
2. **충돌 표시 UI**: `evaluatePatch(patch)` 결과를 항목 목록에 바인딩.
   - 각 항목 `{ id, type, clipId, status: 'ok'|'conflict', reasons }`.
   - `reasons` 순서 고정: `LOCKED_RANGE`(현재 또는 변경 후 구간이 잠금과 겹침), `MANUAL_EDIT`(해당 필드 수동 수정 존재).
   - 사유 코드는 UI에서 문구·아이콘으로 매핑하고, 항목별 체크박스 비활성화/경고 표시에 사용.
3. **항목별 선택 적용**: `applyPatch(patch, { selected: [itemId...] })`
   - `selected` 생략 시 전체 선택. 배열이 아니면 `INVALID_SELECTION`, 모르는 id는 `UNKNOWN_ITEM`.
   - 반환: `{ timeline, applied, skipped, diff }`.
     - `applied`: 실제 적용된 항목 id(원본 항목 순서).
     - `skipped`: `{ id, reason }` — `NOT_SELECTED`, `LOCKED_RANGE`, `MANUAL_EDIT`, `DEPENDENCY_CONFLICT`.
   - 적용 순서는 타입 기준 `move → trim → text → volume`으로 고정.
4. **의존 항목 원자성**: 같은 클립의 `move`+`trim`은 한 그룹.
   - 둘 중 하나만 선택해도 나머지가 자동 포함된다.
   - 그룹 내 어느 항목이든 충돌하면 그룹 전체를 건너뛴다(충돌 항목은 자신의 사유, 나머지는 `DEPENDENCY_CONFLICT`).
   - 클립 이동+트림의 최종 상태는 `start=move.start`, `duration=trim.duration`.
5. **적용 전후 diff 요약**: `applyPatch`의 `diff` 또는 `diffTimeline(before, after)`.
   - `{ clips: [{ clipId, changes: [{ field, before, after }] }], totalChanges }`.
   - 변경된 클립만 포함, 필드 순서 `start, duration, text, volume` 고정.
   - UI 확인 모달/적용 로그에 그대로 표시.
6. **직렬화 왕복**: `serializePatch(patch)` → 버전 1 JSON 문자열, `deserializePatch(json)` → 재검증·정규화된 패치.
   - `deepEqual(deserializePatch(serializePatch(p)), p)` 보장.
   - 오류: `INVALID_JSON`(비문자열/파싱 실패), `UNSUPPORTED_VERSION`(버전 불일치), 이후 `createPatch` 검증 코드.

## 주의점

- 모든 연산은 불변(깊은 freeze). 변경이 없으면 `applyPatch`는 **원본 타임라인과 동일 참조**를 반환하므로 UI는 `next.timeline === prev.timeline`으로 리렌더를 생략할 수 있다.
- 잠금 구간은 클립의 현재 구간과 변경 후 구간 모두에 대해 겹침을 검사한다(텍스트·볼륨은 시간 변경이 없으므로 현재 구간만 검사).
- 충돌 항목은 예외를 던지지 않고 `skipped`로 보고한다. 예외는 패치/선택 자체가 잘못된 경우에만 발생.
- 플랫폼 의존 코드 없음(순수 ESM, Node 18+). 경로·인코더·단축키 차이가 생기면 본 모듈 밖 어댑터 계층에 둔다. 맥 기준으로만 검증하며 Windows/Linux 빌드·테스트는 범위 밖.
- 본체 타임라인 편집기·렌더러와 독립적이며, 프레임 단위와 필드 이름만 맞추면 된다.
