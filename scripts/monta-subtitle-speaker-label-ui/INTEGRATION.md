# Integration (monta-subtitle-speaker-label-ui)

Pure ES module, no DOM/Node APIs. Import from the renderer or the recipe/AI engine alike.

## Connection points

- **Speaker registry state**: keep the frozen state (`{ version, labelsVisible, palette, speakers }`) alongside subtitle cue state; cue `speaker` maps to a speaker `id`.
- **Registration UI**: call `registerSpeaker(state, { id, name, color?, labelVisible? })`. Omit `color` to auto-assign the next free palette color; a conflicting explicit color also falls back to the next free color.
- **Name-label rendering**: call `getSpeakerLabel(state, speakerId)`; it returns `{ id, text, color }` or `null` when labels are hidden globally (`setLabelsVisible`) or for that speaker (`setSpeakerLabelVisible`). Unknown ids throw `RangeError`.
- **Color picker**: use `suggestColor(state, excludeId)` for swatches and `setSpeakerColor(state, id, color)`. Requesting a color already owned by another speaker swaps the two colors so all speakers stay distinct.
- **Bulk rename UI**: `bulkRenameSpeakers(state, renames)` accepts `{ id: name }` or `[{ id, name }]`. All-or-nothing: unknown ids, duplicate targets, duplicate/invalid names throw and leave state untouched. Swaps (`A↔B`) are allowed.
- **AI / recipe API**: pass `serializeState(state)` and restore with `deserializeState(json)`; both reject malformed input (`version !== 1`, invalid ids/names/colors/duplicates).

## Notes

- All operations are immutable and return frozen states; `renameSpeaker`/`setSpeakerColor`/`setLabelsVisible` may return the same reference on no-op.
- IDs must match `/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/`; names are trimmed, 1..60 chars, unique case-insensitively; colors are `#rrggbb` lowercased and unique per speaker.
- `getSpeaker` returns `null` for unknown ids; `getSpeakerLabel` and all mutations throw `RangeError` for unknown/invalid ids.
- Serialization stores the explicit palette, so custom palettes round-trip exactly.
