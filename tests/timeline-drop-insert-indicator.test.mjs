import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DROP_INDICATOR_VERSION,
  DROP_KINDS,
  DROP_MODES,
  DROP_REASONS,
  INVALID_ITEM_REASONS,
  MEDIA_KINDS,
  PLATFORM_DROP_BINDINGS,
  SNAP_REASONS,
  applyDropInsertion,
  commitDropInsertion,
  createDropIndicator,
  detectDropPlatform,
  executeDropIndicatorCommand,
  getDropPlatformBindings,
  normalizeDropItems,
  resolveDropInsertion,
  runDropIndicatorRecipe,
} from '../src/modules/timeline-drop-insert-indicator.mjs';

const NO_SNAP = { enabled: false };

function makeTracks() {
  return [
    { id: 'v1', kind: 'video', locked: false, y: 0, height: 48, clips: [] },
    { id: 'a1', kind: 'audio', locked: false, y: 48, height: 48, clips: [] },
    { id: 's1', kind: 'subtitle', locked: false, y: 96, height: 48, clips: [] },
  ];
}

function baseInput(overrides = {}) {
  return {
    tracks: makeTracks(),
    layout: { pixelsPerFrame: 1, originX: 0, startFrame: 0 },
    pointer: { x: 100, y: 10 },
    snap: NO_SNAP,
    items: [{ id: 'm1', name: 'clip.mp4', kind: 'video', duration: 10 }],
    ...overrides,
  };
}

test('empty track drop resolves as insert-gap with ghost clip and insert line', () => {
  const input = baseInput({
    layout: { pixelsPerFrame: 2, originX: 100, startFrame: 0 },
    pointer: { x: 300, y: 10 }, // frame 100
    items: [{ id: 'm1', name: 'a.mp4', kind: 'video', duration: 30 }],
  });
  const snapshot = JSON.stringify(input);
  const state = resolveDropInsertion(input);

  assert.equal(state.version, DROP_INDICATOR_VERSION);
  assert.equal(state.ok, true);
  assert.equal(state.available, true);
  assert.equal(state.kind, DROP_KINDS.INSERT_GAP);
  assert.equal(state.mode, DROP_MODES.INSERT);
  assert.equal(state.targetTrackId, 'v1');
  assert.equal(state.time, 100);
  assert.equal(state.endTime, 130);
  assert.equal(state.duration, 30);
  assert.equal(state.ghosts.length, 1);
  assert.equal(state.ghosts[0].start, 100);
  assert.equal(state.ghosts[0].end, 130);
  assert.equal(state.ghosts[0].duration, 30);
  assert.equal(state.insertLine.visible, true);
  assert.equal(state.insertLine.trackId, 'v1');
  assert.equal(state.insertLine.time, 100);
  assert.deepEqual(state.overlappingClips, []);
  assert.deepEqual(state.pushedClips, []);
  assert.equal(state.overwriteCandidate, false);
  assert.equal(state.nextTrackClips.length, 1);
  assert.equal(state.nextTrackClips[0].start, 100);
  assert.equal(JSON.stringify(input), snapshot, 'resolve must not mutate input');
});

test('pointer y selects track and track-outside / boundary handling is distinct', () => {
  const onAudio = resolveDropInsertion(baseInput({
    pointer: { x: 50, y: 48 }, // top edge of audio track
    items: [{ id: 'a', kind: 'audio', duration: 10 }],
  }));
  assert.equal(onAudio.ok, true);
  assert.equal(onAudio.targetTrackId, 'a1');
  assert.equal(onAudio.track.index, 1);

  const outside = resolveDropInsertion(baseInput({ pointer: { x: 50, y: 200 } }));
  assert.equal(outside.ok, false);
  assert.equal(outside.available, false);
  assert.equal(outside.reason, DROP_REASONS.OUTSIDE_TRACK);
  assert.equal(outside.insertLine.visible, false);
});

test('locked track is unavailable with locked-track reason', () => {
  const tracks = makeTracks();
  tracks[0].locked = true;
  const state = resolveDropInsertion(baseInput({ tracks }));
  assert.equal(state.ok, false);
  assert.equal(state.reason, DROP_REASONS.LOCKED_TRACK);
  assert.equal(state.targetTrackId, 'v1');
  assert.equal(state.track.locked, true);
  assert.equal(state.ghosts.length, 0);
});

test('incompatible media kind is rejected with incompatible-media reason', () => {
  const audioOnVideo = resolveDropInsertion(baseInput({
    items: [{ id: 'a', kind: 'audio', duration: 10 }],
  }));
  assert.equal(audioOnVideo.ok, false);
  assert.equal(audioOnVideo.reason, DROP_REASONS.INCOMPATIBLE_MEDIA);
  assert.equal(audioOnVideo.incompatibleItems.length, 1);
  assert.equal(audioOnVideo.incompatibleItems[0].kind, 'audio');

  const videoOnAudio = resolveDropInsertion(baseInput({
    pointer: { x: 50, y: 60 },
    items: [{ id: 'v', kind: 'video', duration: 10 }],
  }));
  assert.equal(videoOnAudio.ok, false);
  assert.equal(videoOnAudio.reason, DROP_REASONS.INCOMPATIBLE_MEDIA);

  const subtitleOnSubtitle = resolveDropInsertion(baseInput({
    pointer: { x: 50, y: 100 },
    items: [{ id: 's', kind: 'subtitle', duration: 10 }],
  }));
  assert.equal(subtitleOnSubtitle.ok, true);
  assert.equal(subtitleOnSubtitle.targetTrackId, 's1');
});

test('invalid inputs are defended with distinct reasons', () => {
  assert.equal(
    resolveDropInsertion(baseInput({ pointer: { x: NaN, y: 10 } })).reason,
    DROP_REASONS.INVALID_POINTER,
  );
  assert.equal(
    resolveDropInsertion(baseInput({ layout: { pixelsPerFrame: 0 } })).reason,
    DROP_REASONS.INVALID_LAYOUT,
  );
  assert.equal(
    resolveDropInsertion(baseInput({ tracks: [] })).reason,
    DROP_REASONS.NO_TRACKS,
  );
  assert.equal(
    resolveDropInsertion(baseInput({ items: [] })).reason,
    DROP_REASONS.EMPTY_DROP,
  );
  assert.equal(
    resolveDropInsertion(baseInput({
      items: [{ id: 'bad', kind: 'video', duration: 0 }],
    })).reason,
    DROP_REASONS.INVALID_MEDIA,
  );
  assert.equal(
    resolveDropInsertion(baseInput({ mode: 'bogus' })).reason,
    DROP_REASONS.INVALID_MODE,
  );
  assert.equal(resolveDropInsertion(null).reason, DROP_REASONS.INVALID_POINTER);
});

test('layout mapping uses pixelsPerFrame, originX, startFrame and trackLayout geometry', () => {
  const state = resolveDropInsertion({
    tracks: [{ id: 'v1', kind: 'video' }],
    layout: {
      pixelsPerFrame: 4,
      originX: 200,
      startFrame: 10,
      trackLayout: [{ trackId: 'v1', y: 100, height: 30 }],
    },
    pointer: { x: 240, y: 115 }, // 10 + (240 - 200) / 4 = 20
    snap: NO_SNAP,
    items: [{ id: 'm1', kind: 'video', duration: 5 }],
  });
  assert.equal(state.ok, true);
  assert.equal(state.targetTrackId, 'v1');
  assert.equal(state.time, 20);
  assert.equal(state.track.y, 100);
  assert.equal(state.track.height, 30);
});

test('snap applies to nearest clip edge within threshold and reports target', () => {
  const tracks = makeTracks();
  tracks[0].clips = [{ id: 'c1', start: 100, duration: 50 }]; // end 150
  const state = resolveDropInsertion({
    tracks,
    layout: { pixelsPerFrame: 2, originX: 100, startFrame: 0 },
    pointer: { x: 100 + 148 * 2, y: 10 }, // raw frame 148
    snap: { enabled: true, thresholdPx: 8 }, // 4 frames
    items: [{ id: 'm1', kind: 'video', duration: 10 }],
  });
  assert.equal(state.ok, true);
  assert.equal(state.rawTime, 148);
  assert.equal(state.time, 150);
  assert.equal(state.snap.applied, true);
  assert.equal(state.snap.reason, SNAP_REASONS.SNAPPED);
  assert.equal(state.snap.target.kind, 'clip-end');
  assert.equal(state.snap.target.clipId, 'c1');
  assert.equal(state.ghosts[0].start, 150);
});

test('snap reports no-candidate, disabled and bypass reasons', () => {
  const tracks = makeTracks();
  tracks[0].clips = [{ id: 'c1', start: 100, duration: 50 }];
  const common = {
    tracks,
    layout: { pixelsPerFrame: 2, originX: 100, startFrame: 0 },
    pointer: { x: 100 + 145 * 2, y: 10 }, // 5 frames from edge 150, threshold 4
    items: [{ id: 'm1', kind: 'video', duration: 10 }],
  };
  const noCandidate = resolveDropInsertion({
    ...common,
    snap: { enabled: true, thresholdPx: 8 },
  });
  assert.equal(noCandidate.snap.applied, false);
  assert.equal(noCandidate.snap.reason, SNAP_REASONS.NO_CANDIDATE);
  assert.equal(noCandidate.time, 145);

  const near = resolveDropInsertion({
    ...common,
    pointer: { x: 100 + 148 * 2, y: 10 },
    snap: { enabled: false, thresholdPx: 8 },
  });
  assert.equal(near.snap.applied, false);
  assert.equal(near.snap.reason, SNAP_REASONS.DISABLED);
  assert.equal(near.time, 148);

  const bypass = resolveDropInsertion({
    ...common,
    pointer: { x: 100 + 148 * 2, y: 10 },
    snap: { enabled: true, thresholdPx: 8 },
    bypassSnap: true,
  });
  assert.equal(bypass.snap.applied, false);
  assert.equal(bypass.snap.reason, SNAP_REASONS.BYPASS);
  assert.equal(bypass.time, 148);
});

test('snap can target playhead and timeline start', () => {
  const tracks = makeTracks();
  const playheadState = resolveDropInsertion({
    tracks,
    layout: { pixelsPerFrame: 1, originX: 0, startFrame: 0 },
    pointer: { x: 51, y: 10 },
    snap: { enabled: true, thresholdPx: 4 },
    playhead: 50,
    items: [{ id: 'm1', kind: 'video', duration: 5 }],
  });
  assert.equal(playheadState.time, 50);
  assert.equal(playheadState.snap.target.kind, 'playhead');

  const startState = resolveDropInsertion({
    tracks,
    layout: { pixelsPerFrame: 1, originX: 0, startFrame: 0 },
    pointer: { x: 2, y: 10 },
    snap: { enabled: true, thresholdPx: 4 },
    items: [{ id: 'm1', kind: 'video', duration: 5 }],
  });
  assert.equal(startState.time, 0);
  assert.equal(startState.snap.target.kind, 'timeline-start');
});

test('insert between clips pushes following clips right', () => {
  const tracks = makeTracks();
  tracks[0].clips = [
    { id: 'c1', start: 0, duration: 50 },
    { id: 'c2', start: 80, duration: 40 },
  ];
  const input = baseInput({
    tracks,
    pointer: { x: 60, y: 10 },
    items: [{ id: 'm1', kind: 'video', duration: 10 }],
  });
  const state = resolveDropInsertion(input);
  assert.equal(state.ok, true);
  assert.equal(state.kind, DROP_KINDS.INSERT_BETWEEN);
  assert.equal(state.time, 60);
  assert.equal(state.overlappingClipIds.length, 0);
  assert.deepEqual(state.pushedClips.map((p) => [p.id, p.fromStart, p.toStart]), [['c2', 80, 90]]);
  const byId = new Map(state.nextTrackClips.map((c) => [c.id, c]));
  assert.equal(byId.get('c1').start, 0);
  assert.equal(byId.get('m1').start, 60);
  assert.equal(byId.get('c2').start, 90);

  const applied = applyDropInsertion(input);
  assert.equal(applied.ok, true);
  assert.equal(applied.placedClips[0].start, state.ghosts[0].start);
  assert.equal(applied.placedClips[0].start, state.insertLine.time);
  const appliedClips = new Map(applied.tracks[0].clips.map((c) => [c.id, c]));
  assert.equal(appliedClips.get('c2').start, 90);
});

test('insert at clip boundary pushes later clip and reports overlapping clips', () => {
  const tracks = makeTracks();
  tracks[0].clips = [
    { id: 'c1', start: 0, duration: 50 },
    { id: 'c2', start: 50, duration: 40 },
  ];
  const state = resolveDropInsertion(baseInput({
    tracks,
    pointer: { x: 50, y: 10 },
    items: [{ id: 'm1', kind: 'video', duration: 10 }],
  }));
  assert.equal(state.kind, DROP_KINDS.INSERT_BETWEEN);
  assert.equal(state.time, 50);
  assert.deepEqual(state.overlappingClipIds, ['c2']);
  assert.equal(state.overlappingClips[0].overlapStart, 50);
  assert.equal(state.overlappingClips[0].overlapEnd, 60);
  assert.equal(state.overwriteCandidate, true);
  assert.deepEqual(state.pushedClips.map((p) => [p.id, p.fromStart, p.toStart]), [['c2', 50, 60]]);
});

test('insert inside a clip splits it and pushes the tail', () => {
  const tracks = makeTracks();
  tracks[0].clips = [{ id: 'c1', start: 20, duration: 80, sourceIn: 5 }];
  const state = resolveDropInsertion(baseInput({
    tracks,
    pointer: { x: 50, y: 10 },
    items: [{ id: 'm1', kind: 'video', duration: 10 }],
  }));
  assert.equal(state.ok, true);
  assert.equal(state.kind, DROP_KINDS.INSERT_BETWEEN);
  assert.equal(state.overlappingClips.length, 1);
  assert.equal(state.overlappingClips[0].overlapStart, 50);
  assert.equal(state.overlappingClips[0].overlapEnd, 60);
  assert.equal(state.splitClips.length, 1);
  assert.equal(state.splitClips[0].id, 'c1');
  assert.equal(state.splitClips[0].tailId, 'c1-split');
  const byId = new Map(state.nextTrackClips.map((c) => [c.id, c]));
  assert.equal(byId.get('c1').start, 20);
  assert.equal(byId.get('c1').duration, 30);
  assert.equal(byId.get('c1').sourceIn, 5);
  assert.equal(byId.get('m1').start, 50);
  assert.equal(byId.get('c1-split').start, 60);
  assert.equal(byId.get('c1-split').duration, 50);
  assert.equal(byId.get('c1-split').sourceIn, 35);
});

test('gap after last clip is insert-gap and does not push', () => {
  const tracks = makeTracks();
  tracks[0].clips = [{ id: 'c1', start: 0, duration: 10 }];
  const state = resolveDropInsertion(baseInput({
    tracks,
    pointer: { x: 20, y: 10 },
    items: [{ id: 'm1', kind: 'video', duration: 5 }],
  }));
  assert.equal(state.kind, DROP_KINDS.INSERT_GAP);
  assert.deepEqual(state.pushedClips, []);
  assert.equal(state.nextTrackClips.find((c) => c.id === 'c1').start, 0);
});

test('overwrite mode trims overlapping edges and lists overlapping clips', () => {
  const tracks = makeTracks();
  tracks[0].clips = [
    { id: 'c1', start: 0, duration: 20 },
    { id: 'c2', start: 30, duration: 20, sourceIn: 4 },
    { id: 'c3', start: 50, duration: 20 },
  ];
  const input = baseInput({
    tracks,
    pointer: { x: 10, y: 10 },
    mode: DROP_MODES.OVERWRITE,
    items: [{ id: 'm1', kind: 'video', duration: 30 }], // [10, 40)
  });
  const state = resolveDropInsertion(input);
  assert.equal(state.ok, true);
  assert.equal(state.mode, DROP_MODES.OVERWRITE);
  assert.equal(state.kind, DROP_KINDS.OVERWRITE);
  assert.deepEqual(state.overlappingClipIds, ['c1', 'c2']);
  assert.equal(state.overlappingClips[0].overlapStart, 10);
  assert.equal(state.overlappingClips[0].overlapEnd, 20);
  assert.equal(state.overlappingClips[1].overlapStart, 30);
  assert.equal(state.overlappingClips[1].overlapEnd, 40);
  assert.deepEqual(state.trimmedClipIds, ['c1', 'c2']);
  assert.deepEqual(state.removedClipIds, []);

  const byId = new Map(state.nextTrackClips.map((c) => [c.id, c]));
  assert.equal(byId.get('c1').start, 0);
  assert.equal(byId.get('c1').duration, 10);
  assert.equal(byId.get('m1').start, 10);
  assert.equal(byId.get('m1').duration, 30);
  assert.equal(byId.get('c2').start, 40);
  assert.equal(byId.get('c2').duration, 10);
  assert.equal(byId.get('c2').sourceIn, 14);
  assert.equal(byId.get('c3').start, 50);

  const applied = applyDropInsertion(input);
  assert.equal(applied.tracks[0].clips.find((c) => c.id === 'm1').start, 10);
  assert.equal(applied.tracks[0].clips.find((c) => c.id === 'c2').start, 40);
});

test('overwrite mode removes fully covered clips and splits a spanning clip', () => {
  const tracks = makeTracks();
  tracks[0].clips = [
    { id: 'inside', start: 15, duration: 20 },
    { id: 'span', start: 0, duration: 60, sourceIn: 7 },
  ];
  const state = resolveDropInsertion(baseInput({
    tracks,
    pointer: { x: 10, y: 10 },
    mode: 'overwrite',
    items: [{ id: 'm1', kind: 'video', duration: 30 }], // [10, 40)
  }));
  assert.equal(state.kind, DROP_KINDS.OVERWRITE);
  assert.deepEqual(state.removedClipIds, ['inside']);
  assert.equal(state.splitClips.length, 1);
  assert.equal(state.splitClips[0].id, 'span');
  assert.equal(state.splitClips[0].tailId, 'span-split');
  const byId = new Map(state.nextTrackClips.map((c) => [c.id, c]));
  assert.equal(byId.has('inside'), false);
  assert.equal(byId.get('span').start, 0);
  assert.equal(byId.get('span').duration, 10);
  assert.equal(byId.get('span-split').start, 40);
  assert.equal(byId.get('span-split').duration, 20);
  assert.equal(byId.get('span-split').sourceIn, 47);
});

test('overwrite mode without overlap behaves like gap insert without pushing', () => {
  const tracks = makeTracks();
  tracks[0].clips = [{ id: 'c1', start: 100, duration: 20 }];
  const state = resolveDropInsertion(baseInput({
    tracks,
    pointer: { x: 10, y: 10 },
    mode: 'overwrite',
    items: [{ id: 'm1', kind: 'video', duration: 10 }],
  }));
  assert.equal(state.mode, 'overwrite');
  assert.equal(state.kind, DROP_KINDS.INSERT_GAP);
  assert.deepEqual(state.overlappingClipIds, []);
  assert.equal(state.overwriteCandidate, false);
  assert.equal(state.nextTrackClips.find((c) => c.id === 'c1').start, 100);
});

test('auto mode picks overwrite inside a clip and insert on boundaries', () => {
  const tracks = makeTracks();
  tracks[0].clips = [{ id: 'c1', start: 20, duration: 40 }];
  const inside = resolveDropInsertion(baseInput({
    tracks,
    pointer: { x: 30, y: 10 },
    mode: 'auto',
    items: [{ id: 'm1', kind: 'video', duration: 5 }],
  }));
  assert.equal(inside.mode, DROP_MODES.OVERWRITE);
  assert.equal(inside.kind, DROP_KINDS.OVERWRITE);

  const boundary = resolveDropInsertion(baseInput({
    tracks,
    pointer: { x: 20, y: 10 },
    mode: 'auto',
    items: [{ id: 'm1', kind: 'video', duration: 5 }],
  }));
  assert.equal(boundary.mode, DROP_MODES.INSERT);
  assert.equal(boundary.kind, DROP_KINDS.INSERT_BETWEEN);
});

test('multi-file drop lays out sequential ghosts with unique ids and commit matches preview', () => {
  const tracks = makeTracks();
  tracks[0].clips = [{ id: 'a', start: 0, duration: 5 }];
  const input = baseInput({
    tracks,
    pointer: { x: 10, y: 10 },
    items: [
      { id: 'a', name: 'one.mp4', kind: 'video', duration: 10 },
      { id: 'b', name: 'two.mp4', kind: 'video', duration: 15 },
      { name: 'three.mp4', kind: 'video', duration: 5 },
    ],
  });
  const state = resolveDropInsertion(input);
  assert.equal(state.ok, true);
  assert.equal(state.duration, 30);
  assert.equal(state.endTime, 40);
  assert.deepEqual(state.ghosts.map((g) => [g.start, g.end]), [[10, 20], [20, 35], [35, 40]]);
  assert.deepEqual(state.ghosts.map((g) => g.id), ['a-2', 'b', 'three.mp4']);
  assert.equal(new Set(state.ghosts.map((g) => g.id)).size, 3);

  const applied = commitDropInsertion(input);
  assert.equal(applied.ok, true);
  assert.deepEqual(applied.placedClips.map((c) => [c.start, c.duration]), [[10, 10], [20, 15], [35, 5]]);
  assert.deepEqual(
    applied.placedClips.map((c) => c.start),
    state.ghosts.map((g) => g.start),
  );
  assert.equal(applied.placedClips[0].start, state.insertLine.time);
  assert.equal(applied.placedClips[0].mediaId, 'a');
});

test('duplicate files are deduped and invalid items are skipped defensively', () => {
  const input = baseInput({
    items: [
      { path: '/media/a.mp4', kind: 'video', duration: 10 },
      { path: '/media/a.mp4', kind: 'video', duration: 10 },
      null,
      { path: '/media/bad.mp4', kind: 'bogus', duration: 5 },
      { path: '/media/neg.mp4', kind: 'video', duration: -1 },
      { path: '/media/b.mp4', kind: 'video', duration: 20 },
    ],
  });
  const state = resolveDropInsertion(input);
  assert.equal(state.ok, true);
  assert.equal(state.items.length, 2);
  assert.equal(state.duration, 30);
  assert.equal(state.ghosts.length, 2);
  assert.equal(state.duplicates.length, 1);
  assert.equal(state.duplicates[0].index, 1);
  assert.equal(state.duplicates[0].key, 'path:/media/a.mp4');
  assert.equal(state.invalidItems.length, 3);
  assert.deepEqual(
    state.invalidItems.map((entry) => entry.reason),
    [INVALID_ITEM_REASONS.NOT_OBJECT, INVALID_ITEM_REASONS.INVALID_KIND, INVALID_ITEM_REASONS.INVALID_DURATION],
  );

  const normalized = normalizeDropItems([
    { id: 'x', kind: 'image', duration: 5 },
    { id: 'x', kind: 'video', duration: 5 },
  ]);
  assert.equal(normalized.items.length, 1);
  assert.equal(normalized.items[0].kind, MEDIA_KINDS.VIDEO);
  assert.equal(normalized.duplicates.length, 1);
});

test('flat clips and nested track clips are both normalized', () => {
  const state = resolveDropInsertion({
    tracks: [
      { id: 'v1', kind: 'video', y: 0, height: 48, clips: [{ id: 'c1', start: 0, duration: 10 }] },
    ],
    clips: [{ id: 'c2', trackId: 'v1', start: 20, duration: 5 }],
    layout: { pixelsPerFrame: 1, originX: 0, startFrame: 0 },
    pointer: { x: 15, y: 10 },
    snap: NO_SNAP,
    items: [{ id: 'm1', kind: 'video', duration: 2 }],
  });
  assert.equal(state.ok, true);
  assert.equal(state.kind, DROP_KINDS.INSERT_BETWEEN);
  assert.deepEqual(state.pushedClips.map((p) => [p.id, p.toStart]), [['c2', 22]]);
});

test('unavailable commit returns untouched tracks and does not mutate input', () => {
  const tracks = makeTracks();
  tracks[0].locked = true;
  tracks[0].clips = [{ id: 'c1', start: 0, duration: 10 }];
  const input = baseInput({ tracks });
  const snapshot = JSON.stringify(input);
  const applied = applyDropInsertion(input);
  assert.equal(applied.ok, false);
  assert.equal(applied.reason, DROP_REASONS.LOCKED_TRACK);
  assert.deepEqual(applied.tracks[0].clips, [{ id: 'c1', start: 0, duration: 10 }]);
  assert.deepEqual(applied.placedClips, []);
  assert.equal(JSON.stringify(input), snapshot);
});

test('commands and recipes call the same pure resolution and commit', () => {
  const base = baseInput({
    pointer: { x: 10, y: 10 },
    items: [{ id: 'm1', kind: 'video', duration: 10 }],
  });
  const previewCommand = executeDropIndicatorCommand(base, {
    op: 'timeline.drop.preview',
    params: { pointer: { x: 12 } },
  });
  assert.equal(previewCommand.ok, true);
  assert.equal(previewCommand.indicator.time, 12);
  assert.equal(previewCommand.indicator.kind, DROP_KINDS.INSERT_GAP);

  const commitCommand = executeDropIndicatorCommand(base, {
    op: 'timeline.drop.commit',
    params: { pointer: { x: 10 } },
  });
  assert.equal(commitCommand.ok, true);
  assert.equal(commitCommand.tracks[0].clips[0].start, 10);

  const recipe = runDropIndicatorRecipe(base, [
    { op: 'timeline.drop.resolve', params: { pointer: { x: 30 } } },
    { op: 'timeline.drop.commit', params: { pointer: { x: 10 } } },
    { op: 'timeline.drop.resolve', params: { pointer: { x: 15 }, items: [{ id: 'm2', kind: 'video', duration: 5 }] } },
  ]);
  assert.equal(recipe.ok, true);
  assert.equal(recipe.results.length, 3);
  assert.equal(recipe.results[0].indicator.time, 30);
  assert.equal(recipe.results[1].applied.tracks[0].clips[0].start, 10);
  // After commit, the recipe state carries the new clip; drop at 15 hits it.
  assert.equal(recipe.results[2].indicator.kind, DROP_KINDS.INSERT_BETWEEN);
  assert.deepEqual(recipe.results[2].indicator.overlappingClipIds, ['m1']);
  assert.equal(recipe.input.tracks[0].clips.some((c) => c.start === 10), true);

  const invalid = executeDropIndicatorCommand(base, { op: 'timeline.drop.unknown' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid-op');

  const badRecipe = runDropIndicatorRecipe(base, 'not-steps');
  assert.equal(badRecipe.ok, false);
  assert.equal(badRecipe.reason, 'invalid-steps');
});

test('platform bindings are isolated and mac baseline is listed', () => {
  assert.equal(PLATFORM_DROP_BINDINGS.darwin.labels.snapBypass, 'Option');
  assert.equal(getDropPlatformBindings('darwin').snapBypassKey, 'Alt');
  assert.equal(getDropPlatformBindings('win32').labels.snapBypass, 'Alt');
  assert.equal(getDropPlatformBindings('linux').labels.snapBypass, 'Alt');
  assert.equal(getDropPlatformBindings('unknown-os').platform, 'linux');
  assert.ok(Object.prototype.hasOwnProperty.call(PLATFORM_DROP_BINDINGS, detectDropPlatform()));
});

test('track kind aliases and media image alias integrate with host vocabulary', () => {
  const state = resolveDropInsertion({
    tracks: [
      { id: 'vp', kind: 'video_primary', y: 0, height: 40 },
      { id: 'am', kind: 'audio_master', y: 40, height: 40 },
    ],
    layout: { pixelsPerFrame: 1, originX: 0, startFrame: 0 },
    pointer: { x: 10, y: 10 },
    snap: NO_SNAP,
    items: [{ id: 'img', kind: 'image', duration: 5 }],
  });
  assert.equal(state.ok, true);
  assert.equal(state.track.kind, 'video');
  assert.equal(state.items[0].kind, 'video');

  const audio = resolveDropInsertion({
    tracks: [
      { id: 'vp', kind: 'video_primary', y: 0, height: 40 },
      { id: 'am', kind: 'audio_master', y: 40, height: 40 },
    ],
    layout: { pixelsPerFrame: 1, originX: 0, startFrame: 0 },
    pointer: { x: 10, y: 50 },
    snap: NO_SNAP,
    items: [{ id: 'a', kind: 'audio', duration: 5 }],
  });
  assert.equal(audio.ok, true);
  assert.equal(audio.targetTrackId, 'am');
});

test('createDropIndicator is the same pure resolution', () => {
  const input = baseInput();
  const a = resolveDropInsertion(input);
  const b = createDropIndicator(input);
  assert.deepEqual(b, a);
});
