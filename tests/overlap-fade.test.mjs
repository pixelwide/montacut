import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  clearOverlapLayers,
  collectOverlapTransitions,
  findOverlapPairs,
  isOverlapFadeLayer,
  overlapTransitionAtFrame,
  setOverlapModeOnProject,
  syncOverlapLayers,
} from '../src/modules/overlap-fade.mjs';

const rt = (num, timebase = 30) => ({ num, timebase, rate_den: 1 });
const rng = (a, b) => ({ start: rt(a), end: rt(b) });
const clip = (id, track, asset, a, b, effects = []) => ({
  clip_id: id,
  track_id: track,
  asset_id: asset,
  enabled: true,
  src_range: rng(0, b - a),
  tl_range: rng(a, b),
  speed: { num: 1, den: 1 },
  audio_link: { linked_audio_clip_id: null, gain_milli_db: 0, muted: false, l_cut_offset: rt(0), audio_tail_range: null },
  sync_parent: { parent_clip_id: null, offset: rt(0) },
  effects,
});

function project(clips) {
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_ovl',
    current_rev: 0,
    audit_seq: 0,
    assets: [
      { asset_id: 'ast_red', media_kind: 'video', rel_path: 'red.mp4' },
      { asset_id: 'ast_blue', media_kind: 'video', rel_path: 'blue.mp4' },
      { asset_id: 'ast_bgm', media_kind: 'audio', rel_path: 'bgm.wav' },
    ],
    timeline: {
      overlap_mode: false,
      sequence: {
        sequence_id: 'seq', name: 'ovl', kind: 'mv', width: 320, height: 180,
        fps: { num: 30, den: 1 }, audio_sample_rate: 48000,
        target_duration: rt(105),
      },
      tracks: [
        { track_id: 'trk_v1', kind: 'video_primary', order: 0, muted: false, solo: false, export_enabled: true },
        { track_id: 'trk_v2', kind: 'video_overlay', order: 1, muted: false, solo: false, export_enabled: true },
        { track_id: 'trk_a1', kind: 'audio_bgm', order: 2, muted: false, solo: false, export_enabled: true },
      ],
      clips,
      subtitles: [],
      markers: {},
    },
  };
}

test('overlap mode: detects overlapping pair and derives transition interval = overlap length', () => {
  const p = project([
    clip('clp_red', 'trk_v1', 'ast_red', 0, 60),
    clip('clp_blue', 'trk_v2', 'ast_blue', 45, 105),
  ]);
  const pairs = findOverlapPairs(p);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].outgoingClipId, 'clp_red');
  assert.equal(pairs[0].incomingClipId, 'clp_blue');
  assert.equal(pairs[0].startFrame, 45);
  assert.equal(pairs[0].endFrame, 60);
  assert.equal(pairs[0].durationFrames, 15);
  assert.equal(pairs[0].durationSeconds, 0.5);
});

test('overlap mode ON creates video+audio fade layers on both clips; OFF bypasses non-destructively', () => {
  const p = project([
    clip('clp_red', 'trk_v1', 'ast_red', 0, 60),
    clip('clp_blue', 'trk_v2', 'ast_blue', 45, 105),
  ]);
  const on = setOverlapModeOnProject(p, true);
  assert.equal(on.timeline.overlap_mode, true);
  const red = on.timeline.clips.find((c) => c.clip_id === 'clp_red');
  const blue = on.timeline.clips.find((c) => c.clip_id === 'clp_blue');
  for (const kind of ['video', 'audio']) {
    const out = red.effects.find((l) => l.kind === kind && l.params.overlapRole === 'out');
    const inn = blue.effects.find((l) => l.kind === kind && l.params.overlapRole === 'in');
    assert.ok(out && inn);
    assert.ok(isOverlapFadeLayer(out) && isOverlapFadeLayer(inn));
    assert.equal(out.params.overlapPartnerClipId, 'clp_blue');
    assert.equal(inn.params.overlapPartnerClipId, 'clp_red');
    assert.equal(Number(out.params.fadeOutSeconds), 0.5);
    assert.equal(Number(inn.params.fadeInSeconds), 0.5);
    assert.equal(out.type, 'fade');
    assert.equal(inn.type, 'fade');
  }
  const transitions = collectOverlapTransitions(on);
  assert.equal(transitions.length, 2);
  assert.deepEqual(
    transitions.map((t) => [t.kind, t.startFrame, t.endFrame, t.durationFrames]),
    [['audio', 45, 60, 15], ['video', 45, 60, 15]]
  );
  assert.equal(overlapTransitionAtFrame(on, 52, 'video').durationFrames, 15);
  assert.equal(overlapTransitionAtFrame(on, 60, 'video'), null);

  const off = setOverlapModeOnProject(on, false);
  assert.equal(off.timeline.overlap_mode, false);
  assert.equal(off.timeline.clips[0].effects.length, red.effects.length);
  assert.ok(off.timeline.clips[0].effects.every((l) => l.enabled === false));
  assert.equal(collectOverlapTransitions(off).length, 0);
  assert.equal(off.timeline.clips[0].effects[0].params.overlapCrossfade, true, 'params preserved for re-enable');
});

test('overlap mode: shortening fade length clamps transition duration; removal clears transition', () => {
  const p = project([
    clip('clp_red', 'trk_v1', 'ast_red', 0, 60),
    clip('clp_blue', 'trk_v2', 'ast_blue', 45, 105),
  ]);
  const on = setOverlapModeOnProject(p, true);
  const red = on.timeline.clips[0];
  const blue = on.timeline.clips[1];
  red.effects.find((l) => l.kind === 'video' && l.params.overlapRole === 'out').params.fadeOutSeconds = '0.25';
  blue.effects.find((l) => l.kind === 'video' && l.params.overlapRole === 'in').params.fadeInSeconds = '0.25';
  const videoTr = collectOverlapTransitions(on).find((t) => t.kind === 'video');
  assert.equal(videoTr.durationFrames, 8); // 0.25s * 30fps
  assert.equal(videoTr.endFrame, 45 + 8);

  const cleared = clearOverlapLayers(on, ['clp_red']);
  assert.equal(cleared.timeline.clips[0].effects.filter(isOverlapFadeLayer).length, 0);
  assert.equal(collectOverlapTransitions(cleared).length, 0, 'pair requires both sides');
});

test('overlap mode: no overlap after moving apart removes stale layers on sync', () => {
  const p = project([
    clip('clp_red', 'trk_v1', 'ast_red', 0, 60),
    clip('clp_blue', 'trk_v2', 'ast_blue', 45, 105),
  ]);
  const on = setOverlapModeOnProject(p, true);
  on.timeline.clips[1].tl_range = rng(60, 120);
  const synced = syncOverlapLayers(on);
  assert.equal(synced.timeline.clips[0].effects.filter(isOverlapFadeLayer).length, 0);
  assert.equal(synced.timeline.clips[1].effects.filter(isOverlapFadeLayer).length, 0);
});

test('overlap mode: audio-only clips get audio crossfade only (no video layer)', () => {
  const p = project([
    clip('clp_a1', 'trk_a1', 'ast_bgm', 0, 60),
    clip('clp_a2', 'trk_a1', 'ast_bgm', 45, 105),
  ]);
  const on = setOverlapModeOnProject(p, true);
  const trs = collectOverlapTransitions(on);
  assert.equal(trs.length, 1);
  assert.equal(trs[0].kind, 'audio');
  assert.ok(on.timeline.clips.every((c) => c.effects.every((l) => l.kind === 'audio')));
});

test('overlap mode UI exposes an icon toggle wired to the overlap-mode API', () => {
  const timeline = fs.readFileSync(new URL('../src/components/editor/TimelineDom.svelte', import.meta.url), 'utf8');
  const shell = fs.readFileSync(new URL('../src/components/editor/EditorShell.svelte', import.meta.url), 'utf8');
  const icon = fs.readFileSync(new URL('../src/components/editor/EditorIcon.svelte', import.meta.url), 'utf8');
  assert.match(timeline, /data-testid="timeline-overlap-mode-toggle"/);
  assert.match(timeline, /onToggleOverlapMode/);
  assert.match(shell, /setOverlapMode\(/);
  assert.match(shell, /onToggleOverlapMode=\{\(\) => void toggleOverlapMode\(\)\}/);
  assert.match(icon, /name === 'overlap'/);
});
