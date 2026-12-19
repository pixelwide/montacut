import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_DETACH_REASONS,
  RELINK_STATUS,
  RELINK_REASONS,
  BADGE_ICONS,
  DEFAULT_RELINK_TOLERANCE,
  RECIPE_ACTIONS,
  canDetachAudio,
  planDetachAudio,
  findDetachedPairs,
  evaluateRelink,
  planRelink,
  applyRelinkPlan,
  computeClipBadges,
  runDetachRelinkRecipe,
} from '../src/modules/clip-audio-detach-relink.mjs';

function makeProject() {
  return {
    tracks: [
      { id: 'v1', kind: 'video' },
      { id: 'v2', kind: 'video' },
      { id: 'a1', kind: 'audio' },
      { id: 'a2', kind: 'audio' },
    ],
    clips: [
      { id: 'vclip', trackId: 'v1', start: 2, duration: 4, sourceOffset: 1.5, hasAudio: true, audioMuted: false },
      { id: 'muteclip', trackId: 'v1', start: 10, duration: 3, hasAudio: true },
      { id: 'noaudio', trackId: 'v1', start: 20, duration: 2, hasAudio: false },
      { id: 'music', trackId: 'a1', start: 0, duration: 1, hasAudio: true },
    ],
  };
}

function expectCode(fn, code) {
  assert.throws(fn, (err) => err.code === code);
}

function snapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

test('constants are exported and frozen', () => {
  assert.equal(AUDIO_DETACH_REASONS.NO_AUDIO, 'NO_AUDIO');
  assert.equal(RELINK_STATUS.ALIGNED, 'aligned');
  assert.equal(RELINK_REASONS.MISSING_ORIGINAL, 'MISSING_ORIGINAL');
  assert.deepEqual({ ...BADGE_ICONS }, {
    DETACHED: 'detach',
    MISALIGNED: 'detach-warning',
    ORPHAN: 'unlink',
  });
  assert.equal(DEFAULT_RELINK_TOLERANCE, 0.05);
  assert.equal(RECIPE_ACTIONS.APPLY_RELINK, 'apply-relink');
  assert.equal(Object.isFrozen(AUDIO_DETACH_REASONS), true);
  assert.equal(Object.isFrozen(BADGE_ICONS), true);
});

test('canDetachAudio accepts a video clip with audio', () => {
  const p = makeProject();
  assert.deepEqual(canDetachAudio(p, 'vclip'), { canDetach: true, reason: null, clipId: 'vclip' });
});

test('canDetachAudio rejects no-audio, audio-only, already-detached, locked and missing targets', () => {
  const p = makeProject();
  assert.equal(canDetachAudio(p, 'noaudio').reason, AUDIO_DETACH_REASONS.NO_AUDIO);
  assert.equal(canDetachAudio(p, 'music').reason, AUDIO_DETACH_REASONS.AUDIO_ONLY_CLIP);
  assert.equal(canDetachAudio(p, 'missing').reason, AUDIO_DETACH_REASONS.CLIP_NOT_FOUND);

  p.clips.push({ id: 'audio-kind', trackId: 'v1', start: 30, duration: 1, hasAudio: true, kind: 'audio' });
  assert.equal(canDetachAudio(p, 'audio-kind').reason, AUDIO_DETACH_REASONS.AUDIO_ONLY_CLIP);

  p.clips.push({ id: 'detached-parent', trackId: 'v1', start: 32, duration: 1, hasAudio: true, detachedAudioId: 'audio-child' });
  p.clips.push({ id: 'audio-child', trackId: 'a2', start: 32, duration: 1, hasAudio: true, detachedFrom: 'detached-parent' });
  assert.equal(canDetachAudio(p, 'detached-parent').reason, AUDIO_DETACH_REASONS.ALREADY_DETACHED);
  assert.equal(canDetachAudio(p, 'audio-child').reason, AUDIO_DETACH_REASONS.ALREADY_DETACHED);

  p.clips.push({ id: 'legacy-flag', trackId: 'v1', start: 34, duration: 1, hasAudio: true, audioDetached: true });
  assert.equal(canDetachAudio(p, 'legacy-flag').reason, AUDIO_DETACH_REASONS.ALREADY_DETACHED);

  p.clips.push({ id: 'locked-clip', trackId: 'v1', start: 36, duration: 1, hasAudio: true, locked: true });
  assert.equal(canDetachAudio(p, 'locked-clip').reason, AUDIO_DETACH_REASONS.CLIP_LOCKED);

  p.tracks.push({ id: 'v-locked', kind: 'video', locked: true });
  p.clips.push({ id: 'on-locked-track', trackId: 'v-locked', start: 0, duration: 1, hasAudio: true });
  assert.equal(canDetachAudio(p, 'on-locked-track').reason, AUDIO_DETACH_REASONS.TRACK_LOCKED);

  p.clips.push({ id: 'orphan-track', trackId: 'gone', start: 0, duration: 1, hasAudio: true });
  assert.equal(canDetachAudio(p, 'orphan-track').reason, AUDIO_DETACH_REASONS.TRACK_NOT_FOUND);
});

test('canDetachAudio defends invalid input', () => {
  const p = makeProject();
  expectCode(() => canDetachAudio(null, 'vclip'), 'INVALID_PROJECT');
  expectCode(() => canDetachAudio({ tracks: [], clips: {} }, 'vclip'), 'INVALID_PROJECT');
  expectCode(() => canDetachAudio({ tracks: [{ id: 't', kind: 'audio' }], clips: [{ id: 'c', trackId: 't', start: 0, duration: 1, hasAudio: 'yes' }] }, 'c'), 'INVALID_PROJECT');
  expectCode(() => canDetachAudio(p, ''), 'INVALID_CLIP_ID');
  expectCode(() => canDetachAudio(p, 42), 'INVALID_CLIP_ID');
});

test('planDetachAudio preserves start, duration, and source offset and mutes original', () => {
  const p = makeProject();
  const before = snapshot(p);
  const plan = planDetachAudio(p, { clipId: 'vclip' });

  assert.equal(plan.ok, true);
  assert.equal(plan.clipId, 'vclip');
  assert.equal(plan.reason, null);
  assert.equal(plan.muteOriginal, true);
  assert.deepEqual(plan.audioClip, {
    id: 'detached-audio-vclip',
    trackId: 'a2',
    kind: 'audio',
    start: 2,
    duration: 4,
    sourceOffset: 1.5,
    hasAudio: true,
    audioMuted: false,
    detachedFrom: 'vclip',
  });
  assert.deepEqual(plan.originalPatch, {
    audioMuted: true,
    detachedAudioId: 'detached-audio-vclip',
  });
  assert.equal(plan.trackChoice.strategy, 'empty-track');
  assert.equal(plan.trackChoice.trackId, 'a2');
  assert.equal(plan.trackChoice.suggestedTrack, null);
  assert.deepEqual(plan.badge, { icon: BADGE_ICONS.DETACHED, state: 'detached' });
  assert.deepEqual(p, before, 'input project must not be mutated');
});

test('planDetachAudio preserves sourceIn alias as sourceOffset', () => {
  const p = makeProject();
  p.clips[0].sourceIn = 0.75;
  delete p.clips[0].sourceOffset;
  const plan = planDetachAudio(p, { clipId: 'vclip' });
  assert.equal(plan.audioClip.sourceOffset, 0.75);
});

test('planDetachAudio returns reason for non-detachable clip', () => {
  const p = makeProject();
  const plan = planDetachAudio(p, { clipId: 'noaudio' });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, AUDIO_DETACH_REASONS.NO_AUDIO);
  assert.equal(plan.audioClip, null);
  assert.equal(plan.originalPatch, null);
  assert.equal(plan.trackChoice, null);
  assert.equal(plan.badge, null);
});

test('planDetachAudio picks an empty audio track before a non-empty free track', () => {
  const p = makeProject();
  // a1 has a clip outside the range (free at 2..6) but is not empty; a2 is empty.
  const plan = planDetachAudio(p, { clipId: 'vclip' });
  assert.equal(plan.audioClip.trackId, 'a2');
  assert.equal(plan.trackChoice.strategy, 'empty-track');
});

test('planDetachAudio uses a non-empty free track when no empty track exists', () => {
  const p = makeProject();
  p.clips.push({ id: 'a2-elsewhere', trackId: 'a2', start: 50, duration: 1, hasAudio: true });
  const plan = planDetachAudio(p, { clipId: 'vclip' });
  assert.equal(plan.audioClip.trackId, 'a1');
  assert.equal(plan.trackChoice.strategy, 'free-track');
});

test('planDetachAudio suggests a new audio track when all audio tracks overlap', () => {
  const p = makeProject();
  p.clips.push({ id: 'block-a1', trackId: 'a1', start: 2, duration: 4, hasAudio: true });
  p.clips.push({ id: 'block-a2', trackId: 'a2', start: 2, duration: 4, hasAudio: true });
  const plan = planDetachAudio(p, { clipId: 'vclip' });
  assert.equal(plan.trackChoice.strategy, 'new-track');
  assert.equal(plan.trackChoice.trackId, 'audio-new-1');
  assert.deepEqual(plan.trackChoice.suggestedTrack, { id: 'audio-new-1', kind: 'audio', locked: false });
  assert.equal(plan.audioClip.trackId, 'audio-new-1');
});

test('planDetachAudio respects newTrackId, skips locked tracks, and avoids id collisions', () => {
  const p = makeProject();
  p.clips.push({ id: 'block-a1', trackId: 'a1', start: 2, duration: 4, hasAudio: true });
  p.clips.push({ id: 'block-a2', trackId: 'a2', start: 2, duration: 4, hasAudio: true });
  p.tracks.push({ id: 'a-locked', kind: 'audio', locked: true });
  p.clips.push({ id: 'detached-audio-vclip', trackId: 'a1', start: 90, duration: 1, hasAudio: true });

  const plan = planDetachAudio(p, { clipId: 'vclip', newTrackId: 'audio-new-9' });
  assert.equal(plan.trackChoice.strategy, 'new-track');
  assert.equal(plan.audioClip.trackId, 'audio-new-9');
  assert.equal(plan.audioClip.id, 'detached-audio-vclip-2');
  assert.equal(plan.originalPatch.detachedAudioId, 'detached-audio-vclip-2');
});

test('planDetachAudio honors a valid preferred track and validates options', () => {
  const p = makeProject();
  const plan = planDetachAudio(p, { clipId: 'vclip', preferredTrackId: 'a1' });
  assert.equal(plan.trackChoice.strategy, 'preferred-track');
  assert.equal(plan.audioClip.trackId, 'a1');

  expectCode(() => planDetachAudio(p, { clipId: 'vclip', preferredTrackId: 'missing' }), 'INVALID_PREFERRED_TRACK');
  expectCode(() => planDetachAudio(p, { clipId: 'vclip', preferredTrackId: 'v1' }), 'INVALID_PREFERRED_TRACK');
  expectCode(() => planDetachAudio(p, { clipId: 'vclip', newTrackId: 'v1' }), 'INVALID_NEW_TRACK_ID');
  expectCode(() => planDetachAudio(p, { clipId: 'vclip', newTrackId: '' }), 'INVALID_NEW_TRACK_ID');
  expectCode(() => planDetachAudio(p, null), 'INVALID_OPTIONS');
  expectCode(() => planDetachAudio(p, {}), 'INVALID_CLIP_ID');
});

test('findDetachedPairs finds pairs via either reference and reports both orphan kinds', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig-a', trackId: 'v1', start: 0, duration: 2, hasAudio: true, audioMuted: true, detachedAudioId: 'aud-a' },
      { id: 'aud-a', trackId: 'a1', start: 0, duration: 2, hasAudio: true, detachedFrom: 'orig-a' },
      { id: 'orig-b', trackId: 'v1', start: 5, duration: 2, hasAudio: true, audioMuted: true, detachedAudioId: 'aud-b' },
      { id: 'aud-b', trackId: 'a1', start: 5, duration: 2, hasAudio: true },
      { id: 'aud-orphan', trackId: 'a1', start: 9, duration: 1, hasAudio: true, detachedFrom: 'orig-gone' },
      { id: 'orig-orphan', trackId: 'v1', start: 12, duration: 1, hasAudio: true, detachedAudioId: 'aud-gone' },
    ],
  };
  const result = findDetachedPairs(p);
  assert.equal(result.pairs.length, 2);
  assert.equal(result.pairs[0].originalId, 'orig-a');
  assert.equal(result.pairs[0].audioId, 'aud-a');
  assert.equal(result.pairs[0].linkedBy, 'detachedFrom');
  assert.equal(result.pairs[1].originalId, 'orig-b');
  assert.equal(result.pairs[1].audioId, 'aud-b');
  assert.equal(result.pairs[1].linkedBy, 'detachedAudioId');
  assert.equal(result.orphans.length, 2);
  const audioOrphan = result.orphans.find((o) => o.kind === 'audio-orphan');
  assert.equal(audioOrphan.reason, RELINK_REASONS.MISSING_ORIGINAL);
  assert.equal(audioOrphan.audioId, 'aud-orphan');
  assert.equal(audioOrphan.clip.id, 'aud-orphan');
  const originalOrphan = result.orphans.find((o) => o.kind === 'original-orphan');
  assert.equal(originalOrphan.reason, RELINK_REASONS.MISSING_AUDIO);
  assert.equal(originalOrphan.originalId, 'orig-orphan');
  assert.equal(originalOrphan.clip.id, 'orig-orphan');
});

test('evaluateRelink judges aligned pairs within tolerance', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig', trackId: 'v1', start: 1, duration: 3, sourceOffset: 0.5, hasAudio: true, audioMuted: true, detachedAudioId: 'aud' },
      { id: 'aud', trackId: 'a1', start: 1.05, duration: 3.04, sourceOffset: 0.46, hasAudio: true, detachedFrom: 'orig' },
    ],
  };
  const judgment = evaluateRelink(p, 'orig');
  assert.equal(judgment.ok, true);
  assert.equal(judgment.status, RELINK_STATUS.ALIGNED);
  assert.equal(judgment.withinTolerance, true);
  assert.equal(judgment.realign, null);
  assert.deepEqual(judgment.badge, { icon: BADGE_ICONS.DETACHED, state: 'detached' });
  assert.ok(Math.abs(judgment.deltas.start - 0.05) < 1e-9);
});

test('evaluateRelink detects misalignment and computes realignment for each anchor', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig', trackId: 'v1', start: 1, duration: 3, sourceOffset: 0.5, hasAudio: true, audioMuted: true, detachedAudioId: 'aud' },
      { id: 'aud', trackId: 'a1', start: 1.2, duration: 2.5, sourceOffset: 0.1, hasAudio: true, detachedFrom: 'orig' },
    ],
  };
  const videoAnchor = evaluateRelink(p, 'aud');
  assert.equal(videoAnchor.ok, false);
  assert.equal(videoAnchor.status, RELINK_STATUS.MISALIGNED);
  assert.equal(videoAnchor.reason, RELINK_REASONS.MISALIGNED);
  assert.deepEqual(videoAnchor.badge, { icon: BADGE_ICONS.MISALIGNED, state: 'misaligned' });
  assert.deepEqual(videoAnchor.realign, {
    needed: true,
    anchor: 'video',
    clipId: 'aud',
    role: 'audio',
    patch: { start: 1, duration: 3, sourceOffset: 0.5 },
    delta: { start: 0.19999999999999996, duration: -0.5, sourceOffset: -0.4 },
  });

  const audioAnchor = evaluateRelink(p, { originalId: 'orig' }, { anchor: 'audio' });
  assert.equal(audioAnchor.status, RELINK_STATUS.MISALIGNED);
  assert.deepEqual(audioAnchor.realign, {
    needed: true,
    anchor: 'audio',
    clipId: 'orig',
    role: 'original',
    patch: { start: 1.2, duration: 2.5, sourceOffset: 0.1 },
    delta: { start: 0.19999999999999996, duration: -0.5, sourceOffset: -0.4 },
  });
});

test('evaluateRelink tolerance boundary and zero tolerance', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig', trackId: 'v1', start: 0, duration: 2, hasAudio: true, detachedAudioId: 'aud' },
      { id: 'aud', trackId: 'a1', start: 0.05, duration: 2, hasAudio: true, detachedFrom: 'orig' },
    ],
  };
  assert.equal(evaluateRelink(p, 'orig').status, RELINK_STATUS.ALIGNED);
  assert.equal(evaluateRelink(p, 'orig', { tolerance: 0.049 }).status, RELINK_STATUS.MISALIGNED);
  assert.equal(evaluateRelink(p, 'orig', { tolerance: 0 }).status, RELINK_STATUS.MISALIGNED);
  p.clips[1].start = 0;
  assert.equal(evaluateRelink(p, 'orig', { tolerance: 0 }).status, RELINK_STATUS.ALIGNED);
});

test('evaluateRelink reports orphan status when one side is deleted', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'aud-orphan', trackId: 'a1', start: 0, duration: 2, hasAudio: true, detachedFrom: 'orig-gone' },
      { id: 'orig-orphan', trackId: 'v1', start: 4, duration: 2, hasAudio: true, detachedAudioId: 'aud-gone' },
    ],
  };
  const audioOrphan = evaluateRelink(p, 'aud-orphan');
  assert.equal(audioOrphan.status, RELINK_STATUS.ORPHAN);
  assert.equal(audioOrphan.reason, RELINK_REASONS.MISSING_ORIGINAL);
  assert.equal(audioOrphan.orphanKind, 'audio-orphan');
  assert.equal(audioOrphan.existingClipId, 'aud-orphan');
  assert.deepEqual(audioOrphan.badge, { icon: BADGE_ICONS.ORPHAN, state: 'orphan' });

  const originalOrphan = evaluateRelink(p, { originalId: 'orig-orphan' });
  assert.equal(originalOrphan.status, RELINK_STATUS.ORPHAN);
  assert.equal(originalOrphan.reason, RELINK_REASONS.MISSING_AUDIO);
  assert.equal(originalOrphan.orphanKind, 'original-orphan');
});

test('evaluateRelink returns not-detached for unrelated clips and validates input', () => {
  const p = makeProject();
  const judgment = evaluateRelink(p, 'vclip');
  assert.equal(judgment.ok, false);
  assert.equal(judgment.status, RELINK_STATUS.NOT_DETACHED);
  assert.equal(judgment.reason, RELINK_REASONS.NOT_DETACHED);
  assert.equal(judgment.badge, null);

  expectCode(() => evaluateRelink(p, ''), 'INVALID_TARGET');
  expectCode(() => evaluateRelink(p, {}), 'INVALID_TARGET');
  expectCode(() => evaluateRelink(p, 123), 'INVALID_TARGET');
  expectCode(() => evaluateRelink(p, 'vclip', { tolerance: -1 }), 'INVALID_TOLERANCE');
  expectCode(() => evaluateRelink(p, 'vclip', { tolerance: Number.NaN }), 'INVALID_TOLERANCE');
  expectCode(() => evaluateRelink(p, 'vclip', { anchor: 'timeline' }), 'INVALID_ANCHOR');
});

test('planRelink and applyRelinkPlan relink an aligned pair without mutating input', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig', trackId: 'v1', start: 1, duration: 3, sourceOffset: 0.5, hasAudio: true, audioMuted: true, detachedAudioId: 'aud', label: 'keep-me' },
      { id: 'aud', trackId: 'a1', start: 1, duration: 3, sourceOffset: 0.5, hasAudio: true, detachedFrom: 'orig' },
      { id: 'other', trackId: 'v1', start: 10, duration: 1, hasAudio: true },
    ],
  };
  const before = snapshot(p);
  const plan = planRelink(p, 'orig');
  assert.equal(plan.ok, true);
  assert.equal(plan.status, RELINK_STATUS.ALIGNED);
  assert.deepEqual(plan.removeClipIds, ['aud']);
  assert.deepEqual(plan.patches, [
    { clipId: 'orig', patch: { audioMuted: false, detachedAudioId: null } },
  ]);
  assert.equal(plan.needsRealign, false);

  const next = applyRelinkPlan(p, plan);
  assert.deepEqual(p, before);
  assert.equal(next.clips.length, 2);
  assert.equal(next.clips.find((c) => c.id === 'aud'), undefined);
  const orig = next.clips.find((c) => c.id === 'orig');
  assert.equal(orig.audioMuted, false);
  assert.equal(orig.detachedAudioId, null);
  assert.equal(orig.label, 'keep-me');
  assert.equal(next.clips.find((c) => c.id === 'other').start, 10);
});

test('planRelink handles misaligned pairs and orphan/non-detached results', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig', trackId: 'v1', start: 1, duration: 3, sourceOffset: 0.5, hasAudio: true, audioMuted: true, detachedAudioId: 'aud' },
      { id: 'aud', trackId: 'a1', start: 2, duration: 2, sourceOffset: 0.1, hasAudio: true, detachedFrom: 'orig' },
    ],
  };
  const videoPlan = planRelink(p, 'orig');
  assert.equal(videoPlan.ok, true);
  assert.equal(videoPlan.status, RELINK_STATUS.MISALIGNED);
  assert.equal(videoPlan.needsRealign, true);
  assert.deepEqual(videoPlan.realign.patch, { start: 1, duration: 3, sourceOffset: 0.5 });

  const audioPlan = planRelink(p, 'orig', { anchor: 'audio' });
  assert.equal(audioPlan.ok, true);
  assert.deepEqual(audioPlan.patches, [{
    clipId: 'orig',
    patch: { audioMuted: false, detachedAudioId: null, start: 2, duration: 2, sourceOffset: 0.1 },
  }]);
  const applied = applyRelinkPlan(p, audioPlan);
  assert.equal(applied.clips.find((c) => c.id === 'orig').start, 2);

  const orphanProject = {
    tracks: [{ id: 'a1', kind: 'audio' }],
    clips: [{ id: 'aud', trackId: 'a1', start: 0, duration: 1, hasAudio: true, detachedFrom: 'gone' }],
  };
  const orphanPlan = planRelink(orphanProject, 'aud');
  assert.equal(orphanPlan.ok, false);
  assert.equal(orphanPlan.status, RELINK_STATUS.ORPHAN);
  assert.equal(orphanPlan.reason, RELINK_REASONS.MISSING_ORIGINAL);

  const notDetached = planRelink(makeProject(), 'vclip');
  assert.equal(notDetached.ok, false);
  assert.equal(notDetached.status, RELINK_STATUS.NOT_DETACHED);
  expectCode(() => applyRelinkPlan(p, { ok: false }), 'INVALID_PLAN');
  expectCode(() => applyRelinkPlan(p, { ok: true, removeClipIds: ['gone'], patches: [] }), 'INVALID_PLAN');
});

test('computeClipBadges returns icon-only badges for pairs and orphans in clip order', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig-ok', trackId: 'v1', start: 0, duration: 2, hasAudio: true, detachedAudioId: 'aud-ok' },
      { id: 'aud-ok', trackId: 'a1', start: 0, duration: 2, hasAudio: true, detachedFrom: 'orig-ok' },
      { id: 'orig-off', trackId: 'v1', start: 4, duration: 2, hasAudio: true, detachedAudioId: 'aud-off' },
      { id: 'aud-off', trackId: 'a1', start: 5, duration: 2, hasAudio: true, detachedFrom: 'orig-off' },
      { id: 'aud-orphan', trackId: 'a1', start: 8, duration: 1, hasAudio: true, detachedFrom: 'gone' },
      { id: 'plain', trackId: 'v1', start: 10, duration: 1, hasAudio: true },
    ],
  };
  const badges = computeClipBadges(p);
  assert.deepEqual(badges, [
    { clipId: 'orig-ok', icon: BADGE_ICONS.DETACHED, state: 'detached' },
    { clipId: 'aud-ok', icon: BADGE_ICONS.DETACHED, state: 'detached' },
    { clipId: 'orig-off', icon: BADGE_ICONS.MISALIGNED, state: 'misaligned' },
    { clipId: 'aud-off', icon: BADGE_ICONS.MISALIGNED, state: 'misaligned' },
    { clipId: 'aud-orphan', icon: BADGE_ICONS.ORPHAN, state: 'orphan' },
  ]);
  assert.equal(badges.some((b) => b.clipId === 'plain'), false);
  assert.equal(badges.every((b) => Object.keys(b).sort().join(',') === 'clipId,icon,state'), true);
});

test('runDetachRelinkRecipe exposes all judgments through a pure recipe API', () => {
  const p = makeProject();
  const before = snapshot(p);

  assert.deepEqual(
    runDetachRelinkRecipe(p, { action: RECIPE_ACTIONS.CAN_DETACH, clipId: 'vclip' }),
    canDetachAudio(p, 'vclip'),
  );
  assert.deepEqual(
    runDetachRelinkRecipe(p, { action: RECIPE_ACTIONS.PLAN_DETACH, clipId: 'vclip' }),
    planDetachAudio(p, { clipId: 'vclip' }),
  );
  assert.deepEqual(
    runDetachRelinkRecipe(p, { action: RECIPE_ACTIONS.FIND_PAIRS }),
    findDetachedPairs(p),
  );
  assert.deepEqual(
    runDetachRelinkRecipe(p, { action: RECIPE_ACTIONS.EVALUATE_RELINK, target: 'vclip', tolerance: 0.1 }),
    evaluateRelink(p, 'vclip', { tolerance: 0.1 }),
  );
  assert.deepEqual(
    runDetachRelinkRecipe(p, { action: RECIPE_ACTIONS.PLAN_RELINK, target: 'vclip' }),
    planRelink(p, 'vclip'),
  );
  assert.deepEqual(
    runDetachRelinkRecipe(p, { action: RECIPE_ACTIONS.CLIP_BADGES }),
    computeClipBadges(p),
  );

  const detached = runDetachRelinkRecipe(p, {
    action: RECIPE_ACTIONS.APPLY_RELINK,
    target: 'vclip',
  });
  assert.equal(detached.plan.ok, false);
  assert.equal(detached.project, null);

  expectCode(() => runDetachRelinkRecipe(p, { action: 'bogus' }), 'UNKNOWN_ACTION');
  expectCode(() => runDetachRelinkRecipe(p, null), 'INVALID_RECIPE');
  expectCode(() => runDetachRelinkRecipe(p, []), 'INVALID_RECIPE');
  assert.deepEqual(p, before);
});

test('runDetachRelinkRecipe apply-relink returns a new project for a detached pair', () => {
  const p = {
    tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
    clips: [
      { id: 'orig', trackId: 'v1', start: 1, duration: 3, hasAudio: true, audioMuted: true, detachedAudioId: 'aud' },
      { id: 'aud', trackId: 'a1', start: 1, duration: 3, hasAudio: true, detachedFrom: 'orig' },
    ],
  };
  const before = snapshot(p);
  const result = runDetachRelinkRecipe(p, {
    action: RECIPE_ACTIONS.APPLY_RELINK,
    target: 'orig',
  });
  assert.equal(result.plan.ok, true);
  assert.equal(result.project.clips.length, 1);
  assert.equal(result.project.clips[0].id, 'orig');
  assert.equal(result.project.clips[0].audioMuted, false);
  assert.equal(result.project.clips[0].detachedAudioId, null);
  assert.deepEqual(p, before);
});
