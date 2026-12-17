# INTEGRATION

`blur-strength-ui.mjs` is a pure ES module (no DOM, no I/O). Import it from UI, AI tool/recipe handlers, or workers.

## Connection points (main app)
- **UI control -> state**: `normalizeSettings({ radius, kind, angle })` or `applyPreset(name, overrides)`. Use `validateSettings(raw)` to surface field errors before saving.
- **Preset menu**: iterate `PRESETS` (`weak` 약, `standard` 표준, `strong` 강, `background` 배경 흐림). `resolvePreset(name)` accepts keys and Korean aliases.
- **AI / recipe params**: accept `{ preset?, radius?, kind?, angle? }`; pass straight to `normalizeSettings`. Store with `serializeSettings` and restore with `deserializeSettings` (malformed payloads fall back to `DEFAULT_SETTINGS`).
- **Render / preview**: `createKernel(settings)` returns a normalized 1D kernel (sum = 1, radius 0 -> `[1]`). `blurRow(pixels, settings, { min, max })` applies it horizontally with edge-replication and clamp (default 0..255). For 2D directional blur, use `angle` to orient the same 1D kernel across rows/columns.
- **Canvas wiring**: read row pixels (e.g. `ImageData` slice) -> `blurRow` -> write back. No DOM types are referenced, so it also runs in Node tests and workers.

## Cautions
- `kind` is `'gaussian' | 'box' | 'directional'`; unknown names normalize to `'gaussian'`, unknown presets fall back to `DEFAULT_SETTINGS` (with overrides still applied).
- `angle` is degrees, wrapped into `[0, 360)`; `radius` is clamped to `0..100` and rounded to an integer kernel radius internally.
- `validateSettings` checks raw input ranges (angle allows 0..360), so validate before normalizing if you need to reject out-of-range user input.
- `blurRow` returns a new array; it does not mutate the input. Pixel values are clamped even when radius is 0.
- Kernel length is `2 * round(radius) + 1`; very large radii at 100px mean 201 taps per pixel — batch or downscale for large images if needed.
