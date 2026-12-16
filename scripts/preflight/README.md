# Cross-platform preflight

`cross_platform_preflight.mjs` scans a source tree for portability problems before building or packaging on another OS.

## Usage

```bash
node scripts/preflight/cross_platform_preflight.mjs [targetDir] [--json|--text|--both]
```

- `targetDir` defaults to the current working directory.
- `--both` (default) prints a human-readable report followed by `--- JSON ---` and the machine-readable JSON.
- `--json` prints only JSON.
- `--text` prints only the human-readable report.
- Directories named `node_modules`, `.git`, and `target` are excluded. Binary files and files larger than 2 MiB are skipped.

Exit code is `0` when no issues are found, `1` when issues are found (or the target is invalid).

## Checks

| Type | What it detects |
| --- | --- |
| `absolute-path` | Hard-coded `/Volumes/`, `/Users/`, `/home/`, `/private/var/`, or Windows drive paths (`C:\`, `C:/`) |
| `separator-assumption` | `split('/')` / `split('\\')`, `+ '/' +` joins, quoted Windows backslash paths |
| `case-collision` | File names in one directory that differ only by letter case |
| `line-ending` | Files mixing CRLF, LF, or bare CR line endings |
| `exec-permission` | Files with a `#!` shebang that do not have an executable bit |
| `macos-tool` | Calls to macOS-only tools such as `open`, `pbcopy`, `osascript`, `hdiutil`, `mdls`, `sips`, `xcrun`, `codesign`, `brew` |

## Tests

```bash
node --test scripts/preflight/cross_platform_preflight.test.mjs
```

The test suite creates temporary fixtures under the OS temp directory and covers all issue categories, ignored directories, CLI output modes, and exit codes.
