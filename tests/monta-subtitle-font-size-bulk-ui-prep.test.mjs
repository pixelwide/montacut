import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMAND_TYPE, DEFAULT_OPTIONS, createScaleCommand, createAbsoluteCommand,
  validateCommand, applyCommand, fontSizeToScreenRatio, serializeCommand, deserializeCommand,
} from '../src/modules/monta-subtitle-font-size-bulk-ui-prep.mjs';

const cues = () => [
  { id: 'c1', fontSize: 30, lineCount: 1 },
  { id: 'c2', fontSize: 40, offset: 4, lineCount: 2 },
];

test('scale command adjusts sizes and clamps to min/max', () => {
  const res = applyCommand(createScaleCommand({ cues: cues(), factor: 1.5, minFontSize: 20, maxFontSize: 55 }));
  assert.equal(res.type, COMMAND_TYPE);
  assert.deepEqual(res.changes.map((c) => [c.id, c.before, c.after]), [['c1', 30, 45], ['c2', 40, 55]]);
  assert.equal(res.changes[0].clamped, false);
  assert.equal(res.changes[1].clamped, true);
});
test('scale command clamps at min font size and rounds', () => {
  const res = applyCommand(createScaleCommand({
    cues: [{ id: 'a', fontSize: 15 }, { id: 'b', fontSize: 21 }], factor: 0.5, minFontSize: 10,
  }));
  assert.deepEqual(res.changes.map((c) => c.after), [10, 11]);
});
test('absolute command sets sizes with clamp', () => {
  const res = applyCommand(createAbsoluteCommand({
    cues: [{ id: 'a', fontSize: 20 }, { id: 'b', fontSize: 70 }], fontSize: 36, minFontSize: 24, maxFontSize: 64,
  }));
  assert.deepEqual(res.changes.map((c) => c.after), [36, 36]);
  const clamped = applyCommand(createAbsoluteCommand({
    cues: [{ id: 'a', fontSize: 20 }], fontSize: 90, maxFontSize: 64,
  }));
  assert.equal(clamped.changes[0].after, 64);
  assert.equal(clamped.changes[0].clamped, true);
});
test('preserveOffsets keeps per-cue offset relative to scaled base', () => {
  const kept = applyCommand(createScaleCommand({ cues: cues(), factor: 2, preserveOffsets: true }));
  assert.deepEqual(kept.changes.map((c) => c.after), [60, 76]); // c2: base 36 * 2 + 4
  const dropped = applyCommand(createScaleCommand({ cues: cues(), factor: 2, preserveOffsets: false }));
  assert.deepEqual(dropped.changes.map((c) => c.after), [60, 80]);
});
test('absolute mode honors offsets when preserved and drops them otherwise', () => {
  const kept = applyCommand(createAbsoluteCommand({ cues: cues(), fontSize: 30, preserveOffsets: true }));
  assert.deepEqual(kept.changes.map((c) => c.after), [30, 34]);
  const dropped = applyCommand(createAbsoluteCommand({ cues: cues(), fontSize: 30, preserveOffsets: false }));
  assert.deepEqual(dropped.changes.map((c) => c.after), [30, 30]);
});
test('screen height ratio conversion and safe-area warnings', () => {
  assert.equal(fontSizeToScreenRatio(32, 720, { lineHeightRatio: 1.25, lineCount: 1 }), 32 * 1.25 / 720);
  assert.equal(fontSizeToScreenRatio(40, 1000, { lineHeightRatio: 1, lineCount: 2 }), 0.08);
  const res = applyCommand(createAbsoluteCommand({
    cues: [{ id: 'safe', fontSize: 30, lineCount: 1 }, { id: 'tall', fontSize: 30, lineCount: 4 }],
    fontSize: 60, screenHeight: 360, safeAreaRatio: 0.8, lineHeightRatio: 1.25,
  }));
  assert.equal(res.safeAreaRatio, 0.8);
  assert.equal(res.changes[0].screenRatio, 60 * 1.25 / 360);
  assert.equal(res.changes[0].exceedsSafeArea, false);
  assert.equal(res.changes[1].exceedsSafeArea, true);
  assert.deepEqual(res.overSafeAreaIds, ['tall']);
  assert.equal(res.warnings[0].id, 'tall');
  assert.equal(res.warnings[0].lineCount, 4);
});
test('text wrapping increases line count and can trigger safe-area warning', () => {
  const res = applyCommand(createAbsoluteCommand({
    cues: [{ id: 'wrap', fontSize: 32, text: 'a'.repeat(60) }],
    fontSize: 64, screenHeight: 360, safeAreaRatio: 0.5,
  }));
  // at 64px capacity per line is floor(24 * 32/64) = 12 => 5 lines
  assert.equal(res.changes[0].lineCount, 5);
  assert.equal(res.changes[0].exceedsSafeArea, true);
  const explicit = applyCommand(createAbsoluteCommand({
    cues: [{ id: 'x', fontSize: 32, text: 'a\nb' }], fontSize: 32,
  }));
  assert.equal(explicit.changes[0].lineCount, 2);
});
test('ratio is null when screenHeight is omitted', () => {
  const res = applyCommand(createScaleCommand({ cues: cues(), factor: 1 }));
  assert.equal(res.changes[0].screenRatio, null);
  assert.equal(res.changes[0].exceedsSafeArea, false);
  assert.deepEqual(res.warnings, []);
});
test('serialization roundtrip preserves command and behavior', () => {
  const cmd = createScaleCommand({
    cues: cues(), factor: 1.1, minFontSize: 16, maxFontSize: 80, preserveOffsets: false,
    lineHeightRatio: 1.3, safeAreaRatio: 0.7, screenHeight: 900,
  });
  const restored = deserializeCommand(serializeCommand(cmd));
  assert.deepEqual(restored, validateCommand(cmd));
  assert.deepEqual(applyCommand(restored), applyCommand(cmd));
  assert.equal(DEFAULT_OPTIONS.preserveOffsets, true);
});
test('deserialize rejects bad JSON and non-string input', () => {
  assert.throws(() => deserializeCommand('{oops'), SyntaxError);
  assert.throws(() => deserializeCommand(42), TypeError);
});
test('invalid commands and cues are rejected', () => {
  assert.throws(() => validateCommand(null), TypeError);
  assert.throws(() => validateCommand({ type: 'other', mode: 'scale', factor: 1, cues: cues() }), TypeError);
  assert.throws(() => createScaleCommand({ cues: cues(), factor: 0 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: cues(), factor: Number.NaN }), RangeError);
  assert.throws(() => createScaleCommand({ cues: [], factor: 1 }), TypeError);
  assert.throws(() => createAbsoluteCommand({ cues: cues(), fontSize: -5 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: cues(), factor: 1, minFontSize: 90, maxFontSize: 20 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: cues(), factor: 1, preserveOffsets: 'yes' }), TypeError);
  assert.throws(() => createScaleCommand({ cues: cues(), factor: 1, safeAreaRatio: 2 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: cues(), factor: 1, screenHeight: 0 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: [{ id: 'a', fontSize: 20 }, { id: 'a', fontSize: 30 }], factor: 1 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: [{ id: '', fontSize: 20 }], factor: 1 }), TypeError);
  assert.throws(() => createScaleCommand({ cues: [{ id: 'a', fontSize: 0 }], factor: 1 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: [{ id: 'a', fontSize: 20, lineCount: 1.5 }], factor: 1 }), RangeError);
  assert.throws(() => createScaleCommand({ cues: [{ id: 'a', fontSize: 20, text: 123 }], factor: 1 }), TypeError);
  assert.throws(() => fontSizeToScreenRatio(32, 0), RangeError);
  assert.throws(() => fontSizeToScreenRatio(32, 720, { lineCount: 0 }), RangeError);
});
