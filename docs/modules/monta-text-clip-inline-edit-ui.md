# 몬타컷 텍스트 클립 인라인 편집 UI 통합 메모

작업 위치: `~/cb-work/monta-text-clip-inline-edit-ui-prep` (맥2 독립, 본체 main 수정·병합·push 없음)

DOM·프레임워크·플랫폼 API 의존 없는 순수 ESM 상태 모듈이다. 타임라인 텍스트 클립의 인라인 편집
세션(시작·입력·확정·취소·삭제 확인)과 편집 중 재생 단축키 차단 상태를 단일 진실원으로 제공한다.

## 파일 구성

| 파일 | 역할 |
| --- | --- |
| `src/modules/monta-text-clip-inline-edit-ui.mjs` | 텍스트 클립 인라인 편집 UI 상태 모듈 |
| `tests/monta-text-clip-inline-edit-ui.test.mjs` | `node --test` 단위 테스트 21개 |
| `src/modules/text-edit-session.mjs` | 기존 텍스트 편집 세션 재사용 스냅샷(본체 동일 경로, 바이트 동일) |
| `src/modules/subtitle-linebreak-ui.mjs` | 기존 자막 폭 계산 재사용 스냅샷(본체 동일 경로, 바이트 동일) |
| `tests/node-test.log` | `node --test` 전원 통과 로그 |
| `package.json` | `type: module`, `npm test` = `node --test` |

## 기존 모듈 재사용 (중복 구현 없음)

- **텍스트 편집 엔진**: `src/modules/text-edit-session.mjs`의 `createTextEditSession`, `normalizeText`를
  그대로 import 해 재사용한다. 캐럿/선택, 문자·단어·줄 이동, 삭제, 줄바꿈 정규화(CRLF/CR→LF),
  IME composition, undo/redo, 최대 길이(UTF-16, 서로게이트 안전 절단)를 새로 구현하지 않는다.
- **자막 폭 계산**: `src/modules/subtitle-linebreak-ui.mjs`의 `displayWidth`를 재사용해 한글/전각/이모지
  표시 폭을 계산한다(뷰 모델의 `displayWidth`). 자막 줄바꿈 자동 분할 로직은 재구현하지 않는다.
- **텍스트 스타일 프리셋**: 스타일 필드·프리셋 검증/적용은 기존 `monta-text-style-preset-apply-ui-prep.mjs`,
  `subtitle-style-preset-ui.mjs`가 계속 소유한다. 이 모듈은 `text`만 편집하고 스타일을 중복 구현하지 않는다.
- **자막 큐 편집**: 큐 목록/타이밍 편집은 기존 `subtitle-edit-ui.mjs`가 소유한다. 이 모듈은 개별 텍스트 클립의
  인라인 편집 세션과 삭제 확인 상태만 담당한다.
- 두 의존 스냅샷은 본체 통합 배치의 동일 경로 파일과 `cmp` 바이트 동일이며, 본체 반영 시 이미 존재하는
  파일을 그대로 사용한다(신규 모듈은 `monta-text-clip-inline-edit-ui.mjs` 1개).

## 상태 전이

```
idle
  ├─ 더블클릭 / Enter(startFromGesture) ─────────────▶ editing
editing
  ├─ Enter / 포커스 이탈(blur) / commit(비어있지 않음) ─▶ idle   [action: commit]
  ├─ Enter / 포커스 이탈(blur) / commit(빈 텍스트) ────▶ confirm-delete [action: confirm-delete]
  ├─ Esc / cancel ─────────────────────────────────▶ idle   [action: cancel, 원본 복원]
  └─ 텍스트 편집(insert/delete/setText/IME) ─────────▶ editing
confirm-delete
  ├─ Enter / confirmDelete ────────────────────────▶ idle   [action: delete, deleted: true]
  ├─ Esc / cancelDelete ───────────────────────────▶ editing [action: cancel-delete, 빈 초안 유지]
  ├─ 텍스트 입력/편집 ──────────────────────────────▶ editing
  ├─ cancel ───────────────────────────────────────▶ idle   [action: cancel, 원본 복원]
  └─ 포커스 이탈(blur) ─────────────────────────────▶ confirm-delete 유지 [action: none]
```

- 빈 텍스트 판정은 `text.trim().length === 0` 기준이며 공백만 남긴 경우도 삭제 확인으로 전이한다.
- `confirm-delete`는 세션을 닫지 않고 유지하므로 `cancelDelete()` 후 바로 계속 입력할 수 있다.
- 확정 결과의 `clipId`가 호스트 반영 대상이다(idle 상태의 `state.clipId`는 `null`).
- 상태 스냅샷·뷰 모델·옵션은 동결(frozen)되어 있으며 외부에서 내부 상태를 변경할 수 없다.

## 공개 API 요약

- 상수: `TEXT_CLIP_INLINE_EDIT_VERSION`, `TEXT_CLIP_INLINE_EDIT_PHASES`, `TEXT_CLIP_INLINE_EDIT_DEFAULTS`,
  `PLAYBACK_SHORTCUT_CODES`, `TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY`
- 생성: `createTextClipInlineEdit(options?)` (default export 동일)
  - 옵션: `maxLength`(기본 500, `Infinity` 허용), `maxLines`(기본 4, `Infinity` 허용),
    `historyLimit`(기본 50), `allowedClipKinds`(기본 `text`/`subtitle`/`text_overlay`)
- 시작: `start({ clipId, text, kind?, caret? })`, `startFromGesture('double-click'|'enter', clip)`,
  `onClipDoubleClick(clip)`, `onClipKeyDown(clip, event)`
- 편집: `insertText`, `replaceSelection`, `insertNewline`, `setText`, `deleteSelection`,
  `deleteBackward`, `deleteForward`, `setSelection`, `setCaret`, `selectAll`, `move`, `undo`, `redo`,
  `compositionStart`, `compositionUpdate`, `compositionEnd`, `compositionCancel`
- 종료/확인: `commit({ source?, force? })`, `cancel({ source?, force? })`, `handleBlur()`,
  `handleKey(event)`, `confirmDelete()`, `cancelDelete()`
- 조회: `getState()`, `getView()`, `getOptions()`, `subscribe(fn)`, `getTextClipInlineEditView(controller)`
- 재생 단축키 차단: `isPlaybackShortcutEvent(event)`, `isPlaybackShortcutBlocked(controllerOrState)`,
  `shouldBlockPlaybackShortcut(controllerOrState, event)`
- 저장/복원: `serializeTextClipInlineEdit(controller)`, `deserializeTextClipInlineEdit(jsonOrObject)`
- AI/API: `executeInlineEditCommand(controller, command)`, `runInlineEditRecipe(controller, steps)`

### 주요 상태/결과 필드

- 상태: `{ version, phase, active, editing, clipId, originalText, text, dirty, selectionStart, selectionEnd,
  anchor, focus, composing, canUndo, canRedo, maxLength, maxLines, length, remaining, lineCount,
  displayWidth, maxLengthReached, maxLinesReached, playbackShortcutsBlocked, needsDeleteConfirm, deleteConfirm }`
- 뷰: `{ phase, editable, showEditor, showConfirmDelete, statusLabel, confirmDeleteMessage,
  confirmDeleteActions, iconActions, shortcutHint, playbackShortcutsBlocked, blockedShortcutCodes,
  length, maxLength, remaining, lengthLabel, lineCount, maxLines, displayWidth, dirty, composing }`
- 모든 조작 결과: `{ ok, ... }` (실패 시 `reason`, 스냅샷 `state` 포함)

## 본체 연결 지점

1. **타임라인 텍스트 클립 더블클릭/Enter 시작 (`src/components/editor/TimelineDom.svelte`)**
   - 자막/텍스트 클립 버튼(`track.kind === 'subtitle'`)에 `ondblclick`을 연결해
     `controller.onClipDoubleClick({ clipId: sub.subtitle_id, text: sub.text, kind: 'subtitle' })`를 호출한다.
   - 클립 `onkeydown`에서 Enter(조합 중 제외)면 `controller.onClipKeyDown(clip, event)`로 편집을 시작하고,
     이미 편집 중이면 같은 함수가 `handleKey(event)`로 위임한다.
2. **인라인 편집 오버레이 입력 (`TimelineDom.svelte` 또는 텍스트 클립 오버레이)**
   - `<textarea>`/`contenteditable` 대신 `getState()`를 단일 진실원으로 렌더한다.
   - `beforeinput`/`input` → `insertText(value)` / `deleteBackward()` / `deleteForward()` / `insertNewline()`
   - `compositionstart/update/end` → `compositionStart/Update/End(event.data)`
   - `keydown` → `const r = controller.handleKey(event)`; `r.handled === true`일 때만 `preventDefault()`.
   - `blur` → `controller.handleBlur()` (비어있지 않으면 확정, 비어있으면 삭제 확인 상태).
3. **확정/취소/삭제 확인 UI**
   - `getView().iconActions`를 아이콘 중심 버튼으로 렌더한다(편집 중 `check` 확정 / `x` 취소,
     삭제 확인 중 `trash` 삭제 / `arrow-left` 계속 편집).
   - `commit`/`handleBlur` 결과가 `{ action: 'commit', changed: true }`이면 `result.clipId`의 클립 텍스트를
     기존 프로젝트 명령 경로로 갱신한다. `changed: false`이면 본체 데이터를 건드리지 않는다.
   - 결과가 `{ action: 'confirm-delete' }`이면 `getView().showConfirmDelete`로 삭제 확인 상태를 표시한다.
     `confirmDelete()` 결과 `{ action: 'delete', deleted: true, clipId }`일 때만 기존 클립 삭제 경로를 호출한다.
   - `cancel()`/Esc는 원본 스냅샷을 복원하고 세션만 닫으므로 본체 데이터를 변경하지 않는다.
4. **편집 중 재생 단축키 차단 (`src/components/editor/EditorShell.svelte`)**
   - `handleWindowKeydown`에서 `matchAction`/`executeAction` 전에
     `isPlaybackShortcutBlocked(controller)`(또는 `state.playbackShortcutsBlocked`)를 확인한다.
     편집 중이면 재생 그룹 단축키(`PLAYBACK_SHORTCUT_CODES`: Space, J, K, L, I, O, Arrow*)를
     `handleTransport`/`executeAction`으로 보내지 않는다.
   - `controller.handleKey(event)` 결과의 `blockPlayback: true`도 동일 판정에 사용한다.
     문자 입력 키(Space/J/K/L 등)는 `handled: false, action: 'text-input'`으로 반환되므로
     `preventDefault()`하지 말고 입력 이벤트로 텍스트를 삽입한다.
   - `isPlaybackShortcutEvent(event)`는 수정자 없는 재생 단축키만 판정하므로 `Cmd+Z`, `Cmd+A` 등
     편집 단축키와 충돌하지 않는다. `Shift+Arrow`는 선택 확장으로 `session.handleKey`가 처리한다.
5. **줄바꿈·최대 길이 제한**
   - Enter는 확정, `Shift+Enter`(또는 `Option+Enter`)는 줄바꿈(`insertNewline`)으로 매핑한다.
   - `maxLength`(UTF-16, 서로게이트 안전 절단)와 `maxLines`(초과 시 `reason: 'max-lines'`, 상태 불변)를
     `TEXT_CLIP_INLINE_EDIT_DEFAULTS` 또는 생성 옵션으로 조정한다. `getView().lengthLabel`/`remaining`/
     `maxLengthReached`/`maxLinesReached`를 카운터·경고 배지에 그대로 사용한다.
6. **저장/복원·AI/API**
   - 세션 저장이 필요하면 `serializeTextClipInlineEdit(controller)`를 프로젝트 `view_state` 등에 보관하고
     복원 시 `deserializeTextClipInlineEdit(saved)`를 사용한다(스키마 v1 엄격 검증, `Infinity`는 `null`).
   - UI와 동일한 전이는 `executeInlineEditCommand(controller, { type, ... })` /
     `runInlineEditRecipe(controller, steps)`로 실행한다. 명령 타입: `start`, `doubleClick`, `clipEnter`,
     `insert`/`insertText`, `replaceSelection`, `newline`/`insertNewline`, `setText`, `deleteSelection`,
     `deleteBackward`, `deleteForward`, `setSelection`, `setCaret`, `selectAll`, `move`, `undo`, `redo`,
     `compositionStart`/`Update`/`End`/`Cancel`, `key`, `commit`, `blur`, `cancel`, `confirmDelete`,
     `cancelDelete`, `getState`, `getView`.

## export 이름 충돌 확인

- 공개 export 14개(이름): `TEXT_CLIP_INLINE_EDIT_VERSION`, `TEXT_CLIP_INLINE_EDIT_PHASES`,
  `TEXT_CLIP_INLINE_EDIT_DEFAULTS`, `PLAYBACK_SHORTCUT_CODES`, `TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY`,
  `createTextClipInlineEdit`, `getTextClipInlineEditView`, `serializeTextClipInlineEdit`,
  `deserializeTextClipInlineEdit`, `executeInlineEditCommand`, `runInlineEditRecipe`,
  `isPlaybackShortcutEvent`, `isPlaybackShortcutBlocked`, `shouldBlockPlaybackShortcut` (+ default).
- 본체 `montacut-publish`의 `src/`, `engine/`, `desktop/` 기존 export 선언과 겹치는 이름 없음.
- 통합 배치(`monta-integrate-batch-ce`)의 기존 254개 모듈 export·`src/index.mjs` 네임스페이스와 겹치는 이름 없음.
- 파일 경로 `src/modules/monta-text-clip-inline-edit-ui.mjs`는 기존 모듈과 중복 없음.
  기존 `text-edit-session.mjs`, `subtitle-linebreak-ui.mjs`는 재사용 스냅샷으로만 동봉한다.

## 플랫폼 경계

- 모듈 본문에 `node:`/`process`/`navigator`/`window`/`document`/경로/OS 분기 코드가 없다.
- 맥 기준 개발이며 플랫폼 의존 표시는 `TEXT_CLIP_INLINE_EDIT_PLATFORM_BOUNDARY` 한 곳에 모았다.
  - 맥 전용 표시 목록: `Cmd+Enter` 확정, `Cmd+Z`/`Shift+Cmd+Z` undo/redo, `Cmd+A` 전체 선택,
    IME 조합 가드(`isComposing`/`keyCode 229`).
  - 키 핸들러는 `metaKey`와 `ctrlKey`를 모두 허용하므로 다른 OS 지원 시 프로필만 교체하면 된다.
- Windows·Linux 빌드/테스트는 이번 범위에서 수행하지 않았다.

## 테스트 증거

- 실행 명령: `node --test` (작업 루트)
- 결과: **tests 21 / pass 21 / fail 0 / skipped 0** (`tests/node-test.log` 보존)
- 커버 범위: 기본 상수·옵션 검증, idle 상태, 더블클릭/Enter 시작 게스트, 기존 세션 재사용 편집/선택/undo/redo,
  Shift+Enter 줄바꿈·maxLines 차단·상태 불변, maxLength 절단·서로게이트 안전·카운터, Enter 확정/변경 판정,
  포커스 이탈 확정·빈 텍스트 blur 삭제 확인, IME 조합 가드·force commit, Esc 취소·원본 복원,
  빈 텍스트 삭제 확인 전이·confirmDelete·cancelDelete·삭제 확인 중 Esc/Enter, 재생 단축키 판정·차단 상태·
  Space/J/Arrow 처리, 키 처리(Backspace/Delete/선택/undo/redo/Home/End), 직렬화 왕복·손상 입력,
  뷰 모델 아이콘 액션/힌트/폭, 명령 디스패처/레시피, 구독·콜백 오류 격리, 스냅샷 동결.

## GLM 사후 검수 대상

검수 경로: **OpenCode Go 경유 GLM (`opencode-go/glm-5.3-flash`)**. Z.AI GLM Coding Plan 경로는 사용하지 않는다.
GLM 통과 전 main 병합·push 금지.

1. `src/modules/monta-text-clip-inline-edit-ui.mjs` — 상태 전이·정책·재사용·재생 단축키 차단 구현
2. `tests/monta-text-clip-inline-edit-ui.test.mjs` — 요구사항별 테스트 커버리지
3. `INTEGRATION.md` — 본체 연결 지점·상태 전이·export 충돌·플랫폼 경계·검수 대상 표시

### 검수 체크리스트

- [ ] 더블클릭/Enter로 편집 시작, Esc 취소(원본 복원), Enter·포커스 이탈 확정이 상태 전이와 일치하는가
- [ ] 빈 텍스트(공백 포함) 확정 시 삭제 확인 상태로 전이하고, `confirmDelete`/`cancelDelete`/취소가 올바른가
- [ ] 줄바꿈(Shift+Enter)과 `maxLength`/`maxLines` 제한이 상태를 깨뜨리지 않는가
- [ ] 편집 중 재생 단축키 차단 상태(`playbackShortcutsBlocked`, `handleKey.blockPlayback`)가 노출되는가
- [ ] 기존 `text-edit-session.mjs`·`subtitle-linebreak-ui.mjs`를 재사용하고 스타일 프리셋/자막 로직을 중복 구현하지 않았는가
- [ ] export 이름·파일 경로 충돌이 없고 개인 절대 경로가 없는가
- [ ] `node --test` 21/21 통과 증거(`tests/node-test.log`)가 있는가
