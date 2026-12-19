import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  displayWidth,
  balanceScore,
  suggestSplit,
  wrapSubtitle,
  serializeState,
  deserializeState,
} from '../src/modules/subtitle-linebreak-ui.mjs';

test('displayWidth handles ASCII, Hangul, fullwidth, emoji and combining marks', () => {
  assert.equal(displayWidth('abc'), 3);
  assert.equal(displayWidth('한글'), 4);
  assert.equal(displayWidth('ＡＢ'), 4);
  assert.equal(displayWidth('😀'), 2);
  assert.equal(displayWidth('e\u0301'), 1);
  assert.equal(displayWidth('a한😀'), 5);
  assert.equal(displayWidth(''), 0);
});

test('balanceScore is 1 for equal lines and drops for imbalance', () => {
  assert.equal(balanceScore('', ''), 1);
  assert.equal(balanceScore('abcd', 'efgh'), 1);
  assert.equal(balanceScore('ab', 'abcdef'), 2 / 6);
  assert.equal(balanceScore(0, 5), 0);
});

test('word-based wrapping keeps Korean particles and English words intact', () => {
  const res = wrapSubtitle('오늘은 정말 좋은 날이에요 wonderful day', { maxCharsPerLine: 12 });
  assert.equal(res.text.replace(/\n/g, ' '), '오늘은 정말 좋은 날이에요 wonderful day');
  for (const line of res.lines) {
    assert.ok(displayWidth(line) <= 12);
    for (const word of line.split(' ')) {
      assert.ok(['오늘은', '정말', '좋은', '날이에요', 'wonderful', 'day'].includes(word));
    }
  }
});

test('two-line split picks the most balanced valid split', () => {
  const res = wrapSubtitle('aaaa bbbb cc', { maxCharsPerLine: 10, maxLines: 2 });
  assert.deepEqual(res.lines, ['aaaa', 'bbbb cc']);
  assert.ok(res.balanceScore > 0.5);
  assert.equal(res.warnings.length, 0);
});

test('respectManualBreaks keeps manual lines and warns on too-long lines', () => {
  const res = wrapSubtitle('첫 줄\n두 번째 줄', {
    maxCharsPerLine: 8,
    respectManualBreaks: true,
  });
  assert.deepEqual(res.lines, ['첫 줄', '두 번째 줄']);
  assert.ok(res.warnings.some((w) => w.code === 'LINE_TOO_LONG' && w.lineIndex === 1));

  const auto = wrapSubtitle('첫 줄\n두 번째 줄', {
    maxCharsPerLine: 8,
    respectManualBreaks: false,
  });
  assert.ok(auto.widths.every((w) => w <= 8));
  assert.ok(!auto.warnings.some((w) => w.code === 'LINE_TOO_LONG'));
  assert.equal(auto.text.replace(/\n/g, ' '), '첫 줄 두 번째 줄');
});

test('manual breaks exceeding maxLines warn with a split suggestion', () => {
  const res = wrapSubtitle('하나\n둘\n셋', { maxLines: 2 });
  assert.equal(res.lines.length, 3);
  const warning = res.warnings.find((w) => w.code === 'MAX_LINES_EXCEEDED');
  assert.ok(warning);
  assert.ok(warning.suggestedSplit);
});

test('single word longer than maxCharsPerLine is split and warned', () => {
  const res = wrapSubtitle('supercalifragilistic', { maxCharsPerLine: 6 });
  assert.ok(res.lines.length > 1);
  assert.ok(res.lines.every((l) => displayWidth(l) <= 6));
  assert.ok(res.warnings.some((w) => w.code === 'WORD_TOO_LONG'));
});

test('emoji and fullwidth width boundaries are respected', () => {
  const res = wrapSubtitle('😀😀 😀😀', { maxCharsPerLine: 4, maxLines: 2 });
  assert.deepEqual(res.lines, ['😀😀', '😀😀']);
  assert.ok(res.widths.every((w) => w <= 4));
  assert.equal(res.balanceScore, 1);
  const over = wrapSubtitle('😀😀', { maxCharsPerLine: 1 });
  assert.ok(over.warnings.some((w) => w.code === 'WORD_TOO_LONG'));
});

test('empty and whitespace-only subtitles are handled', () => {
  for (const input of ['', '   \n\t ']) {
    const res = wrapSubtitle(input);
    assert.deepEqual(res.lines, []);
    assert.equal(res.text, '');
    assert.equal(res.ok, false);
    assert.equal(res.warnings[0].code, 'EMPTY_TEXT');
  }
});

test('reading speed is checked when durationSec is provided', () => {
  const fast = wrapSubtitle('가나다라마바사아', { durationSec: 0.5, charsPerSecond: 10 });
  assert.equal(fast.readingSpeed.ok, false);
  assert.ok(fast.warnings.some((w) => w.code === 'READING_SPEED_EXCEEDED'));

  const slow = wrapSubtitle('가나다라마바사아', { durationSec: 4, charsPerSecond: 10 });
  assert.equal(slow.readingSpeed.ok, true);
  assert.equal(slow.readingSpeed.chars, 16);

  const none = wrapSubtitle('가나다');
  assert.equal(none.readingSpeed, null);
});

test('suggestSplit returns a balanced word boundary', () => {
  const split = suggestSplit('alpha beta gamma delta', { maxCharsPerLine: 20 });
  assert.ok(split);
  assert.equal(`${split.before} ${split.after}`, 'alpha beta gamma delta');
  assert.ok(split.offset > 0);
  assert.ok(split.balanceScore >= 0.6);
  assert.equal(suggestSplit('single'), null);
});

test('serializeState/deserializeState round-trips and validates', () => {
  const state = wrapSubtitle('첫 줄\n둘째 줄이 조금 길어요', { maxCharsPerLine: 10, durationSec: 2 });
  const restored = deserializeState(serializeState(state));
  assert.deepEqual(restored, state);
  assert.equal(restored.schemaVersion, SCHEMA_VERSION);
  assert.throws(() => deserializeState('{}'), /Invalid subtitle linebreak state/);
  assert.throws(() => deserializeState(JSON.stringify({ schemaVersion: 99, state: { lines: [], text: '' } })));
});

test('options are resolved defensively and do not mutate defaults', () => {
  const res = wrapSubtitle('hello world', { maxCharsPerLine: 0, maxLines: -1, durationSec: -2 });
  assert.equal(res.options.maxCharsPerLine, 32);
  assert.equal(res.options.maxLines, 2);
  assert.equal(res.options.durationSec, null);
  assert.deepEqual(res.lines, ['hello world']);
  assert.equal(res.ok, true);
});

test('ok is true when no warnings remain', () => {
  const res = wrapSubtitle('짧은 자막', { durationSec: 3 });
  assert.equal(res.ok, true);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.balanceScore, null);
});
