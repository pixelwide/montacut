# 연결 지점 · API (monta-session-restore-view-ui-prep)

파일: `monta-session-restore-view-ui-prep.mjs` (DOM·Node 전용 API 의존 없는 순수 ESM, 플랫폼 의존 코드 없음)
단위: 시간(playhead·duration)은 **초**, zoom은 **px/초**, scrollLeft·viewportWidth는 **px**.

## 저장 뷰 상태 (v2)
```json
{ "version": 2, "playhead": 12, "selectedClipId": "c1", "scrollLeft": 300, "zoom": 120 }
```
- 구버전(v1 또는 version 없음)은 없는 필드를 기본값(`DEFAULT_VIEW`: playhead 0, selectedClipId null, scrollLeft 0, zoom 100)으로 채움.
- v2는 4개 필드 모두 필수. 버전 불일치·비객체·음수/비유한 수·빈 선택 id·잘못된 타입은 `TypeError`/`RangeError`로 거부.

## 공개 API
| 함수 | 입력 | 출력 |
| --- | --- | --- |
| `normalizeViewState(state)` | 저장 상태 | 검증·정규화된 v2 상태 |
| `restoreViewState(state, context)` | 상태, `{ duration, viewportWidth?, clips?, minZoom?, maxZoom? }` | `{ playhead, selectedClipId, scrollLeft, zoom, maxScrollLeft, flags }` |
| `serializeViewState(state)` / `parseViewState(json)` | 상태 / JSON | JSON 문자열 / 정규화 상태 |
| `runOperation(op, payload)` | op, JSON payload | 결과 (`normalize`·`restore`·`serialize`·`parse`) |
| `runInstruction(json)` | `{"op":...,"payload":...}` JSON 문자열 | `runOperation` 결과 |

상수: `CURRENT_VERSION`, `LEGACY_VERSIONS`, `MIN_ZOOM`, `MAX_ZOOM`, `DEFAULT_VIEW`.

## 복원 클램프 규칙 (`restoreViewState`)
- `playhead` → `[0, duration]` 클램프 (`flags.playheadClamped`).
- `zoom` → `[minZoom ?? MIN_ZOOM, maxZoom ?? MAX_ZOOM]` 클램프 (`flags.zoomClamped`).
- `scrollLeft` → `[0, max(0, duration * zoom - viewportWidth)]` 클램프 (`flags.scrollClamped`).
- `selectedClipId` → `clips`(문자열 또는 `{id}` 배열)에 없으면 `null`로 해제 (`flags.selectionCleared`).
- `duration`·`viewportWidth`는 0 이상 유한 수, `clips`는 배열이어야 하며 위반 시 거부.

## 연결 지점
1. **프로젝트 저장**: 현재 UI의 playhead/선택 클립 id/스크롤 px/zoom px·초를 모아 `serializeViewState()` 결과를 프로젝트 파일의 view 섹션에 기록.
2. **프로젝트 열기**: 파일의 view 섹션을 `restoreViewState(saved, { duration, viewportWidth, clips, minZoom?, maxZoom? })`로 해석한 뒤 반환값을 타임라인 컨트롤러(`setPlayhead`/`setSelection`/`setScrollLeft`/`setZoom`)에 적용. `flags`로 클램프/선택 해제 여부를 상태바 안내에 사용 가능.
3. **구버전 파일**: 별도 변환 없이 `restoreViewState`/`parseViewState`가 기본값으로 업그레이드.
4. **AI API·레시피**: `runInstruction(JSON.stringify({ op, payload }))` 또는 `runOperation(op, payload)`로 동일 연산 호출. 입출력 모두 JSON 직렬화 가능.

## 플랫폼
- 플랫폼 의존 코드 없음(맥 기준 개발, 전 플랫폼 동일 동작).
