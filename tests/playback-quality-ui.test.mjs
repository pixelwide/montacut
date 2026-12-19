import test from 'node:test';
import assert from 'node:assert/strict';
import * as pq from '../src/modules/playback-quality-ui.mjs';

test('computePreviewSize: 단계별 해상도, 짝수 정렬, 최소 크기 보장', () => {
  assert.deepEqual(pq.computePreviewSize(1920, 1080, 'full'), { width: 1920, height: 1080, denominator: 1 });
  assert.deepEqual(pq.computePreviewSize(1920, 1080, 'half'), { width: 960, height: 540, denominator: 2 });
  assert.deepEqual(pq.computePreviewSize(1920, 1080, 'quarter'), { width: 480, height: 270, denominator: 4 });
  assert.deepEqual(pq.computePreviewSize(1920, 1080, 'eighth'), { width: 240, height: 136, denominator: 8 });
  assert.deepEqual(pq.computePreviewSize(101, 51, 'eighth'), { width: 14, height: 6, denominator: 8 });
  assert.deepEqual(pq.computePreviewSize(8, 4, 'eighth', { minDimension: 2 }), { width: 2, height: 2, denominator: 8 });
  assert.deepEqual(pq.computePreviewSize(64, 32, 'eighth', { minDimension: 16 }), { width: 16, height: 16, denominator: 8 });
  const oddMin = pq.computePreviewSize(10, 10, 'eighth', { minDimension: 15 });
  assert.ok(oddMin.width >= 15 && oddMin.height >= 15);
  assert.equal(oddMin.width % 2, 0);
  assert.equal(oddMin.height % 2, 0);
});

test('품질 단계 설정·자동 모드·일시정지 시 전체 해상도 복귀', () => {
  const initial = pq.createState({ sourceWidth: 1920, sourceHeight: 1080 });
  const manual = pq.setLevel(initial, 'quarter');
  assert.equal(manual.changed, true);
  assert.equal(manual.state.auto, false);
  const preview = pq.getPreview(manual.state);
  assert.equal(preview.level, 'quarter');
  assert.equal(preview.width, 480);
  assert.equal(preview.height, 270);
  assert.equal(preview.denominator, 4);

  const auto = pq.setAuto(manual.state, true);
  assert.equal(auto.state.auto, true);
  assert.equal(auto.state.level, 'quarter');
  const paused = pq.setPaused(auto.state, true);
  const pausedPreview = pq.getPreview(paused.state);
  assert.equal(pausedPreview.level, 'full');
  assert.equal(pausedPreview.width, 1920);
  assert.equal(pausedPreview.height, 1080);
  assert.equal(pausedPreview.fullResolutionOnPause, true);
  const resumed = pq.setPaused(paused.state, false);
  assert.equal(pq.getPreview(resumed.state).level, 'quarter');
  assert.equal(pq.getPreview(resumed.state).width, 480);

  const noRestore = pq.createState({
    sourceWidth: 1920, sourceHeight: 1080, level: 'half',
    config: { restoreFullOnPause: false },
  });
  const pausedNoRestore = pq.setPaused(noRestore, true).state;
  assert.equal(pq.getPreview(pausedNoRestore).level, 'half');
  assert.equal(pq.getPreview(pausedNoRestore).fullResolutionOnPause, false);
});

test('자동 하향/상향: 히스테리시스와 연속 표본 조건', () => {
  let state = pq.createState({ sourceWidth: 1920, sourceHeight: 1080, level: 'full', auto: true });
  let r = pq.recordSample(state, { totalFrames: 100, droppedFrames: 20, renderMs: 10 });
  assert.equal(r.changed, false);
  assert.equal(r.state.level, 'full');
  assert.equal(r.metrics.isBad, true);
  r = pq.recordSample(r.state, { totalFrames: 100, droppedFrames: 5, renderMs: 20 });
  assert.equal(r.metrics.isBad, false);
  assert.equal(r.metrics.isGood, false);
  assert.equal(r.state.counters.down, 0);
  r = pq.recordSample(r.state, { totalFrames: 100, droppedFrames: 0, renderMs: 40 });
  assert.equal(r.changed, false);
  r = pq.recordSample(r.state, { totalFrames: 100, droppedFrames: 0, renderMs: 40 });
  assert.equal(r.direction, 'down');
  assert.equal(r.state.level, 'half');
  assert.equal(pq.undo(r.state, r.inverse).state.level, 'full');

  let up = pq.createState({ sourceWidth: 1920, sourceHeight: 1080, level: 'quarter', auto: true });
  up = pq.recordSample(up, { totalFrames: 100, droppedFrames: 0, renderMs: 10 }).state;
  up = pq.recordSample(up, { totalFrames: 100, droppedFrames: 0, renderMs: 10 }).state;
  r = pq.recordSample(up, { totalFrames: 100, droppedFrames: 0, renderMs: 10 });
  assert.equal(r.direction, 'up');
  assert.equal(r.state.level, 'half');

  let locked = pq.createState({
    sourceWidth: 1920, sourceHeight: 1080, level: 'quarter', auto: true,
    config: { autoUpEnabled: false },
  });
  for (let i = 0; i < 5; i += 1) {
    locked = pq.recordSample(locked, { totalFrames: 100, droppedFrames: 0, renderMs: 10 }).state;
  }
  assert.equal(locked.level, 'quarter');

  let floor = pq.createState({ sourceWidth: 1920, sourceHeight: 1080, level: 'eighth', auto: true });
  for (let i = 0; i < 4; i += 1) {
    floor = pq.recordSample(floor, { totalFrames: 100, droppedFrames: 50, renderMs: 50 }).state;
  }
  assert.equal(floor.level, 'eighth');
});

test('경계 처리: 표본 0, 자동 꺼짐, 일시정지 중 표본, 잘못된 표본', () => {
  const base = pq.createState({ sourceWidth: 1280, sourceHeight: 720, auto: true, level: 'half' });
  const zero = pq.recordSample(base, { totalFrames: 0, droppedFrames: 0, renderMs: 0 });
  assert.equal(zero.ignored, true);
  assert.equal(zero.changed, false);
  assert.equal(zero.inverse, null);
  assert.deepEqual(zero.state, base);
  const zeroNoRender = pq.recordSample(base, { totalFrames: 0 });
  assert.equal(zeroNoRender.ignored, true);
  const off = pq.recordSample(pq.createState({ auto: false }), { totalFrames: 60, droppedFrames: 60, renderMs: 100 });
  assert.equal(off.ignored, true);
  const paused = pq.setPaused(base, true).state;
  const pausedSample = pq.recordSample(paused, { totalFrames: 60, droppedFrames: 60, renderMs: 100 });
  assert.equal(pausedSample.ignored, true);
  assert.throws(() => pq.recordSample(base, { totalFrames: -1, droppedFrames: 0, renderMs: 1 }), RangeError);
  assert.throws(() => pq.recordSample(base, { totalFrames: 10, droppedFrames: 11, renderMs: 1 }), RangeError);
  assert.throws(() => pq.recordSample(base, { totalFrames: 10, droppedFrames: 1, renderMs: -1 }), RangeError);
});

test('직렬화 왕복·역연산·초기화·레시피 지시', () => {
  let state = pq.createState({ sourceWidth: 3840, sourceHeight: 2160, level: 'full', auto: true });
  state = pq.setLevel(state, 'half', { auto: true }).state;
  state = pq.setPaused(state, true).state;
  const text = pq.serialize(state);
  const round = pq.deserialize(text);
  assert.deepEqual(round, state);
  assert.equal(pq.serialize(round), text);
  assert.throws(() => pq.deserialize('{bad'), RangeError);
  assert.throws(() => pq.deserialize(JSON.stringify({ version: 99 })), RangeError);
  assert.throws(() => pq.deserialize(42), TypeError);

  const before = pq.createState({ sourceWidth: 1920, sourceHeight: 1080, level: 'full' });
  const changed = pq.setLevel(before, 'eighth');
  assert.equal(pq.undo(changed.state, changed.inverse).state.level, 'full');
  assert.equal(pq.undo(changed.state, changed.inverse).state.auto, false);
  const source = pq.setSource(before, 640, 360);
  assert.equal(pq.getPreview(source.state).width, 640);
  assert.equal(pq.undo(source.state, source.inverse).state.source.width, 1920);

  const recipe = [
    { type: 'setLevel', level: 'quarter', auto: true },
    { type: 'setPaused', paused: true },
    { type: 'sample', totalFrames: 100, droppedFrames: 50, renderMs: 50 },
  ];
  const applied = pq.applyRecipe(before, recipe);
  assert.equal(applied.changed, true);
  assert.equal(pq.getPreview(applied.state).level, 'full');
  assert.equal(pq.getPreview(applied.state).baseLevel, 'quarter');
  assert.equal(applied.state.auto, true);
  const reverted = pq.undo(applied.state, applied.inverse);
  assert.equal(reverted.state.level, 'full');
  assert.equal(reverted.state.auto, false);
  assert.equal(reverted.state.paused, false);
  assert.throws(() => pq.applyDirective(before, { type: 'bogus' }), RangeError);
  assert.throws(() => pq.applyDirective(before, null), TypeError);
  assert.throws(() => pq.applyRecipe(before, 'nope'), TypeError);

  const dirty = pq.setLevel(pq.setAuto(pq.setPaused(before, true).state, true).state, 'eighth', { auto: true }).state;
  const resetKeep = pq.reset(dirty);
  assert.equal(resetKeep.state.level, 'full');
  assert.equal(resetKeep.state.auto, false);
  assert.equal(resetKeep.state.paused, false);
  assert.equal(resetKeep.state.source.width, 1920);
  assert.equal(pq.undo(resetKeep.state, resetKeep.inverse).state.level, 'eighth');
  const resetAll = pq.reset(dirty, { keepSource: false, sourceWidth: 640, sourceHeight: 360 });
  assert.equal(resetAll.state.source.width, 640);
});

test('잘못된 단계·소스·설정 거부와 무변경 처리', () => {
  assert.throws(() => pq.computePreviewSize(1920, 1080, 'third'), RangeError);
  assert.throws(() => pq.createState({ level: 'auto' }), RangeError);
  assert.throws(() => pq.setLevel(pq.createState(), 'nope'), RangeError);
  assert.throws(() => pq.computePreviewSize(0, 1080, 'full'), RangeError);
  assert.throws(() => pq.computePreviewSize(1920, NaN, 'full'), RangeError);
  assert.throws(() => pq.createState({ config: { downConsecutive: 0 } }), RangeError);
  assert.throws(() => pq.createState({ config: { dropRatioGood: 0.5 } }), RangeError);
  assert.throws(() => pq.createState({ config: { minDimension: 1 } }), RangeError);
  const same = pq.setLevel(pq.createState({ level: 'half' }), 'half');
  assert.equal(same.changed, false);
  assert.equal(same.inverse, null);
  const sameAuto = pq.setAuto(pq.createState({ auto: true }), true);
  assert.equal(sameAuto.changed, false);
});
