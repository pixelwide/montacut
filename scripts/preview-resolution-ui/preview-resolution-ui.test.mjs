import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONCRETE_STAGES, DEFAULT_POLICY, DEFAULT_SOURCE, PREVIEW_STAGES,
  computePreviewSize, createAutoController, createPreviewResolution,
  deserializeAutoState, deserializePreviewResolution, isValidStage,
  normalizeStage, resolveStage, serializeAutoState,
} from './preview-resolution-ui.mjs';

test('stage validation and aliases', () => {
  for (const stage of PREVIEW_STAGES) assert.equal(isValidStage(stage), true);
  assert.equal(normalizeStage('100%'), 'full');
  assert.equal(normalizeStage(' 1/2 '), '1/2');
  assert.equal(normalizeStage('25%'), '1/4');
  assert.equal(normalizeStage('eighth'), '1/8');
  assert.equal(normalizeStage('자동'), 'auto');
  assert.equal(isValidStage('1/3'), false);
  assert.equal(normalizeStage('1/3'), 'auto');
  assert.equal(normalizeStage(null), 'auto');
  assert.equal(normalizeStage(undefined), 'auto');
});

test('resolveStage keeps concrete stage and resolves auto with fallback', () => {
  assert.equal(resolveStage('full', '1/8'), 'full');
  assert.equal(resolveStage('auto', '1/4'), '1/4');
  assert.equal(resolveStage('auto'), '1/2');
  assert.equal(resolveStage('auto', 'bogus'), '1/2');
  assert.equal(resolveStage('bogus', '1/4'), '1/4');
});

test('computePreviewSize scales each stage to even dimensions', () => {
  const src = { width: 1920, height: 1080 };
  assert.deepEqual(computePreviewSize(src, 'full'), { stage: 'full', scale: 1, width: 1920, height: 1080 });
  assert.deepEqual(computePreviewSize(src, '1/2'), { stage: '1/2', scale: 0.5, width: 960, height: 540 });
  assert.deepEqual(computePreviewSize(src, '1/4'), { stage: '1/4', scale: 0.25, width: 480, height: 270 });
  assert.deepEqual(computePreviewSize(src, '1/8'), { stage: '1/8', scale: 0.125, width: 240, height: 136 });
  const odd = computePreviewSize({ width: 1001, height: 777 }, '1/2');
  assert.equal(odd.width % 2, 0);
  assert.equal(odd.height % 2, 0);
  assert.equal(computePreviewSize(src, 'auto', { autoStage: '1/4' }).width, 480);
});

test('computePreviewSize enforces minimum size without upscaling past source', () => {
  const small = computePreviewSize({ width: 400, height: 300 }, '1/8');
  assert.deepEqual([small.width, small.height], [64, 64]);
  const tiny = computePreviewSize({ width: 40, height: 21 }, 'full');
  assert.deepEqual([tiny.width, tiny.height], [40, 20]);
  const custom = computePreviewSize({ width: 400, height: 300 }, '1/8', { minSize: 100 });
  assert.deepEqual([custom.width, custom.height], [100, 100]);
});

test('computePreviewSize rejects zero, negative, and non-finite source', () => {
  for (const bad of [
    { width: 0, height: 10 }, { width: 10, height: 0 },
    { width: -1, height: 10 }, { width: 10, height: -5 },
    { width: NaN, height: 10 }, { width: 10, height: Infinity },
    {}, null, undefined,
  ]) {
    assert.throws(() => computePreviewSize(bad, 'full'), RangeError);
  }
});

test('auto controller demotes after consecutive drops and respects cooldown', () => {
  const ctrl = createAutoController({ policy: { downshiftAfterDrops: 3, cooldownFrames: 2 } });
  assert.equal(ctrl.getState().stage, '1/2');
  assert.equal(ctrl.recordFrame(true).changed, false);
  assert.equal(ctrl.recordFrame(true).changed, false);
  const demoted = ctrl.recordFrame(true);
  assert.equal(demoted.changed, true);
  assert.equal(demoted.direction, 'down');
  assert.equal(demoted.stage, '1/4');
  assert.equal(demoted.cooldown, 2);
  // cooldown blocks immediate demotion even with drops
  assert.equal(ctrl.recordFrame(true).stage, '1/4');
  assert.equal(ctrl.recordFrame(true).stage, '1/4');
  const next = ctrl.recordFrame(true);
  assert.equal(next.stage, '1/8');
  assert.equal(ctrl.recordFrame(true).stage, '1/8'); // already lowest
});

test('auto controller promotes only after enough consecutive comfortable frames', () => {
  const ctrl = createAutoController({
    initialStage: '1/4',
    policy: { upshiftAfterGood: 4, cooldownFrames: 1 },
  });
  for (let i = 0; i < 3; i += 1) assert.equal(ctrl.recordFrame(false).changed, false);
  const promoted = ctrl.recordFrame(false);
  assert.equal(promoted.changed, true);
  assert.equal(promoted.direction, 'up');
  assert.equal(promoted.stage, '1/2');
  assert.equal(ctrl.recordFrame(false).stage, '1/2'); // cooldown
  // borderline frame resets streaks
  const borderline = createAutoController({ policy: { upshiftAfterGood: 2 } });
  borderline.recordFrame({ frameTimeMs: 90, budgetMs: 100 });
  borderline.recordFrame({ frameTimeMs: 95, budgetMs: 100 }); // > 0.8 budget
  assert.equal(borderline.getState().goodStreak, 0);
  borderline.recordFrame({ frameTimeMs: 40, budgetMs: 100 });
  const up = borderline.recordFrame({ frameTimeMs: 40, budgetMs: 100 });
  assert.equal(up.stage, 'full');
  assert.equal(up.direction, 'up');
});

test('hysteresis is asymmetric and drop breaks good streak', () => {
  const ctrl = createAutoController({ policy: { downshiftAfterDrops: 2, upshiftAfterGood: 5 } });
  ctrl.recordFrame(false);
  ctrl.recordFrame(false);
  ctrl.recordFrame(true);
  assert.equal(ctrl.getState().goodStreak, 0);
  assert.equal(ctrl.getState().stage, '1/2');
  assert.equal(ctrl.recordFrame(true).stage, '1/4');
  assert.ok(DEFAULT_POLICY.upshiftAfterGood > DEFAULT_POLICY.downshiftAfterDrops);
  assert.equal(CONCRETE_STAGES.length, 4);
});

test('auto state serialization round-trips and falls back on corrupt input', () => {
  const ctrl = createAutoController({ policy: { downshiftAfterDrops: 2 } });
  ctrl.recordFrame(true);
  ctrl.recordFrame(true);
  const serialized = serializeAutoState(ctrl.getState());
  const restored = deserializeAutoState(JSON.stringify(serialized));
  assert.deepEqual(restored, ctrl.getState());
  assert.equal(restored.stage, '1/4');
  assert.equal(restored.frames, 2);
  assert.deepEqual(deserializeAutoState('not json'), {
    stage: '1/2', dropStreak: 0, goodStreak: 0, cooldown: 0, frames: 0,
  });
  assert.equal(deserializeAutoState({ stage: 'nope', dropStreak: -3 }).stage, '1/2');
  assert.equal(deserializeAutoState({ dropStreak: -3 }).dropStreak, 0);
});

test('preview resolution facade handles manual and auto modes', () => {
  const res = createPreviewResolution({ stage: 'auto', source: { width: 1920, height: 1080 } });
  assert.equal(res.getEffectiveStage(), '1/2');
  assert.equal(res.getPreviewSize().width, 960);
  const frame = res.recordFrame(true);
  assert.equal(frame.effectiveStage, '1/2');
  assert.equal(frame.previewSize.width, 960);
  res.selectStage('1/4');
  assert.equal(res.getEffectiveStage(), '1/4');
  assert.equal(res.getPreviewSize().width, 480);
  assert.equal(res.selectStage('invalid'), 'auto');
  assert.equal(res.getStage(), 'auto');
  assert.deepEqual(res.setSource({ width: 640, height: 360 }), { width: 640, height: 360 });
  assert.throws(() => res.setSource({ width: 0, height: 360 }), RangeError);
  assert.equal(res.getPreviewSize().height, 180);
});

test('preview resolution serialization round-trips', () => {
  const res = createPreviewResolution({
    stage: 'auto',
    source: { width: 1280, height: 720 },
    policy: { downshiftAfterDrops: 2, cooldownFrames: 0 },
  });
  res.recordFrame(true);
  res.recordFrame(true);
  const restored = deserializePreviewResolution(JSON.stringify(res.toJSON()));
  assert.deepEqual(restored.toJSON(), res.toJSON());
  assert.equal(restored.getEffectiveStage(), '1/4');
  assert.deepEqual(restored.getPreviewSize(), res.getPreviewSize());

  const corrupt = deserializePreviewResolution('{broken');
  assert.equal(corrupt.getStage(), 'auto');
  assert.deepEqual(corrupt.getPreviewSize().stage, '1/2');
  assert.equal(corrupt.getPreviewSize().width, computePreviewSize(DEFAULT_SOURCE, '1/2').width);
  const badSource = deserializePreviewResolution({ source: { width: -5, height: 10 }, stage: 'full' });
  assert.equal(badSource.getPreviewSize().width, 1280);
});
