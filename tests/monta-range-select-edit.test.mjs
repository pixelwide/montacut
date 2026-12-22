import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANGE_SELECT_API,
  RANGE_SELECT_OPS,
  clipIntersectsRange,
  clipsInRange,
  createRangeSelection,
  executeRangeRecipe,
  normalizeRange,
  normalizeRecipe,
  nudgeRange,
  planRangeRecipe,
  rangeDuration,
  resolveRangeDrag,
  splitBoundaries,
  validateRecipe,
} from '../src/modules/monta-range-select-edit.mjs';

function makeProject() {
  const rt = (n) => ({ num: n, timebase: 30, rate_den: 1 });
  const tr = (s, e) => ({ start: rt(s), end: rt(e) });
  const clip = (id, track, s, e, srcS = s, srcE = e) => ({
    clip_id: id,
    track_id: track,
    asset_id: `ast_${id}`,
    role_hint: 'dance',
    src_range: tr(srcS, srcE),
    tl_range: tr(s, e),
    speed: { num: 1, den: 1 },
    speed_approved: false,
    transform: { opacity_micro: 1000000, scale_x_micro: 1000000, scale_y_micro: 1000000, x_micro: 0, y_micro: 0, crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 }, keyframes: [] },
    audio_link: { gain_milli_db: 0, muted: true, linked_audio_clip_id: null, l_cut_offset: rt(0), audio_tail_range: null },
  });
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_range_test',
    current_rev: 0,
    assets: [],
    lock_table: [],
    cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
    timeline: {
      sequence: { fps: { num: 30, den: 1 }, target_duration: rt(180) },
      tracks: [
        { track_id: 'trk_v1', kind: 'video_primary', order: 1, magnetic_mode: false, muted: false, export_enabled: true },
      ],
      clips: [
        clip('c1', 'trk_v1', 0, 90, 0, 90),
        clip('c2', 'trk_v1', 90, 180, 10, 100),
      ],
      subtitles: [],
      markers: { beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_pauses: [], reversal_points: [], dialogue_segments: [] },
    },
  };
}

test('range selection core normalizes drag, nudges edges and reports boundaries', () => {
  assert.deepEqual(normalizeRange(40, 10, 180), { startFrame: 10, endFrame: 40 });
  assert.throws(() => normalizeRange(10, 10, 180), RangeError);
  assert.deepEqual(resolveRangeDrag({ anchorFrame: 60, currentFrame: 20, totalFrames: 180 }), {
    startFrame: 20,
    endFrame: 60,
  });
  assert.equal(rangeDuration({ startFrame: 20, endFrame: 60 }), 40);
  assert.deepEqual(nudgeRange({ startFrame: 20, endFrame: 60 }, 'ArrowRight', { totalFrames: 180 }), {
    startFrame: 21,
    endFrame: 61,
  });
  assert.deepEqual(
    nudgeRange({ startFrame: 20, endFrame: 60 }, 'ArrowLeft', { totalFrames: 180, altKey: true }),
    { startFrame: 19, endFrame: 60 }
  );
  assert.deepEqual(
    nudgeRange({ startFrame: 20, endFrame: 60 }, 'ArrowRight', { totalFrames: 180, shiftKey: true }),
    { startFrame: 20, endFrame: 65 }
  );
  const project = makeProject();
  const range = { startFrame: 30, endFrame: 150 };
  assert.deepEqual(clipsInRange(project.timeline.clips, range).map((c) => c.clip_id), ['c1', 'c2']);
  assert.equal(clipIntersectsRange(project.timeline.clips[0], range), true);
  assert.deepEqual(splitBoundaries(project.timeline.clips, range), [150, 30]);
  const state = createRangeSelection({ startFrame: 30, endFrame: 150, totalFrames: 180, selectedClipIds: ['c1'] });
  assert.deepEqual(state.range, { startFrame: 30, endFrame: 150 });
  assert.deepEqual(state.selectedClipIds, ['c1']);
});

test('recipe validation accepts AI range recipes and rejects invalid ops/ranges', () => {
  const recipe = normalizeRecipe({
    range: { start_frame: 30, end_frame: 150 },
    operations: [{ op: 'split' }, { op: 'delete', ripple: true }],
  });
  assert.equal(recipe.schema, RANGE_SELECT_API.recipeSchema);
  assert.deepEqual(validateRecipe(recipe), { ok: true, errors: [] });
  assert.equal(validateRecipe({ range: { start_frame: 5, end_frame: 5 }, operations: ['split'] }).ok, false);
  assert.equal(
    validateRecipe({ range: { start_frame: 0, end_frame: 10 }, operations: [{ op: 'bogus' }] }).ok,
    false
  );
  assert.deepEqual(RANGE_SELECT_OPS, ['split', 'delete', 'copy', 'paste', 'batch', 'export']);
  assert.equal(RANGE_SELECT_API.endpoint, '/api/range/edit');
});

test('executeRangeRecipe splits range boundaries and deletes inside with ripple/non-ripple', () => {
  const project = makeProject();
  const split = executeRangeRecipe(project, {
    range: { start_frame: 30, end_frame: 150 },
    operations: [{ op: 'split' }],
  });
  const clips = split.project.timeline.clips;
  assert.deepEqual(
    clips.map((c) => [c.clip_id, c.tl_range.start.num, c.tl_range.end.num]),
    [
      ['c1', 0, 30],
      ['c1__r30', 30, 90],
      ['c2', 90, 150],
      ['c2__r150', 150, 180],
    ]
  );
  const delGap = executeRangeRecipe(project, {
    range: { start_frame: 30, end_frame: 150 },
    operations: [{ op: 'delete', ripple: false }],
  });
  assert.deepEqual(
    delGap.project.timeline.clips.map((c) => [c.clip_id, c.tl_range.start.num, c.tl_range.end.num]),
    [
      ['c1', 0, 30],
      ['c2__r150', 150, 180],
    ]
  );
  const delRipple = executeRangeRecipe(project, {
    range: { start_frame: 30, end_frame: 150 },
    operations: [{ op: 'delete', ripple: true }],
  });
  assert.deepEqual(
    delRipple.project.timeline.clips.map((c) => [c.clip_id, c.tl_range.start.num, c.tl_range.end.num]),
    [
      ['c1', 0, 30],
      ['c2__r150', 30, 60],
    ]
  );
});

test('executeRangeRecipe copies/pastes range and batch applies speed/volume/effect/export', () => {
  const project = makeProject();
  const copy = executeRangeRecipe(project, {
    range: { start_frame: 30, end_frame: 120 },
    operations: [{ op: 'copy' }],
  });
  assert.equal(copy.clipboard.length, 2);
  assert.equal(copy.clipboard[0].tl_duration.num, 60);
  const paste = executeRangeRecipe(project, {
    range: { start_frame: 30, end_frame: 120 },
    operations: [{ op: 'copy' }, { op: 'paste', at_frame: 120 }],
  });
  const pasted = paste.project.timeline.clips.filter((c) => c.clip_id.startsWith('clp_range_'));
  assert.equal(pasted.length, 2);
  assert.equal(pasted[0].tl_range.start.num, 120);

  const batch = executeRangeRecipe(project, {
    range: { start_frame: 0, end_frame: 90 },
    operations: [
      { op: 'batch', speed: 0.5, volume_milli_db: -600, style: '필름', style_strength: 0.8 },
      { op: 'export' },
    ],
  });
  const c1 = batch.project.timeline.clips.find((c) => c.clip_id === 'c1');
  assert.equal(c1.audio_link.gain_milli_db, -600);
  assert.equal(c1.speed.num, 500);
  assert.equal(batch.effect_recipes.length, 1);
  assert.equal(batch.effect_recipes[0].style, '필름');
  assert.deepEqual(batch.export_range, { start_frame: 0, end_frame: 90, duration_frames: 90 });
  const plan = planRangeRecipe(project, {
    range: { start_frame: 0, end_frame: 90 },
    operations: [{ op: 'batch', speed: 0.5 }],
  });
  assert.deepEqual(plan.target_clip_ids, ['c1']);
  assert.deepEqual(plan.split_frames, []);
});
