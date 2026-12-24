import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BEAT_EDIT_RECIPE_KIND,
  BEAT_EDIT_RECIPE_VERSION,
  DEFAULT_BEAT_EDIT_OPTIONS,
  beatMarkersFromAnalysis,
  beatSnapTargets,
  buildBeatAnalyzeRequest,
  buildBeatPlanRequest,
  buildBeatSyncEditRecipe,
  energyAtTime,
  normalizeBeatEditOptions,
  normalizeBeatEditRecipe,
  planEnergyCuts,
  runBeatEditRecipe,
  summarizeBeatAnalysis,
} from '../src/modules/beat-edit.mjs';

const fps = { num: 30, den: 1 };
const beats = Array.from({ length: 16 }, (_, i) => ({
  beat_id: `beat_auto_${String(i * 15).padStart(6, '0')}`,
  frame: i * 15,
  time_sec: i * 0.5,
  is_downbeat: i % 4 === 0,
  energy: 0.5,
}));

const highCurve = Array.from({ length: 16 }, (_, i) => ({
  time_sec: i * 0.5,
  energy: 0.95,
}));
const lowCurve = Array.from({ length: 16 }, (_, i) => ({
  time_sec: i * 0.5,
  energy: 0.05,
}));

test('normalizeBeatEditOptions clamps strength, durations and BPM safely', () => {
  const opts = normalizeBeatEditOptions({
    energyStrength: 2,
    minClipSec: 0.01,
    maxClipSec: 100,
    beatsPerBar: 99,
    bpmMin: 10,
    bpmMax: 999,
  });
  assert.equal(opts.energy_strength, 1);
  assert.equal(opts.min_clip_sec, 0.2);
  assert.equal(opts.max_clip_sec, 60);
  assert.equal(opts.beats_per_bar, 12);
  assert.equal(opts.bpm_min, 30);
  assert.equal(opts.bpm_max, 300);
  assert.ok(Object.isFrozen(opts));
  assert.equal(normalizeBeatEditOptions().beat_sync, DEFAULT_BEAT_EDIT_OPTIONS.beat_sync);
});

test('energyAtTime interpolates linearly and clamps edges', () => {
  const curve = [
    { time_sec: 1, energy: 0 },
    { time_sec: 3, energy: 1 },
  ];
  assert.equal(energyAtTime(curve, 0), 0);
  assert.equal(energyAtTime(curve, 2), 0.5);
  assert.equal(energyAtTime(curve, 9), 1);
  assert.equal(energyAtTime([], 2), 0.5);
});

test('planEnergyCuts makes high-energy cuts shorter and low-energy cuts longer', () => {
  const base = {
    beats,
    fps: 30,
    duration_frames: 240,
    options: { energy_strength: 1, min_clip_sec: 0.5, max_clip_sec: 6, base_clip_sec: 2 },
  };
  const high = planEnergyCuts({ ...base, energy_curve: highCurve });
  const low = planEnergyCuts({ ...base, energy_curve: lowCurve });
  assert.ok(high.total_cuts > 0);
  assert.ok(low.total_cuts > 0);
  assert.ok(high.total_cuts > low.total_cuts, `${high.total_cuts} should exceed ${low.total_cuts}`);
  assert.ok(high.avg_cut_sec < low.avg_cut_sec);
  assert.ok(high.min_cut_sec >= 0.5 - 1e-9);
  assert.ok(low.max_cut_sec <= 6 + 1e-9);
  assert.ok(high.cuts.some((c) => c.reason === 'energy_high'));
  assert.ok(low.cuts.some((c) => c.reason === 'energy_low'));
});

test('energy strength 0 disables adjustment while beat_sync still cuts on beats', () => {
  const high = planEnergyCuts({
    beats,
    energy_curve: highCurve,
    fps: 30,
    duration_frames: 240,
    options: { energy_strength: 0, base_clip_sec: 1.5, min_clip_sec: 0.5, max_clip_sec: 6 },
  });
  const low = planEnergyCuts({
    beats,
    energy_curve: lowCurve,
    fps: 30,
    duration_frames: 240,
    options: { energy_strength: 0, base_clip_sec: 1.5, min_clip_sec: 0.5, max_clip_sec: 6 },
  });
  assert.deepEqual(
    high.cuts.map((c) => c.frame),
    low.cuts.map((c) => c.frame),
  );
  assert.ok(high.cuts.every((c) => c.reason === 'beat'));
  assert.ok(high.cuts.every((c) => beats.some((b) => b.frame === c.frame)));
});

test('planEnergyCuts respects beat_sync off and never emits cuts outside bounds', () => {
  const off = planEnergyCuts({
    beats,
    energy_curve: highCurve,
    fps: 30,
    duration_frames: 240,
    options: { beat_sync: false },
  });
  assert.equal(off.total_cuts, 0);
  const on = planEnergyCuts({
    beats,
    energy_curve: highCurve,
    fps: 30,
    duration_frames: 240,
    options: { beat_sync: true, min_clip_sec: 0.5, max_clip_sec: 6, energy_strength: 1 },
  });
  for (const cut of on.cuts) {
    assert.ok(cut.frame >= 15 && cut.frame <= 225);
  }
});

test('beatMarkersFromAnalysis keeps strong/weak distinction and JsonBeat shape', () => {
  const markers = beatMarkersFromAnalysis({ beats }, fps);
  assert.equal(markers.length, beats.length);
  assert.equal(markers[0].kind, 'downbeat_grid');
  assert.equal(markers[0].is_downbeat, true);
  assert.equal(markers[1].is_downbeat, false);
  assert.equal(markers[0].source, 'auto');
  assert.equal(markers[0].cut_intent, true);
  assert.deepEqual(markers[0].time, { num: 0, timebase: 30, rate_den: 1 });
});

test('beatSnapTargets exposes beat ids for magnetic/razor snap integration', () => {
  const markers = beatMarkersFromAnalysis({ beats }, fps);
  const targets = beatSnapTargets(markers, fps);
  assert.equal(targets.length, markers.length);
  assert.equal(targets[0].target_id, `beat:${markers[0].beat_id}`);
  assert.equal(targets[0].strength, 'downbeat');
  assert.equal(targets[1].strength, 'weak');
  assert.equal(targets[2].time.num, 30);
});

test('summarizeBeatAnalysis reports BPM, strong/weak, confidence and ms', () => {
  const s = summarizeBeatAnalysis({
    bpm: 120,
    beat_count: 16,
    downbeat_count: 4,
    weak_count: 12,
    bpm_confidence: 0.9,
    total_ms: 42.34,
    energy_stats: { mean: 0.5, high_ratio: 0.25, low_ratio: 0.25 },
  });
  assert.equal(s.ok, true);
  assert.match(s.text, /120\.00 BPM/);
  assert.match(s.text, /강박 4 \/ 약박 12/);
  assert.match(s.text, /42\.3ms/);
});

test('AI recipe builders are deterministic and API-callable', async () => {
  const recipe = buildBeatSyncEditRecipe({
    asset_id: 'ast_master',
    energy_strength: 0.8,
    beat_sync: true,
    min_clip_sec: 0.5,
    max_clip_sec: 5,
  });
  assert.equal(recipe.kind, BEAT_EDIT_RECIPE_KIND);
  assert.equal(recipe.version, BEAT_EDIT_RECIPE_VERSION);
  assert.equal(recipe.asset_id, 'ast_master');
  assert.equal(recipe.plan_options.energy_strength, 0.8);
  assert.deepEqual(
    recipe.operations.map((o) => o.op),
    ['analyze', 'apply_markers', 'plan', 'apply_cuts'],
  );
  assert.deepEqual(recipe, normalizeBeatEditRecipe(recipe));

  const noCuts = buildBeatSyncEditRecipe({ apply_cuts: false });
  assert.deepEqual(noCuts.operations.map((o) => o.op), ['analyze', 'apply_markers', 'plan']);

  const analyzeReq = buildBeatAnalyzeRequest({ asset_id: 'a', beats_per_bar: 3 });
  assert.equal(analyzeReq.options.beats_per_bar, 3);
  const planReq = buildBeatPlanRequest({ asset_id: 'a', energy_strength: 0.4 });
  assert.equal(planReq.plan_options.energy_strength, 0.4);

  let seen = null;
  const res = await runBeatEditRecipe(recipe, async (r) => {
    seen = r;
    return { ok: true };
  });
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(seen, recipe);
});

test('runBeatEditRecipe rejects missing transport', async () => {
  await assert.rejects(() => runBeatEditRecipe({}, null), TypeError);
});
