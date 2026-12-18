# Clip Zoom/Pan Keyframe UI — Integration Notes

Pure ESM module (`monta-clip-zoom-pan-keyframe-ui-prep.mjs`), no DOM/Node APIs.
Crop = `{ cx, cy, scale }` (`cx/cy` normalized center 0..1, `scale` 1..4).

## Connection points (main app)

1. **Render loop**: map clip local time to progress `0..1`
   (`(now - clipStart) / duration`, clamped), call `sampleRect(spec, progress)` and apply
   the normalized `{ x, y, w, h }` to the source frame
   (`sx = x * srcWidth`, `sy = y * srcHeight`, `sw = w * srcWidth`, `sh = h * srcHeight`).
2. **Keyframe UI**: edit start/end `{ cx, cy, scale }` + easing, then rebuild via
   `createClipZoomPan(spec)` (or `validateClipZoomPan` for inline errors).
3. **Presets / AI recipe**: `createClipZoomPan({ preset, easing, start?, end? })`,
   `applyPreset(name, overrides)`, or `applyCommand({ command: 'clip-zoom-pan', ... })`.
   Presets: `zoom-in`, `zoom-out`, `pan-left-to-right`, `pan-right-to-left`.
   Easings: `linear`, `ease-in-out`.
4. **Persistence**: store `serializeClipZoomPan(spec)` (JSON, `version: 1`) on the clip;
   restore with `deserializeClipZoomPan(json)`.

## API summary

| Export | Purpose |
| --- | --- |
| `normalizeCrop(crop)` / `clampCenter(cx, cy, scale)` | Validate + clamp center so crop stays in frame |
| `createClipZoomPan(spec)` | Immutable `{ preset, easing, start, end }` |
| `applyPreset(name, overrides?)` | Named preset + partial overrides |
| `applyCommand(command)` | AI/recipe command entry (`command: 'clip-zoom-pan'`) |
| `validateClipZoomPan(spec)` | `{ ok, value }` or `{ ok: false, error }` |
| `applyEasing(name, progress)` | Easing lookup, progress clamped 0..1 |
| `sampleKeyframe(spec, progress)` / `sampleRect(spec, progress)` | Interpolated crop / normalized rect |
| `cropRect(crop)` | Normalized source rect `{ x, y, w, h }` |
| `serializeClipZoomPan` / `deserializeClipZoomPan` | Versioned JSON round-trip |
| `PRESETS`, `PRESET_NAMES`, `EASINGS`, `EASING_NAMES` | Catalogs for dropdowns |

## Cautions

- **Strict scale**: `scale < 1`, `scale > 4`, `NaN`, non-finite, or non-number values
  **throw** (`RangeError`/`TypeError`); use `validateClipZoomPan` for non-throwing checks.
- **Center clamp**: `cx/cy` are clamped to `[1/(2*scale), 1 - 1/(2*scale)]` on input and
  after interpolation, so the crop never leaves the frame.
- **Boundaries are exact**: `progress <= 0` returns `start`, `progress >= 1` returns `end`.
- **Serialization**: `deserializeClipZoomPan` requires `version: 1`; bump `SERIAL_VERSION`
  with a migration if the schema changes.
