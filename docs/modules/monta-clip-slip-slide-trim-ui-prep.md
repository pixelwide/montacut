# Integration (monta-clip-slip-slide-trim-ui-prep)

Pure ESM module, no DOM/Node/Electron dependencies. Time values are seconds; all math snaps to frames (`fps`, default 30).

## Clip shape

```js
{ id, start, duration, sourceIn, sourceOut, sourceDuration }
```

Invariant: `sourceOut - sourceIn === duration`, `0 <= sourceIn < sourceOut <= sourceDuration`, timeline clips adjacent (`start + duration === next.start`).

## API

- `slipClip(clip, delta, { fps, minFrames })` — keeps `start`/`duration`, shifts `sourceIn`/`sourceOut` together, clamps to `[0, sourceDuration]`.
- `slideClip(clips, index, edge, delta, { fps, minFrames })` — `edge: 'start' | 'end'`; `delta` is signed timeline movement of that edge (positive = right). Transfers frames between the clip and its neighbor, clamps for `minFrames` and source bounds. Returns new array; input untouched.
- `serializeRecipe(recipe)` / `deserializeRecipe(json)` — recipe `{ version: 1, ops: [{ type: 'slip'|'slide', clipId, deltaFrames, edge? }] }`.
- `applyRecipe(clips, recipe, { fps, minFrames })` — resolves `clipId`, applies ops in order.

All functions return `{ ok: true, ... }` or `{ ok: false, reason }` (no throws). Slip/slide results also include `deltaFrames` and `clamped`.

## UI wiring

- Slip drag: on pointer delta, call `slipClip(selectedClip, pointerDeltaSeconds, opts)`; if `ok`, preview `result.clip`.
- Slide drag: call `slideClip(clips, selectedIndex, edge, pointerDeltaSeconds, opts)`; preview `result.clips`.
- On drop, store the returned clip(s) and persist the matching recipe op(s) via `serializeRecipe`; replay AI/undo/redo through `deserializeRecipe` + `applyRecipe`.
- Surface `reason` directly in the reject toast; `clamped` can drive a boundary-hint UI state.
