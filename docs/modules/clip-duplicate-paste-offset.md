# clip-duplicate-paste-offset 통합 노트

DOM·프레임워크·플랫폼 의존 없는 순수 ESM 모듈. 모든 함수는 원본 타임라인/클립보드를 변경하지 않고 새 객체를 반환한다. UI·AI API·레시피가 같은 함수를 호출한다.

## 파일
- `clip-duplicate-paste-offset.mjs` — 순수 모듈
- `clip-duplicate-paste-offset.test.mjs` — `node --test` 테스트
- `INTEGRATION.md` — 이 문서

## 데이터 계약
- 기본 타임라인 형식: `{ tracks: [{ id, locked?, hidden?, clips: [{ id, start, duration, ...data }] }], maxDuration?, duration? }`
- 플랫 형식도 지원: `{ tracks: [{ id, locked?, hidden? }], clips: [{ id, trackId, start, duration, ...data }] }` (출력은 입력 형식 유지)
- 클립의 추가 필드(`assetId`, `name`, 효과 등)는 복제·붙여넣기 시 deep clone으로 보존된다.
- 시간 단위는 호스트 타임라인 단위를 그대로 사용한다.
- 잘못된 기존 클립(널 항목·NaN·음수 길이 등)은 겹침 계산에서 무시된다.

## API
- `duplicateClipOnTrack(timeline, clipId, options?)` → `{ ok:true, timeline, added, placements, undo } | failure`
  - 같은 트랙에서 원본 끝 뒤 빈 구간을 먼저 찾고, 겹치면 다음 빈 구간으로 민다.
  - `options`: `{ gap = 0, keepGap = true, count = 1, maxDuration?, idGenerator? }`
  - `gap`: 원본/이전 사본 끝에서 원하는 빈 간격. `keepGap:true`면 겹침으로 밀릴 때도 블로커 끝 + `gap` 유지, `false`면 블로커 끝에 바로 붙인다.
  - `count`: 1..50. 사본 id 기본값 `<sourceId>-copy`, 충돌 시 `-copy-2`…
  - 잠금/숨김 트랙은 `TRACK_LOCKED`/`TRACK_HIDDEN`, 범위 초과는 `OUT_OF_RANGE`.
- `createClipClipboard(timeline, clipIds, options?)` → `{ ok:true, clipboard } | failure`
  - 다중 선택을 `{ kind:'monta.clip-placement-clipboard', version:1, baseStart, baseTrackId, originPlayhead, clips:[{ sourceId, sourceTrackId, startOffset, duration, data }] }`로 만든다.
  - `options.playhead`는 선택적 `originPlayhead` 기록용.
- `pasteClipsAtPlayhead(timeline, clipboard, options?)` → `{ ok:true, timeline, added, placements, undo } | failure`
  - `clipboard`: 위 클립보드 객체, `{ clips:[...] }`, 클립 배열, 또는 `clipboardJson` 문자열.
  - `options`: `{ targetTrackId?, targetTrackIndex?, playhead?, maxDuration?, idGenerator? }`
  - 위치: 각 클립 `start = playhead + startOffset` (플레이헤드 기준, 다중 클립 상대 간격 보존). 대상 트랙 생략 시 `clipboard.baseTrackId` → 첫 트랙 순.
  - 겹침·잠금·숨김·범위 초과는 실패 객체로 반환한다(부분 적용 없음).
- `serializeClipPlacementClipboard(clipboard)` / `deserializeClipPlacementClipboard(json)` — 클립보드 JSON 왕복.
- `executeClipPlacementCommand(timeline, command)` — AI/API 단일 진입점.
  - `{ op:'clip.duplicate', clipId, gap?, keepGap?, count?, maxDuration? }`
  - `{ op:'clip.copy', clipIds, playhead?, serialize? }` → `{ clipboard, clipboardJson? }`
  - `{ op:'clip.paste', clipboard | clipboardJson, targetTrackId?, targetTrackIndex?, playhead?, maxDuration? }`
  - `timeline.clip.*` 별칭도 허용. `params`/`options` 중첩도 허용.
- `runClipPlacementRecipe(timeline, stepsOrRecipe)` — 명령 배열 순차 실행. `copy`의 클립보드는 다음 `paste`에 자동 전달되거나 `as`/`clipboardFrom`으로 이름 지정. 실패 시 `{ ok:false, code, step, timeline, results }`로 중단.
- `normalizeClipTimeline(timeline)` — 정규화된 `{ tracks, maxDuration, shape }` 조회.
- `getPasteFailureInfo(code)` — UI용 `{ code, icon, tooltip }`.

## 붙여넣기 실패 사유 코드
| code | 의미 | icon | tooltip |
| --- | --- | --- | --- |
| `OVERLAP` | 대상 트랙 기존 클립 또는 붙여넣을 클립끼리 겹침 | `overlap` | 겹침 |
| `TRACK_LOCKED` | 대상 트랙 잠김 | `lock` | 잠긴 트랙 |
| `TRACK_HIDDEN` | 대상 트랙 숨김 | `eye-off` | 숨긴 트랙 |
| `OUT_OF_RANGE` | 트랙 인덱스 범위 밖, 음수 플레이헤드, `maxDuration` 초과 | `alert` | 범위 초과 |
| `TRACK_NOT_FOUND` | 대상 트랙 id 없음 | `alert` | 트랙 없음 |
| `EMPTY_CLIPBOARD` | 붙여넣을 클립 없음 | `clipboard` | 붙여넣을 클립 없음 |
| `INVALID_INPUT` | 널 항목·NaN·음수 길이·잘못된 옵션 등 | `alert` | 잘못된 입력 |
| `CLIP_NOT_FOUND` | 복사/복제 대상 클립 없음 | `alert` | 클립 없음 |

실패 결과는 `{ ok:false, code, reasons:[{ code, ...detail }], info:{ code, icon, tooltip } }` 형태다. UI는 `info.icon`/`info.tooltip`만 짧게 표시하면 된다.

## 본체 연결 지점
1. **타임라인 스토어**: 복제 아이콘/단축키 → `duplicateClipOnTrack(timeline, selectedClipId, options)` 결과의 `timeline`을 커밋하고 `undo`를 되돌리기 스택에 push. 붙여넣기 아이콘/단축키 → `createClipClipboard`로 클립보드 보관 후 `pasteClipsAtPlayhead` 결과 커밋.
2. **아이콘 UI**: 버튼 클릭 시 옵션은 `gap`/`keepGap` 토글만 노출. 실패 시 `result.info.icon`과 `result.info.tooltip`을 짧은 툴팁으로 표시. 별도 텍스트 화면 불필요.
3. **AI API / 레시피**: `executeClipPlacementCommand` 또는 `runClipPlacementRecipe`에 같은 명령 JSON을 전달하고 반환된 `timeline`/`undo`를 그대로 사용. 클립보드 전송은 `serializeClipPlacementClipboard`/`deserializeClipPlacementClipboard` 사용.
4. **플랫폼 경계**: 이 모듈은 순수 JS라 맥/윈도우 공통이다. 맥 단축키(⌘D/⌘V 등)와 시스템 클립보드 I/O는 호스트 UI 어댑터에 둔다.

## export 이름 충돌 확인
기존 `src/modules` 및 관련 클립 모듈(`clip-duplicate-array-ui`, `monta-timeline-clip-copy-paste-ui-prep` 등)의 export와 겹치지 않도록 아래 고유 이름을 사용한다: `CLIP_PLACEMENT_VERSION`, `PASTE_FAILURE_CODES`, `PASTE_FAILURE_INFO`, `CLIP_PLACEMENT_OPS`, `normalizeClipTimeline`, `getPasteFailureInfo`, `duplicateClipOnTrack`, `createClipClipboard`, `pasteClipsAtPlayhead`, `serializeClipPlacementClipboard`, `deserializeClipPlacementClipboard`, `executeClipPlacementCommand`, `runClipPlacementRecipe`.
