import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DRAG_SELECT_EDIT_VERSION,
  SELECTION_EDIT_API,
  SELECTION_EDIT_OPS,
  executeSelectionRecipe,
  normalizeSelectionRecipe,
  planSelectionRecipe,
  runSelectionRecipe,
  validateSelectionRecipe,
} from '../src/modules/monta-drag-select-edit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeProject() {
  const rt = (n) => ({ num: n, timebase: 30, rate_den: 1 });
  const tr = (s, e) => ({ start: rt(s), end: rt(e) });
  const clip = (id, track, s, e) => ({
    clip_id: id,
    track_id: track,
    asset_id: `ast_${id}`,
    role_hint: 'dance',
    src_range: tr(s, e),
    tl_range: tr(s, e),
    speed: { num: 1, den: 1 },
    speed_approved: false,
    enabled: true,
    transform: {
      opacity_micro: 1000000,
      scale_x_micro: 1000000,
      scale_y_micro: 1000000,
      x_micro: 0,
      y_micro: 0,
      crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
      keyframes: [],
    },
    audio_link: {
      gain_milli_db: 0,
      muted: true,
      linked_audio_clip_id: null,
      l_cut_offset: rt(0),
      audio_tail_range: null,
    },
  });
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_drag_select_test',
    current_rev: 0,
    assets: [],
    lock_table: [],
    cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
    timeline: {
      sequence: { fps: { num: 30, den: 1 }, target_duration: rt(300) },
      tracks: [
        { track_id: 'trk_v1', kind: 'video_primary', order: 1, magnetic_mode: false, muted: false, export_enabled: true },
        { track_id: 'trk_v2', kind: 'video_overlay', order: 2, magnetic_mode: false, muted: false, export_enabled: true },
      ],
      clips: [
        clip('c1', 'trk_v1', 0, 30),
        clip('c2', 'trk_v1', 60, 90),
        clip('c3', 'trk_v2', 10, 40),
      ],
      subtitles: [],
      markers: { beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_pauses: [], reversal_points: [], dialogue_segments: [] },
    },
  };
}

test('drag-select edit API descriptor and recipe validation are stable', () => {
  assert.equal(DRAG_SELECT_EDIT_VERSION, 1);
  assert.deepEqual(SELECTION_EDIT_OPS, ['select', 'move', 'delete', 'toggle', 'duplicate']);
  assert.equal(SELECTION_EDIT_API.endpoint, '/api/selection/edit');
  assert.equal(SELECTION_EDIT_API.recipeSchema, 'montacut.selection_edit_recipe.v1');
  assert.deepEqual(SELECTION_EDIT_API.commands, {
    select: 'SessionViewIntent::SelectClips',
    move: 'ManualCommand::MoveClips',
    delete: 'ManualCommand::RangeDelete',
    toggle: 'ManualCommand::SetClipEnabled',
    duplicate: 'ManualCommand::DuplicateClips',
  });

  const recipe = normalizeSelectionRecipe({
    operations: [
      { op: 'select', clip_ids: ['c1', 'c2'], mode: 'replace' },
      { op: 'move', clip_ids: ['c1', 'c2'], delta_frames: 30 },
    ],
  });
  assert.equal(recipe.schema, SELECTION_EDIT_API.recipeSchema);
  assert.deepEqual(validateSelectionRecipe(recipe), { ok: true, errors: [] });
  assert.equal(validateSelectionRecipe({ operations: [{ op: 'bogus' }] }).ok, false);
  assert.equal(validateSelectionRecipe({ operations: [{ op: 'move', clip_ids: ['c1'], delta_frames: 1.5 }] }).ok, false);
  assert.equal(validateSelectionRecipe({ operations: [] }).ok, false);
});

test('selection recipe supports add/subtract selection and multi move', () => {
  const project = makeProject();
  const selected = executeSelectionRecipe(project, [
    { op: 'select', clip_ids: ['c1'] },
    { op: 'select', clip_ids: ['c2', 'c3'], mode: 'add' },
    { op: 'select', clip_ids: ['c3'], mode: 'subtract' },
  ]);
  assert.deepEqual(selected.selected_ids, ['c1', 'c2']);

  const moved = executeSelectionRecipe(project, [
    {
      op: 'move',
      moves: [
        { clip_id: 'c1', new_start_frame: 30 },
        { clip_id: 'c2', new_start_frame: 90 },
      ],
    },
  ], { selectedClipIds: ['c1', 'c2'] });
  assert.equal(moved.project.current_rev, 1);
  assert.deepEqual(
    moved.project.timeline.clips.map((c) => [c.clip_id, c.tl_range.start.num, c.tl_range.end.num]),
    [
      ['c1', 30, 60],
      ['c2', 90, 120],
      ['c3', 10, 40],
    ]
  );
  assert.deepEqual(moved.selected_ids, ['c1', 'c2']);
  assert.equal(moved.applied.filter((a) => a.op === 'move').length, 2);

  const planned = planSelectionRecipe(project, [
    { op: 'move', clip_ids: ['c1', 'c2'], delta_frames: 30 },
  ]);
  assert.deepEqual(planned.target_clip_ids, ['c1', 'c2']);
  assert.deepEqual(planned.operations, ['move']);
});

test('selection recipe delete, V toggle and duplicate operate on the whole selection', () => {
  const project = makeProject();
  const toggled = executeSelectionRecipe(project, [
    { op: 'toggle', clip_ids: ['c1', 'c2'] },
  ]);
  assert.deepEqual(
    toggled.project.timeline.clips.map((c) => [c.clip_id, c.enabled]),
    [
      ['c1', false],
      ['c2', false],
      ['c3', true],
    ]
  );

  const deleted = executeSelectionRecipe(project, [
    { op: 'delete', clip_ids: ['c1', 'c2'], ripple: false },
  ], { selectedClipIds: ['c1', 'c2'] });
  assert.deepEqual(deleted.project.timeline.clips.map((c) => c.clip_id), ['c3']);
  assert.deepEqual(deleted.selected_ids, []);

  const duplicated = executeSelectionRecipe(project, [
    { op: 'duplicate', clip_ids: ['c1', 'c2'] },
  ], { selectedClipIds: ['c1', 'c2'] });
  assert.deepEqual(duplicated.new_clip_ids, ['c1_copy', 'c2_copy']);
  assert.deepEqual(duplicated.selected_ids, ['c1_copy', 'c2_copy']);
  const copies = duplicated.project.timeline.clips.filter((c) => c.clip_id.endsWith('_copy'));
  assert.deepEqual(
    copies.map((c) => [c.clip_id, c.tl_range.start.num, c.tl_range.end.num]),
    [
      ['c1_copy', 90, 120],
      ['c2_copy', 150, 180],
    ]
  );
  assert.equal(duplicated.project.timeline.clips.length, 5);
  assert.equal(runSelectionRecipe, executeSelectionRecipe);
});

test('drag-select UI, status count, API route and keymap are wired', () => {
  const timeline = read('src/components/editor/TimelineDom.svelte');
  assert.match(timeline, /from '\.\.\/\.\.\/modules\/timeline-marquee-select\.mjs'/);
  assert.match(timeline, /computeMarqueeSelection/);
  assert.match(timeline, /data-testid="timeline-marquee-box"/);
  assert.match(timeline, /function startMarqueeDrag/);
  assert.match(timeline, /startMarqueeDrag\(e, track\.track_id\)/);
  assert.match(timeline, /shiftKey: finished\.additive/);
  assert.match(timeline, /onSelectClips\(\[\]\)/);
  assert.match(timeline, /MoveClips: \{ moves \}/);
  assert.match(timeline, /dragState\.clipIds\.includes\(clip\.clip_id\)/);

  const shell = read('src/components/editor/EditorShell.svelte');
  assert.match(shell, /function selectedClipIdsForAction/);
  assert.match(shell, /RangeDelete: \{ clip_ids: ids, ripple: false \}/);
  assert.match(shell, /RangeDelete: \{ clip_ids: ids, ripple: true \}/);
  assert.match(shell, /SetClipEnabled: \{ clip_ids: ids, enabled: nextEnabled \}/);
  assert.match(shell, /case 'ACT-32'/);
  assert.match(shell, /editSelection\(/);

  const status = read('src/components/editor/EditorStatusBar.svelte');
  assert.match(status, /data-testid="status-selected-count"/);
  assert.match(status, /data-count=\{selectedClips\.length\}/);
  assert.match(status, /\{selectedClips\.length\}개 선택/);

  const api = read('src/lib/editor/api.ts');
  assert.match(api, /\/api\/selection\/edit/);
  assert.match(api, /export function editSelection/);
  const server = read('desktop/src/server.rs');
  assert.match(server, /route\("\/api\/selection\/edit"/);
  assert.match(server, /api_selection_edit/);
  assert.ok(fs.existsSync(path.join(ROOT, 'desktop/src/selection_host.rs')));

  const keymap = read('src/lib/editor/keymapPresets.ts');
  assert.match(keymap, /id: 'ACT-32'/);
  assert.match(keymap, /'ACT-32': k\('KeyD', \{ mod: true \}\)/);
  for (const preset of ['fcp', 'premiere', 'resolve', 'capcut']) {
    const doc = JSON.parse(read(`scripts/keymap/presets/${preset}.json`));
    assert.ok(doc.bindings.some((b) => b.id === 'ACT-32' && b.combo === 'Cmd+D'));
  }
});
