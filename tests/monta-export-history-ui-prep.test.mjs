import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHistory, recordExport, listHistory, retryCommand, retryFailed,
  serializeHistory, deserializeHistory, runHistoryOperation, OPERATION_TYPES,
} from '../src/modules/monta-export-history-ui-prep.mjs';

const base = () => createHistory({
  maxItems: 3,
  entries: [
    { preset: 'p1', outputPath: '/out/a.mp4', status: 'done', durationMs: 100, completedAt: 1000 },
    { preset: 'p2', outputPath: '/out/b.mp4', status: 'failed', durationMs: 50, completedAt: 2000, error: 'encoder' },
  ],
});

test('newest first and cap drops oldest', () => {
  let h = base();
  h = recordExport(h, { preset: 'p3', outputPath: '/out/c.mp4', status: 'done', durationMs: 10, completedAt: 3000 });
  h = recordExport(h, { preset: 'p4', outputPath: '/out/d.mp4', status: 'done', durationMs: 10, completedAt: 4000 });
  assert.equal(h.entries.length, 3);
  assert.deepEqual(h.entries.map((e) => e.preset), ['p4', 'p3', 'p2']);
  assert.equal(h.entries.find((e) => e.preset === 'p1'), undefined);
});

test('same preset+path merges and increments count', () => {
  let h = base();
  h = recordExport(h, { preset: 'p2', outputPath: '/out/b.mp4', status: 'done', durationMs: 75, completedAt: 5000 });
  const matches = h.entries.filter((e) => e.preset === 'p2' && e.outputPath === '/out/b.mp4');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].count, 2);
  assert.equal(matches[0].status, 'done');
  assert.equal(matches[0].durationMs, 75);
  assert.equal(matches[0].id, 'p2::/out/b.mp4');
  assert.equal(h.entries[0].preset, 'p2');
});

test('failed filter and retry commands', () => {
  const h = base();
  const failed = listHistory(h, { status: 'failed' });
  assert.equal(failed.length, 1);
  assert.equal(failed[0].preset, 'p2');
  const cmds = retryFailed(h);
  assert.equal(cmds.length, 1);
  assert.deepEqual(cmds[0], {
    action: 'export', preset: 'p2', outputPath: '/out/b.mp4',
    overwrite: true, retry: true, sourceId: 'p2::/out/b.mp4',
  });
  assert.equal(retryCommand(h.entries.find((e) => e.preset === 'p1')).retry, false);
});

test('injected exists marks missing output files', () => {
  const h = base();
  const items = listHistory(h, { exists: (p) => p !== '/out/b.mp4' });
  const a = items.find((e) => e.preset === 'p1');
  const b = items.find((e) => e.preset === 'p2');
  assert.equal(a.fileExists, true);
  assert.equal(a.missingFile, false);
  assert.equal(b.fileExists, false);
  assert.equal(b.missingFile, true);
  const plain = listHistory(h);
  assert.equal(plain[0].fileExists, null);
  assert.equal(plain[0].missingFile, false);
});

test('serialization roundtrip preserves normalized history', () => {
  let h = base();
  h = recordExport(h, {
    preset: 'p2', outputPath: '/out/b.mp4', status: 'failed', durationMs: 60,
    completedAt: '2026-12-18T00:00:00.000Z', error: 'disk',
  });
  const json = serializeHistory(h);
  const back = deserializeHistory(json);
  assert.deepEqual(back, h);
  assert.equal(serializeHistory(back), json);
});

test('invalid inputs are rejected', () => {
  assert.throws(() => createHistory({ maxItems: 0 }), TypeError);
  assert.throws(() => createHistory({ entries: 'nope' }), TypeError);
  const h = base();
  const bad = [
    { preset: '', outputPath: '/x', status: 'done', durationMs: 1, completedAt: 1 },
    { preset: 'p', outputPath: '  ', status: 'done', durationMs: 1, completedAt: 1 },
    { preset: 'p', outputPath: '/x', status: 'ok', durationMs: 1, completedAt: 1 },
    { preset: 'p', outputPath: '/x', status: 'done', durationMs: -1, completedAt: 1 },
    { preset: 'p', outputPath: '/x', status: 'done', durationMs: 1, completedAt: 'not-a-date' },
    { preset: 'p', outputPath: '/x', status: 'done', durationMs: 1, completedAt: 1, count: 0 },
    { preset: 'p', outputPath: '/x', status: 'failed', durationMs: 1, completedAt: 1, error: 9 },
  ];
  for (const entry of bad) assert.throws(() => recordExport(h, entry), TypeError);
  assert.throws(() => listHistory(h, { status: 'other' }), TypeError);
  assert.throws(() => listHistory(h, { exists: true }), TypeError);
  assert.throws(() => deserializeHistory('{bad'), TypeError);
  assert.throws(() => deserializeHistory('{"version":2,"maxItems":1,"entries":[]}'), TypeError);
  assert.throws(() => deserializeHistory(42), TypeError);
  assert.throws(() => runHistoryOperation(h, { type: 'nope' }), TypeError);
});

test('operation dispatch matches direct calls for AI API/recipes', () => {
  const h = base();
  assert.deepEqual(runHistoryOperation(h, { type: 'list', status: 'failed' }), listHistory(h, { status: 'failed' }));
  const rec = runHistoryOperation(h, {
    type: 'record',
    entry: { preset: 'p3', outputPath: '/out/c.mp4', status: 'done', durationMs: 5, completedAt: 3000 },
  });
  assert.deepEqual(rec, recordExport(h, {
    preset: 'p3', outputPath: '/out/c.mp4', status: 'done', durationMs: 5, completedAt: 3000,
  }));
  assert.deepEqual(runHistoryOperation(h, { type: 'retryFailed' }), retryFailed(h));
  assert.deepEqual(runHistoryOperation(h, { type: 'retry', entry: h.entries[1] }), retryCommand(h.entries[1]));
  assert.equal(runHistoryOperation(h, { type: 'serialize' }), serializeHistory(h));
  assert.deepEqual(runHistoryOperation(h, { type: 'deserialize', json: serializeHistory(h) }), h);
  assert.deepEqual(OPERATION_TYPES, ['list', 'record', 'retry', 'retryFailed', 'serialize', 'deserialize']);
});
