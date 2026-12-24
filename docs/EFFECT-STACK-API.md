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
- Video types: `fade` (black-screen fade in/out, `fadeInSeconds`, `fadeOutSeconds`,
  `curve`: `linear`|`smooth`), `color`, `style`, `chromaKey`, `lut`, `sharpen`, `blur`,
  `noiseReduce`, `vignette`, `text`, `sticker`.
- Audio types (priority order): `fade` (fade in/out, `curve`: `linear`|`smooth`),
  `volumeKeyframes` (`keyframes: [{timeMs, db, easing}]`), `eq` (low/high shelf:
  `lowDb`, `highDb`, `lowFreqHz`, `highFreqHz`), `noiseReduction` (`strength` 0..1),
  `reverb`, `compressor`, `limiter`, `pitchSpeed` (`speed` 0.5..2,
  `pitchSemitones` -12..12, `preservePitch` bool), plus `gain`, `highpass`,
  `lowpass`, `noiseGate`, `echo`, `pan`.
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

## Audio editing effects (inspector 오디오 탭 + AI API)

The inspector **오디오** tab edits the same non-destructive `clip.effects` stack
(audio layers only). Add/remove/reorder/toggle and parameter changes go through the
normal `ManualCommand` path, so they persist with the project and are Undo/Redo targets.
Preview PCM and MP4 export both read the ordered audio stack.

Example: add a fade + volume keyframes + bass/treble EQ + noise reduction + pitch/speed
chain to a clip via API:

```bash
curl -X POST $BASE/api/effects/apply -H 'Content-Type: application/json' -d '{
  "clip_id": "clp1",
  "effect": {"id":"fx-fade-1","kind":"audio","type":"fade","enabled":true,"bypass":false,
             "params":{"fadeInSeconds":"0.5","fadeOutSeconds":"0.5","curve":"smooth"}}
}'
curl -X POST $BASE/api/effects/apply -H 'Content-Type: application/json' -d '{
  "clip_id": "clp1",
  "effect": {"id":"fx-vol-1","kind":"audio","type":"volumeKeyframes","enabled":true,"bypass":false,
             "params":{"keyframes":[{"timeMs":0,"db":0},{"timeMs":2000,"db":"-12"}]}}
}'
curl -X POST $BASE/api/effects/params -H 'Content-Type: application/json' -d '{
  "clip_id": "clp1", "effect_id": "fx-fade-1",
  "params": {"fadeInSeconds":"1.0","fadeOutSeconds":"0.5","curve":"linear"}
}'
```

Parameters for the priority audio effects:

| Type | Params | Preview + MP4 behavior |
| --- | --- | --- |
| `fade` | `fadeInSeconds`, `fadeOutSeconds`, `curve` (`linear`/`smooth`) | linear or quarter-sine fade in/out |
| `volumeKeyframes` | `keyframes: [{timeMs, db, easing}]` (hold outside range) | per-sample volume envelope (ffmpeg `volume=...:eval=frame`) |
| `eq` | `lowDb`, `highDb` (-20..20), `lowFreqHz`, `highFreqHz` | low/high shelf EQ (ffmpeg `bass`/`treble`, RBJ biquad preview) |
| `noiseReduction` | `strength` 0..1 | broadband noise reduction (`afftdn` / preview expander) |
| `reverb` | `delayMs`, `decay` | feedback echo/reverb tail fitted to the clip slot |
| `compressor` | `thresholdDb`, `ratio`, `attackMs`, `releaseMs` | dynamic range compression |
| `limiter` | `limitDb` | peak limiting |
| `pitchSpeed` | `speed` (0.5..2), `pitchSemitones` (-12..12), `preservePitch` | tempo and pitch adjusted independently; clip slot length preserved |

Fractional params may be sent as numbers (the engine normalizes them to decimal
strings for IR canonical hashing) or as decimal strings.

### Clip corner fade handles (video + audio, shared protocol)

The timeline clip top-left/top-right corner handles edit the canonical fade layers in the
clip effect stack: `kind: "audio", type: "fade"` (audio fade) and
`kind: "video", type: "fade"` (black-screen video fade), both with
`fadeInSeconds` / `fadeOutSeconds` / `curve` (`linear`|`smooth`). By default a drag updates
both layers together; disable or edit the video layer separately for independent control.

- Canonical layer per kind = first `type: "fade"` layer of that kind in stack order.
  Additional fade layers (e.g. nested fades) stay in place and apply in stack order.
- Handle lengths are quantized to clip frame boundaries and stored as seconds rounded to
  6 decimals (`fadeInFrames + fadeOutFrames <= clipFrames`).
- Apply order is fixed: legacy `SetClipAudioMix` / `transition_in/out` fade first, then clip
  gain/mute, then effect stack layers in array order. `SetClipAudioMix` never overwrites the
  stack fade layers. Preview and MP4 share `montacut_media::fade` for length normalization,
  curves (`linear`, `smooth = sin(pi/2*x)`) and video frame math.
- Video fade is implemented inside the existing effect stack path (no separate fade path):
  linear uses ffmpeg `fade` frame ranges, smooth uses ffmpeg `geq` with the same frame formula.

AI/API can set the same values without the UI. Replace both canonical layers in one atomic
command (`SetClipEffects`) or update existing layers via `/api/effects/params`:

```bash
# Set linked audio+video fade in/out = 0.5s / 0.25s, smooth curve on clp1.
curl -X POST $BASE/api/effects/set -H 'Content-Type: application/json' -d '{
  "clip_id": "clp1",
  "effects": [
    {"id":"fx-fade-audio","kind":"audio","type":"fade","enabled":true,"bypass":false,
     "params":{"fadeInSeconds":"0.5","fadeOutSeconds":"0.25","curve":"smooth"}},
    {"id":"fx-fade-video","kind":"video","type":"fade","enabled":true,"bypass":false,
     "params":{"fadeInSeconds":"0.5","fadeOutSeconds":"0.25","curve":"smooth"}}
  ]
}'

# Or update one layer's params (e.g. audio only).
curl -X POST $BASE/api/effects/params -H 'Content-Type: application/json' -d '{
  "clip_id":"clp1", "effect_id":"fx-fade-audio",
  "params":{"fadeInSeconds":"0.25","fadeOutSeconds":"0.25","curve":"linear"}
}'
```

For `POST /api/render/local`, the server fills `clipFrames`/`fpsNum`/`fpsDen` from the
project clip so `effect_recipes[].effectStack` video fade layers use the exact same frame
math as preview (external recipes may also pass `clipFrames`, `fpsNum`, `fpsDen` explicitly).

### Overlap mode crossfade (중첩 모드, video cross dissolve + audio crossfade)

`project.timeline.overlap_mode` turns on overlap mode (timeline toolbar icon toggle,
`data-testid="timeline-overlap-mode-toggle"`). While ON, dragging a clip so it overlaps
another clip keeps the exact drop position and automatically writes non-destructive fade
layers over the overlap on both clips:

- `kind: "video", type: "fade"` with `overlapCrossfade: true`, `overlapRole: "out"|"in"`,
  `overlapPartnerClipId`, `transition: "crossDissolve"` — rendered as a real cross
  dissolve (both frames blended with complementary weights, no fade-to-black), in preview
  and MP4.
- `kind: "audio", type: "fade"` with the same overlap metadata — outgoing clip fades out
  and incoming clip fades in over the same overlap interval (audio crossfade).
- Canonical `fadeInSeconds` / `fadeOutSeconds` store the transition length (initialized to
  the exact overlap length). Shortening the params shortens the transition (clamped to the
  overlap); removing either side's layer removes the transition. All layers live in
  `clip.effects`, so Undo/Redo, project save/reopen, `/api/effects/*` and
  `effect_recipes[].effectStack` work as usual.
- Turning overlap mode OFF keeps the layers in place but disables/bypasses them, restoring
  the legacy topmost-only preview/export (no PIP). Turning it ON again re-enables and
  re-syncs them to the current clip ranges.
- Same-track overlaps are allowed by IR validation while overlap mode is on or overlap
  layers are present; when mode is off, dragging keeps the legacy push/reorder behavior.
- Apply order stays the shared fade protocol: legacy `transition_in/out` first, then clip
  gain/mute, then the effect stack in array order. Overlap video crossfade layers are
  blended by the video compositor/graph (not multiplied as black fades); overlap audio
  layers apply their overlap-relative fade envelope in preview PCM and MP4 `afade`.

HTTP API (all commit a normal revision and are Undo/Redo-able):

| Endpoint | Body | Behavior |
| --- | --- | --- |
| `GET /api/overlap/state` | - | `{ overlap_mode, transitions: [{outgoing_clip_id, incoming_clip_id, kind, start_frame, end_frame, duration_frames}], rev }` |
| `POST /api/overlap/mode` (alias `/api/overlap-mode`) | `{ enabled: bool }` | Turn overlap mode ON (sync layers) / OFF (bypass layers) |
| `POST /api/overlap/apply` | `{ clip_ids?: string[] }` | Refresh overlap crossfade layers from current clip ranges |
| `POST /api/overlap/clear` | `{ clip_ids?: string[] }` | Remove overlap crossfade layers from selected/all clips |

Equivalent `ManualCommand` JSON: `SetOverlapMode { enabled }`,
`ApplyOverlapTransitions { clip_ids }`, `ClearOverlapTransitions { clip_ids }`.

AI recipe example (render output uses the same layers as preview):

```bash
curl -X POST $BASE/api/overlap/mode -H 'Content-Type: application/json' -d '{"enabled":true}'
curl -X POST $BASE/api/overlap/apply -H 'Content-Type: application/json' -d '{}'
# Or set explicit layers via /api/effects/apply (e.g. shorten transition to 0.25s):
curl -X POST $BASE/api/effects/params -H 'Content-Type: application/json' -d '{
  "clip_id":"clp_red", "effect_id":"fx-ovl-v-out-clp_blue",
  "params":{"fadeInSeconds":0,"fadeOutSeconds":"0.25","curve":"linear",
            "overlapCrossfade":true,"overlapRole":"out",
            "overlapPartnerClipId":"clp_blue","transition":"crossDissolve",
            "overlapDurationSeconds":"0.25"}
}'
```

`POST /api/render/local` merges persisted project stacks (including overlap layers)
automatically; recipes may also supply the same `effectStack` layers. The server fills
`clipStartFrame` / `clipEndFrame` / `clipFrames` / `fpsNum` / `fpsDen` from the project so
the overlap interval and frame rounding match preview.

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
      { "id": "fx-fade-video", "kind": "video", "type": "fade",
        "params": { "fadeInSeconds": "0.5", "fadeOutSeconds": "0.25", "curve": "smooth" } },
      { "id": "fx-color-1", "kind": "video", "type": "color", "params": { "brightness": "0.25" } },
      { "id": "fx-fade-audio", "kind": "audio", "type": "fade",
        "params": { "fadeInSeconds": "0.5", "fadeOutSeconds": "0.25", "curve": "smooth" } },
      { "id": "fx-gain-1", "kind": "audio", "type": "gain", "params": { "gainDb": "-6" } }
    ]
  }]
}
```
