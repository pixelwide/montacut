# Integration: media pool unused cleanup UI prep

Pure ESM module, no DOM or platform dependency. Import from `monta-media-pool-unused-cleanup-ui-prep.mjs`.

## Connection points

- **Media pool store** supplies `{ media, timelineClips, subtitleClips, audioClips }`.
  - `media`: `[{ id, ... }]` (ids must be unique non-empty strings)
  - each clip list: `[{ mediaId, ... }]`; references to unknown media ids are rejected
  - omitted clip lists are treated as `[]`
- **Cleanup panel UI** holds the returned state object; call the pure functions and replace state with the result.
- **AI API / recipe runner** sends JSON commands (`{ op, mediaId? }`) to `applyCleanupCommand` or `runCleanupRecipe`; discover the command set via `CLEANUP_COMMANDS`.
- **Persistence / undo snapshots** use `serializeCleanupState` and `deserializeCleanupState`.

## API

| Function | Result |
| --- | --- |
| `countMediaReferences(input)` | `{ [mediaId]: referenceCount }` across timeline, subtitle, and audio clips |
| `createCleanupState(input)` | `{ version, mediaIds, counts, candidates, selected: [] }` |
| `selectAllUnused(state)` | new state with `selected` = all unused candidates |
| `deselectAllUnused(state)` | new state with `selected: []` |
| `setCandidateSelected(state, mediaId, selected)` | new state; throws if not an unused candidate or `selected` is not boolean |
| `applyCleanupCommand(state, command)` | new state for `selectAll`, `deselectAll`, `select`, `deselect`, `toggle` |
| `runCleanupRecipe(input, commands)` | state after applying an ordered command array to a fresh state |
| `serializeCleanupState(state)` / `deserializeCleanupState(json)` | JSON round-trip with full validation |

Constants: `STATE_VERSION` (`1`), `CLEANUP_COMMANDS`.

All functions are immutable: input state objects are never mutated. Invalid input, state, or commands throw `TypeError`.
