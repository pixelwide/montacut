# INTEGRATION — audio-compressor-ratio-ui

DOM-free pure module. No dependencies, no side effects, safe to import from UI or Node/AI tooling.

## Files

- `audio-compressor-ratio-ui.mjs` — params, presets, gain-reduction math, envelope simulation, serialization.
- `audio-compressor-ratio-ui.test.mjs` — `node --test` suite.

## API (all pure)

| Export | Purpose |
| --- | --- |
| `PARAM_RANGES`, `PARAM_KEYS`, `PRESETS`, `getPresetNames()` | Parameter metadata (`threshold -60..0`, `ratio 1..20`, `knee 0..24`, `attack 0..1000 ms`, `release 0..2000 ms`, `makeup 0..24`). |
| `clampParam(key, value)` | Clamp one field; unknown key throws, NaN falls back to default. |
| `normalizeParams(partial)` | Fill defaults + clamp all fields. |
| `validateParams(params)` | Strict check → `{ ok, errors[] }` (no clamping). |
| `applyPreset(name, overrides?)` | `speech` / `music` / `limiter`; unknown name throws `RangeError`. |
| `computeGainReduction(inputDb, params)` | Positive dB reduction, soft knee (`knee=0` → hard knee). |
| `computeOutputLevel(inputDb, params)` | `input + makeup - reduction`. |
| `simulateEnvelope(levelsDb, params, { sampleRate \| blockMs })` | Attack/release smoothing → `{ gainReductionDb, outputDb, maxGainReductionDb, rateHz }`. |
| `serializeParams` / `deserializeParams` | Versioned JSON (`{ version: 1, params }`); deserialize throws on bad JSON/version/range. |

## Hook points in the host app

- **UI sliders**: drive `min/max/step` from `PARAM_RANGES`; on change call `normalizeParams` and store the result as single source of truth.
- **Preset buttons**: `applyPreset(name)`; map `getPresetNames()` to menu items.
- **Meter / preview**: pass current input dBFS to `computeGainReduction` for instant readout, or `simulateEnvelope` with `blockMs` matching the audio worklet/render quantum for a smoothed GR curve.
- **Persistence / AI recipes**: save via `serializeParams`, load via `deserializeParams`; AI/API callers can send a preset name + partial overrides straight to `applyPreset`.

## Notes

- Gain reduction is positive dB; output is `input + makeup - reduction`.
- Soft knee (`knee > 0`) produces a small non-zero reduction between `threshold - knee/2` and `threshold + knee/2`; exact zero only at/below `threshold - knee/2`. Use `knee: 0` for strict "below threshold = no reduction".
- Attack/release of `0 ms` is instant (no smoothing). Invalid numeric input (NaN) yields `0` rather than NaN propagation.
- `ratio: 1` is a true bypass (zero reduction).
- Do not import DOM or app state here; keep the module the contract boundary.
