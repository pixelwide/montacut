# Integration: monta-media-import-duplicate-choice-ui-prep

DOM-free, serializable duplicate-choice engine for the media import flow.

## Connection points
- Call `createImportSession({ incoming, existing, platform })` when an import is prepared.
- Render `classification.items` (reason/existingId) and `state.choices` in the duplicate-choice UI.
- Call `executeImportCommand` for item picks, batch picks, and confirmation (same commands can be sent from AI API / recipes).
- Execute `plan.operations` in the media-pool importer (`import`, `skip`, `replace`, `import-copy`).

## API
- `normalizePath(path, { platform })` — single platform boundary (`PLATFORM_RULES`, Mac baseline `darwin`).
- `classifyImport({ incoming, existing, platform })` — hash-first classification: `same-hash` > `same-path` > `same-name-different-hash`; rejects duplicate incoming id/path/hash (`DUPLICATE_INPUT`).
- `createImportChoiceState(classification)` / `createImportSession(options)` — initial state (all duplicate choices `null`).
- `setItemChoice(state, itemId, choice)` / `setAllChoices(state, choice)` — immutable updates; choices: `skip`, `replace`, `add-copy`.
- `canConfirm(state)` / `getMissingChoices(state)` — false until every duplicate has a choice.
- `buildImportPlan(classification, state)` — JSON-serializable plan; throws `INCOMPLETE_CHOICES` with `missingIds`.
- `executeImportCommand({ classification, state }, command)` — ops: `set-choice { itemId, choice }`, `set-all-choices { choice }`, `confirm`; confirm returns `{ classification, state, plan }`.

## Platform note
Path/encoding rules are isolated in `PLATFORM_RULES` + `normalizePath` (NFC + case-folding per platform). `darwin` is the Mac development baseline; no Windows/Linux build/test is required now.
