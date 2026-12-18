import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AVAILABILITY, ISSUE, VERDICT, PREFLIGHT_OPERATION,
  evaluatePreflight, relinkClips, runPreflightOperation,
  serializePreflight, deserializePreflight,
} from '../src/modules/monta-export-preflight-missing-media-ui-prep.mjs';

const clip = (over = {}) => ({
  clipId: 'c1',
  mediaId: 'm1',
  sourcePath: '/media/a.mp4',
  availability: AVAILABILITY.ONLINE,
  durationSec: 10,
  trimStartSec: 0,
  trimEndSec: 10,
  ...over,
});

const input = (clips, relinks) => (relinks ? { clips, relinks } : { clips });

test('all online and sufficient => ok', () => {
  const r = evaluatePreflight(input([clip(), clip({ clipId: 'c2', mediaId: 'm2', sourcePath: '/media/b.mp4', trimEndSec: 5 })]));
  assert.equal(r.verdict, VERDICT.OK);
  assert.equal(r.blocking.length, 0);
  assert.equal(r.warnings.length, 0);
  assert.equal(r.missingMedia.length, 0);
  assert.equal(r.checkedClipCount, 2);
});

test('missing original blocks and dedupes media across clips', () => {
  const r = evaluatePreflight(input([
    clip({ clipId: 'c1', availability: AVAILABILITY.MISSING }),
    clip({ clipId: 'c2', availability: AVAILABILITY.MISSING }),
    clip({ clipId: 'c3', mediaId: 'm2', sourcePath: '/media/b.mp4', availability: AVAILABILITY.MISSING }),
  ]));
  assert.equal(r.verdict, VERDICT.BLOCKED);
  assert.equal(r.blocking.length, 3);
  assert.ok(r.blocking.every((b) => b.kind === ISSUE.MISSING_ORIGINAL));
  assert.equal(r.missingMedia.length, 2);
  const m1 = r.missingMedia.find((m) => m.mediaKey === 'm1');
  assert.deepEqual(m1.clipIds, ['c1', 'c2']);
});

test('offline original blocks as its own kind', () => {
  const r = evaluatePreflight(input([clip({ availability: AVAILABILITY.OFFLINE })]));
  assert.equal(r.verdict, VERDICT.BLOCKED);
  assert.equal(r.blocking[0].kind, ISSUE.OFFLINE_ORIGINAL);
  assert.equal(r.missingMedia[0].availability, AVAILABILITY.OFFLINE);
});

test('insufficient length warns with shortfall', () => {
  const r = evaluatePreflight(input([clip({ durationSec: 8, trimEndSec: 12 })]));
  assert.equal(r.verdict, VERDICT.WARNING);
  assert.equal(r.blocking.length, 0);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0].kind, ISSUE.INSUFFICIENT_LENGTH);
  assert.equal(r.warnings[0].shortfallSec, 4);
});

test('blocking dominates warning', () => {
  const r = evaluatePreflight(input([
    clip({ clipId: 'c1', durationSec: 5, trimEndSec: 9 }),
    clip({ clipId: 'c2', mediaId: 'm2', sourcePath: '/b.mp4', availability: AVAILABILITY.MISSING }),
  ]));
  assert.equal(r.verdict, VERDICT.BLOCKED);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.blocking.length, 1);
});

test('relink then recheck clears blocking and warns on new short source', () => {
  const clips = [clip({ availability: AVAILABILITY.MISSING })];
  const before = evaluatePreflight(input(clips));
  assert.equal(before.verdict, VERDICT.BLOCKED);
  const relinked = relinkClips(clips, [{ mediaId: 'm1', sourcePath: '/fixed/a.mp4', durationSec: 6 }]);
  const after = evaluatePreflight(input(relinked));
  assert.equal(after.verdict, VERDICT.WARNING);
  assert.equal(after.blocking.length, 0);
  assert.equal(after.warnings[0].shortfallSec, 4);
  const viaInput = evaluatePreflight(input(clips, [{ mediaId: 'm1', sourcePath: '/fixed/a.mp4', durationSec: 20 }]));
  assert.equal(viaInput.verdict, VERDICT.OK);
  assert.equal(clips[0].availability, AVAILABILITY.MISSING);
});

test('rejects invalid inputs with E_PREFLIGHT_INPUT', () => {
  const bad = [
    null, [], { clips: 'nope' },
    { clips: [clip({ clipId: '' })] },
    { clips: [clip({ availability: 'gone' })] },
    { clips: [clip({ durationSec: 0 })] },
    { clips: [clip({ durationSec: Number.NaN })] },
    { clips: [clip({ trimEndSec: 0 })] },
    { clips: [clip({ trimStartSec: -1 })] },
    { clips: [clip(), clip()] },
    { clips: [clip()], relinks: 'bad' },
    { clips: [clip()], relinks: [{}] },
    { clips: [clip()], relinks: [{ mediaId: 'm1', durationSec: -2 }] },
  ];
  for (const value of bad) {
    assert.throws(() => evaluatePreflight(value), (e) => e.code === 'E_PREFLIGHT_INPUT');
  }
  assert.throws(() => relinkClips('nope', []), (e) => e.code === 'E_PREFLIGHT_INPUT');
});

test('serialize/deserialize round trip', () => {
  const r = evaluatePreflight(input([
    clip({ availability: AVAILABILITY.MISSING }),
    clip({ clipId: 'c2', mediaId: 'm2', sourcePath: '/b.mp4', durationSec: 4, trimEndSec: 7 }),
  ]));
  const text = serializePreflight(r);
  assert.equal(typeof text, 'string');
  assert.deepEqual(deserializePreflight(text), r);
  assert.throws(() => deserializePreflight('{bad'), (e) => e.code === 'E_PREFLIGHT_INPUT');
  assert.throws(() => deserializePreflight(123), (e) => e.code === 'E_PREFLIGHT_INPUT');
  assert.throws(() => deserializePreflight(JSON.stringify({ schemaVersion: 2, result: r })),
    (e) => e.code === 'E_PREFLIGHT_INPUT');
  assert.throws(() => serializePreflight({ verdict: 'blocked' }), (e) => e.code === 'E_PREFLIGHT_INPUT');
});

test('operation descriptor drives the same computation for AI API / recipe', () => {
  assert.equal(PREFLIGHT_OPERATION.id, 'montacut.export.preflight');
  assert.equal(PREFLIGHT_OPERATION.version, 1);
  assert.ok(PREFLIGHT_OPERATION.inputSchema.properties.clips);
  const payload = input([clip({ availability: AVAILABILITY.OFFLINE })]);
  const direct = evaluatePreflight(payload);
  const viaOp = runPreflightOperation({ operation: PREFLIGHT_OPERATION.id, input: payload });
  assert.deepEqual(viaOp, direct);
  assert.throws(() => runPreflightOperation({ operation: 'other', input: payload }),
    (e) => e.code === 'E_PREFLIGHT_INPUT');
});
