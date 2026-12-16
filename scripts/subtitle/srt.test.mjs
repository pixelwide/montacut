import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SrtParseError,
  formatTimestamp,
  parseSrt,
  parseTimestamp,
  stringifySrt,
} from './srt.mjs';

const SAMPLE = `1
00:00:01,000 --> 00:00:03,500
Hello world

2
00:00:04,250 --> 00:00:07,000
First line
Second line
`;

test('parseSrt parses cue numbers, ranges, and multi-line text', () => {
  assert.deepEqual(parseSrt(SAMPLE), [
    {
      index: 1,
      startMs: 1_000,
      endMs: 3_500,
      text: 'Hello world',
      settings: '',
    },
    {
      index: 2,
      startMs: 4_250,
      endMs: 7_000,
      text: 'First line\nSecond line',
      settings: '',
    },
  ]);
});

test('parseSrt strips BOM and normalizes CRLF/CR line endings', () => {
  const crlf = '\uFEFF' + SAMPLE.replace(/\n/g, '\r\n');
  assert.deepEqual(parseSrt(crlf), parseSrt(SAMPLE));

  const cr = SAMPLE.replace(/\n/g, '\r');
  assert.deepEqual(parseSrt(cr), parseSrt(SAMPLE));
});

test('parseSrt preserves inline style tags and non-sequential cue numbers', () => {
  const srt = `7
00:00:10,000 --> 00:00:12,000
<i>Italic</i> and <b>bold</b>
<font color="#ffcc00">Yellow</font>

42
00:00:13,000 --> 00:00:14,000
Plain
`;
  const cues = parseSrt(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].index, 7);
  assert.equal(
    cues[0].text,
    '<i>Italic</i> and <b>bold</b>\n<font color="#ffcc00">Yellow</font>',
  );
  assert.equal(cues[1].index, 42);
});

test('parseSrt accepts dot millisecond separator and preserves timing settings', () => {
  const cues = parseSrt(`3
00:00:01.250 --> 00:00:02.500 X1:100 X2:200 Y1:10 Y2:20
Positioned
`);
  assert.deepEqual(cues, [
    {
      index: 3,
      startMs: 1_250,
      endMs: 2_500,
      text: 'Positioned',
      settings: 'X1:100 X2:200 Y1:10 Y2:20',
    },
  ]);
});

test('parseSrt returns an empty array for empty or whitespace-only input', () => {
  assert.deepEqual(parseSrt(''), []);
  assert.deepEqual(parseSrt('  \n\r\n\t'), []);
});

test('parseSrt handles hours with more than two digits', () => {
  const cues = parseSrt(`1
100:00:00,000 --> 100:00:01,000
Long video
`);
  assert.equal(cues[0].startMs, 360_000_000);
  assert.equal(cues[0].endMs, 360_001_000);
  assert.equal(formatTimestamp(cues[0].startMs), '100:00:00,000');
});

test('parseTimestamp and formatTimestamp round-trip', () => {
  assert.equal(parseTimestamp('00:00:00,000'), 0);
  assert.equal(parseTimestamp('01:02:03,004'), 3_723_004);
  assert.equal(formatTimestamp(3_723_004), '01:02:03,004');
  assert.equal(formatTimestamp(0), '00:00:00,000');
});

test('stringifySrt generates canonical SRT and round-trips through parseSrt', () => {
  const cues = parseSrt(SAMPLE);
  const output = stringifySrt(cues);
  assert.equal(output, SAMPLE);
  assert.deepEqual(parseSrt(output), cues);
});

test('stringifySrt preserves style tags, multi-line text, and settings', () => {
  const cues = [
    {
      index: 5,
      startMs: 1_000,
      endMs: 2_000,
      text: '<i>Hello</i>\n<b>world</b>',
      settings: 'X1:10 X2:20',
    },
  ];
  const output = stringifySrt(cues);
  assert.equal(
    output,
    '5\n00:00:01,000 --> 00:00:02,000 X1:10 X2:20\n<i>Hello</i>\n<b>world</b>\n',
  );
  assert.deepEqual(parseSrt(output), cues);
});

test('stringifySrt returns empty string for no cues and normalizes CRLF text', () => {
  assert.equal(stringifySrt([]), '');
  const output = stringifySrt([
    { index: 1, startMs: 0, endMs: 1_000, text: 'a\r\nb' },
  ]);
  assert.equal(output, '1\n00:00:00,000 --> 00:00:01,000\na\nb\n');
});

test('parseSrt rejects invalid inputs with SrtParseError', () => {
  assert.throws(() => parseSrt(null), SrtParseError);
  assert.throws(() => parseSrt(123), SrtParseError);

  const cases = [
    ['missing timing line', '1\n'],
    ['non-numeric cue number', 'abc\n00:00:01,000 --> 00:00:02,000\ntext\n'],
    ['zero cue number', '0\n00:00:01,000 --> 00:00:02,000\ntext\n'],
    ['missing timing arrow', '1\n00:00:01,000 00:00:02,000\ntext\n'],
    ['missing milliseconds', '1\n00:00:01 --> 00:00:02,000\ntext\n'],
    ['minutes out of range', '1\n00:60:01,000 --> 00:00:02,000\ntext\n'],
    ['seconds out of range', '1\n00:00:60,000 --> 00:01:02,000\ntext\n'],
    ['end before start', '1\n00:00:03,000 --> 00:00:02,000\ntext\n'],
    ['end equals start', '1\n00:00:02,000 --> 00:00:02,000\ntext\n'],
    ['missing text', '1\n00:00:01,000 --> 00:00:02,000\n'],
    ['malformed second block', '1\n00:00:01,000 --> 00:00:02,000\nok\n\nbad\n'],
  ];

  for (const [label, input] of cases) {
    assert.throws(
      () => parseSrt(input),
      (error) => {
        assert.ok(error instanceof SrtParseError, label);
        assert.ok(error.block >= 1, label);
        assert.ok(error.line >= 1, label);
        return true;
      },
      label,
    );
  }
});

test('parseTimestamp rejects malformed timestamps', () => {
  for (const value of [
    '00:00:01',
    '00:00:01,00',
    '0:00:01,000',
    '00:00:01,0000',
    '00:60:00,000',
    'aa:bb:cc,ddd',
    '',
  ]) {
    assert.throws(() => parseTimestamp(value), SrtParseError, value);
  }
  assert.throws(() => parseTimestamp(1000), SrtParseError);
});

test('formatTimestamp rejects invalid milliseconds', () => {
  for (const value of [-1, 1.5, Number.NaN, Infinity, '1000', null]) {
    assert.throws(() => formatTimestamp(value), RangeError, String(value));
  }
});

test('stringifySrt validates cues before generating output', () => {
  const base = { index: 1, startMs: 0, endMs: 1_000, text: 'ok' };

  assert.throws(() => stringifySrt('not an array'), TypeError);
  assert.throws(() => stringifySrt([null]), TypeError);
  assert.throws(() => stringifySrt([{ ...base, index: 0 }]), RangeError);
  assert.throws(() => stringifySrt([{ ...base, index: 1.5 }]), RangeError);
  assert.throws(() => stringifySrt([{ ...base, startMs: -1 }]), RangeError);
  assert.throws(() => stringifySrt([{ ...base, endMs: 0 }]), RangeError);
  assert.throws(() => stringifySrt([{ ...base, endMs: 1.5 }]), RangeError);
  assert.throws(() => stringifySrt([{ ...base, text: '' }]), TypeError);
  assert.throws(() => stringifySrt([{ ...base, text: 'a\n\nb' }]), RangeError);
  assert.throws(() => stringifySrt([{ ...base, settings: 123 }]), TypeError);
  assert.throws(
    () => stringifySrt([{ ...base, settings: 'X1:1\nY1:2' }]),
    RangeError,
  );
});
