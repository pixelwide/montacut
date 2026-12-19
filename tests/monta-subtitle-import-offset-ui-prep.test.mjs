import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFSET_SCHEMA, OffsetInputError, validateCues, previewOffset,
  createOffsetCommand, serializeCommand, parseCommand, applyOffsetCommand,
  serializeCues, parseCues,
} from '../src/modules/monta-subtitle-import-offset-ui-prep.mjs';

const cues = [
  { id: 'a', start: 1000, end: 2000, text: 'one' },
  { id: 'b', start: 2500, end: 3500, text: 'two' },
  { id: 'c', start: 4000, end: 5000, text: 'three' },
];

test('previewOffset shifts all cues and reports diff', () => {
  const r = previewOffset(cues, { offsetMs: 500 });
  assert.equal(r.changedCount, 3);
  assert.deepEqual(r.cues.map((c) => [c.start, c.end]), [[1500, 2500], [3000, 4000], [4500, 5500]]);
  assert.equal(r.diff[0].startBefore, 1000);
  assert.equal(r.diff[0].startAfter, 1500);
  assert.equal(r.clampedCount, 0);
  assert.deepEqual(r.warnings, []);
  assert.equal(cues[0].start, 1000, 'input not mutated');
});

test('previewOffset shifts only selected cue ids/indices', () => {
  const r = previewOffset(cues, { offsetMs: 100, target: ['b', 2] });
  assert.equal(r.changedCount, 2);
  assert.deepEqual(r.cues.map((c) => c.start), [1000, 2600, 4100]);
  assert.deepEqual(r.diff.map((d) => d.id), ['b', 'c']);
  assert.equal(previewOffset(cues, { offsetMs: 0 }).changedCount, 0);
  assert.equal(previewOffset(cues, { offsetMs: 100, target: [] }).changedCount, 0);
});

test('negative shift clamps at zero and preserves duration', () => {
  const r = previewOffset(cues, { offsetMs: -1500 });
  assert.deepEqual(r.cues.map((c) => [c.start, c.end]), [[0, 1000], [1000, 2000], [2500, 3500]]);
  assert.equal(r.clampedCount, 1);
  assert.equal(r.diff[0].clamped, true);
  assert.equal(r.diff[0].endAfter, 1000);
  const far = previewOffset(cues, { offsetMs: -99999 });
  assert.deepEqual(far.cues.map((c) => [c.start, c.end]), [[0, 1000], [0, 1000], [0, 1000]]);
  assert.ok(far.cues.every((c) => c.start >= 0 && c.end >= c.start));
});

test('order is preserved and overlap warnings distinguish new overlaps', () => {
  const r = previewOffset(cues, { offsetMs: 600, target: ['a'] });
  assert.deepEqual(r.cues.map((c) => c.id), ['a', 'b', 'c']);
  assert.equal(r.warnings.length, 1);
  assert.deepEqual(r.warnings[0].ids, ['a', 'b']);
  assert.equal(r.warnings[0].overlapMs, 100);
  assert.equal(r.warnings[0].newlyIntroduced, true);
  const existing = previewOffset([
    { id: 'x', start: 0, end: 2000 },
    { id: 'y', start: 1000, end: 3000 },
  ], { offsetMs: 100 });
  assert.equal(existing.warnings[0].newlyIntroduced, false);
});

test('command serialization roundtrip works for all and selected targets', () => {
  const cmd = createOffsetCommand({ offsetMs: -250, target: ['a', 2] });
  assert.equal(cmd.schema, OFFSET_SCHEMA);
  const json = serializeCommand(cmd);
  assert.deepEqual(parseCommand(json), cmd);
  assert.deepEqual(parseCommand(cmd), cmd);
  assert.deepEqual(parseCommand(serializeCommand(createOffsetCommand({ offsetMs: 10 }))).target, 'all');
  const applied = applyOffsetCommand(cues, json);
  assert.equal(applied.changedCount, 2);
  assert.equal(applied.cues[1].start, 2500);
});

test('cue serialization roundtrip keeps order and text', () => {
  const json = serializeCues(cues);
  const parsed = parseCues(json);
  assert.deepEqual(parsed, cues);
  assert.deepEqual(parseCues(cues), cues);
  assert.equal(parseCues([{ start: 0, end: 1 }])[0].id, 'c0');
});

test('invalid cue input is rejected', () => {
  assert.throws(() => validateCues(null), OffsetInputError);
  assert.throws(() => validateCues([{ start: NaN, end: 1 }]), /finite/);
  assert.throws(() => validateCues([{ start: -1, end: 1 }]), /0 <= start/);
  assert.throws(() => validateCues([{ start: 5, end: 1 }]), /0 <= start/);
  assert.throws(() => validateCues([{ id: 'a', start: 0, end: 1 }, { id: 'a', start: 2, end: 3 }]), /duplicate/);
  assert.throws(() => validateCues([{ start: 0, end: 1, text: 3 }]), /text/);
  assert.throws(() => parseCues('{bad'), /valid JSON/);
});

test('invalid offset/target/command input is rejected', () => {
  assert.throws(() => previewOffset(cues, { offsetMs: Infinity }), /finite/);
  assert.throws(() => previewOffset(cues, {}), /finite/);
  assert.throws(() => previewOffset(cues, { offsetMs: 1, target: 'a' }), /target/);
  assert.throws(() => previewOffset(cues, { offsetMs: 1, target: [9] }), /out of range/);
  assert.throws(() => previewOffset(cues, { offsetMs: 1, target: ['zz'] }), /unknown/);
  assert.throws(() => parseCommand('not json'), /valid JSON/);
  assert.throws(() => parseCommand('{"schema":"other","offsetMs":1}'), /schema/);
  assert.throws(() => parseCommand({ schema: OFFSET_SCHEMA, offsetMs: 1, extra: true }), /unknown/);
  assert.throws(() => parseCommand({ schema: OFFSET_SCHEMA, offsetMs: NaN }), /finite/);
  assert.throws(() => parseCommand({ schema: OFFSET_SCHEMA, offsetMs: 1, target: [-1] }), /target/);
  assert.throws(() => parseCommand({ schema: OFFSET_SCHEMA, offsetMs: 1, target: [1.5] }), /target/);
  assert.throws(() => createOffsetCommand(), /finite/);
});
