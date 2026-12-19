import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRAME_RATES,
  OPERATION_NAME,
  OPERATION_SPEC,
  OPERATION_VERSION,
  computeClipBadge,
  formatSeconds,
  framesToSeconds,
  parseOperation,
  resolveFrameRate,
  runOperation,
  secondsToFrames,
  serializeOperation,
  toOperation,
} from '../src/modules/monta-timeline-clip-duration-badge-gap-ui-prep.mjs';

const clip = (id, startFrame, endFrame) => ({ id, startFrame, endFrame });

test('frame rate conversion supports integer and NTSC rates', () => {
  assert.deepEqual(resolveFrameRate('29.97'), { key: '29.97', numerator: 30000, denominator: 1001 });
  assert.equal(resolveFrameRate(30).numerator, 30);
  assert.equal(framesToSeconds(15, '30'), 0.5);
  assert.equal(framesToSeconds(30, '29.97'), 1.001);
  assert.equal(secondsToFrames(1.001, '29.97'), 30);
  assert.equal(secondsToFrames(0.5, '24'), 12);
  assert.ok(Object.keys(FRAME_RATES).includes('23.976'));
});

test('formatSeconds respects precision and avoids -0', () => {
  assert.equal(formatSeconds(15, '30', 2), '0.50s');
  assert.equal(formatSeconds(15, '30', 0), '1s');
  assert.equal(formatSeconds(30, '29.97', 3), '1.001s');
  assert.equal(formatSeconds(0, '30', 2), '0.00s');
  assert.equal(formatSeconds(1, '30', 3), '0.033s');
  assert.throws(() => formatSeconds(1, '30', 4), /decimals/);
});

test('computes clip duration badge in frames and seconds', () => {
  const out = computeClipBadge({
    frameRate: '29.97',
    clip: clip('c1', 100, 130),
    precision: { secondsDecimals: 3 },
  });
  assert.equal(out.operation, OPERATION_NAME);
  assert.equal(out.version, OPERATION_VERSION);
  assert.equal(out.clip.durationFrames, 30);
  assert.equal(out.clip.durationText.frames, '30f');
  assert.equal(out.clip.durationText.seconds, '1.001s');
  assert.equal(out.clip.durationText.badge, '30f · 1.001s');
  assert.equal(out.gaps.previous, null);
  assert.equal(out.gaps.next, null);
});

test('distinguishes gap, touching (zero), and overlap on both sides', () => {
  const out = computeClipBadge({
    frameRate: '30',
    clip: clip('c', 100, 130),
    neighbors: {
      previous: clip('p', 80, 90),
      next: clip('n', 125, 140),
    },
  });
  assert.equal(out.gaps.previous.kind, 'gap');
  assert.equal(out.gaps.previous.frames, 10);
  assert.equal(out.gaps.previous.text.badge, '간격 10f · 0.33s');
  assert.equal(out.gaps.next.kind, 'overlap');
  assert.equal(out.gaps.next.frames, 5);
  assert.equal(out.gaps.next.seconds, 5 / 30);
  assert.equal(out.gaps.next.text.badge, '겹침 5f · 0.17s');

  const touching = computeClipBadge({
    frameRate: '30',
    clip: clip('c', 100, 130),
    neighbors: { previous: clip('p', 70, 100), next: clip('n', 130, 160) },
  });
  assert.equal(touching.gaps.previous.kind, 'touching');
  assert.equal(touching.gaps.previous.frames, 0);
  assert.equal(touching.gaps.previous.text.badge, '맞닿음 0f · 0.00s');
  assert.equal(touching.gaps.next.kind, 'touching');
});

test('rejects invalid input', () => {
  const base = { frameRate: '30', clip: clip('c', 0, 30) };
  assert.throws(() => computeClipBadge(null), /input/);
  assert.throws(() => computeClipBadge({ ...base, frameRate: '31' }), /unsupported frameRate/);
  assert.throws(() => computeClipBadge({ ...base, frameRate: 29.98 }), /unsupported frameRate/);
  assert.throws(() => computeClipBadge({ ...base, clip: clip('c', 10, 10) }), /endFrame/);
  assert.throws(() => computeClipBadge({ ...base, clip: clip('c', 0, 1.5) }), /endFrame/);
  assert.throws(() => computeClipBadge({ ...base, clip: clip('c', -1, 10) }), /startFrame/);
  assert.throws(() => computeClipBadge({ ...base, clip: { id: 7, startFrame: 0, endFrame: 1 } }), /id/);
  assert.throws(() => computeClipBadge({ ...base, neighbors: { previous: { startFrame: 0 } } }), /startFrame/);
  assert.throws(() => computeClipBadge({ ...base, neighbors: [] }), /neighbors/);
  assert.throws(() => computeClipBadge({ ...base, precision: { secondsDecimals: 2.5 } }), /secondsDecimals/);
  assert.throws(() => computeClipBadge({ ...base, precision: { secondsDecimals: -1 } }), /secondsDecimals/);
  assert.throws(() => framesToSeconds(-1, '30'), /frames/);
  assert.throws(() => secondsToFrames(NaN, '30'), /seconds/);
});

test('serialization round-trips operation envelope and result', () => {
  const input = {
    frameRate: 30,
    clip: clip('c', 10, 40),
    neighbors: { previous: clip('p', 0, 8), next: clip('n', 45, 60) },
    precision: { secondsDecimals: 2 },
  };
  const expected = computeClipBadge(input);
  const json = serializeOperation(input);
  assert.deepEqual(JSON.parse(json), toOperation(input));
  assert.deepEqual(runOperation(json), expected);
  assert.deepEqual(computeClipBadge(parseOperation(json)), expected);
  assert.equal(OPERATION_SPEC.name, OPERATION_NAME);
  assert.throws(() => parseOperation({ op: 'other', version: 1, input }), /envelope/);
  assert.throws(() => parseOperation({ op: OPERATION_NAME, version: 2, input }), /envelope/);
  assert.throws(() => parseOperation({ op: OPERATION_NAME, version: 1, input: null }), /input/);
});
