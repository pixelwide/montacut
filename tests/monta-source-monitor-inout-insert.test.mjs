import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SOURCE_INSERT_MODES,
  SOURCE_INSERT_REASONS,
  SOURCE_INSERT_STATE_VERSION,
  SOURCE_INSERT_PLATFORM_BINDINGS,
  SOURCE_INSERT_RECIPE,
  createSourceInsertState,
  selectSourceAsset,
  seekSource,
  setSourceInPoint,
  setSourceOutPoint,
  clearSourceRange,
  setInsertMode,
  setPlayhead,
  selectTrack,
  selectClips,
  getSourceRange,
  previewSourceInsert,
  insertSourceRange,
  detectSourceInsertPlatform,
  getSourceInsertKeyBindings,
  matchSourceInsertKey,
  executeSourceInsertCommand,
  runSourceInsertRecipe,
  serializeSourceInsertState,
  deserializeSourceInsertState,
} from '../src/modules/monta-source-monitor-inout-insert.mjs';

function makeState(overrides = {}) {
  return createSourceInsertState({
    fps: 30,
    assets: [
      { id: 'asset-a', durationFrames: 100, label: 'A.mp4' },
      { id: 'asset-b', durationFrames: 200, label: 'B.mp4' },
    ],
    sourceAssetId: 'asset-a',
    insertMode: SOURCE_INSERT_MODES.RIPPLE,
    playhead: 20,
    tracks: [
      {
        id: 'trk-v1',
        locked: false,
        clips: [
          { id: 'c1', start: 10, duration: 20, assetId: 'asset-a', sourceIn: 0 },
          { id: 'c2', start: 40, duration: 10, assetId: 'asset-a', sourceIn: 5 },
        ],
      },
      {
        id: 'trk-v2',
        locked: false,
        clips: [],
      },
      {
        id: 'trk-locked',
        locked: true,
        clips: [{ id: 'c-locked', start: 0, duration: 10, assetId: 'asset-a', sourceIn: 0 }],
      },
    ],
    selectedTrackId: 'trk-v1',
    selectedClipIds: ['c1'],
    ...overrides,
  });
}

test('createSourceInsertState normalizes defaults, assets, tracks, and selection', () => {
  const state = makeState({ selectedClipIds: ['c1', 'missing', 'c1', 'c2'] });
  assert.equal(state.version, SOURCE_INSERT_STATE_VERSION);
  assert.equal(state.fps, 30);
  assert.equal(state.sourceAssetId, 'asset-a');
  assert.equal(state.insertMode, 'ripple');
  assert.equal(state.playhead, 20);
  assert.deepEqual(state.selectedClipIds, ['c1', 'c2']);
  assert.equal(state.tracks[0].clips[0].trackId, 'trk-v1');
  assert.equal(state.tracks[0].clips[0].locked, false);
  assert.equal(state.tracks[2].locked, true);

  const withDefaults = createSourceInsertState({ assets: [{ id: 'only', durationFrames: 50 }] });
  assert.equal(withDefaults.sourceAssetId, 'only');
  assert.equal(withDefaults.insertMode, 'ripple');
  assert.equal(withDefaults.playhead, 0);
  assert.equal(withDefaults.fps, 30);
});

test('source In/Out validation keeps In < Out and unset range uses full asset', () => {
  let state = makeState();
  assert.deepEqual(getSourceRange(state), {
    assetId: 'asset-a',
    start: 0,
    end: 100,
    duration: 100,
    explicit: false,
    source: 'full',
    assetDurationFrames: 100,
    inFrame: null,
    outFrame: null,
  });

  state = setSourceInPoint(state, 15);
  assert.equal(getSourceRange(state).source, 'full');
  assert.equal(getSourceRange(state).start, 0);

  state = setSourceOutPoint(state, 55);
  const range = getSourceRange(state);
  assert.equal(range.source, 'inout');
  assert.equal(range.explicit, true);
  assert.equal(range.start, 15);
  assert.equal(range.end, 55);
  assert.equal(range.duration, 40);

  assert.throws(() => setSourceInPoint(state, 55), /must be </);
  assert.throws(() => setSourceInPoint(state, 56), /must be </);
  assert.throws(() => setSourceOutPoint(state, 15), /must be >/);
  assert.throws(() => setSourceOutPoint(state, 101), /out of range/);
  assert.throws(() => setSourceInPoint(state, -1), /must be >= 0/);
  assert.throws(() => setSourceInPoint(state, Number.NaN), /finite/);

  const cleared = clearSourceRange(state);
  assert.equal(getSourceRange(cleared).source, 'full');
  assert.equal(getSourceRange(cleared).duration, 100);
});

test('createSourceInsertState rejects reversed or out-of-bounds initial points', () => {
  assert.throws(
    () => makeState({ sourceInFrame: 60, sourceOutFrame: 40 }),
    /must be </,
  );
  assert.throws(
    () => makeState({ sourceInFrame: 0, sourceOutFrame: 101 }),
    /out of range/,
  );
});

test('selectSourceAsset resets range and source playhead; seekSource clamps within asset', () => {
  let state = makeState();
  state = setSourceInPoint(state, 10);
  state = setSourceOutPoint(state, 50);
  state = seekSource(state, 30);
  assert.equal(state.sourcePlayheadFrame, 30);

  state = selectSourceAsset(state, 'asset-b');
  assert.equal(state.sourceAssetId, 'asset-b');
  assert.equal(state.sourceInFrame, null);
  assert.equal(state.sourceOutFrame, null);
  assert.equal(state.sourcePlayheadFrame, 0);
  assert.equal(getSourceRange(state).duration, 200);

  assert.equal(seekSource(state, 999).sourcePlayheadFrame, 200);
  assert.equal(seekSource(state, -50).sourcePlayheadFrame, 0);
  assert.throws(() => selectSourceAsset(state, 'missing'), /unknown source asset/);
});

test('ripple insert uses In/Out range, splits straddling clip, shifts later clips, and preserves source offsets', () => {
  const base = makeState({
    playhead: 20,
    sourceInFrame: 30,
    sourceOutFrame: 40,
  });
  const before = JSON.stringify(base);
  const preview = previewSourceInsert(base);
  assert.equal(preview.ok, true);
  assert.equal(preview.mode, 'ripple');
  assert.equal(preview.trackId, 'trk-v1');
  assert.equal(preview.start, 20);
  assert.equal(preview.end, 30);
  assert.equal(preview.duration, 10);
  assert.deepEqual(preview.sourceRange, {
    start: 30,
    end: 40,
    explicit: true,
    source: 'inout',
  });
  assert.deepEqual(preview.splitClipIds, ['c1']);
  assert.deepEqual(preview.shiftedClipIds, ['c2']);
  assert.equal(preview.timelineEnd, 60);
  assert.equal(JSON.stringify(base), before, 'preview must not mutate input state');

  const previewById = new Map(preview.previewClips.map((clip) => [clip.id, clip]));
  assert.deepEqual(
    { start: previewById.get('c1').start, duration: previewById.get('c1').duration },
    { start: 10, duration: 10 },
  );
  const right = previewById.get('c1-split');
  assert.deepEqual(
    { start: right.start, duration: right.duration, sourceIn: right.sourceIn },
    { start: 30, duration: 10, sourceIn: 10 },
  );
  assert.deepEqual(
    { start: previewById.get('c2').start, duration: previewById.get('c2').duration },
    { start: 50, duration: 10 },
  );
  const inserted = previewById.get(preview.newClipId);
  assert.deepEqual(
    {
      trackId: inserted.trackId,
      assetId: inserted.assetId,
      start: inserted.start,
      duration: inserted.duration,
      sourceIn: inserted.sourceIn,
      sourceOut: inserted.sourceOut,
    },
    {
      trackId: 'trk-v1',
      assetId: 'asset-a',
      start: 20,
      duration: 10,
      sourceIn: 30,
      sourceOut: 40,
    },
  );
});

test('ripple insert without In/Out uses full source clip', () => {
  const state = makeState({ playhead: 20, tracks: [{ id: 'trk-v1', locked: false, clips: [] }], selectedTrackId: 'trk-v1' });
  const out = insertSourceRange(state);
  assert.equal(out.ok, true);
  assert.equal(out.result.duration, 100);
  assert.equal(out.result.sourceRange.source, 'full');
  assert.equal(out.result.sourceRange.start, 0);
  assert.equal(out.result.sourceRange.end, 100);
  assert.equal(out.state.playhead, 120);
});

test('overwrite insert trims, removes, and splits overlapping clips at playhead range', () => {
  const state = makeState({
    insertMode: 'overwrite',
    sourceInFrame: 0,
    sourceOutFrame: 10,
    playhead: 50,
    selectedTrackId: 'trk-v1',
    tracks: [
      {
        id: 'trk-v1',
        locked: false,
        clips: [
          { id: 'inside', start: 52, duration: 4, sourceIn: 0 },
          { id: 'left', start: 40, duration: 15, sourceIn: 3 },
          { id: 'right', start: 55, duration: 20, sourceIn: 7 },
          { id: 'after', start: 80, duration: 5, sourceIn: 0 },
        ],
      },
    ],
  });
  const preview = previewSourceInsert(state);
  assert.equal(preview.ok, true);
  assert.equal(preview.mode, 'overwrite');
  assert.deepEqual(preview.removedClipIds, ['inside']);
  assert.deepEqual(preview.trimmedClipIds, ['left', 'right']);
  assert.deepEqual(preview.shiftedClipIds, []);
  const byId = new Map(preview.previewClips.map((clip) => [clip.id, clip]));
  assert.deepEqual({ start: byId.get('left').start, duration: byId.get('left').duration }, { start: 40, duration: 10 });
  assert.deepEqual(
    { start: byId.get('right').start, duration: byId.get('right').duration, sourceIn: byId.get('right').sourceIn },
    { start: 60, duration: 15, sourceIn: 12 },
  );
  assert.deepEqual({ start: byId.get('after').start, duration: byId.get('after').duration }, { start: 80, duration: 5 });
  assert.equal(byId.get(preview.newClipId).start, 50);
  assert.equal(byId.get(preview.newClipId).duration, 10);
});

test('overwrite insert splits a clip spanning both boundaries', () => {
  const state = makeState({
    insertMode: 'overwrite',
    sourceInFrame: 0,
    sourceOutFrame: 10,
    playhead: 50,
    selectedTrackId: 'trk-v1',
    tracks: [
      {
        id: 'trk-v1',
        locked: false,
        clips: [{ id: 'span', start: 40, duration: 30, sourceIn: 5 }],
      },
    ],
  });
  const preview = previewSourceInsert(state);
  assert.equal(preview.ok, true);
  assert.deepEqual(preview.splitClipIds, ['span']);
  const byId = new Map(preview.previewClips.map((clip) => [clip.id, clip]));
  assert.deepEqual({ start: byId.get('span').start, duration: byId.get('span').duration }, { start: 40, duration: 10 });
  const right = byId.get('span-split');
  assert.deepEqual(
    { start: right.start, duration: right.duration, sourceIn: right.sourceIn },
    { start: 60, duration: 10, sourceIn: 25 },
  );
});

test('insert success selects new clip and moves playhead to inserted clip end', () => {
  const state = makeState({
    playhead: 20,
    sourceInFrame: 30,
    sourceOutFrame: 45,
    selectedTrackId: 'trk-v2',
    selectedClipIds: ['c1'],
  });
  const before = JSON.stringify(state);
  const out = insertSourceRange(state, { trackId: 'trk-v2' });
  assert.equal(out.ok, true);
  assert.equal(JSON.stringify(state), before, 'insert must not mutate input state');
  assert.equal(out.state.playhead, 35);
  assert.equal(out.state.selectedTrackId, 'trk-v2');
  assert.deepEqual(out.state.selectedClipIds, [out.result.newClipId]);
  assert.equal(out.state.lastInsert.clipId, out.result.newClipId);
  assert.equal(out.state.lastInsert.end, 35);
  const selected = out.state.tracks.find((track) => track.id === 'trk-v2').clips[0];
  assert.equal(selected.id, out.result.newClipId);
  assert.equal(selected.start, 20);
  assert.equal(selected.duration, 15);
  assert.equal(selected.sourceIn, 30);
  assert.equal(selected.sourceOut, 45);
});

test('new clip id stays unique when requested id collides with an existing clip', () => {
  const state = makeState({
    playhead: 20,
    sourceInFrame: 0,
    sourceOutFrame: 5,
    tracks: [{ id: 'trk-v1', locked: false, clips: [{ id: 'clip-asset-a', start: 0, duration: 5 }] }],
    selectedTrackId: 'trk-v1',
  });
  const out = insertSourceRange(state, { clipId: 'clip-asset-a' });
  assert.equal(out.ok, true);
  assert.equal(out.result.newClipId, 'clip-asset-a-2');
  assert.deepEqual(out.state.selectedClipIds, ['clip-asset-a-2']);
});

test('locked target track shows insert unavailable and leaves state unchanged', () => {
  const state = makeState({ playhead: 20, selectedTrackId: 'trk-locked' });
  const preview = previewSourceInsert(state);
  assert.equal(preview.ok, false);
  assert.equal(preview.canInsert, false);
  assert.equal(preview.reason, SOURCE_INSERT_REASONS.TRACK_LOCKED);
  assert.match(preview.message, /잠겨/);
  const out = insertSourceRange(state);
  assert.equal(out.ok, false);
  assert.equal(out.state, state);
  assert.equal(out.result.reason, SOURCE_INSERT_REASONS.TRACK_LOCKED);
});

test('collision with locked clip blocks ripple and overwrite insert, but unaffected locked clips do not', () => {
  const rippleBase = makeState({
    playhead: 20,
    sourceInFrame: 0,
    sourceOutFrame: 5,
    selectedTrackId: 'trk-v1',
    tracks: [
      {
        id: 'trk-v1',
        locked: false,
        clips: [{ id: 'locked-after', start: 40, duration: 10, locked: true }],
      },
    ],
  });
  const ripplePreview = previewSourceInsert(rippleBase);
  assert.equal(ripplePreview.ok, false);
  assert.equal(ripplePreview.reason, SOURCE_INSERT_REASONS.COLLISION);
  assert.deepEqual(ripplePreview.conflictIds, ['locked-after']);
  assert.equal(insertSourceRange(rippleBase).ok, false);

  const rippleSafe = makeState({
    playhead: 20,
    sourceInFrame: 0,
    sourceOutFrame: 5,
    selectedTrackId: 'trk-v1',
    tracks: [
      {
        id: 'trk-v1',
        locked: false,
        clips: [{ id: 'locked-before', start: 0, duration: 10, locked: true }],
      },
    ],
  });
  assert.equal(previewSourceInsert(rippleSafe).ok, true);

  const overwriteBase = makeState({
    insertMode: 'overwrite',
    playhead: 20,
    sourceInFrame: 0,
    sourceOutFrame: 15,
    selectedTrackId: 'trk-v1',
    tracks: [
      {
        id: 'trk-v1',
        locked: false,
        clips: [{ id: 'locked-overlap', start: 25, duration: 10, locked: true }],
      },
    ],
  });
  const overwritePreview = previewSourceInsert(overwriteBase);
  assert.equal(overwritePreview.ok, false);
  assert.equal(overwritePreview.reason, SOURCE_INSERT_REASONS.COLLISION);
  assert.deepEqual(overwritePreview.conflictIds, ['locked-overlap']);

  const overwriteSafe = makeState({
    insertMode: 'overwrite',
    playhead: 20,
    sourceInFrame: 0,
    sourceOutFrame: 15,
    selectedTrackId: 'trk-v1',
    tracks: [
      {
        id: 'trk-v1',
        locked: false,
        clips: [{ id: 'locked-outside', start: 40, duration: 10, locked: true }],
      },
    ],
  });
  assert.equal(previewSourceInsert(overwriteSafe).ok, true);
});

test('insert reports no source asset, unknown track, and invalid mode rejections', () => {
  const noAsset = makeState({ assets: [], sourceAssetId: null });
  const noAssetPreview = previewSourceInsert(noAsset);
  assert.equal(noAssetPreview.ok, false);
  assert.equal(noAssetPreview.reason, SOURCE_INSERT_REASONS.NO_SOURCE_ASSET);
  const noAssetInsert = insertSourceRange(noAsset);
  assert.equal(noAssetInsert.ok, false);
  assert.equal(noAssetInsert.state, noAsset);

  const state = makeState();
  const badTrack = previewSourceInsert(state, { trackId: 'missing-track' });
  assert.equal(badTrack.ok, false);
  assert.equal(badTrack.reason, SOURCE_INSERT_REASONS.TRACK_NOT_FOUND);

  const badMode = previewSourceInsert(state, { mode: 'insert' });
  assert.equal(badMode.ok, false);
  assert.equal(badMode.reason, SOURCE_INSERT_REASONS.INVALID_MODE);
});

test('mode and track selection helpers update state immutably and validate inputs', () => {
  const state = makeState();
  const overwrite = setInsertMode(state, 'overwrite');
  assert.equal(overwrite.insertMode, 'overwrite');
  assert.equal(state.insertMode, 'ripple');
  assert.throws(() => setInsertMode(state, 'bad'), /unknown insert mode/);

  assert.equal(setPlayhead(state, 45).playhead, 45);
  assert.throws(() => setPlayhead(state, -1), /must be >= 0/);

  assert.equal(selectTrack(state, 'trk-v2').selectedTrackId, 'trk-v2');
  assert.equal(selectTrack(state, null).selectedTrackId, null);
  assert.throws(() => selectTrack(state, 'missing'), /unknown track/);

  const selected = selectClips(state, ['c2', 'c2', 'missing']);
  assert.deepEqual(selected.selectedClipIds, ['c2']);
  const same = selectClips(selected, ['c2']);
  assert.equal(same, selected, 'unchanged selection returns original reference');
  assert.throws(() => selectClips(state, 'c1'), /array required/);
});

test('preview options can override mode and clip metadata without mutating state', () => {
  const state = makeState({ insertMode: 'ripple', playhead: 20, sourceInFrame: 0, sourceOutFrame: 5 });
  const out = insertSourceRange(state, {
    mode: 'overwrite',
    clipId: 'custom-clip',
    clip: { roleHint: 'b-roll', customFlag: true },
  });
  assert.equal(out.ok, true);
  assert.equal(out.result.mode, 'overwrite');
  assert.equal(out.result.newClipId, 'custom-clip');
  const inserted = out.state.tracks.find((t) => t.id === 'trk-v1').clips.find((c) => c.id === 'custom-clip');
  assert.equal(inserted.roleHint, 'b-roll');
  assert.equal(inserted.customFlag, true);
  assert.equal(state.insertMode, 'ripple');
});

test('executeSourceInsertCommand and runSourceInsertRecipe match direct transitions', () => {
  const initial = makeState();
  const direct = insertSourceRange(
    setPlayhead(
      selectTrack(
        setInsertMode(
          setSourceOutPoint(setSourceInPoint(seekSource(selectSourceAsset(initial, 'asset-b'), 20), 20), 50),
          'overwrite',
        ),
        'trk-v2',
      ),
      80,
    ),
  );

  const recipeOut = runSourceInsertRecipe(initial, [
    { type: 'selectSource', assetId: 'asset-b' },
    { type: 'seekSource', frame: 20 },
    { type: 'setInPoint', frame: 20 },
    { type: 'setOutPoint', frame: 50 },
    { type: 'setInsertMode', mode: 'overwrite' },
    { type: 'selectTrack', trackId: 'trk-v2' },
    { type: 'setPlayhead', frame: 80 },
    { type: 'previewInsert' },
    { type: 'insert' },
  ]);
  assert.equal(recipeOut.ok, true);
  assert.equal(recipeOut.results.length, 9);
  assert.equal(recipeOut.results[7].ok, true);
  assert.equal(recipeOut.results[8].ok, true);
  assert.equal(serializeSourceInsertState(recipeOut.state), serializeSourceInsertState(direct.state));
  assert.equal(recipeOut.state.playhead, 110);
  assert.equal(recipeOut.state.selectedClipIds[0], direct.result.newClipId);

  const withParams = executeSourceInsertCommand(initial, {
    op: 'setPlayhead',
    params: { frame: 77 },
  });
  assert.equal(withParams.ok, true);
  assert.equal(withParams.state.playhead, 77);

  const unknown = executeSourceInsertCommand(initial, { type: 'nope' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.state, initial);
  assert.equal(unknown.result.reason, SOURCE_INSERT_REASONS.UNKNOWN_COMMAND);
});

test('recipe stops on first failed insert and keeps state before later steps', () => {
  const initial = makeState({ playhead: 20 });
  const out = runSourceInsertRecipe(initial, [
    { type: 'selectTrack', trackId: 'trk-locked' },
    { type: 'insert' },
    { type: 'setPlayhead', frame: 999 },
  ]);
  assert.equal(out.ok, false);
  assert.equal(out.results.length, 2);
  assert.equal(out.results[1].reason, SOURCE_INSERT_REASONS.TRACK_LOCKED);
  assert.equal(out.state.selectedTrackId, 'trk-locked');
  assert.equal(out.state.playhead, 20);
  assert.ok(SOURCE_INSERT_RECIPE.commands.insert);
});

test('serialize/deserialize roundtrip preserves state and rejects corrupt input', () => {
  const state = makeState({
    playhead: 20,
    sourceInFrame: 10,
    sourceOutFrame: 30,
    selectedTrackId: 'trk-v1',
  });
  const inserted = insertSourceRange(state).state;
  const json = serializeSourceInsertState(inserted);
  const restored = deserializeSourceInsertState(json);
  assert.ok(restored);
  assert.equal(serializeSourceInsertState(restored), json);
  assert.equal(restored.playhead, 40);
  assert.deepEqual(restored.selectedClipIds, inserted.selectedClipIds);

  assert.equal(deserializeSourceInsertState('{bad json'), null);
  assert.equal(deserializeSourceInsertState(JSON.stringify({ version: 999 })), null);
  assert.equal(deserializeSourceInsertState(null), null);
  assert.equal(
    deserializeSourceInsertState(
      JSON.stringify({
        version: SOURCE_INSERT_STATE_VERSION,
        assets: [{ id: 'a', durationFrames: 10 }],
        sourceAssetId: 'a',
        sourceInFrame: 8,
        sourceOutFrame: 2,
        tracks: [],
      }),
    ),
    null,
  );
});

test('platform shortcut boundary lists macOS baseline and other platforms without OS-specific code in core', () => {
  assert.deepEqual(Object.keys(SOURCE_INSERT_PLATFORM_BINDINGS), ['darwin', 'win32', 'linux']);
  const darwin = getSourceInsertKeyBindings('darwin');
  assert.equal(darwin.setIn, 'i');
  assert.equal(darwin.labels.setIn, 'I');
  assert.equal(matchSourceInsertKey('I', 'darwin'), 'setIn');
  assert.equal(matchSourceInsertKey({ key: 'o' }, 'darwin'), 'setOut');
  assert.equal(matchSourceInsertKey({ key: 'F9' }, 'darwin'), 'insertRipple');
  assert.equal(matchSourceInsertKey('F10', 'darwin'), 'insertOverwrite');
  assert.equal(matchSourceInsertKey('x', 'darwin'), 'clearRange');
  assert.equal(matchSourceInsertKey('z', 'darwin'), null);
  assert.equal(matchSourceInsertKey(null, 'darwin'), null);
  const platform = detectSourceInsertPlatform();
  assert.ok(['darwin', 'win32', 'linux'].includes(platform));
  assert.equal(getSourceInsertKeyBindings(platform).platform, platform);
});
