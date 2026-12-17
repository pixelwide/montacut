# Ken Burns Pan/Zoom UI — Integration Notes

Pure ESM module (`kenburns-panzoom-ui.mjs`), no DOM/Node APIs. Safe in browser, worker, or Node.

## Connection points (main app)

1. **Timeline/player render loop**: map the clip's local time to progress `0..1`
   (`(now - clipStart) / duration`, clamped) and call `sampleRect(panzoom, progress)`.
   Apply the returned normalized `{ x, y, w, h }` to the source image:
   `sx = x * srcWidth`, `sy = y * srcHeight`, `sw = w * srcWidth`, `sh = h * srcHeight`
   for `drawImage` (or equivalent CSS `object-position`/transform).
2. **Clip creation / AI recipe**: build a keyframe with
   `createPanZoom({ preset, easing, start?, end? })` or `applyPreset(name, overrides)`.
   Presets: `zoom-in`, `zoom-out`, `pan-left-to-right`, `pan-right-to-left`.
   Easings: `linear`, `ease-in-out`.
3. **Project persistence**: store `serializePanZoom(panzoom)` (JSON, `version: 1`)
   on the clip and restore with `deserializePanZoom(json)`.
4. **UI validation**: call `validatePanZoom(spec)` before saving/rendering;
   use `PRESET_NAMES` / `EASING_NAMES` to populate dropdowns.

## API summary

| Export | Purpose |
| --- | --- |
| `normalizeCrop(crop)` | Clamp `cx,cy` to `0..1`, `scale` to `1..4`; missing fields → center/1x |
| `applyPreset(name, overrides?)` | Named recipe + partial start/end/easing overrides |
| `createPanZoom(spec)` | Validated, frozen keyframe `{ preset, easing, start, end }` |
| `validatePanZoom(spec)` | `{ ok, value }` or `{ ok: false, error }` |
| `applyEasing(name, progress)` | Easing lookup + clamp progress to `0..1` |
| `samplePanZoom(pz, progress)` | Interpolated crop `{ cx, cy, scale }` |
| `cropRect(crop)` / `sampleRect(pz, progress)` | Normalized source rect `{ x, y, w, h }` |
| `serializePanZoom(pz)` / `deserializePanZoom(text)` | Versioned JSON round-trip |
| `PRESETS`, `PRESET_NAMES`, `EASINGS`, `EASING_NAMES` | Recipe/easing catalogs |

## Cautions

- **Boundaries are exact**: `progress <= 0` returns `start`, `progress >= 1` returns `end`
  verbatim (no easing math), so first/last frames always match the authored crops.
- **Errors vs clamping**: out-of-range numbers are clamped, but unknown preset/easing
  names, non-finite numbers, and missing `start`/`end` (without a preset) **throw**
  (`RangeError`/`TypeError`). Use `validatePanZoom` where throwing is undesirable.
- **Rect vs center**: `cropRect` shifts the rect to stay inside the source frame, so near
  the edges the effective visual center can differ from `cx/cy`; keep preset/manual centers
  within `[w/2, 1-w/2]` for true centering. Current pan presets (scale 1.5, cx 0.34↔0.66) are safe.
- **Aspect ratio**: rects are normalized per-axis; the consumer must apply source pixel
  dimensions (and any letterboxing/crop of the source) before drawing.
- **Serialization**: `deserializePanZoom` requires `version: 1`; bump `SERIAL_VERSION`
  with a migration if the schema changes. It does not trust stored `preset` alone — saved
  `start`/`end` are re-validated and merged over the preset.
- **UI/DOM**: module is headless by design; wire sliders/keyframes to `cx, cy, scale` and
  re-create the keyframe via `createPanZoom` (or mutate a draft copy before validating).
