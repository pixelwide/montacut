import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHOICE, DUPLICATE_REASON, buildImportPlan, canConfirm, classifyImport,
  createImportChoiceState, createImportSession, executeImportCommand,
  getMissingChoices, normalizePath, setAllChoices, setItemChoice,
} from '../src/modules/monta-media-import-duplicate-choice-ui-prep.mjs';

test('normalizePath: separators, dots, unicode, platform case rule', () => {
  assert.equal(normalizePath(' /Users/me/Movies/./a/../clip.MOV '), '/users/me/movies/clip.mov');
  assert.equal(normalizePath('C:\\Media\\Clip.MOV', { platform: 'win32' }), 'c:/media/clip.mov');
  assert.equal(normalizePath('/Media/Clip.MOV', { platform: 'linux' }), '/Media/Clip.MOV');
  assert.equal(normalizePath('/tmp/cafe\u0301.mov'), normalizePath('/tmp/caf\u00e9.mov'));
  assert.throws(() => normalizePath('   '), TypeError);
});

test('classify: hash match wins over path and name', () => {
  const existing = [{ id: 'old1', path: '/pool/a.mov', hash: 'AAA' }];
  const result = classifyImport({
    incoming: [{ id: 'in1', path: '/pool/a.mov', hash: 'aaa' }],
    existing,
  });
  assert.equal(result.items[0].duplicate, true);
  assert.equal(result.items[0].reason, DUPLICATE_REASON.SAME_HASH);
  assert.equal(result.items[0].existingId, 'old1');
  assert.equal(result.summary.duplicates, 1);
});

test('classify: same path, same name different hash, unique', () => {
  const existing = [
    { id: 'old1', path: '/Pool/One.mov', hash: 'h1' },
    { id: 'old2', path: '/archive/two.mov', hash: 'h2' },
  ];
  const result = classifyImport({
    incoming: [
      { id: 'a', path: '/pool/one.mov', hash: 'h9' },
      { id: 'b', path: '/other/two.mov', hash: 'h8' },
      { id: 'c', path: '/fresh/three.mov', hash: 'h3' },
    ],
    existing,
  });
  assert.deepEqual(result.items.map((i) => i.reason), [
    DUPLICATE_REASON.SAME_PATH,
    DUPLICATE_REASON.SAME_NAME_DIFFERENT_HASH,
    null,
  ]);
  assert.equal(result.items[2].duplicate, false);
  assert.equal(result.summary.unique, 1);
});

test('classify: rejects duplicate incoming id, path, and hash', () => {
  const existing = [];
  assert.throws(() => classifyImport({
    incoming: [{ id: 'x', path: '/a.mov', hash: '1' }, { id: 'x', path: '/b.mov', hash: '2' }], existing,
  }), { code: 'DUPLICATE_INPUT' });
  assert.throws(() => classifyImport({
    incoming: [{ id: 'x', path: '/A.mov', hash: '1' }, { id: 'y', path: '/a.mov', hash: '2' }], existing,
  }), { code: 'DUPLICATE_INPUT' });
  assert.throws(() => classifyImport({
    incoming: [{ id: 'x', path: '/a.mov', hash: 'H' }, { id: 'y', path: '/b.mov', hash: 'h' }], existing,
  }), { code: 'DUPLICATE_INPUT' });
  assert.throws(() => classifyImport({ incoming: [{ id: 'x', path: '' }] }), { code: 'INVALID_ITEM' });
});

test('choices: per-item, batch, incomplete confirmation, immutable state', () => {
  const session = createImportSession({
    incoming: [
      { id: 'u', path: '/new/u.mov', hash: 'hu' },
      { id: 'd1', path: '/pool/a.mov', hash: 'h1' },
      { id: 'd2', path: '/pool/b.mov', hash: 'h2' },
    ],
    existing: [
      { id: 'e1', path: '/pool/a.mov', hash: 'h1' },
      { id: 'e2', path: '/pool/b.mov', hash: 'h2' },
    ],
  });
  assert.equal(canConfirm(session.state), false);
  assert.deepEqual(getMissingChoices(session.state), ['d1', 'd2']);
  assert.throws(() => buildImportPlan(session.classification, session.state), {
    code: 'INCOMPLETE_CHOICES', missingIds: ['d1', 'd2'],
  });

  const afterOne = setItemChoice(session.state, 'd1', CHOICE.SKIP);
  assert.equal(session.state.choices.d1, null, 'state update is immutable');
  assert.equal(canConfirm(afterOne), false);
  assert.deepEqual(getMissingChoices(afterOne), ['d2']);

  const afterAll = setAllChoices(afterOne, CHOICE.ADD_COPY);
  assert.equal(canConfirm(afterAll), true);
  assert.equal(afterAll.choices.d1, CHOICE.ADD_COPY);
  assert.throws(() => setItemChoice(afterAll, 'u', CHOICE.SKIP), { code: 'UNKNOWN_ITEM' });
  assert.throws(() => setItemChoice(afterAll, 'd1', 'merge'), { code: 'INVALID_CHOICE' });
});

test('plan: skip, replace, add-copy operations are serializable', () => {
  const session = createImportSession({
    incoming: [
      { id: 'u', path: '/new/u.mov', hash: 'hu' },
      { id: 'd1', path: '/pool/a.mov', hash: 'h1' },
      { id: 'd2', path: '/pool/b.mov', hash: 'h2' },
      { id: 'd3', path: '/other/c.mov', hash: 'h3' },
    ],
    existing: [
      { id: 'e1', path: '/pool/a.mov', hash: 'h1' },
      { id: 'e2', path: '/pool/b.mov', hash: 'h2' },
      { id: 'e3', path: '/pool/c.mov', hash: 'h0' },
    ],
  });
  let state = setItemChoice(session.state, 'd1', CHOICE.SKIP);
  state = setItemChoice(state, 'd2', CHOICE.REPLACE);
  state = setItemChoice(state, 'd3', CHOICE.ADD_COPY);
  const plan = buildImportPlan(session.classification, state);
  assert.deepEqual(plan.operations.map((o) => o.op), ['import', 'skip', 'replace', 'import-copy']);
  assert.equal(plan.operations[2].existingId, 'e2');
  assert.equal(plan.operations[3].reason, DUPLICATE_REASON.SAME_NAME_DIFFERENT_HASH);
  assert.deepEqual(plan.summary, { import: 1, skip: 1, replace: 1, importCopy: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan);
});

test('command API drives choices and confirm like AI/recipe callers', () => {
  const session = createImportSession({
    incoming: [
      { id: 'u', path: '/new/u.mov', hash: 'hu' },
      { id: 'd1', path: '/pool/a.mov', hash: 'h1' },
    ],
    existing: [{ id: 'e1', path: '/pool/a.mov', hash: 'h1' }],
  });
  let ctx = session;
  assert.throws(() => executeImportCommand(ctx, { op: 'confirm' }), { code: 'INCOMPLETE_CHOICES' });
  ctx = executeImportCommand(ctx, { op: 'set-choice', itemId: 'd1', choice: CHOICE.REPLACE });
  const confirmed = executeImportCommand(ctx, { op: 'confirm' });
  assert.deepEqual(confirmed.plan.operations.map((o) => o.op), ['import', 'replace']);
  assert.throws(() => executeImportCommand(ctx, { op: 'nope' }), { code: 'UNKNOWN_COMMAND' });
});
