# Keymap preset validator

Validates Montacut keymap preset JSON files (`montacut.keymap.preset.v1`) for schema correctness, duplicate/conflicting bindings, OS-reserved chord collisions, and missing required commands.

## Usage

```bash
node scripts/keymap/validate_keymap_presets.mjs [presetsDirOrFile] [--json|--text|--both]
```

- `presetsDirOrFile` defaults to `scripts/keymap/presets`.
- `--both` (default) prints a human-readable report followed by `--- JSON ---` and the machine-readable JSON.
- `--json` prints only JSON; `--text` prints only text.
- Exit code is `0` when every preset is valid, `1` when any error is found or the target is invalid.

## Preset schema

```json
{
  "schema": "montacut.keymap.preset.v1",
  "preset": "fcp",
  "name": "Final Cut Pro",
  "bindings": [
    {
      "id": "ACT-11",
      "combo": "Cmd+B",
      "category": "edit",
      "description": "플레이헤드 분할"
    }
  ]
}
```

- Command ids follow `GROUP-NAME` (for example `ACT-01`, `AUX-ESC`, `REV-ORIG`).
- Key combos use `+`-joined modifiers (`Cmd`, `Ctrl`, `Alt`, `Shift`) followed by a key name or single character.
- Allowed categories: `playback`, `edit`, `view`, `marker`, `tool`, `project`, `review`, `auxiliary`.
- Required commands: `ACT-01`..`ACT-31`, `AUX-ESC`, `AUX-STEP5L`, `AUX-STEP5R`, `AUX-PREVMARKER`, `REV-ORIG`, `REV-A`, `REV-B`.

## Validation codes

| Code | Meaning |
| --- | --- |
| `invalid-schema` | Wrong or missing `schema` value, or document is not an object |
| `invalid-preset-name` | Missing/empty `preset` string |
| `invalid-bindings` | `bindings` is not a non-empty array |
| `invalid-id` | Command id is missing or malformed |
| `duplicate-id` | Same command id appears more than once |
| `invalid-combo` | Malformed key combo (unknown key/modifier, duplicate modifier, missing key) |
| `invalid-category` | Category is missing or not in the allowed set |
| `duplicate-combo` | Two commands resolve to the same key combo (modifier order normalized) |
| `reserved-chord` | Combo collides with `Cmd+H/Q/W/M/Space` or `Ctrl+Space` |
| `missing-required-command` | A required command id is absent from the preset |
| `invalid-json` | File is not valid JSON |

## Shipped sample presets

`presets/fcp.json`, `presets/premiere.json`, `presets/resolve.json`, and `presets/capcut.json` each define 38 commands (31 core + 4 auxiliary + 3 review), aligned with `docs/KEYMAP-UX-SPEC.md`.

## Tests

```bash
node --test scripts/keymap/validate_keymap_presets.test.mjs
```

Tests cover schema errors, duplicate/reserved conflicts, missing required commands, directory aggregation, CLI output modes, and exit codes.
