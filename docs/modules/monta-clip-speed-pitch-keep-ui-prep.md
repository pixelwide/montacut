# Integration

Pure module: `monta-clip-speed-pitch-keep-ui-prep.mjs` (no DOM, no platform APIs, no I/O).

## API

- Constants: `MIN_SPEED` (0.1), `MAX_SPEED` (8), `PITCH_KEEP` (`PRESERVE: true`, `FOLLOW: false`), `SPEED_BANDS` (`slow` <1, `normal` =1, `fast` >1).
- `assertSpeed(speed)` / `speedBand(speed)` / `bandRange(bandId)` / `recommendedPitchKeep(speed)` — validation and band helpers.
- `createState(clips)` — clips: `{ id, speed?, pitchKeep?, locked? }`; defaults `speed: 1, pitchKeep: false, locked: false`.
- `setClipSpeed(state, clipId, { speed, pitchKeep? })` — single clip; rejects locked clips; omitting `pitchKeep` keeps the clip's current setting.
- `setPitchKeep(state, clipId, pitchKeep)` — toggles pitch keep without changing speed.
- `applyBatch(state, { speed, pitchKeep?, scope? })` — locked clips are skipped and reported in `skipped`; `scope` is exactly one of `{ clipIds }`, `{ band }`, `{ minSpeed, maxSpeed }`, or omitted (all clips).
- `getUndoDiff(state)` / `canUndo(state)` / `undo(state)` — history entries are `{ changes: [{ id, before, after }], skipped }`; `undo` restores `before` and pops history.
- `serializeSetting({ speed, pitchKeep })` / `parseSetting(input)` — canonical JSON for the speed + pitch-keep setting.
- `serializeState(state)` / `deserializeState(input)` — JSON round-trip including undo history.
- `RECIPES` + `applyRecipe(state, recipe)` / `applyRecipes(state, recipes)` — AI-scriptable ops: `setSpeed(clipId, speed, pitchKeep)`, `setPitchKeep(clipId, pitchKeep)`, `applyBatch(speed, pitchKeep, scope)`, `undo()`.
- Errors: `SpeedError` with `.code` (`INVALID_SPEED`, `SPEED_OUT_OF_RANGE`, `INVALID_PITCH_KEEP`, `LOCKED_CLIP`, `UNKNOWN_CLIP`, `INVALID_SCOPE`, `INVALID_STATE`, `INVALID_SETTING`, `NO_UNDO`, `INVALID_RECIPE`, `UNKNOWN_RECIPE`, ...).

## Connection points

1. Clip inspector: speed input -> `setClipSpeed` on commit, pitch-keep toggle -> `setPitchKeep`; render `speed`, `pitchKeep`, and `recommendedPitchKeep(speed)` as the default toggle state.
2. Multi-select / bulk bar: band or range selector -> `applyBatch` with `scope`; show `getUndoDiff(state).skipped` as locked clips left untouched.
3. Undo: push `getUndoDiff(state)` onto the timeline undo stack (diff is the before/after record) and call `undo(state)` on revert; `canUndo` gates the button.
4. AI / command palette: dispatch `RECIPES.*` through `applyRecipe` / `applyRecipes`.
5. Persistence: `serializeSetting`/`parseSetting` for a single clip's speed + pitch-keep value, `serializeState`/`deserializeState` for state plus undo history.

## Platform note

No Mac-specific paths, encoders, or shortcuts live here. UI event bindings, numeric input formatting, and key mappings stay in the host adapter layer; the module is platform-agnostic.
