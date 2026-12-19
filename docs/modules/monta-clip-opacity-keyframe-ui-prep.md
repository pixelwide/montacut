# Integration

Pure ESM module (no DOM, no platform APIs). `monta-clip-opacity-keyframe-ui-prep.mjs`

## Connection points
- Timeline clip opacity lane: convert pointer x → time via `time = clamp((x - laneLeft) / pxPerSec, 0, track.duration)`.
- Drag: on pointermove call `moveKeyframe(track, index, { time, opacity: opacityFromY(y) })`; on pointerup commit the returned track.
- Add: double-click / click lane calls `addKeyframe(track, { time, opacity })` (same-time points merge automatically).
- Delete: Delete/Backspace or context menu calls `removeKeyframe(track, selectedIndex)` (throws if last point).
- Segment mode toggle: `setInterpolation(track, 'linear' | 'hold')`.
- Fade buttons: `applyPreset(track, 'fade-in' | 'fade-out', fadeDuration)` (or `presetKeyframes` to preview keyframes).
- Playback/render opacity: sample per frame with `evaluateAt(track, currentTime)` (0..1 clamped; edges hold).
- Persistence / undo / AI commands: `serializeTrack` / `deserializeTrack` (JSON `version: 1`), and `applyRecipe(track, steps)`.

## API summary
- Constants: `OPACITY_MIN = 0`, `OPACITY_MAX = 1`, `INTERPOLATIONS = ['linear', 'hold']`, `PRESETS = ['fade-in', 'fade-out']`, `SERIAL_VERSION = 1`
- `createTrack({ duration, interpolation?, keyframes? })` → track (defaults to one point `{ time: 0, opacity: 1 }`)
- `addKeyframe(track, { time, opacity })` → track (rejects time outside `[0, duration]`, clamps opacity, merges same time)
- `moveKeyframe(track, index, { time?, opacity? })` → track (clamps time between neighbors and opacity to range)
- `removeKeyframe(track, index)` → track (keeps ≥ 1 point)
- `setInterpolation(track, mode)` → track
- `presetKeyframes(name, duration, fadeDuration)` → keyframe array (`fade-in`: 0→1, `fade-out`: 1→0)
- `applyPreset(track, name, fadeDuration)` → track with preset keyframes
- `evaluateAt(track, time)` → opacity 0..1 (linear/hold; times outside range hold edge values)
- `serializeTrack(track)` / `deserializeTrack(json | object)` → round-trip (requires `version: 1`)
- `applyRecipe(track, steps)` → track; steps: `{ op: 'add', time, opacity }`, `{ op: 'move', index, time?, opacity? }`, `{ op: 'remove', index }`, `{ op: 'interpolation', value }`, `{ op: 'preset', name, fadeDuration }`

## Notes
- All functions are immutable: they return a new track; inputs are not mutated.
- Errors: `RangeError` for out-of-range/invalid values, `TypeError` for wrong types/shapes.
- No platform-specific code (macOS/Windows/Linux identical); no display, path, encoder, or shortcut logic is embedded.
