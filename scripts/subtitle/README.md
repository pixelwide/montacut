# Subtitle SRT module

Pure ES module for parsing and generating SubRip (`.srt`) subtitles.
No filesystem, process, browser, or UI dependencies.

## API

```js
import {
  parseSrt,
  stringifySrt,
  parseTimestamp,
  formatTimestamp,
  SrtParseError,
} from './srt.mjs';
```

### `parseSrt(input)`

Returns an array of cues:

```js
{
  index: 1,          // cue number from the file (positive integer)
  startMs: 1000,     // start time in milliseconds
  endMs: 3500,       // end time in milliseconds
  text: 'line 1\nline 2', // multi-line text, style tags preserved
  settings: '',      // optional text after the end timestamp, preserved
}
```

- Strips a leading UTF-8 BOM and normalizes CRLF/CR line endings.
- Preserves inline style tags such as `<i>`, `<b>`, `<u>`, and `<font>`.
- Preserves non-sequential cue numbers.
- Accepts `,` or `.` as the millisecond separator; output always uses `,`.
- Empty or whitespace-only input returns `[]`.
- Malformed input throws `SrtParseError` with `block` and `line` context
  (1-based). Rejected cases include missing timing/text, non-numeric cue
  numbers, malformed timestamps, out-of-range minutes/seconds, and cue end
  times not after the start time.

### `stringifySrt(cues)`

Serializes cues back to SRT text. Cue numbers, time ranges, text, and style
tags are emitted as provided; text line endings are normalized to `\n`.
Each cue must have:

- `index`: positive integer
- `startMs`, `endMs`: non-negative safe integers with `endMs > startMs`
- `text`: non-empty string without blank lines
- `settings` (optional): single-line string

Invalid cues throw `TypeError` or `RangeError` before any output is produced.
Empty cue arrays return `''`; non-empty output ends with a trailing newline.

### `parseTimestamp(value)` / `formatTimestamp(ms)`

Convert between `HH:MM:SS,mmm` (hours may exceed two digits) and
non-negative integer milliseconds.

## Tests

```sh
node --test scripts/subtitle/srt.test.mjs
```
