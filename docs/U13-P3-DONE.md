# U13-P3 DONE — Frontend 3-OS host detection, keymap fix, IME profiles

- Unit: `U13-P3` (Track P · Wave P1)
- Branch: `par/cb-u13p3`
- Scope files:
  - New: `src/lib/editor/hostPlatform.ts`, `src/lib/editor/hostPlatform.test.ts`, `docs/U13-P3-DONE.md`
  - Modified: `src/lib/editor/{keymap,keymap.test,imeGuard,imeGuard.test}.ts`, `src/components/editor/{EditorShell,KeymapSettingsModal,HumanCheckDrawer,ViewerPanel}.svelte`

## Implemented

1. **`hostPlatform.ts`**
   - `HostOs = 'macos' | 'windows' | 'linux'`
   - `detectHostOs(nav?, fallback?)`: `userAgentData.platform` → `platform` → `userAgent`, injectable for tests/SSR, defaults to macOS when unavailable.
   - `previewBackendLabel(hostOs)`: macOS `"CAMetalLayer"`, non-macOS `"분리 미리보기 표면"`.
2. **3-OS keymap**
   - Fixed non-Mac `Ctrl+1/2/3` mapping: `Ctrl` maps to `mod`; resolved `REV-ORIG/A/B` default bindings become `Ctrl+1/2/3` (`mod: true`) on Windows/Linux while macOS keeps `ctrl: true` unchanged.
   - Added auxiliary non-Mac `Alt+1/2/3` matching for `REV-ORIG/A/B`.
   - Added `getOsReservedSignatures(hostOs)` with macOS/Windows/Linux reserved sets and OS-aware `validateKeymap`.
   - Preserved existing macOS defaults/signatures and `isMac` boolean call compatibility.
   - UI callers now pass detected `hostOs` instead of hardcoded macOS.
3. **3-OS IME profiles**
   - `ImePlatformProfile`: `macos-wkwebview` (30ms ghost guard), `windows-webview2` (`HangulMode`/`Lang1`/`Process`/`keyCode===229` + 30ms post-composition guard), `linux-webkitgtk` (`Shift+Space` toggle-leak guard + 50ms post-composition guard).
   - macOS WKWebView behavior preserved.
4. **UI wording neutralization**
   - Removed hardcoded macOS booleans in `EditorShell`, `KeymapSettingsModal`, `HumanCheckDrawer`.
   - `ViewerPanel` uses `previewBackendLabel`; detached window wording is macOS-preserving and neutral on other hosts.
   - Save shortcut label shows `Cmd+S` on macOS and `Ctrl+S` elsewhere.

## Verification (local light unit checks)

- `npx vitest run src/lib/editor/hostPlatform.test.ts src/lib/editor/keymap.test.ts src/lib/editor/imeGuard.test.ts` → exit 0 (3 files, 19 tests passed)
- `npm run check` → exit 0 (0 errors, 4 pre-existing TimelineDom.svelte warnings)

## Honesty / UNVERIFIED

- Tests are synthetic DOM/platform simulations.
- Real Windows WebView2 and Linux WebKitGTK Korean IME behavior remains **UNVERIFIED** until `U13-H1` physical-device checks.
- macOS behavior is preserved by default paths and existing tests; no heavy native build was run per unit instructions.
