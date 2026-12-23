# Effect Stack API & AI Recipe (non-destructive, video + audio)

Effects are stored as ordered layers on each clip (`project.timeline.clips[].effects`).
Original media files and clip source/trim/transform data are never rewritten. Removing or
disabling a layer restores the original output.

## Layer shape

```json
{
  "id": "fx-color-1",
  "kind": "video",
  "type": "color",
  "enabled": true,
  "bypass": false,
  "params": { "brightness": "0.25", "contrast": 0, "saturation": "0.2" }
}
```

- `kind`: `video` or `audio`.
- Video types: `color`, `style`, `chromaKey`, `lut`, `sharpen`, `blur`, `noiseReduce`,
  `vignette`, `text`, `sticker`.
- Audio types: `gain`, `fade`, `highpass`, `lowpass`, `compressor`, `limiter`,
  `noiseGate`, `echo`, `reverb`, `pan`.
- Fractional numeric params are stored as decimal strings so IR canonical hashing stays
  integer-only; every preview/render/TS parser accepts both numbers and decimal strings.

## HTTP API (desktop host)

All edit endpoints commit a normal project revision, so they are covered by project
save/reopen and `/api/session/undo` · `/api/session/redo`.

| Endpoint | Body | Behavior |
| --- | --- | --- |
| `GET /api/effects/state` | - | Current `{ stacks: { clip_id: [layers] }, rev }` |
| `POST /api/effects/set` | `{ clip_id, effects }` | Replace one clip's stack |
| `POST /api/effects/apply` | `{ clip_id, effect, index? }` | Append/insert a layer |
| `POST /api/effects/remove` | `{ clip_id, effect_id }` | Remove one layer |
| `POST /api/effects/move` | `{ clip_id, effect_id, to_index }` | Reorder a layer |
| `POST /api/effects/enable` | `{ clip_id, effect_id, enabled }` | Toggle a layer on/off |
| `POST /api/effects/params` | `{ clip_id, effect_id, params }` | Replace a layer's params |
| `POST /api/effects/copy` | `{ source_clip_id, target_clip_ids?, mode? }` | Copy stack to selected clips; empty targets = all clips |
| `POST /api/effects/paste` | `{ clipboard, target_clip_ids?, mode? }` | Paste a copied stack; empty targets = all clips |
| `POST /api/effects/remove_all` | `{ effect_id?, effect_type?, kind?, clip_ids? }` | Remove matching layers from selected/all clips |
| `POST /api/effects/clear` | `{ clip_ids? }` | Clear stacks from selected/all clips |

`mode` is `append` (default, fresh ids for copies; source clip is not duplicated onto
itself) or `replace`. Empty `target_clip_ids`/`clip_ids` means every clip in the project.

Equivalent `ManualCommand` JSON can also be posted to `/api/session/edit`:
`SetClipEffects`, `AddClipEffect`, `RemoveClipEffect`, `MoveClipEffect`,
`SetClipEffectEnabled`, `SetClipEffectParams`, `ApplyClipEffects`, `PasteClipEffects`,
`RemoveEffectFromClips`, `ClearClipEffects`.

## AI render recipe

`POST /api/render/local` accepts `effect_recipes` with the existing recipe fields plus an
optional `effectStack` array. Persisted project stacks are merged automatically, so the
same stack drives preview and MP4 output even when `effect_recipes` is omitted.

```json
{
  "export_settings": { "format": "mp4", "aspect": "16:9", "width": 1920, "height": 1080, "fps": 30, "bitrate_mbps": 8 },
  "effect_recipes": [{
    "clipId": "clp1",
    "effectStack": [
      { "id": "fx-color-1", "kind": "video", "type": "color", "params": { "brightness": "0.25" } },
      { "id": "fx-gain-1", "kind": "audio", "type": "gain", "params": { "gainDb": "-6" } }
    ]
  }]
}
```
