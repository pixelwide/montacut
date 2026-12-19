import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POSTER_FRAME_PICK_DEFAULT_TRIM_POLICY,
  POSTER_FRAME_PICK_RECIPE_TYPES,
  POSTER_FRAME_PICK_SURFACES,
  POSTER_FRAME_PICK_TRIM_POLICIES,
  POSTER_FRAME_PICK_VERSION,
  PosterFramePickError,
  applyPosterPickForTrim,
  applyPosterPickRecipe,
  createDefaultPosterPick,
  deserializePosterPick,
  isDefaultPosterPick,
  pickPosterFrame,
  resetPosterPick,
  resolvePosterFrame,
  resolvePosterFrameForSurface,
  resolvePosterFrameForSurfaces,
  serializePosterPick,
  summarizePosterPick,
  validatePosterPickClip,
  validatePosterPickFrame,
} from '../src/modules/clip-poster-frame-pick.mjs';

const clip = { id: 'c1', trimStart: 100, trimEnd: 200 };

test('constants are exposed and stable', () => {
  assert.equal(POSTER_FRAME_PICK_VERSION, 1);
  assert.deepEqual([...POSTER_FRAME_PICK_SURFACES], ['media-pool', 'timeline', 'export-cover']);
  assert.deepEqual([...POSTER_FRAME_PICK_TRIM_POLICIES], ['clamp', 'reset']);
  assert.equal(POSTER_FRAME_PICK_DEFAULT_TRIM_POLICY, 'clamp');
  assert.deepEqual([...POSTER_FRAME_PICK_RECIPE_TYPES], [
    'pick-poster-frame',
    'reset-poster-frame',
    'reconcile-poster-frame-trim',
  ]);
});

test('validatePosterPickClip accepts valid clip and rejects bad input', () => {
  assert.deepEqual(validatePosterPickClip({ id: ' c1 ', trimStart: 0, trimEnd: 1 }), {
    id: 'c1',
    trimStart: 0,
    trimEnd: 1,
  });
  assert.throws(() => validatePosterPickClip(null), { name: 'PosterFramePickError', code: 'INVALID_CLIP' });
  assert.throws(() => validatePosterPickClip([]), { code: 'INVALID_CLIP' });
  assert.throws(() => validatePosterPickClip({ id: '', trimStart: 0, trimEnd: 1 }), { code: 'INVALID_CLIP_ID' });
  assert.throws(() => validatePosterPickClip({ id: 'c', trimStart: -1, trimEnd: 1 }), { code: 'INVALID_TRIM_RANGE' });
  assert.throws(() => validatePosterPickClip({ id: 'c', trimStart: 1.5, trimEnd: 3 }), { code: 'INVALID_TRIM_RANGE' });
  assert.throws(() => validatePosterPickClip({ id: 'c', trimStart: 2, trimEnd: 2 }), { code: 'INVALID_TRIM_RANGE' });
  assert.throws(() => validatePosterPickClip({ id: 'c', trimStart: 3, trimEnd: 2 }), { code: 'INVALID_TRIM_RANGE' });
  assert.throws(() => validatePosterPickClip({ id: 'c', trimStart: 0, trimEnd: Number.NaN }), { code: 'INVALID_TRIM_RANGE' });
});

test('validatePosterPickFrame allows only frames inside [trimStart, trimEnd)', () => {
  assert.equal(validatePosterPickFrame(clip, 100), 100);
  assert.equal(validatePosterPickFrame(clip, 199), 199);
  assert.throws(() => validatePosterPickFrame(clip, 99), { code: 'OUT_OF_TRIM_RANGE' });
  assert.throws(() => validatePosterPickFrame(clip, 200), { code: 'OUT_OF_TRIM_RANGE' });
  assert.throws(() => validatePosterPickFrame(clip, -1), { code: 'OUT_OF_TRIM_RANGE' });
  assert.throws(() => validatePosterPickFrame(clip, 150.5), { code: 'INVALID_FRAME' });
  assert.throws(() => validatePosterPickFrame(clip, Number.NaN), { code: 'INVALID_FRAME' });
  assert.throws(() => validatePosterPickFrame(clip, Infinity), { code: 'INVALID_FRAME' });
  assert.throws(() => validatePosterPickFrame(clip, '150'), { code: 'INVALID_FRAME' });
  assert.throws(() => validatePosterPickFrame(clip, null), { code: 'INVALID_FRAME' });
});

test('default pick is first frame and is distinguished from explicit pick of the same frame', () => {
  const def = createDefaultPosterPick(clip);
  assert.deepEqual(def, { clipId: 'c1', frame: 100, kind: 'default' });
  assert.equal(isDefaultPosterPick(def), true);
  assert.equal(isDefaultPosterPick(null), true);
  assert.equal(isDefaultPosterPick(undefined), true);

  const pickedFirst = pickPosterFrame(clip, 100);
  assert.deepEqual(pickedFirst, { clipId: 'c1', frame: 100, kind: 'picked' });
  assert.equal(isDefaultPosterPick(pickedFirst), false);
  assert.notDeepEqual(pickedFirst, def);

  assert.deepEqual(resetPosterPick(clip), def);
  assert.deepEqual(summarizePosterPick(clip, def).badge, { visible: false, icon: null });
  assert.deepEqual(summarizePosterPick(clip, pickedFirst).badge, { visible: true, icon: 'poster-frame-picked' });
});

test('pickPosterFrame rejects out-of-trim and invalid frame without changing inputs', () => {
  const snapshot = structuredClone(clip);
  assert.throws(() => pickPosterFrame(clip, 99), { code: 'OUT_OF_TRIM_RANGE' });
  assert.throws(() => pickPosterFrame(clip, 200), { code: 'OUT_OF_TRIM_RANGE' });
  assert.throws(() => pickPosterFrame(clip, 1.2), { code: 'INVALID_FRAME' });
  assert.deepEqual(clip, snapshot);
});

test('trim change keeps picked frame inside new range', () => {
  const pick = pickPosterFrame(clip, 150);
  const newClip = { id: 'c1', trimStart: 120, trimEnd: 180 };
  const result = applyPosterPickForTrim(pick, newClip);
  assert.equal(result.action, 'keep');
  assert.equal(result.changed, false);
  assert.equal(result.outOfRange, false);
  assert.deepEqual(result.pick, { clipId: 'c1', frame: 150, kind: 'picked' });
});

test('trim change clamps out-of-range picked frame to nearest boundary by default', () => {
  const pick = pickPosterFrame(clip, 110);
  const movedClip = { id: 'c1', trimStart: 120, trimEnd: 180 };
  const below = applyPosterPickForTrim(pick, movedClip);
  assert.equal(below.policy, 'clamp');
  assert.equal(below.action, 'clamp');
  assert.equal(below.changed, true);
  assert.equal(below.outOfRange, true);
  assert.deepEqual(below.pick, { clipId: 'c1', frame: 120, kind: 'picked' });

  const highPick = pickPosterFrame(clip, 190);
  const upperClip = { id: 'c1', trimStart: 120, trimEnd: 180 };
  const above = applyPosterPickForTrim(highPick, upperClip);
  assert.equal(above.action, 'clamp');
  assert.equal(above.outOfRange, true);
  assert.deepEqual(above.pick, { clipId: 'c1', frame: 179, kind: 'picked' });

  const disjoint = applyPosterPickForTrim(pick, { id: 'c1', trimStart: 300, trimEnd: 400 });
  assert.deepEqual(disjoint.pick, { clipId: 'c1', frame: 300, kind: 'picked' });
});

test('trim change can reset out-of-range picked frame to default by policy', () => {
  const pick = pickPosterFrame(clip, 190);
  const newClip = { id: 'c1', trimStart: 120, trimEnd: 180 };
  const result = applyPosterPickForTrim(pick, newClip, { onOutOfRange: 'reset' });
  assert.equal(result.policy, 'reset');
  assert.equal(result.action, 'reset');
  assert.equal(result.changed, true);
  assert.equal(result.outOfRange, true);
  assert.deepEqual(result.pick, { clipId: 'c1', frame: 120, kind: 'default' });

  const inside = applyPosterPickForTrim(pickPosterFrame(clip, 130), newClip, { onOutOfRange: 'reset' });
  assert.equal(inside.action, 'keep');
  assert.equal(inside.pick.kind, 'picked');
  assert.equal(inside.pick.frame, 130);
});

test('trim change rebases default pick to new first frame regardless of policy', () => {
  const def = createDefaultPosterPick(clip);
  const newClip = { id: 'c1', trimStart: 120, trimEnd: 180 };
  for (const onOutOfRange of ['clamp', 'reset']) {
    const result = applyPosterPickForTrim(def, newClip, { onOutOfRange });
    assert.equal(result.action, 'default');
    assert.equal(result.outOfRange, false);
    assert.deepEqual(result.pick, { clipId: 'c1', frame: 120, kind: 'default' });
    assert.equal(result.changed, true);
  }
  const sameStart = applyPosterPickForTrim(def, { id: 'c1', trimStart: 100, trimEnd: 150 });
  assert.equal(sameStart.action, 'default');
  assert.equal(sameStart.changed, false);
  assert.deepEqual(sameStart.pick, def);
});

test('trim change with missing pick yields default and rejects bad options or clip mismatch', () => {
  const missing = applyPosterPickForTrim(null, clip);
  assert.equal(missing.action, 'default');
  assert.deepEqual(missing.pick, createDefaultPosterPick(clip));

  assert.throws(() => applyPosterPickForTrim(createDefaultPosterPick(clip), clip, { onOutOfRange: 'nearest' }), {
    code: 'INVALID_TRIM_POLICY',
  });
  assert.throws(() => applyPosterPickForTrim(createDefaultPosterPick(clip), clip, 'clamp'), { code: 'INVALID_OPTIONS' });
  assert.throws(() => applyPosterPickForTrim(pickPosterFrame(clip, 150), { id: 'c2', trimStart: 100, trimEnd: 200 }), {
    code: 'PICK_CLIP_MISMATCH',
  });
});

test('resolvePosterFrame is a single canonical resolver for all surfaces', () => {
  const picked = pickPosterFrame(clip, 140);
  const direct = resolvePosterFrame(clip, picked);
  assert.equal(direct.frame, 140);
  assert.equal(direct.isDefault, false);
  assert.equal(direct.action, 'keep');

  const all = resolvePosterFrameForSurfaces(clip, picked);
  assert.equal(all.frame, 140);
  for (const surface of POSTER_FRAME_PICK_SURFACES) {
    assert.equal(all.surfaces[surface].surface, surface);
    assert.equal(all.surfaces[surface].frame, direct.frame);
    assert.deepEqual(all.surfaces[surface].pick, direct.pick);
  }
  assert.equal(resolvePosterFrameForSurface(clip, picked, 'timeline').frame, direct.frame);
  assert.equal(resolvePosterFrameForSurface(clip, picked, 'export-cover').frame, direct.frame);
  assert.throws(() => resolvePosterFrameForSurface(clip, picked, 'unknown'), { code: 'INVALID_SURFACE' });
});

test('resolver reconciles stale pick consistently on all surfaces and for default pick', () => {
  const stale = pickPosterFrame(clip, 190);
  const newClip = { id: 'c1', trimStart: 120, trimEnd: 180 };
  const clamped = resolvePosterFrameForSurfaces(newClip, stale);
  assert.equal(clamped.frame, 179);
  assert.equal(clamped.action, 'clamp');
  assert.equal(clamped.outOfRange, true);
  for (const surface of POSTER_FRAME_PICK_SURFACES) {
    assert.equal(clamped.surfaces[surface].frame, 179);
  }

  const reset = resolvePosterFrameForSurfaces(newClip, stale, { onOutOfRange: 'reset' });
  assert.equal(reset.frame, 120);
  assert.equal(reset.isDefault, true);
  assert.equal(reset.action, 'reset');
  for (const surface of POSTER_FRAME_PICK_SURFACES) {
    assert.equal(reset.surfaces[surface].frame, 120);
  }

  const missing = resolvePosterFrameForSurfaces(newClip, null);
  assert.equal(missing.frame, 120);
  assert.equal(missing.isDefault, true);
  assert.equal(missing.action, 'default');

  const staleDefault = { clipId: 'c1', frame: 100, kind: 'default' };
  const rebased = resolvePosterFrame(newClip, staleDefault);
  assert.equal(rebased.frame, 120);
  assert.equal(rebased.isDefault, true);

  assert.throws(() => resolvePosterFrame(clip, { clipId: 'c2', frame: 150, kind: 'picked' }), {
    code: 'PICK_CLIP_MISMATCH',
  });
});

test('serialize/deserialize round-trip and validation', () => {
  for (const pick of [createDefaultPosterPick(clip), pickPosterFrame(clip, 123)]) {
    const json = serializePosterPick(pick);
    assert.equal(JSON.parse(json).version, 1);
    assert.deepEqual(deserializePosterPick(json), pick);
  }
  assert.throws(() => deserializePosterPick('not json'), { code: 'INVALID_JSON' });
  assert.throws(() => deserializePosterPick(123), { code: 'INVALID_JSON' });
  assert.throws(() => deserializePosterPick(JSON.stringify({ version: 2, clipId: 'c1', frame: 1, kind: 'picked' })), {
    code: 'INVALID_VERSION',
  });
  assert.throws(() => deserializePosterPick(JSON.stringify({ version: 1, clipId: 'c1', frame: 1.5, kind: 'picked' })), {
    code: 'INVALID_PICK_FRAME',
  });
  assert.throws(() => deserializePosterPick(JSON.stringify({ version: 1, clipId: 'c1', frame: 1, kind: 'other' })), {
    code: 'INVALID_PICK_KIND',
  });
  assert.throws(() => serializePosterPick({ clipId: '', frame: 1, kind: 'picked' }), { code: 'INVALID_PICK' });
  assert.throws(() => serializePosterPick(null), { code: 'INVALID_PICK' });
});

test('AI/API recipe calls the same pure judgments', () => {
  const picked = applyPosterPickRecipe(clip, { type: 'pick-poster-frame', frame: 160 });
  assert.equal(picked.action, 'pick');
  assert.deepEqual(picked.pick, pickPosterFrame(clip, 160));
  assert.deepEqual(picked.resolution, resolvePosterFrame(clip, picked.pick));

  const reset = applyPosterPickRecipe(clip, { type: 'reset-poster-frame' });
  assert.equal(reset.action, 'reset');
  assert.deepEqual(reset.pick, resetPosterPick(clip));

  const newClip = { id: 'c1', trimStart: 120, trimEnd: 180 };
  const stale = pickPosterFrame(clip, 190);
  const reconciledClamp = applyPosterPickRecipe(newClip, {
    type: 'reconcile-poster-frame-trim',
    pick: stale,
  });
  const directClamp = applyPosterPickForTrim(stale, newClip);
  assert.equal(reconciledClamp.action, directClamp.action);
  assert.deepEqual(reconciledClamp.pick, directClamp.pick);
  assert.equal(reconciledClamp.resolution.frame, directClamp.pick.frame);

  const reconciledReset = applyPosterPickRecipe(newClip, {
    type: 'reconcile-poster-frame-trim',
    pick: stale,
    onOutOfRange: 'reset',
  });
  const directReset = applyPosterPickForTrim(stale, newClip, { onOutOfRange: 'reset' });
  assert.equal(reconciledReset.action, directReset.action);
  assert.deepEqual(reconciledReset.pick, directReset.pick);
  assert.equal(reconciledReset.resolution.frame, directReset.pick.frame);

  assert.throws(() => applyPosterPickRecipe(clip, null), { code: 'INVALID_RECIPE' });
  assert.throws(() => applyPosterPickRecipe(clip, { type: 'unknown' }), { code: 'INVALID_RECIPE' });
  assert.throws(() => applyPosterPickRecipe(clip, { type: 'pick-poster-frame', frame: 200 }), {
    code: 'OUT_OF_TRIM_RANGE',
  });
});

test('summarizePosterPick reports icon badge and resolved frame', () => {
  const summary = summarizePosterPick(clip, pickPosterFrame(clip, 100));
  assert.equal(summary.frame, 100);
  assert.equal(summary.isDefault, false);
  assert.deepEqual(summary.badge, { visible: true, icon: 'poster-frame-picked' });
  assert.deepEqual(summary.range, { start: 100, end: 200 });

  const staleSummary = summarizePosterPick({ id: 'c1', trimStart: 120, trimEnd: 180 }, pickPosterFrame(clip, 190));
  assert.equal(staleSummary.frame, 179);
  assert.equal(staleSummary.outOfRange, true);
  assert.equal(staleSummary.action, 'clamp');
});

test('all operations are pure and do not mutate inputs', () => {
  const baseClip = { id: 'c1', trimStart: 100, trimEnd: 200 };
  const pick = pickPosterFrame(baseClip, 150);
  const snapshotClip = structuredClone(baseClip);
  const snapshotPick = structuredClone(pick);

  pickPosterFrame(baseClip, 101);
  resetPosterPick(baseClip);
  applyPosterPickForTrim(pick, { id: 'c1', trimStart: 120, trimEnd: 180 });
  resolvePosterFrame(baseClip, pick);
  resolvePosterFrameForSurfaces(baseClip, pick);
  serializePosterPick(pick);
  applyPosterPickRecipe(baseClip, { type: 'pick-poster-frame', frame: 120 });
  applyPosterPickRecipe(baseClip, { type: 'reset-poster-frame' });
  summarizePosterPick(baseClip, pick);

  assert.deepEqual(baseClip, snapshotClip);
  assert.deepEqual(pick, snapshotPick);
  assert.ok(new PosterFramePickError('X', 'msg') instanceof Error);
});
