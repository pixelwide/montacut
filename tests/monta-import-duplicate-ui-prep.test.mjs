import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHOICES, COMMANDS, PLATFORM_RULES, STATE_VERSION, buildPlan, classifyImport, createImportState,
  deserializeImportState, executeCommand, getMissingChoices, normalizePath, runRecipe,
  serializeImportState, setAllChoices, setChoice,
} from '../src/modules/monta-import-duplicate-ui-prep.mjs';

const file = (id, path, size, mtimeMs) => ({ id, path, size, mtimeMs });
const existing = [
  file('e-used', '/Volumes/Media/Clip.MOV', 1000, 100), file('e-unused', '/Volumes/Media/Unused.mp4', 2000, 200),
  file('e-keep', '/Volumes/Media/Keep.mp4', 2500, 250), file('e-modified', '/Volumes/Media/Modified.mp4', 3000, 300), file('e-time', '/Volumes/Media/Time.mp4', 3500, 350),
];
const clips = [{ id: 'c1', mediaId: 'e-used' }, { id: 'c2', mediaId: 'e-used' }];
const incoming = [
  file('in-replace', '/volumes/media/clip.mov', 1000, 100), file('in-skip', '/Volumes/Media/Unused.mp4', 2000, 200),
  file('in-keep', '/Volumes/Media/Keep.mp4', 2500, 250), file('in-new', '/Volumes/Media/New.mp4', 4000, 400),
  file('in-changed-size', '/Volumes/Media/Modified.mp4', 3001, 300), file('in-changed-time', '/Volumes/Media/Time.mp4', 3500, 351),
];
const pool = { existing, incoming, clips };

test('Mac path boundary normalizes unicode, case, and separators', () => {
  assert.equal(PLATFORM_RULES.darwin.baseline, true);
  assert.equal(normalizePath('/Users//Me/Clips/Cafe\u0301.MOV'), '/users/me/clips/caf\u00e9.mov');
  assert.equal(normalizePath('C:\\Media\\Clip.MP4'), 'c:/media/clip.mp4');
  assert.equal(normalizePath('/'), '/');
  assert.throws(() => normalizePath('/a', 'win32'), /unsupported platform/); assert.throws(() => normalizePath('   '), /non-empty/);
});

test('detects duplicates only when normalized path, size, and mtimeMs all match', () => {
  const result = classifyImport(pool);
  assert.equal(result.platform, 'darwin');
  const summary = result.items.map((i) => [i.id, i.status, i.existingId]);
  assert.deepEqual(summary, [
    ['in-replace', 'duplicate', 'e-used'], ['in-skip', 'duplicate', 'e-unused'],
    ['in-keep', 'duplicate', 'e-keep'], ['in-new', 'new', null],
    ['in-changed-size', 'new', null], ['in-changed-time', 'new', null],
  ]);
});

test('choices cover only duplicates and reject invalid updates', () => {
  const state = createImportState(pool);
  assert.equal(state.version, STATE_VERSION);
  assert.deepEqual(state.choices, { 'in-replace': null, 'in-skip': null, 'in-keep': null });
  assert.deepEqual(getMissingChoices(state), ['in-replace', 'in-skip', 'in-keep']);
  assert.throws(() => setChoice(state, 'in-new', 'skip'), /not a duplicate/);
  assert.throws(() => setChoice(state, 'in-replace', 'merge'), /choice must be one of/);
  assert.throws(() => setChoice(state, 'ghost', 'skip'), /not a duplicate/);
  assert.throws(() => setChoice(state, '', 'skip'), /itemId/);
  const next = setChoice(state, 'in-replace', 'replace');
  assert.equal(next.choices['in-replace'], 'replace'); assert.equal(state.choices['in-replace'], null);
  assert.deepEqual(CHOICES, ['skip', 'replace', 'keep-both']);
});

test('batch choice applies to every duplicate without touching new items', () => {
  const state = createImportState(pool);
  const all = setAllChoices(state, 'keep-both');
  assert.deepEqual(all.choices, { 'in-replace': 'keep-both', 'in-skip': 'keep-both', 'in-keep': 'keep-both' });
  assert.deepEqual(getMissingChoices(all), []); assert.equal(state.choices['in-skip'], null);
  assert.throws(() => setAllChoices(state, null), /choice must be one of/);
});

test('plan requires all choices and applies skip, replace, keep-both, and new imports', () => {
  let state = createImportState(pool);
  assert.throws(() => buildPlan(state), /missing choices for: in-replace, in-skip, in-keep/);
  state = setChoice(setChoice(setChoice(state, 'in-replace', 'replace'), 'in-skip', 'skip'), 'in-keep', 'keep-both');
  const plan = buildPlan(state);
  const ops = plan.operations.map((o) => [o.op, o.incomingId]);
  assert.deepEqual(ops, [
    ['replace', 'in-replace'], ['skip', 'in-skip'], ['keep-both', 'in-keep'],
    ['import', 'in-new'], ['import', 'in-changed-size'], ['import', 'in-changed-time'],
  ]);
  assert.equal(plan.media.length, existing.length + 4);
  assert.deepEqual(plan.media.find((m) => m.id === 'e-used'), file('e-used', '/volumes/media/clip.mov', 1000, 100));
  assert.deepEqual(plan.media.find((m) => m.id === 'e-unused'), existing[1]);
  assert.ok(plan.media.some((m) => m.id === 'in-keep') && plan.media.some((m) => m.id === 'in-new'));
});

test('replacing media used on the timeline preserves clip references', () => {
  const state = setChoice(setAllChoices(createImportState(pool), 'replace'), 'in-keep', 'skip');
  const plan = buildPlan(state);
  const replace = plan.operations.find((o) => o.incomingId === 'in-replace');
  assert.equal(replace.mediaId, 'e-used');
  assert.equal(replace.preserveReferences, true);
  assert.equal(replace.referenceCount, 2);
  assert.deepEqual(replace.clipIds, ['c1', 'c2']);
  assert.deepEqual(plan.preservedReferences, [{ existingId: 'e-used', incomingId: 'in-replace', clipIds: ['c1', 'c2'] }]);
  assert.deepEqual(plan.clips, clips); assert.deepEqual(plan.danglingClipIds, []);
  const unusedReplace = plan.operations.find((o) => o.incomingId === 'in-skip');
  assert.equal(unusedReplace.referenceCount, 0);
  assert.deepEqual(unusedReplace.clipIds, []);
  assert.equal(plan.preservedReferences.some((p) => p.existingId === 'e-unused'), false);
});

test('commands and recipes drive the same operations for AI/API callers', () => {
  assert.deepEqual(Object.keys(COMMANDS), ['setChoice', 'setAll']);
  const commands = [{ op: COMMANDS.setAll.op, choice: 'skip' }, { op: 'set-choice', itemId: 'in-replace', choice: 'replace' }];
  const { state, plan } = runRecipe(pool, commands);
  assert.equal(state.choices['in-replace'], 'replace'); assert.equal(state.choices['in-skip'], 'skip');
  assert.equal(plan.operations[0].op, 'replace');
  assert.equal(executeCommand(state, { op: 'set-all', choice: 'keep-both' }).choices['in-keep'], 'keep-both');
  assert.throws(() => executeCommand(state, { op: 'explode' }), /unsupported command/);
  assert.throws(() => executeCommand(state, null), /command must be an object/);
  assert.throws(() => runRecipe(pool, 'set-all'), /commands must be an array/);
  assert.throws(() => runRecipe(pool, [{ op: 'set-choice', itemId: 'in-replace', choice: 'replace' }]), /missing choices/);
});

test('serialization round-trips state and rejects tampered payloads', () => {
  const state = setChoice(createImportState(pool), 'in-replace', 'replace');
  const json = serializeImportState(state);
  const restored = deserializeImportState(json);
  assert.deepEqual(restored, state); assert.equal(serializeImportState(restored), json);
  assert.throws(() => deserializeImportState(42), /string/);
  assert.throws(() => deserializeImportState('{'), /valid JSON/);
  assert.throws(() => deserializeImportState(JSON.stringify({ ...state, version: 9 })), /version/);
  assert.throws(() => deserializeImportState(JSON.stringify({ ...state, choices: { ...state.choices, 'in-skip': 'merge' } })), /choice/);
  const missing = { ...state, choices: { ...state.choices } };
  delete missing.choices['in-skip'];
  assert.throws(() => deserializeImportState(JSON.stringify(missing)), /does not match duplicates/);
  const changed = state.incoming.map((f) => (f.id === 'in-skip' ? { ...f, size: 9999 } : f));
  assert.throws(() => deserializeImportState(JSON.stringify({ ...state, incoming: changed })), /does not match duplicates/);
  assert.throws(() => deserializeImportState(JSON.stringify({ ...state, existing: [{ ...existing[0], size: -1 }] })), /size/);
});

test('rejects malformed import input with clear errors', () => {
  const cases = [
    [null, /input must be an object/], [{ incoming: 'nope' }, /incoming must be an array/], [{}, /incoming must be an array/],
    [{ incoming: [], existing: {} }, /existing must be an array/], [{ incoming: [], clips: {} }, /clips must be an array/],
    [{ incoming: [null] }, /incoming\[0\] must be an object/],
    [{ incoming: [file('a', '', 1, 1)] }, /path/], [{ incoming: [file('a', '/a', 1.5, 1)] }, /size/],
    [{ incoming: [{ id: 'a', path: '/a', size: 1, mtimeMs: 'now' }] }, /mtimeMs/], [{ incoming: [file('', '/a', 1, 1)] }, /\.id/],
    [{ existing: [existing[0], { ...existing[0] }], incoming: [] }, /duplicate existing id/],
    [{ existing, incoming: [file('x', '/A', 1, 1), file('x', '/B', 1, 1)] }, /duplicate incoming id/],
    [{ existing, incoming: [file('e-used', '/A', 1, 1)] }, /collides with existing/],
    [{ existing, incoming: [file('x', '/A', 1, 1), file('y', '/a/', 2, 2)] }, /duplicate incoming path/],
    [{ existing, incoming: [], clips: [{ id: 'c1', mediaId: 'ghost' }] }, /unknown media reference/],
    [{ existing, incoming: [], clips: [{ id: 'c1', mediaId: 'e-used' }, { id: 'c1', mediaId: 'e-used' }] }, /duplicate clip id/],
  ];
  for (const [input, pattern] of cases) assert.throws(() => createImportState(input), pattern);
});
