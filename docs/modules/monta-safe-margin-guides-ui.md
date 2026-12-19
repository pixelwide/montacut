# Integration (monta-safe-margin-guides-ui)

Pure ESM module, no DOM dependencies. Import from the MontaCut editor UI layer.

## Integration points

- **Editor overlay layer**: call `fitFrameRect(state.aspectRatio, containerSize)` to get the preview frame inside the canvas, then `getGuideGeometry(state, { width: frame.width, height: frame.height })` to get pixel-space `safeArea`, `center`, `thirds` lines.
- **Toggle controls**: render checkboxes for `visibility.safeArea`, `visibility.center`, `visibility.thirds`; on change call `setVisibility(state, key, checked)` or `toggleVisibility(state, key)` and store the returned frozen state.
- **Aspect ratio picker**: source options from `ASPECT_RATIO_PRESETS`; on change call `createGuideState({ aspectRatio, safeMargin: state.safeMargin, visibility: state.visibility })`.
- **Persistence / API recipes**: `serializeGuideState(state)` to JSON, `deserializeGuideState(json)` to restore; both reject malformed/tampered payloads with `TypeError`/`RangeError`.
- **AI / recipe commands**: call `createGuideState`, `setVisibility`, `getGuideGeometry` with plain JSON values; no DOM access required.

## API

- `ASPECT_RATIO_PRESETS` — frozen ratio presets (`16:9`, `9:16`, `1:1`, `4:3`, `3:4`, `4:5`, `5:4`, `21:9`).
- `parseAspectRatio(input)` / `formatAspectRatio(input)` — parse `"16:9"` or `{ width, height }`, format reduced label.
- `createGuideState(options?)` — `{ aspectRatio = '16:9', safeMargin = 0.1, visibility? }`; `safeMargin` in `[0, 0.5)`.
- `setVisibility(state, key, visible)` / `toggleVisibility(state, key)` — `key` in `safeArea | center | thirds`.
- `getGuideGeometry(state, viewport?)` — normalized coordinates when `viewport` omitted; pixel coordinates for `{ width, height }`; includes `safeArea`, `center`, `thirds`, `visibility`, `units`.
- `fitFrameRect(aspectRatio, container)` — centered contain-fit frame `{ x, y, width, height, aspectRatio }`.
- `serializeGuideState(state)` / `deserializeGuideState(json)` — strict roundtrip serialization.

## Notes

- All outputs are deep-frozen; treat state as immutable.
- Unknown keys, missing visibility keys in state/serialized data, non-finite numbers, and out-of-range margins throw.
- `safeMargin` is a fraction of each frame axis; pixel rect dimensions follow the fitted frame's aspect ratio.
