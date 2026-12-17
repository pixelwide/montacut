import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PALETTE, isValidColor, normalizeColor, createState, createLabel,
  renameLabel, removeLabel, applyLabel, clearLabel, undo, countByLabel,
  filterClips, getClipLabel, isHighlighted, serializeState, deserializeState,
  resetState,
} from './clip-color-label-ui.mjs';

const base = () => createState({
  sources: { c1: 's1', c2: 's1', c3: 's2', c4: 's3' },
});

test('default palette has valid unique labels', () => {
  const ids = new Set(DEFAULT_PALETTE.map((l) => l.id));
  assert.equal(ids.size, DEFAULT_PALETTE.length);
  for (const l of DEFAULT_PALETTE) {
    assert.ok(l.name);
    assert.ok(isValidColor(l.color));
  }
});

test('custom color validation and normalization', () => {
  assert.equal(isValidColor('#abc'), true);
  assert.equal(isValidColor('#A1B2C3'), true);
  assert.equal(isValidColor('#abcd'), false);
  assert.equal(isValidColor('red'), false);
  assert.equal(normalizeColor(' #ABC '), '#aabbcc');
  assert.equal(normalizeColor('#A1B2C3'), '#a1b2c3');
  assert.throws(() => normalizeColor('#12'));
});

test('createState rejects invalid labels and unknown assignments', () => {
  assert.throws(() => createState({ labels: [{ id: 'x', name: 'X', color: 'bad' }] }));
  assert.throws(() => createState({ labels: [{ id: 'x', name: '', color: '#fff' }] }));
  assert.throws(() => createState({ labels: [{ id: 'x', name: 'X', color: '#fff' }, { id: 'x', name: 'Y', color: '#000' }] }));
  assert.throws(() => createState({ assignments: { c1: 'nope' } }));
});

test('createLabel adds custom label with auto id', () => {
  const s0 = base();
  const { state, label } = createLabel(s0, { name: '커스텀', color: '#123' });
  assert.equal(label.id, 'custom-8');
  assert.equal(label.color, '#112233');
  assert.equal(state.labels[label.id].name, '커스텀');
  assert.equal(s0.labels[label.id], undefined);
  assert.throws(() => createLabel(state, { id: label.id, name: '중복', color: '#fff' }));
});

test('applyLabel single and bulk, then clear', () => {
  const s0 = base();
  const a = applyLabel(s0, ['c1'], 'red');
  assert.equal(a.state.assignments.c1, 'red');
  assert.equal(a.undo.changes.length, 1);
  const b = applyLabel(a.state, ['c1', 'c2', 'c3'], 'blue');
  assert.equal(b.state.assignments.c1, 'blue');
  assert.equal(b.state.assignments.c2, 'blue');
  assert.equal(b.state.assignments.c3, 'blue');
  assert.equal(b.undo.changes.length, 3);
  assert.equal(b.undo.changes.find((c) => c.clipId === 'c1').before, 'red');
  const c = clearLabel(b.state, ['c1', 'c2']);
  assert.deepEqual(c.state.assignments, { c3: 'blue' });
  assert.equal(c.undo.changes.length, 2);
});

test('empty selection is a no-op and unknown label is rejected', () => {
  const s0 = base();
  const empty = applyLabel(s0, [], 'red');
  assert.equal(empty.state, s0);
  assert.deepEqual(empty.undo.changes, []);
  assert.equal(applyLabel(s0, undefined, 'red').state, s0);
  assert.equal(clearLabel(s0, []).state, s0);
  assert.throws(() => applyLabel(s0, ['c1'], 'ghost'));
  assert.throws(() => applyLabel(s0, 'c1', 'red'), TypeError);
});

test('propagate applies to all clips sharing a source', () => {
  const s0 = base();
  const r = applyLabel(s0, ['c1'], 'green', { propagate: true });
  assert.deepEqual(r.state.assignments, { c1: 'green', c2: 'green' });
  assert.equal(r.undo.changes.length, 2);
  const r2 = applyLabel(s0, ['c4'], 'yellow', { propagate: true });
  assert.deepEqual(r2.state.assignments, { c4: 'yellow' });
  const r3 = applyLabel(s0, ['c1', 'c3'], 'purple', { propagate: true, sources: { c3: 's1' } });
  assert.deepEqual(r3.state.assignments, { c1: 'purple', c2: 'purple', c3: 'purple' });
});

test('renameLabel keeps assignments and validates input', () => {
  const s0 = applyLabel(base(), ['c1', 'c2'], 'red').state;
  const renamed = renameLabel(s0, 'red', '중요');
  assert.equal(renamed.labels.red.name, '중요');
  assert.equal(renamed.assignments.c1, 'red');
  assert.equal(renamed.assignments.c2, 'red');
  assert.throws(() => renameLabel(s0, 'ghost', 'X'));
  assert.throws(() => renameLabel(s0, 'red', '  '));
});

test('removeLabel clears its assignments only', () => {
  let s = applyLabel(base(), ['c1', 'c2'], 'red').state;
  s = applyLabel(s, ['c3'], 'blue').state;
  const removed = removeLabel(s, 'red');
  assert.equal(removed.labels.red, undefined);
  assert.deepEqual(removed.assignments, { c3: 'blue' });
  assert.throws(() => removeLabel(s, 'ghost'));
});

test('countByLabel aggregates per label and unlabeled clips', () => {
  let s = applyLabel(base(), ['c1', 'c2'], 'red').state;
  s = applyLabel(s, ['c3'], 'blue').state;
  const all = countByLabel(s);
  assert.equal(all.counts.red, 2);
  assert.equal(all.counts.blue, 1);
  assert.equal(all.counts.green, 0);
  assert.equal(all.total, 3);
  const scoped = countByLabel(s, ['c1', 'c2', 'c3', 'c4']);
  assert.equal(scoped.labeled, 3);
  assert.equal(scoped.unlabeled, 1);
  assert.equal(scoped.total, 4);
});

test('filterClips supports include, exclude, unlabeled and labeled modes', () => {
  let s = applyLabel(base(), ['c1', 'c2'], 'red').state;
  s = applyLabel(s, ['c3'], 'blue').state;
  const ids = ['c1', 'c2', 'c3', 'c4'];
  assert.deepEqual(filterClips(s, ids, { labelIds: ['red'] }), ['c1', 'c2']);
  assert.deepEqual(filterClips(s, ids, { mode: 'exclude', labelIds: ['red'] }), ['c3', 'c4']);
  assert.deepEqual(filterClips(s, ids, { mode: 'unlabeled' }), ['c4']);
  assert.deepEqual(filterClips(s, ids, {}), ['c1', 'c2', 'c3']);
  assert.throws(() => filterClips(s, ids, { labelIds: ['ghost'] }));
  assert.throws(() => filterClips(s, ids, { mode: 'bogus' }));
});

test('highlight and clip label lookup', () => {
  const s = applyLabel(base(), ['c1'], 'red').state;
  assert.deepEqual(getClipLabel(s, 'c1'), s.labels.red);
  assert.equal(getClipLabel(s, 'c4'), null);
  assert.equal(isHighlighted(s, 'c1', { labelIds: ['red'] }), true);
  assert.equal(isHighlighted(s, 'c4', { labelIds: ['red'] }), false);
  assert.equal(isHighlighted(s, 'c4', { mode: 'unlabeled' }), true);
});

test('serialize and deserialize round-trip', () => {
  let s = applyLabel(base(), ['c1', 'c2'], 'red', { propagate: true }).state;
  s = createLabel(s, { name: '커스텀', color: '#AbC' }).state;
  s = applyLabel(s, ['c3'], 'custom-8').state;
  const restored = deserializeState(serializeState(s));
  assert.deepEqual(restored, s);
  assert.throws(() => deserializeState('{bad json'));
  assert.throws(() => deserializeState(JSON.stringify({ version: 2, labels: [] })));
  assert.throws(() => deserializeState(JSON.stringify({ version: 1, labels: [], assignments: { c1: 'ghost' } })));
});

test('undo restores before values and skips conflicting newer edits', () => {
  const s0 = base();
  const first = applyLabel(s0, ['c1', 'c2'], 'red');
  const second = applyLabel(first.state, ['c1'], 'blue');
  const backOne = undo(second.state, second.undo);
  assert.equal(backOne.assignments.c1, 'red');
  assert.equal(backOne.assignments.c2, 'red');
  const backTwo = undo(backOne, first.undo);
  assert.deepEqual(backTwo.assignments, {});
  // after undo, stale undo info does not clobber newer state
  const third = applyLabel(first.state, ['c2'], 'green');
  const stale = undo(third.state, first.undo);
  assert.equal(stale.assignments.c2, 'green');
  assert.equal(stale.assignments.c1, undefined);
  assert.equal(undo(s0, { op: 'apply', changes: [] }), s0);
  assert.throws(() => undo(s0, null), TypeError);
});

test('resetState clears assignments and optionally labels', () => {
  const s = applyLabel(base(), ['c1', 'c2'], 'red', { propagate: true }).state;
  const kept = resetState(s);
  assert.deepEqual(kept.assignments, {});
  assert.deepEqual(kept.sources, {});
  assert.deepEqual(kept.labels, s.labels);
  const fresh = resetState(s, { keepLabels: false });
  assert.deepEqual(Object.keys(fresh.labels), DEFAULT_PALETTE.map((l) => l.id));
});
