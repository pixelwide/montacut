# Montacut KEYMAP-UX Specification (DEV-U07a)

> Status: Implemented in `src/lib/editor/keymapPresets.ts`, `src/lib/editor/keymap.ts`, `src/lib/editor/imeGuard.ts`, `src/components/editor/KeymapSettingsModal.svelte`

## 1. Design Principles (P2)
1. **Physical Key Code Matching**: All shortcut matching inspects `KeyboardEvent.code` rather than layout/IME `event.key` so macOS Korean 2-set input never breaks single-key transport/edit shortcuts when focus is outside text inputs.
2. **Zero-Conflict Guarantee**: Every preset and every saved `montacut.keymap.v1` customization must have zero duplicate active bindings and zero overlap with macOS OS-reserved chords (`OS_RESERVED_SIGNATURES`: `Cmd+H`, `Cmd+Q`, `Cmd+W`, `Cmd+M`, `Cmd+Space`, `Ctrl+Space`).
3. **DR-01 Non-Ripple Default Delete**: `ACT-17` (`Backspace`) always dispatches non-ripple delete (`DeleteSelected { ripple: false }`) keeping timeline gaps intact. Explicit ripple delete requires `ACT-18` (`Shift+Backspace` or dedicated forward `Delete` key, `DeleteSelected { ripple: true }`).
4. **3-Layer WKWebView Korean IME Defense**: Implemented in `src/lib/editor/imeGuard.ts` (`evaluateImeKeyGuard`).

## 2. Action Catalog & 4 Presets (31 Core + 4 Aux + 3 Fixed A/B)

| Action ID | Group | Description | Core Command / Intent | Final Cut Pro (`fcp`) | Premiere Pro (`premiere`) | DaVinci Resolve (`resolve`) | CapCut (`capcut`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ACT-01` | P | 재생 / 일시정지 | `Transport(LForward/KStop)` | `Space` | `Space` | `Space` | `Space` |
| `ACT-02` | P | 역방향 재생 | `Transport(JReverse)` | `J` | `J` | `J` | `J` |
| `ACT-03` | P | 정지 | `Transport(KStop)` | `K` | `K` | `K` | `K` |
| `ACT-04` | P | 정방향 재생 | `Transport(LForward)` | `L` | `L` | `L` | `L` |
| `ACT-05` | P | 이전 1프레임 | `Transport(StepFrames(-1))` | `ArrowLeft` | `ArrowLeft` | `ArrowLeft` | `ArrowLeft` |
| `ACT-06` | P | 다음 1프레임 | `Transport(StepFrames(+1))` | `ArrowRight` | `ArrowRight` | `ArrowRight` | `ArrowRight` |
| `ACT-07` | P | 이전 편집점 점프 | `Transport(PrevCut)` | `ArrowUp` | `ArrowUp` | `ArrowUp` | `ArrowUp` |
| `ACT-08` | P | 다음 편집점 점프 | `Transport(NextCut)` | `ArrowDown` | `ArrowDown` | `ArrowDown` | `ArrowDown` |
| `ACT-09` | P | 시작점(In) 지정 | `SetInPoint(playhead)` | `I` | `I` | `I` | `I` |
| `ACT-10` | P | 끝점(Out) 지정 | `SetOutPoint(playhead)` | `O` | `O` | `O` | `O` |
| `ACT-11` | E | 플레이헤드 분할 | `SplitAtPlayhead` | `Cmd+B` | `Cmd+K` | `Cmd+B` | `Cmd+B` |
| `ACT-12` | E | 선택 도구 | `ToolMode::Select` | `A` | `A` | `A` | `A` |
| `ACT-13` | E | 면도날 도구 | `ToolMode::Razor` | `B` | `C` | `B` | `B` |
| `ACT-14` | E | 삽입 편집 (Insert) | `InsertRange` | `W` | `,` (`Comma`) | `F9` | `W` |
| `ACT-15` | E | 덮어쓰기 편집 (Overwrite) | `OverwriteRange` | `D` | `.` (`Period`) | `F10` | `D` |
| `ACT-16` | E | 동일길이 교체 (Replace) | `ReplaceSelectedSameLength` | `Shift+R` | `Shift+R` | `F11` | `Shift+R` |
| `ACT-17` | E | 삭제 (비리플·갭 유지) | `DeleteSelected { ripple: false }` | `Backspace` | `Backspace` | `Backspace` | `Backspace` |
| `ACT-18` | E | 리플 삭제 (명시 선택) | `DeleteSelected { ripple: true }` | `Shift+Backspace` | `Shift+Backspace` | `Shift+Backspace` | `Shift+Backspace` |
| `ACT-19` | E | 에지 -1f 트림 | `NudgeTrimEdge(-1, ripple:false)` | `[` (`BracketLeft`) | `[` | `[` | `[` |
| `ACT-20` | E | 에지 +1f 트림 | `NudgeTrimEdge(+1, ripple:false)` | `]` (`BracketRight`) | `]` | `]` | `]` |
| `ACT-21` | E | 인접 경계 롤 -1f | `NudgeRoll(-1)` | `Shift+[` | `Shift+[` | `Shift+[` | `Shift+[` |
| `ACT-22` | E | 인접 경계 롤 +1f | `NudgeRoll(+1)` | `Shift+]` | `Shift+]` | `Shift+]` | `Shift+]` |
| `ACT-23` | E | 스냅 토글 | `ToggleSnap(!snap)` | `N` | `S` | `N` | `N` |
| `ACT-24` | V | 타임라인 줌 인 | `ZoomIn` | `Cmd+=` | `Cmd+=` | `Cmd+=` | `Cmd+=` |
| `ACT-25` | V | 타임라인 줌 아웃 | `ZoomOut` | `Cmd+-` | `Cmd+-` | `Cmd+-` | `Cmd+-` |
| `ACT-26` | V | 실행 취소 (Undo) | `Session::undo` | `Cmd+Z` | `Cmd+Z` | `Cmd+Z` | `Cmd+Z` |
| `ACT-27` | V | 다시 실행 (Redo) | `Session::redo` | `Cmd+Shift+Z` | `Cmd+Shift+Z` | `Cmd+Shift+Z` | `Cmd+Shift+Z` |
| `ACT-28` | V | 프로젝트 저장 | `ProjectStore::save_generation` | `Cmd+S` | `Cmd+S` | `Cmd+S` | `Cmd+S` |
| `ACT-29` | M | 선택 클립 HARD_LOCK 잠금/해제 | `LockHard / UnlockHard` | `Cmd+L` | `Cmd+L` | `Cmd+L` | `Cmd+L` |
| `ACT-30` | M | 다음 마커 이동 | `JumpNextMarker` | `M` | `M` | `M` | `M` |
| `ACT-31` | E | 선택 클립 비활성화/활성화 | `SetClipEnabled` | `V` | `V` | `V` | `V` |
| `AUX-ESC` | AUX | 드래그 취소 / 모달 닫기 | `CancelDraft / CloseModal` | `Escape` | `Escape` | `Escape` | `Escape` |
| `AUX-STEP5L` | AUX | 이전 5프레임 | `Transport(StepFrames(-5))` | `Shift+ArrowLeft` | `Shift+ArrowLeft` | `Shift+ArrowLeft` | `Shift+ArrowLeft` |
| `AUX-STEP5R` | AUX | 다음 5프레임 | `Transport(StepFrames(+5))` | `Shift+ArrowRight` | `Shift+ArrowRight` | `Shift+ArrowRight` | `Shift+ArrowRight` |
| `AUX-PREVMARKER` | AUX | 이전 마커 이동 | `JumpPrevMarker` | `Shift+M` | `Shift+M` | `Shift+M` | `Shift+M` |
| `REV-ORIG` | REV | 고정 A/B: 원안 (읽기 전용) | `SelectPreviewBranch(null)` | `Ctrl+1` | `Ctrl+1` | `Ctrl+1` | `Ctrl+1` |
| `REV-A` | REV | 고정 A/B: 후보 A (읽기 전용) | `SelectPreviewBranch(A)` | `Ctrl+2` | `Ctrl+2` | `Ctrl+2` | `Ctrl+2` |
| `REV-B` | REV | 고정 A/B: 후보 B (읽기 전용) | `SelectPreviewBranch(B)` | `Ctrl+3` | `Ctrl+3` | `Ctrl+3` | `Ctrl+3` |

## 3. Custom JSON Schema (`montacut.keymap.v1`)

```json
{
  "schema": "montacut.keymap.v1",
  "base_preset": "fcp",
  "overrides": {
    "ACT-11": { "code": "KeyC", "mod": false, "shift": false, "alt": false, "ctrl": false },
    "ACT-16": null
  }
}
```

- Stored via host endpoint (`/api/keymap`) alongside the desktop project/runtime workspace.
- Parsed and validated strictly before applying (`parseCustomKeymapDoc`, zero-conflict check). Setting an action override to `null` explicitly unassigns it without reintroducing preset conflicts.

## 4. 3-Layer WKWebView Korean IME Guard (`imeGuard.ts`)

1. **Layer 2 (`layer2_composing`, checked first)**: If `state.isComposing`, `ev.isComposing === true`, `ev.keyCode === 229`, or `ev.key === 'Process'`, return `{ action: 'delegate_ime', reason: 'layer2_composing' }` so OS IME handles composition keys (`Escape`/`Enter`/`Space`) without triggering editor shortcuts.
2. **Layer 1 (`isTextInputTarget`)**: When focus is inside `INPUT`, `TEXTAREA`, `SELECT`, or `contenteditable="true"`:
   - `Escape` returns `{ action: 'blur_input', reason: 'layer1_escape_from_input' }`.
   - `Cmd/Ctrl + Enter` returns `{ action: 'commit_input', reason: 'layer1_mod_enter_from_input' }`.
   - Any other key returns `{ action: 'ignore_shortcut', reason: 'layer1_text_input_focused' }`.
3. **Layer 3 (`COMPOSITION_END_GHOST_MS = 30`)**: For `Enter`, `NumpadEnter`, `Space`, and `Escape` arriving within 30ms after `compositionend`, return `{ action: 'delegate_ime', reason: 'layer3_post_composition_ghost' }` to block macOS WKWebView synthetic post-composition ghost events.
