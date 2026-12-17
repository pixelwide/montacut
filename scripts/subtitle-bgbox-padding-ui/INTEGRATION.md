# Integration (subtitle-bgbox-padding-ui)

Pure module, no DOM/Node APIs. Import from the app renderer or main-process recipe engine alike.

## Connection points

- **Subtitle style state**: store the normalized state object (`backgroundColor`, `opacity`, `cornerRadiusPx`, `paddingVerticalRatio`, `paddingHorizontalRatio`) alongside existing subtitle style/preset fields. Keep it separate from text-shadow/outline fields so presets do not clobber each other.
- **Rendering**: map state to CSS on the subtitle background element:
  - `background-color` = `backgroundColor`, element opacity or color alpha = `opacity`
  - `border-radius` = `${cornerRadiusPx}px`
  - `padding` = `paddingToPx(state, fontSizePx)` -> `${top}px ${right}px ${bottom}px ${left}px`
- **UI controls**: opacity slider `0..1`, corner radius `0..100`, padding ratio sliders `0..2` (`RANGES`). Use `validateState` for inline validation messages and `applyPreset` for the three preset buttons (`none`, `translucentBlack`, `whiteBox`).
- **AI / recipe API**: accept JSON produced by `serializeState`, restore with `deserializeState` (bad values fall back to defaults). Expose `estimateBox` + `checkOverflow` to decide box placement/line wrapping and detect edge overflow before render.
- **Persistence**: save `serializeState(state)`; `deserializeState` is backward-safe for missing/invalid fields.

## Notes

- `estimateBox` width is a deterministic estimate (CJK ~1em, other glyphs ~0.55em), not a font-metric measurement; treat as layout hint, not pixel-exact.
- `checkOverflow` expects box `{x, y, width, height}` in top-left coordinates and viewport `{width, height}`; margin is applied on all sides.
- `applyPreset` throws `RangeError` on unknown preset names; `paddingToPx`/`estimateBox`/`estimateTextWidth` throw on non-positive font sizes.
- Numbers out of range clamp and are reported via `validateState().errors`; `normalizeState` returns only the clamped state.
