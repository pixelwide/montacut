# Integration — text-bg-rounded-padding-ui

Pure ESM, no DOM/Node dependencies. Import from `./text-bg-rounded-padding-ui.mjs`.

## API

- `resolveTextBgRecipe(name, overrides)` — presets `caption` | `pill` | `box`.
- `normalizePadding(padding, fontSize)` — ratio padding (`number` or `{top,right,bottom,left,vertical,horizontal}`) → px per side + `ratios`.
- `normalizeRadiusConfig(radius)` / `normalizeRadius(radius, {width, height})` — px number, `{unit:'px'|'ratio', value}`, or `'20%'`/`'12px'`; clamps to half the box min side.
- `measureTextBox(text, options)` — intrinsic box (`width/height`, `lineCount`, `contentWidth/Height`, `padding`, `radius`). Empty text keeps one line.
- `fitBoxToSafeArea(box, {safeArea, position, inset})` — uniform downscale to fit, clamp/center placement, scaled `fontSize`/`padding`/`radius`, `adjusted` flags.
- `computeTextBackground(text, options)` — returns `{config, box, placement}` (JSON-serializable).
- `normalizeTextBgConfig` / `serializeTextBgConfig` / `deserializeTextBgConfig` — canonical config round-trip; malformed JSON → `null`.

## Body wiring points

- Replace fixed text background box math in the renderer/compositor with `computeTextBackground`.
- Apply `placement.{x,y,width,height}` to the background box and `placement.{fontSize,padding,radius.px}` to text/style so radius/padding scale together.
- Feed editor controls (padding ratio, radius px/ratio, lineHeight, maxWidth) into `config`; store `serializeTextBgConfig(config)` as the persisted/undo state.
- AI/recipe path: `resolveTextBgRecipe` → `computeTextBackground`; validate round-trip with `deserializeTextBgConfig`.
- For canvas export, call `measureTextBox` + `fitBoxToSafeArea` directly to avoid DOM layout reads.

## Caveats

- Text width is an em heuristic (`charWidthRatio` default 0.55, `wideCharRatio` default 1), not glyph metrics; calibrate per font if exact wrapping matters.
- Radius ratio is relative to `min(width, height)`; ratio values > 0.5 clamp to a pill.
- Padding numbers are ratios of `fontSize`; radius numbers are px. Do not swap units.
- `placement` scaling is uniform (text and box together); if text must stay fixed size, re-run `measureTextBox` with the fitted `fontSize` and refit.
