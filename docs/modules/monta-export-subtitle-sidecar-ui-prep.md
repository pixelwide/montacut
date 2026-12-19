# Integration Notes (monta-export-subtitle-sidecar-ui-prep)

Pure ESM module (`monta-export-subtitle-sidecar-ui-prep.mjs`), no DOM/fs/path dependencies. Safe in renderer UI, IPC handlers, AI API tool handlers, and recipe runners.

## Connection points
- Export dialog: build the subtitle output command with `createSubtitleSidecarCommand`; toggling "번인" vs "사이드카" just changes `mode` (`burn-in` | `sidecar`). Sidecar mode requires at least one of `srt` / `vtt`; burn-in mode rejects any format (mutual exclusion).
- Filename preview / actual write: call `planSidecarOutput(command, existingNames)` where `existingNames` is the host-provided list of already-present file names (basename only). Write each `files[i].fileName` next to the exported video. Collision avoidance is case-insensitive (macOS APFS default), appending `.2`, `.3`, … before the extension (`clip.ko.2.srt`).
- Platform boundary: this module never touches paths; the host resolves the output directory and lists existing names (macOS baseline; other platforms can supply their own listing).
- AI API / recipe: send `serializeCommand(command)` JSON; receiver calls `deserializeCommand(json)` then `planSidecarOutput`. Same schema and validation for UI and recipes.
- Persistence/undo: store the serialized command string; re-validate on load with `deserializeCommand` (malformed JSON/shape throws `TypeError`, invalid values throw `RangeError`).

## API
| Export | Purpose |
|---|---|
| `FORMATS`, `MODES`, `COMMAND_TYPE`, `VERSION` | Constants (`srt`/`vtt`, `burn-in`/`sidecar`, command discriminator `export.subtitle.sidecar`, version `1`) |
| `createSubtitleSidecarCommand(options)` | Validate + normalize command; defaults `mode: 'sidecar'`, `formats: ['srt']`; normalizes `language` to BCP47-style case (`ko`, `en-US`) |
| `validateCommand(command)` | Re-validate an existing command object |
| `buildSidecarFileName(outputName, format, language?, index?)` | Single filename: `<base>[.<lang>][.<n>].<ext>`; base derived by stripping the video's last extension |
| `planSidecarOutput(command, existingNames?)` | Returns frozen `{ type, version, mode, outputName, language, formats, files }`; `files[]` is `{ format, fileName, language }` (empty for burn-in) |
| `serializeCommand(command)` / `deserializeCommand(json)` | JSON roundtrip with full validation |

## Rules
- `outputName` is a basename (no `/` or `\`, no control chars); commands and plans are frozen; originals are never mutated.
- `formats` is a non-empty, duplicate-free subset of `srt`/`vtt` in sidecar mode, and must be empty/omitted in burn-in mode.
- `language` is optional; when present must match `^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$`.
- Unknown command `type`/`version`, bad modes/formats/languages/names, and malformed JSON are rejected with `TypeError`/`RangeError`.
