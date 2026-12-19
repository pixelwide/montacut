# INTEGRATION

Pure module: `audio-fade-curve-handle-ui.mjs` (no DOM, no dependencies). Same API is usable from timeline UI and AI recipes.

## Hook points in the host app

- **Timeline clip model**: store `{ fadeIn, fadeOut, curveIn, curveOut }` per audio clip (seconds). Persist via `serializeFade` / `deserializeFade`; on load, validate against the clip duration.
- **Handle drag**: pointer x inside clip -> `positionToLength(px, clipPixelWidth, clipDuration)` -> `snapLength(len, { clipDuration, bpm, tolerance })` -> `applyFadeLength(state, 'in'|'out', len, { clipDuration, maxSumRatio })`. Render handle at `lengthToPosition`.
- **Curve picker**: `setFadeCurve(state, 'in'|'out', curve)` with `CURVES`.
- **Undo stack**: push the returned `inverse` object; pop and call `undoFade(state, inverse)`.
- **Gain rendering**: `gainAt(curve, t)` for envelope points or `sampleCurve(curve, n)` for a polyline; fade-out gain is `1 - gainAt(curve, t)`.
- **Validation before commit**: `validateFade(state, { clipDuration, maxSumRatio })`; block save if `!ok`.

## Notes

- `maxSumRatio` defaults to `1` (fadeIn + fadeOut <= clipDuration). Pass a smaller ratio if the product caps overlap differently.
- `gainAt` / `sampleCurve` throw `RangeError` on unknown curve names; `validateFade` and `deserializeFade` return `{ ok, errors }` instead.
- `snapPoints` always includes 0, clip end, 0.5s grid and the beat grid (when `bpm` is valid); `snapLength` only snaps within `tolerance` (default 0.08s).
- Zero-length clips return 0 for all length/position conversions and only accept zero fades.
- Scope excludes mixer, ducking, loudness normalization; this module only computes fade handle state and gains.
