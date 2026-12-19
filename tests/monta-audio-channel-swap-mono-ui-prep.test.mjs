import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERSION,
  OPS,
  normalizeSettings,
  resolveRecipe,
  toRecipe,
  buildChannelMatrix,
  applyMatrix,
  serialize,
  deserialize,
} from '../src/modules/monta-audio-channel-swap-mono-ui-prep.mjs';

const identity = (n) => Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (r === c ? 1 : 0)));

test('identity mapping preserves all channels', () => {
  for (const n of [1, 2, 6]) {
    const b = buildChannelMatrix(n, {});
    assert.equal(b.sourceChannels, n);
    assert.equal(b.outputChannels, n);
    assert.deepEqual(b.matrix, identity(n));
  }
  assert.deepEqual(normalizeSettings(), { swap: false, mono: false, only: null });
  assert.deepEqual(OPS, ['swap', 'mono', 'left', 'right']);
});

test('swap swaps only the first two channels', () => {
  assert.deepEqual(buildChannelMatrix(2, { swap: true }).matrix, [[0, 1], [1, 0]]);
  const b6 = buildChannelMatrix(6, { swap: true });
  assert.equal(b6.outputChannels, 6);
  assert.deepEqual(b6.matrix[0], [0, 1, 0, 0, 0, 0]);
  assert.deepEqual(b6.matrix[1], [1, 0, 0, 0, 0, 0]);
  assert.deepEqual(b6.matrix.slice(2), identity(6).slice(2));
  assert.throws(() => buildChannelMatrix(1, { swap: true }), /swap/);
});

test('mono downmix averages every source channel', () => {
  const b2 = buildChannelMatrix(2, { mono: true });
  assert.equal(b2.outputChannels, 1);
  assert.deepEqual(b2.matrix, [[0.5, 0.5]]);
  const b6 = buildChannelMatrix(6, { mono: true });
  assert.equal(b6.matrix.length, 1);
  assert.ok(b6.matrix[0].every((w) => Math.abs(w - 1 / 6) < 1e-12));
  assert.deepEqual(buildChannelMatrix(1, { mono: true }).matrix, [[1]]);
});

test('left/right only selects one channel and rejects mono sources', () => {
  assert.deepEqual(buildChannelMatrix(2, { only: 'left' }).matrix, [[1, 0]]);
  assert.deepEqual(buildChannelMatrix(2, { only: 'right' }).matrix, [[0, 1]]);
  assert.equal(buildChannelMatrix(2, { only: 'left' }).outputChannels, 1);
  assert.deepEqual(buildChannelMatrix(4, { only: 'right' }).matrix, [[0, 1, 0, 0]]);
  assert.throws(() => buildChannelMatrix(1, { only: 'left' }), /left/);
  assert.throws(() => buildChannelMatrix(1, { only: 'right' }), /right/);
});

test('combination rules: swap then only, conflicts rejected', () => {
  assert.deepEqual(buildChannelMatrix(2, { swap: true, only: 'left' }).matrix, [[0, 1]]);
  assert.deepEqual(buildChannelMatrix(2, { swap: true, only: 'right' }).matrix, [[1, 0]]);
  assert.throws(() => normalizeSettings({ mono: true, only: 'left' }), /conflict/);
  assert.throws(() => normalizeSettings({ swap: true, mono: true }), /conflict/);
  assert.throws(() => normalizeSettings({ only: 'both' }), /only/);
  assert.throws(() => normalizeSettings({ gain: 1 }), /unknown/);
  assert.throws(() => normalizeSettings({ swap: 'yes' }), /boolean/);
  assert.throws(() => normalizeSettings([]), /object/);
});

test('source channel validation', () => {
  for (const bad of [0, -1, 1.5]) assert.throws(() => buildChannelMatrix(bad, {}), /positive integer/);
  for (const bad of [NaN, Infinity, '2', null]) assert.throws(() => buildChannelMatrix(bad, {}), /finite number/);
});

test('applyMatrix applies mapping weights to sample frames', () => {
  const stereo = [[1, 2, 3], [10, 20, 30]];
  assert.deepEqual(applyMatrix(stereo, buildChannelMatrix(2, { swap: true })), [[10, 20, 30], [1, 2, 3]]);
  assert.deepEqual(applyMatrix(stereo, buildChannelMatrix(2, { mono: true })), [[5.5, 11, 16.5]]);
  assert.deepEqual(applyMatrix(stereo, buildChannelMatrix(2, { only: 'left' })), [[1, 2, 3]]);
  const six = Array.from({ length: 6 }, (_, i) => [i, i * 2]);
  assert.deepEqual(applyMatrix(six, buildChannelMatrix(6, { mono: true })), [[2.5, 5]]);
  assert.throws(() => applyMatrix([[1]], buildChannelMatrix(2, {})), /expected 2/);
  assert.throws(() => applyMatrix([[1, 2], [3]], buildChannelMatrix(2, {})), /same length/);
});

test('recipe ops resolve to the same settings and round-trip', () => {
  assert.deepEqual(resolveRecipe(['swap']), { swap: true, mono: false, only: null });
  assert.deepEqual(resolveRecipe(['swap', { op: 'left' }]), { swap: true, mono: false, only: 'left' });
  assert.deepEqual(resolveRecipe([{ op: 'mono' }]), { swap: false, mono: true, only: null });
  assert.deepEqual(resolveRecipe([]), { swap: false, mono: false, only: null });
  assert.deepEqual(toRecipe({ swap: true, only: 'right' }), ['swap', 'right']);
  assert.deepEqual(toRecipe({ mono: true }), ['mono']);
  assert.deepEqual(
    buildChannelMatrix(2, resolveRecipe(['swap', 'left'])).matrix,
    buildChannelMatrix(2, { swap: true, only: 'left' }).matrix,
  );
  assert.throws(() => resolveRecipe(['left', 'right']), /conflict/);
  assert.throws(() => resolveRecipe(['swap', 'mono']), /conflict/);
  assert.throws(() => resolveRecipe(['mono', 'left']), /conflict/);
  assert.throws(() => resolveRecipe(['reverse']), /unknown recipe op/);
  assert.throws(() => resolveRecipe('swap'), /array/);
  assert.throws(() => resolveRecipe([42]), /string or/);
});

test('serialize/deserialize round-trip and validation', () => {
  for (const s of [{}, { swap: true }, { mono: true }, { only: 'left' }, { swap: true, only: 'right' }]) {
    const text = serialize(s);
    assert.equal(JSON.parse(text).version, VERSION);
    assert.deepEqual(deserialize(text), normalizeSettings(s));
    assert.equal(serialize(deserialize(text)), text);
  }
  assert.throws(() => deserialize('not json'), /JSON/);
  assert.throws(() => deserialize(JSON.stringify({ version: 2, settings: {} })), /version/);
  assert.throws(() => deserialize(JSON.stringify({ version: 1, settings: {}, extra: 1 })), /unknown field/);
  assert.throws(() => deserialize(JSON.stringify({ version: 1, settings: { mono: true, only: 'left' } })), /conflict/);
  assert.throws(() => deserialize(123), /string/);
});

test('normalizeSettings returns a fresh copy without mutating input', () => {
  const input = { swap: true, only: 'left' };
  const out = normalizeSettings(input);
  assert.notEqual(out, input);
  out.swap = false;
  assert.equal(input.swap, true);
  assert.deepEqual(toRecipe({ swap: false }), []);
});
