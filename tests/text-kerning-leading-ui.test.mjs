import test from 'node:test';
import assert from 'node:assert/strict';
import {
  METRICS,
  PRESETS,
  RANGES,
  applyPreset,
  deserializeTypography,
  measureTextLayout,
  normalizeTypography,
  resolvePresetName,
  serializeTypography,
  validateTypography,
} from '../src/modules/text-kerning-leading-ui.mjs';

const approx = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} !~ ${expected}`);

test('normalizeTypography: defaults, clamping, and non-finite values', () => {
  assert.deepEqual(normalizeTypography(), {
    letterSpacing: 0,
    lineHeight: 1.4,
    paragraphSpacing: 0.6,
  });
  assert.deepEqual(normalizeTypography({ letterSpacing: -5, lineHeight: 99, paragraphSpacing: -1 }), {
    letterSpacing: RANGES.letterSpacing.min,
    lineHeight: RANGES.lineHeight.max,
    paragraphSpacing: RANGES.paragraphSpacing.min,
  });
  assert.deepEqual(normalizeTypography({ letterSpacing: 9, lineHeight: 0, paragraphSpacing: 9 }), {
    letterSpacing: RANGES.letterSpacing.max,
    lineHeight: RANGES.lineHeight.min,
    paragraphSpacing: RANGES.paragraphSpacing.max,
  });
  assert.deepEqual(normalizeTypography({ letterSpacing: NaN, lineHeight: Infinity, paragraphSpacing: '1' }), {
    letterSpacing: 0,
    lineHeight: 1.4,
    paragraphSpacing: 0.6,
  });
  assert.ok(Object.is(normalizeTypography({ letterSpacing: -0 }).letterSpacing, 0));
});

test('validateTypography: valid, out-of-range, and malformed inputs', () => {
  assert.equal(validateTypography({ letterSpacing: 0.1, lineHeight: 1.2, paragraphSpacing: 0.5 }).valid, true);
  const missing = validateTypography({ letterSpacing: 0 });
  assert.equal(missing.valid, false);
  assert.deepEqual(missing.errors.map((e) => e.code), ['INVALID_NUMBER', 'INVALID_NUMBER']);
  const range = validateTypography({ letterSpacing: -0.2, lineHeight: 1, paragraphSpacing: 3 });
  assert.equal(range.valid, false);
  assert.deepEqual(range.errors.map((e) => e.field), ['letterSpacing', 'paragraphSpacing']);
  assert.equal(range.errors[0].code, 'OUT_OF_RANGE');
  assert.equal(validateTypography(null).errors[0].code, 'NOT_OBJECT');
});

test('presets: apply canonical names, aliases, overrides, and clamping', () => {
  assert.deepEqual(applyPreset('caption'), PRESETS.caption);
  assert.deepEqual(applyPreset('제목'), PRESETS.title);
  assert.deepEqual(applyPreset('본문'), PRESETS.body);
  assert.equal(resolvePresetName(' Subtitle '), 'caption');
  const overridden = applyPreset('body', { letterSpacing: 0.25, lineHeight: 10 });
  assert.equal(overridden.letterSpacing, 0.25);
  assert.equal(overridden.lineHeight, RANGES.lineHeight.max);
  assert.equal(overridden.paragraphSpacing, PRESETS.body.paragraphSpacing);
});

test('presets: invalid name throws coded error', () => {
  for (const bad of ['unknown', '', null, 42]) {
    assert.throws(
      () => applyPreset(bad),
      (err) => err instanceof RangeError && err.code === 'UNKNOWN_PRESET',
    );
  }
  assert.throws(
    () => resolvePresetName('toString'),
    (err) => err.code === 'UNKNOWN_PRESET',
  );
});

test('serialization: roundtrip and invalid payloads', () => {
  const original = { letterSpacing: 0.03, lineHeight: 1.3, paragraphSpacing: 0.5 };
  const json = serializeTypography(original);
  assert.deepEqual(deserializeTypography(json), original);
  assert.equal(JSON.parse(json).version, 1);
  assert.deepEqual(deserializeTypography(JSON.stringify({ preset: 'title', lineHeight: 1.2 })), {
    ...PRESETS.title,
    lineHeight: 1.2,
  });
  assert.deepEqual(deserializeTypography('{}'), normalizeTypography());
  assert.throws(() => deserializeTypography('{bad'), (err) => err.code === 'INVALID_JSON');
  assert.throws(() => deserializeTypography('[]'), (err) => err.code === 'INVALID_SERIALIZED');
  assert.throws(() => deserializeTypography(123), (err) => err.code === 'INVALID_SERIALIZED');
});

test('measureTextLayout: empty text yields zeroed layout', () => {
  const layout = measureTextLayout({ text: '', fontSize: 40, lineCount: 3, paragraphCount: 2 });
  assert.equal(layout.charCount, 0);
  assert.equal(layout.lineCount, 0);
  assert.equal(layout.paragraphCount, 0);
  assert.equal(layout.estimatedWidth, 0);
  assert.equal(layout.totalHeight, 0);
  assert.deepEqual(layout.baselines, []);
  assert.deepEqual(layout.lines, []);
  assert.equal(layout.lineHeightPx, 40 * 1.4);
});

test('measureTextLayout: single line baseline and height', () => {
  const fontSize = 50;
  const layout = measureTextLayout({
    charCount: 10,
    fontSize,
    lineCount: 1,
    paragraphCount: 1,
    typography: { letterSpacing: 0, lineHeight: 1.2, paragraphSpacing: 0 },
  });
  assert.equal(layout.lineCount, 1);
  approx(layout.estimatedWidth, 10 * fontSize * METRICS.avgCharWidthEm);
  const expectedBaseline = (fontSize * 1.2 - fontSize) / 2 + fontSize * METRICS.ascentRatio;
  approx(layout.baselines[0], expectedBaseline);
  approx(layout.totalHeight, fontSize * 1.2);
  assert.equal(layout.lines[0].paragraphIndex, 0);
  assert.equal(layout.lines[0].top, 0);
  approx(layout.lines[0].bottom, fontSize * 1.2);
});
test('measureTextLayout: line height, letter spacing, and maxWidth', () => {
  const base = measureTextLayout({ charCount: 20, fontSize: 20, lineCount: 2, paragraphCount: 1 });
  const wider = measureTextLayout({
    charCount: 20,
    fontSize: 20,
    lineCount: 2,
    paragraphCount: 1,
    typography: { ...base.typography, letterSpacing: 0.2 },
  });
  assert.ok(wider.estimatedWidth > base.estimatedWidth);
  assert.ok(wider.estimatedWidth > 0);
  approx(base.estimatedWidth, 10 * 20 * (METRICS.avgCharWidthEm + 0));
  const capped = measureTextLayout({ charCount: 20, fontSize: 20, lineCount: 2, paragraphCount: 1, maxWidth: 50 });
  assert.equal(capped.estimatedWidth, 50);
  const taller = measureTextLayout({
    charCount: 20,
    fontSize: 20,
    lineCount: 2,
    paragraphCount: 1,
    typography: { letterSpacing: 0, lineHeight: 2, paragraphSpacing: 0 },
  });
  approx(taller.totalHeight, 2 * 40);
  approx(taller.baselines[1] - taller.baselines[0], 40);
});

test('measureTextLayout: paragraph spacing adds gaps between paragraphs', () => {
  const fontSize = 20;
  const layout = measureTextLayout({
    charCount: 60,
    fontSize,
    lineCount: 5,
    paragraphCount: 2,
    typography: { letterSpacing: 0, lineHeight: 1.5, paragraphSpacing: 1 },
  });
  const lh = fontSize * 1.5;
  const gap = fontSize * 1;
  assert.equal(layout.lineCount, 5);
  assert.equal(layout.paragraphCount, 2);
  assert.deepEqual(layout.lines.map((l) => l.paragraphIndex), [0, 0, 0, 1, 1]);
  approx(layout.baselines[1] - layout.baselines[0], lh);
  approx(layout.baselines[3] - layout.baselines[2], lh + gap);
  approx(layout.totalHeight, 5 * lh + gap);
  assert.equal(layout.baselines.length, 5);
});

test('measureTextLayout: paragraph count clamps to line count and handles uneven splits', () => {
  const clamped = measureTextLayout({ charCount: 10, fontSize: 10, lineCount: 1, paragraphCount: 4 });
  assert.equal(clamped.paragraphCount, 1);
  const uneven = measureTextLayout({
    charCount: 50,
    fontSize: 10,
    lineCount: 5,
    paragraphCount: 3,
    typography: { letterSpacing: 0, lineHeight: 1, paragraphSpacing: 0.5 },
  });
  assert.deepEqual(uneven.lines.map((l) => l.paragraphIndex), [0, 0, 1, 1, 2]);
  approx(uneven.totalHeight, 5 * 10 + 2 * 5);
  const zero = measureTextLayout({ charCount: 5, fontSize: 10, lineCount: 0, paragraphCount: 0 });
  assert.equal(zero.lineCount, 1);
  assert.equal(zero.paragraphCount, 1);
});

test('measureTextLayout: derives counts from text and rejects bad fontSize', () => {
  const layout = measureTextLayout({ text: 'ab\ncdef', fontSize: 20, typography: { lineHeight: 1, paragraphSpacing: 0, letterSpacing: 0 } });
  assert.equal(layout.charCount, 7);
  assert.equal(layout.lineCount, 2);
  assert.equal(layout.paragraphCount, 1);
  approx(layout.totalHeight, 2 * 20);
  assert.throws(
    () => measureTextLayout({ charCount: 1, fontSize: 0 }),
    (err) => err.code === 'INVALID_FONT_SIZE',
  );
  assert.throws(
    () => measureTextLayout({ charCount: 1, fontSize: Number.NaN }),
    (err) => err.code === 'INVALID_FONT_SIZE',
  );
});
