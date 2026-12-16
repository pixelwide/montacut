# Human-check evidence collector

`collect_evidence.mjs` collects and validates the 23 Montacut human checks
(`H-01`~`H-04`, `M-01`~`M-05`, `C-01`~`C-02`, `R-01`~`R-03`, `S-01`~`S-05`,
`L2-01`~`L2-04`) defined in the human-check package.

It never declares an item `PASS` on its own: any item missing from the input
(or explicitly marked pending) stays `PENDING`. Exit code is `0` only when
final sign-off is possible (all 23 `PASS` with memo and timestamp, valid IDs,
no validation errors); otherwise it is `1`.

## Usage

```bash
# Generate an empty template (all 23 items PENDING, exit 1)
node scripts/human-check/collect_evidence.mjs --json > human-check-template.json

# Collect results from a JSON file and write JSON + text summary
node scripts/human-check/collect_evidence.mjs results.json --out-dir evidence/

# stdout formats
node scripts/human-check/collect_evidence.mjs results.json --text
node scripts/human-check/collect_evidence.mjs results.json --json
node scripts/human-check/collect_evidence.mjs results.json            # both (default)
```

Options:

| Option | Description |
| --- | --- |
| `--out-dir <dir>` | Writes `human-check-evidence.json` and `human-check-evidence.txt` into `<dir>` |
| `--format <both\|text\|json>` | stdout format (default `both`) |
| `--json` / `--text` | Aliases for `--format json` / `--format text` |
| `--help`, `-h` | Show help |

`-` as the input path reads JSON from stdin.

## Input format

A JSON array of result records:

```json
[
  {
    "id": "H-01",
    "status": "PASS",
    "memo": "IME 조합/확정/취소 정상, 누수 0",
    "timestamp": "2026-12-16T14:05:00+09:00"
  },
  {
    "id": "H-02",
    "status": "FAIL",
    "memo": "분리 창이 모니터 경계를 2px 이탈",
    "timestamp": "2026-12-16T14:20:00+09:00"
  }
]
```

Also accepted:

- `{ "items": [...] }` (also `checks`, `human_checks`, `humanChecks`, `results`, `entries`)
- `{ "H-01": { "status": "PASS", "memo": "...", "timestamp": "..." }, ... }`
- `{ "H-01": "PASS", ... }`
- A single item object with an `id`.
- HumanCheckDrawer-style items such as `{ "id": "H-01", "title": "...", "status": "PENDING_HUMAN_CHECK" }`.

Field aliases:

- Status: `status`, `verdict`, `result`, `judgment`, `state`, `판정`
- Memo/evidence: `memo`, `note`, `notes`, `observation`, `observations`, `comment`, `evidence`, `메모`, `관찰`, `비고`
- Timestamp: `timestamp`, `checked_at`, `checkedAt`, `checked_at_iso`, `checkedAtIso`, `date`, `time`, `at`, `일시`

Status values:

- `PASS`, `PASSED`, `합격`, `OK` → `PASS`
- `FAIL`, `FAILED`, `불합격`, `NG` → `FAIL`
- `PENDING`, `PENDING_HUMAN_CHECK`, `UNVERIFIED`, `BLOCKED`, `TODO`, `미검증*`, `미확인` → `PENDING`
- Missing/empty status → `PENDING`

IDs are case-insensitive (`h-01` → `H-01`). Unknown IDs, duplicate IDs,
malformed entries, and unrecognized statuses are reported as validation errors.

## Sign-off rule

`signable: true` (exit code `0`) requires all of:

1. All 23 canonical IDs are present, no unknown/duplicate IDs, and no validation errors.
2. All 23 items are `PASS` (no `FAIL`, no `PENDING`).
3. Every `PASS` item has a non-empty memo/evidence and timestamp.

A `PASS`/`FAIL` without memo or timestamp is reported in
`incomplete_evidence_ids` and blocks sign-off.

## Output

The JSON report (`schema: montacut.human-check-evidence.v1`) includes:

- `counts`: total / pass / fail / pending / confirmed / evidence_complete / missing / incomplete_evidence / unconfirmed
- `signable` and `signable_reasons`
- `groups`: per-group counts and progress percentages (`H`, `M`, `C`, `R`, `S`, `L2`)
- `items`: per-item status, memo, timestamp, `provided`, `evidence_complete`, `issues`
- `missing_ids`, `pending_ids`, `failed_ids`, `incomplete_evidence_ids`, `unconfirmed_ids`
- `validation.errors` and `validation.warnings`

The text summary is human-readable and lists progress per group, missing /
unconfirmed / failed items, validation errors, and per-item status.

`source_file` stores only the input file basename to avoid leaking home
directory paths; do not put secrets or personal data in memos.

## Tests

```bash
node --test scripts/human-check/collect_evidence.test.mjs
```
