import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMAND_TYPE, STYLE_FIELDS, FONT_SIZE_RANGE, validateStyle,
  buildBatchCommand, applyBatchStyle, serializeCommand, deserializeCommand,
} from '../src/modules/monta-subtitle-style-batch-ui-prep.mjs';
const baseStyle = () => ({
  fontSize: 32, textColor: '#ffffff', backgroundColor: '#000000cc', position: 'bottom-center',
});
const cue = (id, extra = {}) => ({ id, style: baseStyle(), ...extra });
const patch = () => ({ fontSize: 40, textColor: '#FFE14D', backgroundColor: '#11223399', position: 'top-center' });
test('validateStyle accepts full/partial styles and normalizes hex to lowercase', () => {
  assert.deepEqual(validateStyle(patch()), {
    fontSize: 40, textColor: '#ffe14d', backgroundColor: '#11223399', position: 'top-center',
  });
  assert.deepEqual(validateStyle({ textColor: '#ABCDEF' }, { partial: true }), { textColor: '#abcdef' });
  assert.deepEqual(validateStyle({}, { partial: true }), {});
  assert.deepEqual(STYLE_FIELDS, ['fontSize', 'textColor', 'backgroundColor', 'position']);
});
test('validateStyle rejects bad colors, sizes, positions, unknown and missing fields', () => {
  assert.throws(() => validateStyle({ ...baseStyle(), textColor: 'red' }), TypeError);
  assert.throws(() => validateStyle({ ...baseStyle(), backgroundColor: '#fff' }), TypeError);
  assert.throws(() => validateStyle({ ...baseStyle(), textColor: 123 }), TypeError);
  assert.throws(() => validateStyle({ ...baseStyle(), fontSize: FONT_SIZE_RANGE.min - 1 }), RangeError);
  assert.throws(() => validateStyle({ ...baseStyle(), fontSize: FONT_SIZE_RANGE.max + 1 }), RangeError);
  assert.throws(() => validateStyle({ ...baseStyle(), fontSize: '32' }), RangeError);
  assert.throws(() => validateStyle({ ...baseStyle(), fontSize: NaN }), RangeError);
  assert.throws(() => validateStyle({ ...baseStyle(), position: 'center' }), RangeError);
  assert.throws(() => validateStyle({ ...baseStyle(), bold: true }), TypeError);
  assert.throws(() => validateStyle({ fontSize: 32 }), TypeError);
  assert.throws(() => validateStyle(null), TypeError);
});
test('buildBatchCommand validates scope, patch, and preserveOverrides', () => {
  const cmd = buildBatchCommand({ scope: { type: 'all' }, style: { fontSize: 40 } });
  assert.equal(cmd.type, COMMAND_TYPE);
  assert.equal(cmd.preserveOverrides, true);
  assert.deepEqual(cmd.style, { fontSize: 40 });
});
test('selected scope requires unique non-empty ids and rejects unknown scope types', () => {
  assert.throws(() => buildBatchCommand({ scope: { type: 'selected', cueIds: ['a', 'a'] }, style: { fontSize: 40 } }), RangeError);
  assert.throws(() => buildBatchCommand({ scope: { type: 'selected', cueIds: [''] }, style: { fontSize: 40 } }), TypeError);
  assert.throws(() => buildBatchCommand({ scope: { type: 'selected', cueIds: 'a' }, style: { fontSize: 40 } }), TypeError);
  assert.throws(() => buildBatchCommand({ scope: { type: 'range' }, style: { fontSize: 40 } }), RangeError);
  assert.throws(() => buildBatchCommand({ scope: { type: 'all' }, style: {} }), RangeError);
  assert.throws(() => buildBatchCommand({ scope: { type: 'all' }, style: { fontSize: 40 }, preserveOverrides: 'yes' }), TypeError);
  const empty = buildBatchCommand({ scope: { type: 'selected', cueIds: [] }, style: { fontSize: 40 } });
  assert.deepEqual(empty.scope, { type: 'selected', cueIds: [] });
});
test('all scope applies patch to every cue and preserves individual overrides', () => {
  const cues = [
    cue('c1'),
    cue('c2', { overrides: { textColor: '#ff0000', fontSize: 24 } }),
  ];
  const result = applyBatchStyle(cues, buildBatchCommand({ scope: { type: 'all' }, style: patch() }));
  assert.equal(result.summary.targeted, 2);
  assert.equal(result.summary.matched, 2);
  assert.equal(result.summary.changed, 2);
  assert.deepEqual(result.cues[0], { id: 'c1', style: validateStyle(patch()), overrides: {} });
  // base style updated, but overridden fields still win in effective style
  assert.equal(result.cues[1].style.textColor, '#ffe14d');
  assert.deepEqual(result.cues[1].overrides, { textColor: '#ff0000', fontSize: 24 });
  const change = result.changes.find((c) => c.cueId === 'c2');
  assert.deepEqual(change.before, { ...baseStyle(), textColor: '#ff0000', fontSize: 24 });
  assert.equal(change.after.textColor, '#ff0000');
  assert.equal(change.after.fontSize, 24);
  assert.equal(change.after.backgroundColor, '#11223399');
  assert.deepEqual(change.maskedFields, ['fontSize', 'textColor']);
  assert.equal(change.overridesCleared, false);
  // original cues are not mutated
  assert.equal(cues[0].style.fontSize, 32);
});
test('selected scope only changes selected cues and reports missing ids', () => {
  const cues = [cue('a'), cue('b'), cue('c')];
  const cmd = buildBatchCommand({
    scope: { type: 'selected', cueIds: ['b', 'zzz'] },
    style: { fontSize: 48, position: 'bottom-right' },
  });
  const result = applyBatchStyle(cues, cmd);
  assert.equal(result.summary.matched, 1);
  assert.deepEqual(result.summary.missingIds, ['zzz']);
  assert.equal(result.cues[0].style.fontSize, 32);
  assert.equal(result.cues[1].style.fontSize, 48);
  assert.equal(result.cues[1].style.position, 'bottom-right');
  assert.equal(result.cues[2].style.fontSize, 32);
  assert.deepEqual(result.changes.map((c) => c.cueId), ['b']);
  assert.deepEqual(result.changes[0].changedFields, ['fontSize', 'position']);
});
test('preserveOverrides:false clears overrides so batch style fully applies', () => {
  const cues = [cue('c1', { overrides: { textColor: '#ff0000', position: 'top-left' } })];
  const cmd = buildBatchCommand({
    scope: { type: 'all' },
    style: { textColor: '#00ff00', position: 'middle-center' },
    preserveOverrides: false,
  });
  const result = applyBatchStyle(cues, cmd);
  assert.deepEqual(result.cues[0].overrides, {});
  assert.equal(result.cues[0].style.textColor, '#00ff00');
  assert.equal(result.changes[0].after.textColor, '#00ff00');
  assert.equal(result.changes[0].after.position, 'middle-center');
  assert.deepEqual(result.changes[0].maskedFields, []);
  assert.equal(result.changes[0].overridesCleared, true);
});
test('no-op application reports no changes', () => {
  const cues = [cue('c1')];
  const result = applyBatchStyle(cues, buildBatchCommand({
    scope: { type: 'all' },
    style: { fontSize: 32, textColor: '#FFFFFF' },
  }));
  assert.deepEqual(result.changes, []);
  assert.equal(result.summary.changed, 0);
  assert.equal(result.summary.unchanged, 1);
});
test('invalid cues and commands are rejected', () => {
  const cmd = buildBatchCommand({ scope: { type: 'all' }, style: { fontSize: 40 } });
  assert.throws(() => applyBatchStyle('nope', cmd), TypeError);
  assert.throws(() => applyBatchStyle([cue('a'), cue('a')], cmd), RangeError);
  assert.throws(() => applyBatchStyle([{ id: 'a', style: { ...baseStyle(), textColor: 'blue' } }], cmd), TypeError);
  assert.throws(() => applyBatchStyle([{ id: '', style: baseStyle() }], cmd), TypeError);
  assert.throws(() => applyBatchStyle([cue('a')], { ...cmd, version: 2 }), RangeError);
});
test('serialize/deserialize roundtrip yields the same application result', () => {
  const cues = [cue('c1', { overrides: { fontSize: 20 } }), cue('c2')];
  const cmd = buildBatchCommand({
    scope: { type: 'selected', cueIds: ['c1', 'c2'] },
    style: patch(),
    preserveOverrides: false,
  });
  const raw = serializeCommand(cmd);
  assert.equal(typeof raw, 'string');
  const restored = deserializeCommand(raw);
  assert.deepEqual(restored, cmd);
  assert.deepEqual(applyBatchStyle(cues, restored), applyBatchStyle(cues, cmd));
});
test('deserialize rejects malformed JSON and bad payloads', () => {
  assert.throws(() => deserializeCommand('{bad'), SyntaxError);
  assert.throws(() => deserializeCommand(42), TypeError);
  assert.throws(() => deserializeCommand(JSON.stringify({ ...buildBatchCommand({ scope: { type: 'all' }, style: { fontSize: 40 } }), version: 9 })), RangeError);
  assert.throws(() => serializeCommand({ type: COMMAND_TYPE, version: 1, scope: { type: 'all' }, style: { textColor: 'x' } }), TypeError);
});
