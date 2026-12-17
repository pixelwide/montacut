# Integration (workspace panel layout)

Pure module: `workspace-panel-layout-ui.mjs` (no DOM / storage / framework). `workspace-panel-layout-ui.test.mjs` runs with `node --test`.

## State shape

```js
{ version: 1, panels: { media, preview, timeline, inspector } }
// each panel: { visible: boolean, ratio: number }
```

- Panels: `media`, `preview`, `timeline`, `inspector` (`PANELS`).
- Visible ratios are clamped to `0.1..0.9` and renormalized to sum `1`; a single visible panel becomes `1`.
- Hidden panels keep a clamped ratio for restore (not part of the visible sum).
- All functions are pure: they return a new normalized layout and never mutate input.

## API

| Function | Purpose |
| --- | --- |
| `createLayout(preset='edit')` | Build a normalized preset layout (`edit`/`color`/`audio`/`minimal`). Unknown preset falls back to `edit`. |
| `normalizeLayout(layout)` | Repair partial/invalid input: unknown panels dropped, invalid ratios use preset defaults. |
| `setPanelVisible(layout, panel, visible)` | Show/hide a panel and renormalize. Unknown panel ignored. |
| `togglePanel(layout, panel)` | Flip visibility. |
| `setPanelRatio(layout, panel, ratio)` | Clamp ratio and scale other visible panels proportionally. |
| `applyPreset(layout, preset)` | Replace layout with a preset. |
| `detectPreset(layout)` | Return matching preset name (visibility + visible ratios) or `null`. |
| `serializeLayout(layout)` / `deserializeLayout(text)` | JSON roundtrip; malformed input falls back to `edit`. |
| `applyRecipe(layout, recipe)` | Apply a preset string, step array, or object recipe (see below). |
| `isPanelName(panel)` | Guard for external panel ids. |

## AI recipe examples

```js
applyRecipe(layout, 'color');
applyRecipe(layout, [
  { type: 'hide', panel: 'media' },
  { type: 'ratio', panel: 'preview', ratio: 0.6 },
]);
applyRecipe(layout, { preset: 'edit', panels: { inspector: true, preview: { ratio: 0.4 } } });
```

Step types: `preset`, `reset`, `show`, `hide`, `toggle`, `ratio` (`setRatio`). Unknown types/panels are ignored.
Object form keys: `preset`, `reset`, `panels` (boolean or `{ visible, ratio }`).

## Host wiring points

1. **Load**: `deserializeLayout(savedJson)` from the workspace settings store; fall back to `createLayout()` when absent.
2. **Render**: map `layout.panels[panel].visible` to panel mount and `ratio` to flex/grid size for visible panels.
3. **User resize/toggle**: call `setPanelRatio` / `setPanelVisible` / `togglePanel`, then `serializeLayout` to persist.
4. **Preset buttons**: call `applyPreset`, highlight via `detectPreset(layout)`.
5. **AI command bridge**: pass recipes straight to `applyRecipe` and persist the returned layout.

## Caveats

- Persist after every mutation; there is no implicit storage.
- `detectPreset` ignores hidden-panel ratios, so hidden preferences do not break preset matching.
- Floating-point values are preserved as-is (no rounding); compare with `detectPreset` or a small epsilon, not raw equality.
- When all panels are hidden the visible sum is `0` by definition; show at least one panel in the UI.
