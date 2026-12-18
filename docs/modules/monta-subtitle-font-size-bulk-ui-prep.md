# Integration Notes

Pure ESM module (`monta-subtitle-font-size-bulk-ui-prep.mjs`), no DOM/runtime dependencies. Safe to import in renderer/UI, IPC handlers, AI API tool handlers, or recipe runners.

## API

- `COMMAND_TYPE = 'subtitle.fontSize.bulk'` — serializable command discriminator.
- `DEFAULT_OPTIONS`: `{ minFontSize: 12, maxFontSize: 120, lineHeightRatio: 1.25, safeAreaRatio: 0.8, preserveOffsets: true }`.
- `createScaleCommand({ cues, factor, ...options })` / `createAbsoluteCommand({ cues, fontSize, ...options })` → validated command.
  - `cues`: non-empty array of `{ id, fontSize, offset?, lineCount?, text? }` (unique ids).
  - `options`: `minFontSize`, `maxFontSize`, `lineHeightRatio`, `safeAreaRatio`, `preserveOffsets`, `screenHeight`.
- `validateCommand(command)` → normalized copy (throws `TypeError`/`RangeError`).
- `applyCommand(command)` → `{ type, mode, screenHeight, safeAreaRatio, changes, warnings, overSafeAreaIds }`.
  - `changes[]`: `{ id, before, after, clamped, lineCount, screenRatio, exceedsSafeArea }`.
  - `screenRatio` is rendered block height / screen height; `null` when `screenHeight` is omitted.
  - `warnings[]` / `overSafeAreaIds`: cues exceeding `safeAreaRatio` (including after wrap-driven line growth from `text`).
- `fontSizeToScreenRatio(fontSize, screenHeight, { lineHeightRatio, lineCount })` → block height ratio.
- `serializeCommand(command)` / `deserializeCommand(json)` → JSON roundtrip; malformed JSON throws `SyntaxError`, bad fields throw `TypeError`/`RangeError`.

## Connection points

1. Bulk font-size toolbar/panel: build a command with `createScaleCommand` or `createAbsoluteCommand` from selected cues, call `applyCommand`, apply `changes[].after` to each cue.
2. Warning UI: highlight cues in `overSafeAreaIds` and show `warnings[].screenRatio` vs `safeAreaRatio`.
3. Offset toggle: pass `preserveOffsets: false` to normalize all selected cues to the same base size.
4. AI API / recipe: accept the command JSON directly; validate with `deserializeCommand`/`validateCommand` and run `applyCommand`. Same schema for UI and recipes.
5. Persistence/history: store `serializeCommand(cmd)` for undo/redo or macro replay.
