import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapCandidates, computeSnap, snapClipStart } from './index.mjs';
import { expectValidationError } from './helpers.mjs';

const clips = [
  { id: 'a', trackId: 'v1', startMs: 100, durationMs: 900, locked: false },
  { id: 'b', trackId: 'v1', startMs: 1000, durationMs: 500, locked: false },
  { id: 'x', trackId: 'a1', startMs: 300, durationMs: 200, locked: false },
];

test('스냅 후보는 플레이헤드·마커·같은 트랙 다른 클립 시작/끝·0 지점을 포함한다', () => {
  const candidates = buildSnapCandidates({
    clips,
    trackId: 'v1',
    excludeClipId: 'b',
    playheadMs: 777,
    markers: [222, 888],
  });
  const positions = candidates.map((c) => [c.reason, c.positionMs]);
  assert.ok(positions.some(([r, p]) => r === 'playhead' && p === 777));
  assert.ok(positions.some(([r, p]) => r === 'marker' && p === 222));
  assert.ok(positions.some(([r, p]) => r === 'marker' && p === 888));
  assert.ok(positions.some(([r, p]) => r === 'clip-start' && p === 100));
  assert.ok(positions.some(([r, p]) => r === 'clip-end' && p === 1000));
  assert.ok(positions.some(([r, p]) => r === 'zero' && p === 0));
});

test('스냅 후보는 이동 클립 자신과 다른 트랙 클립을 제외한다', () => {
  const candidates = buildSnapCandidates({
    clips,
    trackId: 'v1',
    excludeClipId: 'b',
    playheadMs: null,
    markers: [],
  });
  assert.ok(!candidates.some((c) => c.clipId === 'b'));
  assert.ok(!candidates.some((c) => c.clipId === 'x'));
  assert.ok(!candidates.some((c) => c.positionMs === 1500));
});

test('임계값 이내 가장 가까운 후보로 스냅하고 사유·거리·방향을 반환한다', () => {
  const snap = snapClipStart({
    clips,
    trackId: 'v1',
    excludeClipId: 'b',
    proposedStartMs: 950,
    thresholdMs: 100,
    playheadMs: 1200,
    markers: [990],
  });
  assert.equal(snap.snapped, true);
  assert.equal(snap.startMs, 990);
  assert.equal(snap.reason, 'marker');
  assert.equal(snap.reasonLabel, '마커');
  assert.equal(snap.distanceMs, 40);
  assert.equal(snap.deltaMs, 40);
  assert.equal(snap.thresholdMs, 100);
});

test('뒤로 스냅되면 deltaMs가 음수이고 distanceMs는 양수다', () => {
  const snap = snapClipStart({
    clips,
    trackId: 'v1',
    excludeClipId: 'b',
    proposedStartMs: 1050,
    thresholdMs: 100,
    playheadMs: null,
    markers: [],
  });
  assert.equal(snap.startMs, 1000);
  assert.equal(snap.reason, 'clip-end');
  assert.equal(snap.distanceMs, 50);
  assert.equal(snap.deltaMs, -50);
});

test('임계값 밖이면 스냅하지 않고 제안 시작을 유지한다', () => {
  const snap = snapClipStart({
    clips,
    trackId: 'v1',
    excludeClipId: 'b',
    proposedStartMs: 500,
    thresholdMs: 50,
    playheadMs: 1000,
    markers: [100],
  });
  assert.equal(snap.snapped, false);
  assert.equal(snap.startMs, 500);
  assert.equal(snap.reason, null);
  assert.equal(snap.reasonLabel, null);
  assert.equal(snap.distanceMs, null);
  assert.equal(snap.deltaMs, 0);
});

test('임계값과 정확히 같은 거리도 스냅 대상이다', () => {
  const snap = snapClipStart({
    clips: [],
    trackId: 'v1',
    excludeClipId: 'b',
    proposedStartMs: 500,
    thresholdMs: 500,
    playheadMs: 1000,
    markers: [],
  });
  assert.equal(snap.snapped, true);
  assert.equal(snap.startMs, 1000);
  assert.equal(snap.distanceMs, 500);
});

test('임계값 0에서도 정확히 일치하는 후보에는 스냅한다', () => {
  const snap = snapClipStart({
    clips,
    trackId: 'v1',
    excludeClipId: 'b',
    proposedStartMs: 1000,
    thresholdMs: 0,
    playheadMs: null,
    markers: [],
  });
  assert.equal(snap.snapped, true);
  assert.equal(snap.startMs, 1000);
  assert.equal(snap.reason, 'clip-end');
  assert.equal(snap.distanceMs, 0);
});

test('동률이면 플레이헤드가 마커보다 우선한다', () => {
  const snap = computeSnap({
    proposedStartMs: 100,
    thresholdMs: 50,
    candidates: buildSnapCandidates({
      clips: [],
      trackId: 'v1',
      excludeClipId: 'none',
      playheadMs: 120,
      markers: [80],
    }),
  });
  assert.equal(snap.snapped, true);
  assert.equal(snap.reason, 'playhead');
  assert.equal(snap.startMs, 120);
  assert.equal(snap.distanceMs, 20);
});

test('동률이면 마커가 클립 경계보다 우선한다', () => {
  const snap = snapClipStart({
    clips: [{ id: 'n', trackId: 'v1', startMs: 0, durationMs: 40, locked: false }],
    trackId: 'v1',
    excludeClipId: 'moving',
    proposedStartMs: 20,
    thresholdMs: 30,
    playheadMs: null,
    markers: [40],
  });
  assert.equal(snap.reason, 'marker');
  assert.equal(snap.startMs, 40);
});

test('동률이면 클립 경계가 0 지점보다 우선한다', () => {
  const snap = snapClipStart({
    clips: [{ id: 'n', trackId: 'v1', startMs: 40, durationMs: 100, locked: false }],
    trackId: 'v1',
    excludeClipId: 'moving',
    proposedStartMs: 20,
    thresholdMs: 30,
    playheadMs: null,
    markers: [],
  });
  assert.equal(snap.reason, 'clip-start');
  assert.equal(snap.startMs, 40);
  assert.equal(snap.clipId, 'n');
  assert.equal(snap.edge, 'start');
});

test('동률이면 클립 시작 경계가 0 지점보다 우선한다 (0 좌표)', () => {
  const snap = snapClipStart({
    clips: [{ id: 'n', trackId: 'v1', startMs: 0, durationMs: 100, locked: false }],
    trackId: 'v1',
    excludeClipId: 'moving',
    proposedStartMs: 20,
    thresholdMs: 30,
    playheadMs: null,
    markers: [],
  });
  assert.equal(snap.reason, 'clip-start');
  assert.equal(snap.startMs, 0);
});

test('클립 끝 후보는 clip-end 사유와 edge=end를 반환한다', () => {
  const snap = snapClipStart({
    clips: [{ id: 'n', trackId: 'v1', startMs: 0, durationMs: 500, locked: false }],
    trackId: 'v1',
    excludeClipId: 'moving',
    proposedStartMs: 480,
    thresholdMs: 40,
    playheadMs: null,
    markers: [],
  });
  assert.equal(snap.reason, 'clip-end');
  assert.equal(snap.reasonLabel, '클립 경계');
  assert.equal(snap.clipId, 'n');
  assert.equal(snap.edge, 'end');
  assert.equal(snap.startMs, 500);
});

test('0 지점 후보는 zero 사유로 스냅한다', () => {
  const snap = snapClipStart({
    clips: [],
    trackId: 'v1',
    excludeClipId: 'moving',
    proposedStartMs: 30,
    thresholdMs: 50,
    playheadMs: null,
    markers: [],
  });
  assert.equal(snap.snapped, true);
  assert.equal(snap.startMs, 0);
  assert.equal(snap.reason, 'zero');
  assert.equal(snap.reasonLabel, '0 지점');
  assert.equal(snap.distanceMs, 30);
});

test('플레이헤드와 0 지점이 같은 좌표여도 플레이헤드 사유가 우선한다', () => {
  const snap = snapClipStart({
    clips: [],
    trackId: 'v1',
    excludeClipId: 'moving',
    proposedStartMs: 10,
    thresholdMs: 20,
    playheadMs: 0,
    markers: [],
  });
  assert.equal(snap.snapped, true);
  assert.equal(snap.startMs, 0);
  assert.equal(snap.reason, 'playhead');
});

test('computeSnap에 음수 임계값을 넘기면 한국어 오류를 던진다', () => {
  expectValidationError(
    () => computeSnap({ proposedStartMs: 0, thresholdMs: -1, candidates: [] }),
    'INVALID_SNAP_THRESHOLD',
    /0 이상/,
  );
});
