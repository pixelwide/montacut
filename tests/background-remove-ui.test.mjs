import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_FEATHER_MAX } from '../src/modules/mask-edit-ui.mjs';

import {
  BACKGROUND_REMOVE_VERSION,
  BACKGROUND_REMOVE_KIND,
  BACKGROUND_REMOVE_EFFECT_KIND,
  BACKGROUND_REMOVE_UNDO_KIND,
  BACKGROUND_REMOVE_PREVIEW_KIND,
  BACKGROUND_REMOVE_VIEW_KIND,
  BACKGROUND_REMOVE_SEPARATION_MODES,
  BACKGROUND_REMOVE_BACKGROUND_TYPES,
  BACKGROUND_REMOVE_PREVIEW_MODES,
  BACKGROUND_REMOVE_QUEUE_STATUSES,
  BACKGROUND_REMOVE_PARAM_RANGES,
  BACKGROUND_REMOVE_DEFAULT_PARAMS,
  BACKGROUND_REMOVE_DEFAULT_BACKGROUND,
  BACKGROUND_REMOVE_DEFAULT_PREVIEW,
  BACKGROUND_REMOVE_DEFAULT_MAX_ATTEMPTS,
  BACKGROUND_REMOVE_BLOCK_REASONS,
  normalizeBackgroundRemoveClip,
  normalizeBackgroundRemoveRange,
  normalizeBackgroundRemoveParams,
  validateBackgroundRemoveParams,
  normalizeBackgroundRemoveBackground,
  validateBackgroundRemoveBackground,
  normalizeBackgroundRemovePreview,
  normalizeBackgroundRemoveQueueJob,
  normalizeBackgroundRemoveState,
  createBackgroundRemoveState,
  selectBackgroundRemoveClip,
  setBackgroundRemoveRange,
  clearBackgroundRemoveRange,
  resolveBackgroundRemoveRange,
  setBackgroundRemoveParams,
  setBackgroundRemoveBackground,
  setBackgroundRemovePreview,
  describeBackgroundRemoveEdgeRefinement,
  buildBackgroundRemoveEffect,
  buildBackgroundRemovePreview,
  enqueueBackgroundRemoveJob,
  startBackgroundRemoveJob,
  completeBackgroundRemoveJob,
  failBackgroundRemoveJob,
  cancelBackgroundRemoveJob,
  retryBackgroundRemoveJob,
  getNextBackgroundRemoveJob,
  findBackgroundRemoveJob,
  applyBackgroundRemove,
  undoBackgroundRemove,
  buildBackgroundRemoveView,
  executeBackgroundRemoveCommand,
  runBackgroundRemoveRecipe,
  serializeBackgroundRemoveState,
  deserializeBackgroundRemoveState,
} from '../src/modules/background-remove-ui.mjs';

function clip(overrides = {}) {
  return {
    id: 'c1',
    trackId: 'v1',
    start: 100,
    duration: 120,
    sourceId: 'asset-a',
    sourceIn: 10,
    sourceOut: 130,
    ...overrides,
  };
}

function baseState(overrides = {}) {
  return createBackgroundRemoveState({
    clips: [
      clip(),
      clip({ id: 'c2', trackId: 'v2', start: 400, duration: 80, sourceId: 'asset-b' }),
    ],
    selectedClipId: 'c1',
    ...overrides,
  });
}

function enqueuedState(options = {}) {
  const s0 = baseState();
  const s1 = enqueueBackgroundRemoveJob(s0, options);
  return { state: s1, jobId: s1.queue[s1.queue.length - 1].id };
}

test('constants, defaults, and reused mask/chroma ranges are consistent', () => {
  assert.equal(BACKGROUND_REMOVE_VERSION, 1);
  assert.equal(BACKGROUND_REMOVE_KIND, 'background-remove');
  assert.equal(BACKGROUND_REMOVE_EFFECT_KIND, 'background-remove-effect');
  assert.equal(BACKGROUND_REMOVE_UNDO_KIND, 'background-remove-undo');
  assert.equal(BACKGROUND_REMOVE_PREVIEW_KIND, 'background-remove-preview');
  assert.equal(BACKGROUND_REMOVE_VIEW_KIND, 'background-remove-view');
  assert.deepEqual([...BACKGROUND_REMOVE_SEPARATION_MODES], ['person', 'subject', 'auto']);
  assert.deepEqual([...BACKGROUND_REMOVE_BACKGROUND_TYPES], ['transparent', 'solid', 'image', 'blur']);
  assert.deepEqual([...BACKGROUND_REMOVE_PREVIEW_MODES], ['composite', 'original', 'split', 'matte']);
  assert.deepEqual([...BACKGROUND_REMOVE_QUEUE_STATUSES], ['queued', 'processing', 'done', 'failed', 'cancelled']);
  assert.equal(BACKGROUND_REMOVE_PARAM_RANGES.feather.max, DEFAULT_FEATHER_MAX);
  assert.equal(BACKGROUND_REMOVE_PARAM_RANGES.shrinkExpand.min, -0.1);
  assert.equal(BACKGROUND_REMOVE_PARAM_RANGES.shrinkExpand.max, 0.1);
  assert.equal(BACKGROUND_REMOVE_PARAM_RANGES.spillSuppression.max, 1);
  assert.equal(BACKGROUND_REMOVE_DEFAULT_PARAMS.mode, 'auto');
  assert.equal(BACKGROUND_REMOVE_DEFAULT_BACKGROUND.type, 'transparent');
  assert.equal(BACKGROUND_REMOVE_DEFAULT_PREVIEW.mode, 'composite');
  assert.equal(BACKGROUND_REMOVE_DEFAULT_MAX_ATTEMPTS, 3);
  assert.ok(Object.isFrozen(BACKGROUND_REMOVE_PARAM_RANGES));
  assert.ok(Object.isFrozen(BACKGROUND_REMOVE_DEFAULT_PARAMS));
  assert.ok(Object.isFrozen(BACKGROUND_REMOVE_DEFAULT_BACKGROUND));
  assert.equal(BACKGROUND_REMOVE_BLOCK_REASONS.TARGET_LOCKED, 'target-locked');
});

test('createBackgroundRemoveState normalizes clips/selection and freezes state', () => {
  const state = createBackgroundRemoveState({
    clips: [clip(), clip({ id: 'c2', duration: 80 })],
    selectedClipId: 'c1',
    selectedRange: { start: 10, end: 60 },
  });
  assert.equal(state.version, 1);
  assert.equal(state.kind, 'background-remove');
  assert.equal(state.clips.length, 2);
  assert.equal(state.selectedClipId, 'c1');
  assert.deepEqual(state.selectedRange, { start: 10, end: 60 });
  assert.equal(state.revision, 0);
  assert.equal(state.project.locked, false);
  assert.equal(state.project.readOnly, false);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.clips));
  assert.ok(Object.isFrozen(state.clips[0]));
  assert.ok(Object.isFrozen(state.params));
  assert.ok(Object.isFrozen(state.background));
  assert.ok(Object.isFrozen(state.preview));
});

test('clip normalization validates fields and supports legacy asset_id alias', () => {
  assert.throws(() => normalizeBackgroundRemoveClip(null), /object/);
  assert.throws(() => normalizeBackgroundRemoveClip(clip({ id: '' })), /id/);
  assert.throws(() => normalizeBackgroundRemoveClip(clip({ trackId: '' })), /trackId/);
  assert.throws(() => normalizeBackgroundRemoveClip(clip({ start: -1 })), /start/);
  assert.throws(() => normalizeBackgroundRemoveClip(clip({ duration: 0 })), /duration/);
  assert.throws(() => normalizeBackgroundRemoveClip(clip({ sourceIn: -1 })), /sourceIn/);
  assert.throws(() => normalizeBackgroundRemoveClip(clip({ sourceOut: 5, sourceIn: 10 })), /sourceOut/);
  const normalized = normalizeBackgroundRemoveClip({
    ...clip(),
    sourceId: undefined,
    asset_id: 'asset-legacy',
    locked: true,
    extra: 'kept',
  });
  assert.equal(normalized.sourceId, 'asset-legacy');
  assert.equal(normalized.locked, true);
  assert.equal(normalized.trackLocked, false);
  assert.equal(normalized.backgroundRemove, null);
  assert.equal(normalized.extra, 'kept');
});

test('range selection validates clip-relative bounds and clearing', () => {
  const s0 = baseState();
  const s1 = setBackgroundRemoveRange(s0, { start: 20, end: 80 });
  assert.deepEqual(s1.selectedRange, { start: 20, end: 80 });
  assert.equal(s1.revision, 1);
  assert.equal(setBackgroundRemoveRange(s1, { start: 20, end: 80 }), s1);
  assert.deepEqual(resolveBackgroundRemoveRange(s1), { clipId: 'c1', start: 20, end: 80 });
  assert.deepEqual(resolveBackgroundRemoveRange(s0), { clipId: 'c1', start: 0, end: 120 });
  assert.throws(() => setBackgroundRemoveRange(s0, { start: -1, end: 10 }), /start/);
  assert.throws(() => setBackgroundRemoveRange(s0, { start: 10, end: 10 }), /end/);
  assert.throws(() => setBackgroundRemoveRange(s0, { start: 0, end: 121 }), /clip duration/);
  const cleared = clearBackgroundRemoveRange(s1);
  assert.equal(cleared.selectedRange, null);
  assert.equal(clearBackgroundRemoveRange(cleared), cleared);
  const noClip = selectBackgroundRemoveClip(s0, null);
  assert.throws(() => setBackgroundRemoveRange(noClip, { start: 0, end: 10 }), /no clip/);
});

test('range supports in/out aliases and rejects non-finite values', () => {
  assert.deepEqual(normalizeBackgroundRemoveRange({ in: 5, out: 15 }, 120), { start: 5, end: 15 });
  assert.equal(normalizeBackgroundRemoveRange(null, 120), null);
  assert.throws(() => normalizeBackgroundRemoveRange({ start: 'a', end: 2 }, 120), /finite/);
  assert.throws(
    () => normalizeBackgroundRemoveRange(null, 120, { allowNull: false }),
    /range is required/,
  );
});

test('clip selection resets range only when target changes; unknown clip is a no-op', () => {
  const s0 = baseState();
  const s1 = setBackgroundRemoveRange(s0, { start: 0, end: 30 });
  assert.equal(selectBackgroundRemoveClip(s1, 'c1'), s1);
  assert.equal(selectBackgroundRemoveClip(s1, 'missing'), s1);
  const s2 = selectBackgroundRemoveClip(s1, 'c2');
  assert.equal(s2.selectedClipId, 'c2');
  assert.equal(s2.selectedRange, null);
  assert.equal(s2.revision, s1.revision + 1);
  const cleared = selectBackgroundRemoveClip(s2, null);
  assert.equal(cleared.selectedClipId, null);
  assert.equal(cleared.selectedRange, null);
});

test('param validation strictly reports mode and range errors', () => {
  assert.deepEqual(validateBackgroundRemoveParams({}), { ok: true, errors: [] });
  const badMode = validateBackgroundRemoveParams({ mode: 'tree' });
  assert.equal(badMode.ok, false);
  assert.equal(badMode.errors[0].code, 'INVALID_MODE');
  const badFeather = validateBackgroundRemoveParams({ feather: 0.9 });
  assert.equal(badFeather.ok, false);
  assert.equal(badFeather.errors[0].code, 'PARAM_OUT_OF_RANGE');
  assert.equal(badFeather.errors[0].field, 'feather');
  const badShrink = validateBackgroundRemoveParams({ shrinkExpand: -0.5 });
  assert.equal(badShrink.ok, false);
  assert.equal(badShrink.errors[0].field, 'shrinkExpand');
  const badSpill = validateBackgroundRemoveParams({ spillSuppression: 1.2 });
  assert.equal(badSpill.ok, false);
  assert.equal(badSpill.errors[0].field, 'spillSuppression');
  assert.equal(badSpill.errors[0].code, 'INTENSITY_OUT_OF_RANGE');
  const badType = validateBackgroundRemoveParams({ feather: 'x' });
  assert.equal(badType.ok, false);
  assert.equal(badType.errors[0].code, 'INVALID_PARAM');
});

test('param normalization clamps finite numbers and rejects bad mode/type', () => {
  const normalized = normalizeBackgroundRemoveParams({
    mode: 'person',
    feather: 99,
    shrinkExpand: -9,
    spillSuppression: 9,
  });
  assert.equal(normalized.mode, 'person');
  assert.equal(normalized.feather, DEFAULT_FEATHER_MAX);
  assert.equal(normalized.shrinkExpand, -0.1);
  assert.equal(normalized.spillSuppression, 1);
  assert.throws(() => normalizeBackgroundRemoveParams({ mode: 'bad' }), /separation mode/);
  assert.throws(() => normalizeBackgroundRemoveParams({ feather: Number.NaN }), /feather/);
  assert.throws(() => normalizeBackgroundRemoveParams('bad'), /params must be an object/);
});

test('setBackgroundRemoveParams merges immutably and skips identical updates', () => {
  const s0 = baseState();
  const s1 = setBackgroundRemoveParams(s0, { mode: 'person', feather: 0.1 });
  assert.equal(s1.params.mode, 'person');
  assert.equal(s1.params.feather, 0.1);
  assert.equal(s1.params.spillSuppression, 0.5);
  assert.equal(s0.params.mode, 'auto');
  assert.equal(s1.revision, 1);
  assert.equal(setBackgroundRemoveParams(s1, { mode: 'person', feather: 0.1 }), s1);
  assert.throws(() => setBackgroundRemoveParams(s0, { mode: 'bad' }), /separation mode/);
  assert.throws(() => setBackgroundRemoveParams(s0, null), /patch must be an object/);
});

test('edge refinement reuses mask feather boundary and computes shrink/expand pixels', () => {
  const edge = describeBackgroundRemoveEdgeRefinement(
    { feather: 0.1, shrinkExpand: -0.05, spillSuppression: 0.4 },
    { frame: { width: 1000, height: 500 } },
  );
  assert.equal(edge.feather, 0.1);
  assert.equal(edge.featherBoundary.pixelWidth, 50);
  assert.equal(edge.featherBoundary.visible, true);
  assert.equal(edge.shrinkExpandDirection, 'shrink');
  assert.equal(edge.shrinkExpandPx, -25);
  assert.equal(edge.spillSuppression, 0.4);
  const expand = describeBackgroundRemoveEdgeRefinement({ shrinkExpand: 0.05 });
  assert.equal(expand.shrinkExpandDirection, 'expand');
  assert.equal(expand.shrinkExpandPx, 54);
  const none = describeBackgroundRemoveEdgeRefinement({ shrinkExpand: 0 });
  assert.equal(none.shrinkExpandDirection, 'none');
  assert.throws(
    () => describeBackgroundRemoveEdgeRefinement({}, { frame: { width: 0, height: 100 } }),
    /frame/,
  );
});

test('background validation handles transparent/solid/image/blur and reuses hex parser', () => {
  assert.equal(validateBackgroundRemoveBackground({}).ok, true);
  const badType = validateBackgroundRemoveBackground({ type: 'plaid' });
  assert.equal(badType.ok, false);
  assert.equal(badType.errors[0].code, 'INVALID_BACKGROUND_TYPE');
  const badColor = validateBackgroundRemoveBackground({ type: 'solid', color: 'red' });
  assert.equal(badColor.ok, false);
  assert.equal(badColor.errors[0].code, 'INVALID_BACKGROUND_COLOR');
  const missingImage = validateBackgroundRemoveBackground({ type: 'image' });
  assert.equal(missingImage.ok, false);
  assert.equal(missingImage.errors[0].code, 'MISSING_BACKGROUND_IMAGE');
  const badBlur = validateBackgroundRemoveBackground({ type: 'blur', blurStrength: 2 });
  assert.equal(badBlur.ok, false);
  assert.equal(badBlur.errors[0].code, 'BLUR_STRENGTH_OUT_OF_RANGE');

  const solid = normalizeBackgroundRemoveBackground({ type: 'solid', color: '00ffaa' });
  assert.equal(solid.type, 'solid');
  assert.equal(solid.color, '#00FFAA');
  const image = normalizeBackgroundRemoveBackground({ type: 'image', imagePath: '  media/bg.png  ' });
  assert.equal(image.imagePath, 'media/bg.png');
  const blur = normalizeBackgroundRemoveBackground({ type: 'blur', blurStrength: 5 });
  assert.equal(blur.blurStrength, 1);
  assert.throws(() => normalizeBackgroundRemoveBackground({ type: 'image' }), /imagePath/);
  assert.throws(() => normalizeBackgroundRemoveBackground({ type: 'solid', color: 'nope' }), /hex|RRGGBB/i);
});

test('setBackgroundRemoveBackground merges immutably and rejects invalid patches', () => {
  const s0 = baseState();
  const s1 = setBackgroundRemoveBackground(s0, { type: 'solid', color: '#112233' });
  assert.equal(s1.background.type, 'solid');
  assert.equal(s1.background.color, '#112233');
  assert.equal(s0.background.type, 'transparent');
  assert.equal(s1.revision, 1);
  assert.equal(setBackgroundRemoveBackground(s1, { type: 'solid', color: '#112233' }), s1);
  assert.throws(() => setBackgroundRemoveBackground(s0, { type: 'image' }), /imagePath/);
  assert.throws(() => setBackgroundRemoveBackground(s0, null), /patch must be an object/);
});

test('preview normalization and setter validate mode, flags, and compare position', () => {
  const s0 = baseState();
  const s1 = setBackgroundRemovePreview(s0, {
    mode: 'split',
    showEdges: true,
    comparePosition: 2,
  });
  assert.equal(s1.preview.mode, 'split');
  assert.equal(s1.preview.showEdges, true);
  assert.equal(s1.preview.comparePosition, 1);
  assert.equal(s0.preview.mode, 'composite');
  assert.equal(setBackgroundRemovePreview(s1, { mode: 'split', showEdges: true, comparePosition: 1 }), s1);
  assert.throws(() => setBackgroundRemovePreview(s0, { mode: 'bad' }), /preview mode/);
  assert.throws(() => setBackgroundRemovePreview(s0, { enabled: 'yes' }), /enabled/);
  assert.throws(() => setBackgroundRemovePreview(s0, { showEdges: 1 }), /showEdges/);
  assert.throws(() => setBackgroundRemovePreview(s0, { comparePosition: 'x' }), /comparePosition/);
  assert.equal(normalizeBackgroundRemovePreview({ comparePosition: -1 }).comparePosition, 0);
});

test('buildBackgroundRemovePreview derives composite/original/split/matte states and dirty flag', () => {
  const s0 = baseState();
  const preview0 = buildBackgroundRemovePreview(s0);
  assert.equal(preview0.kind, BACKGROUND_REMOVE_PREVIEW_KIND);
  assert.equal(preview0.mode, 'composite');
  assert.equal(preview0.showComposite, true);
  assert.equal(preview0.showOriginal, false);
  assert.equal(preview0.dirty, true);
  assert.equal(preview0.status, 'stale');
  assert.equal(preview0.statusIcon, 'pencil');
  assert.deepEqual(preview0.range, { clipId: 'c1', start: 0, end: 120 });

  const original = buildBackgroundRemovePreview(setBackgroundRemovePreview(s0, { mode: 'original' }));
  assert.equal(original.showOriginal, true);
  assert.equal(original.showComposite, false);
  const split = buildBackgroundRemovePreview(
    setBackgroundRemovePreview(s0, { mode: 'split', comparePosition: 0.3, showEdges: true }),
  );
  assert.equal(split.split.enabled, true);
  assert.equal(split.split.position, 0.3);
  assert.equal(split.overlay.edges, true);
  const matte = buildBackgroundRemovePreview(setBackgroundRemovePreview(s0, { mode: 'matte' }));
  assert.equal(matte.showMatte, true);
});

test('buildBackgroundRemoveEffect is serializable, non-destructive, and includes edge descriptor', () => {
  const effect = buildBackgroundRemoveEffect({
    range: { start: 0, end: 30 },
    params: { mode: 'person', feather: 0.05, shrinkExpand: 0.02, spillSuppression: 0.7 },
    background: { type: 'blur', blurStrength: 0.4 },
    frame: { width: 1920, height: 1080 },
  });
  assert.equal(effect.version, BACKGROUND_REMOVE_VERSION);
  assert.equal(effect.kind, BACKGROUND_REMOVE_EFFECT_KIND);
  assert.equal(effect.nonDestructive, true);
  assert.deepEqual(effect.range, { start: 0, end: 30 });
  assert.equal(effect.params.mode, 'person');
  assert.equal(effect.background.type, 'blur');
  assert.equal(effect.edge.featherBoundary.pixelWidth, 54);
  assert.equal(effect.edge.shrinkExpandPx, 21.6);
  assert.equal(JSON.parse(JSON.stringify(effect)).params.feather, 0.05);
  assert.ok(Object.isFrozen(effect));
});

test('queue enqueue creates queued job with effective range/params/background', () => {
  const s0 = setBackgroundRemoveRange(baseState(), { start: 10, end: 50 });
  const s1 = setBackgroundRemoveParams(s0, { mode: 'subject', feather: 0.08 });
  const s2 = setBackgroundRemoveBackground(s1, { type: 'solid', color: '#101010' });
  const s3 = enqueueBackgroundRemoveJob(s2, { maxAttempts: 2 });
  assert.equal(s3.queue.length, 1);
  const job = s3.queue[0];
  assert.equal(job.id, 'bg-job-1');
  assert.equal(s3.queueSeq, 1);
  assert.equal(job.clipId, 'c1');
  assert.deepEqual(job.range, { start: 10, end: 50 });
  assert.equal(job.params.mode, 'subject');
  assert.equal(job.params.feather, 0.08);
  assert.equal(job.background.type, 'solid');
  assert.equal(job.background.color, '#101010');
  assert.equal(job.status, 'queued');
  assert.equal(job.attempts, 0);
  assert.equal(job.retries, 0);
  assert.equal(job.maxAttempts, 2);
  assert.equal(job.error, null);
  assert.equal(job.createdRevision, s2.revision + 1);
  assert.equal(s3.revision, s2.revision + 1);
  assert.equal(findBackgroundRemoveJob(s3, 'bg-job-1').id, 'bg-job-1');
  assert.equal(findBackgroundRemoveJob(s3, 'missing'), null);
  assert.equal(getNextBackgroundRemoveJob(s3).id, 'bg-job-1');
});

test('queue enqueue validates target, locks, duplicate ids, and custom job id', () => {
  const s0 = baseState();
  assert.throws(
    () => enqueueBackgroundRemoveJob(selectBackgroundRemoveClip(s0, null)),
    /no-target/,
  );
  assert.throws(
    () => enqueueBackgroundRemoveJob(s0, { clipId: 'missing' }),
    /clip-not-found/,
  );
  assert.throws(
    () => enqueueBackgroundRemoveJob(baseState({ project: { locked: true } })),
    /project-locked/,
  );
  assert.throws(
    () => enqueueBackgroundRemoveJob(baseState({ project: { readOnly: true } })),
    /project-read-only/,
  );
  const locked = createBackgroundRemoveState({
    clips: [clip({ locked: true })],
    selectedClipId: 'c1',
  });
  assert.throws(() => enqueueBackgroundRemoveJob(locked), /target-locked/);
  const custom = enqueueBackgroundRemoveJob(s0, { id: 'job-custom', clipId: 'c2' });
  assert.equal(custom.queue[0].id, 'job-custom');
  assert.equal(custom.queue[0].clipId, 'c2');
  assert.deepEqual(custom.queue[0].range, { start: 0, end: 80 });
  assert.throws(
    () => enqueueBackgroundRemoveJob(custom, { id: 'job-custom' }),
    /duplicate job id/,
  );
});

test('queue lifecycle: start -> complete, and FIFO next job selection', () => {
  const s1 = enqueueBackgroundRemoveJob(baseState());
  const s2 = enqueueBackgroundRemoveJob(s1, { clipId: 'c2' });
  assert.equal(s2.queue.length, 2);
  assert.equal(getNextBackgroundRemoveJob(s2).id, 'bg-job-1');
  const s3 = startBackgroundRemoveJob(s2, 'bg-job-1');
  assert.equal(findBackgroundRemoveJob(s3, 'bg-job-1').status, 'processing');
  assert.equal(findBackgroundRemoveJob(s3, 'bg-job-1').attempts, 1);
  assert.equal(getNextBackgroundRemoveJob(s3).id, 'bg-job-2');
  const s4 = completeBackgroundRemoveJob(s3, 'bg-job-1', { frames: 120 });
  assert.equal(findBackgroundRemoveJob(s4, 'bg-job-1').status, 'done');
  assert.deepEqual(findBackgroundRemoveJob(s4, 'bg-job-1').result, { frames: 120 });
  assert.equal(getNextBackgroundRemoveJob(s4).id, 'bg-job-2');
  assert.throws(() => startBackgroundRemoveJob(s4, 'bg-job-1'), /job-not-queued/);
  assert.throws(() => startBackgroundRemoveJob(s4, 'missing'), /job-not-found/);
  assert.throws(() => completeBackgroundRemoveJob(s4, 'bg-job-2'), /job-not-processing/);
});

test('queue failure and retry: attempts increment, retry requeues, limit blocks', () => {
  const s1 = enqueueBackgroundRemoveJob(baseState(), { maxAttempts: 2 });
  const jobId = 'bg-job-1';
  const s2 = startBackgroundRemoveJob(s1, jobId);
  const s3 = failBackgroundRemoveJob(s2, jobId, { code: 'GPU_OOM', message: 'out of memory' });
  const failed = findBackgroundRemoveJob(s3, jobId);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.attempts, 1);
  assert.equal(failed.error.code, 'GPU_OOM');
  assert.equal(failed.error.message, 'out of memory');
  assert.throws(() => retryBackgroundRemoveJob(s3, 'bg-job-2'), /job-not-found/);

  const s4 = retryBackgroundRemoveJob(s3, jobId);
  const retried = findBackgroundRemoveJob(s4, jobId);
  assert.equal(retried.status, 'queued');
  assert.equal(retried.retries, 1);
  assert.equal(retried.error, null);

  const s5 = startBackgroundRemoveJob(s4, jobId);
  assert.equal(findBackgroundRemoveJob(s5, jobId).attempts, 2);
  const s6 = failBackgroundRemoveJob(s5, jobId, 'second failure');
  assert.equal(findBackgroundRemoveJob(s6, jobId).error.message, 'second failure');
  assert.throws(() => retryBackgroundRemoveJob(s6, jobId), /retry-limit-reached/);
});

test('queue cancellation: queued/processing/failed can cancel, done cannot', () => {
  const s1 = enqueueBackgroundRemoveJob(baseState());
  const jobId = 'bg-job-1';
  const cancelledQueued = cancelBackgroundRemoveJob(s1, jobId);
  assert.equal(findBackgroundRemoveJob(cancelledQueued, jobId).status, 'cancelled');
  assert.equal(cancelBackgroundRemoveJob(cancelledQueued, jobId), cancelledQueued);

  const processing = startBackgroundRemoveJob(s1, jobId);
  const cancelledProcessing = cancelBackgroundRemoveJob(processing, jobId);
  assert.equal(findBackgroundRemoveJob(cancelledProcessing, jobId).status, 'cancelled');

  const done = completeBackgroundRemoveJob(processing, jobId);
  assert.throws(() => cancelBackgroundRemoveJob(done, jobId), /job-not-cancellable/);
  assert.throws(() => cancelBackgroundRemoveJob(done, 'missing'), /job-not-found/);
});

test('applyBackgroundRemove attaches non-destructive effect and preserves original clip fields', () => {
  const s0 = setBackgroundRemoveRange(baseState(), { start: 5, end: 45 });
  const s1 = setBackgroundRemoveParams(s0, { mode: 'person', feather: 0.04 });
  const s2 = setBackgroundRemoveBackground(s1, { type: 'solid', color: '#202020' });
  const applied = applyBackgroundRemove(s2);
  assert.equal(applied.ok, true);
  assert.equal(applied.reason, null);
  const next = applied.state;
  const updated = next.clips.find((c) => c.id === 'c1');
  assert.equal(updated.sourceId, 'asset-a');
  assert.equal(updated.sourceIn, 10);
  assert.equal(updated.sourceOut, 130);
  assert.equal(updated.start, 100);
  assert.equal(updated.duration, 120);
  assert.equal(updated.trackId, 'v1');
  assert.equal(updated.backgroundRemove.kind, BACKGROUND_REMOVE_EFFECT_KIND);
  assert.equal(updated.backgroundRemove.nonDestructive, true);
  assert.deepEqual(updated.backgroundRemove.range, { start: 5, end: 45 });
  assert.equal(updated.backgroundRemove.params.mode, 'person');
  assert.equal(updated.backgroundRemove.background.type, 'solid');
  assert.equal(next.applied.clipId, 'c1');
  assert.equal(next.applied.appliedRevision, s2.revision + 1);
  assert.equal(next.undo.kind, BACKGROUND_REMOVE_UNDO_KIND);
  assert.equal(next.undo.entries.length, 1);
  assert.equal(next.undo.entries[0].clip.backgroundRemove, null);
  assert.equal(s2.clips[0].backgroundRemove, null);
  assert.equal(buildBackgroundRemovePreview(next).dirty, false);
  assert.equal(buildBackgroundRemovePreview(next).status, 'applied');
});

test('undoBackgroundRemove restores exact pre-apply snapshot and supports re-apply', () => {
  const s0 = baseState();
  const first = applyBackgroundRemove(s0);
  const second = applyBackgroundRemove(
    setBackgroundRemoveBackground(first.state, { type: 'blur', blurStrength: 0.8 }),
  );
  assert.equal(second.ok, true);
  assert.equal(second.state.clips[0].backgroundRemove.background.type, 'blur');
  assert.equal(second.state.undo.entries[0].clip.backgroundRemove, null);
  const undone = undoBackgroundRemove(second.state);
  assert.equal(undone.ok, true);
  assert.equal(undone.restored.length, 1);
  assert.equal(undone.state.clips[0].backgroundRemove, null);
  assert.equal(undone.state.clips[0].sourceId, 'asset-a');
  assert.deepEqual(undone.state.clips[0], s0.clips[0]);
  assert.equal(undone.state.applied, null);
  assert.equal(undone.state.undo, null);
  const nothing = undoBackgroundRemove(undone.state);
  assert.equal(nothing.ok, false);
  assert.equal(nothing.reason, 'nothing-to-undo');
  assert.equal(nothing.state, undone.state);
});

test('apply blocks missing target, locks, invalid range, and unfinished jobs', () => {
  const noTarget = applyBackgroundRemove(selectBackgroundRemoveClip(baseState(), null));
  assert.equal(noTarget.ok, false);
  assert.equal(noTarget.reason, 'no-target');
  const missing = applyBackgroundRemove(baseState(), { clipId: 'missing' });
  assert.equal(missing.reason, 'clip-not-found');
  const lockedProject = applyBackgroundRemove(baseState({ project: { locked: true } }));
  assert.equal(lockedProject.reason, 'project-locked');
  const readOnly = applyBackgroundRemove(baseState({ project: { readOnly: true } }));
  assert.equal(readOnly.reason, 'project-read-only');
  const lockedClip = createBackgroundRemoveState({
    clips: [clip({ trackLocked: true })],
    selectedClipId: 'c1',
  });
  assert.equal(applyBackgroundRemove(lockedClip).reason, 'target-locked');
  const badRange = applyBackgroundRemove(baseState(), { range: { start: 0, end: 999 } });
  assert.equal(badRange.reason, 'invalid-range');
  const badParams = applyBackgroundRemove(baseState(), { params: { mode: 'bad' } });
  assert.equal(badParams.reason, 'invalid-params');
  const badBg = applyBackgroundRemove(baseState(), { background: { type: 'image' } });
  assert.equal(badBg.reason, 'invalid-background');

  const { state: queued } = enqueuedState();
  const notDone = applyBackgroundRemove(queued, { jobId: 'bg-job-1' });
  assert.equal(notDone.reason, 'job-not-done');
  const missingJob = applyBackgroundRemove(queued, { jobId: 'missing' });
  assert.equal(missingJob.reason, 'job-not-found');
});

test('apply from completed job uses job snapshot and records jobId', () => {
  const s1 = enqueueBackgroundRemoveJob(baseState(), {
    range: { start: 10, end: 40 },
    params: { mode: 'subject', feather: 0.06 },
    background: { type: 'solid', color: '#334455' },
  });
  const s2 = startBackgroundRemoveJob(s1, 'bg-job-1');
  const s3 = completeBackgroundRemoveJob(s2, 'bg-job-1');
  // 현재 state 파라미터를 바꿔도 완료된 job 스냅샷으로 적용되어야 한다.
  const s4 = setBackgroundRemoveParams(s3, { mode: 'auto', feather: 0.02 });
  const applied = applyBackgroundRemove(s4, { jobId: 'bg-job-1' });
  assert.equal(applied.ok, true);
  const effect = applied.state.clips[0].backgroundRemove;
  assert.equal(effect.params.mode, 'subject');
  assert.equal(effect.params.feather, 0.06);
  assert.deepEqual(effect.range, { start: 10, end: 40 });
  assert.equal(effect.background.color, '#334455');
  assert.equal(applied.state.applied.jobId, 'bg-job-1');
  assert.equal(applied.state.undo.jobId, 'bg-job-1');
});

test('serialization round-trips state with queue, applied effect, and undo snapshot', () => {
  let state = baseState();
  state = setBackgroundRemoveRange(state, { start: 0, end: 60 });
  state = setBackgroundRemoveParams(state, { mode: 'person', feather: 0.03 });
  state = setBackgroundRemoveBackground(state, { type: 'blur', blurStrength: 0.25 });
  state = setBackgroundRemovePreview(state, { mode: 'split', comparePosition: 0.4 });
  state = enqueueBackgroundRemoveJob(state, { maxAttempts: 2 });
  state = startBackgroundRemoveJob(state, 'bg-job-1');
  state = failBackgroundRemoveJob(state, 'bg-job-1', { code: 'E1', message: 'fail' });
  state = retryBackgroundRemoveJob(state, 'bg-job-1');
  state = startBackgroundRemoveJob(state, 'bg-job-1');
  state = completeBackgroundRemoveJob(state, 'bg-job-1', { ok: true });
  state = applyBackgroundRemove(state, { jobId: 'bg-job-1' }).state;

  const json = serializeBackgroundRemoveState(state);
  const restored = deserializeBackgroundRemoveState(json);
  assert.ok(restored);
  assert.equal(restored.revision, state.revision);
  assert.equal(restored.selectedClipId, 'c1');
  assert.deepEqual(restored.selectedRange, { start: 0, end: 60 });
  assert.equal(restored.params.mode, 'person');
  assert.equal(restored.background.type, 'blur');
  assert.equal(restored.preview.mode, 'split');
  assert.equal(restored.queue.length, 1);
  assert.equal(restored.queue[0].status, 'done');
  assert.equal(restored.queue[0].retries, 1);
  assert.equal(restored.applied.clipId, 'c1');
  assert.equal(restored.clips[0].backgroundRemove.params.mode, 'person');
  assert.equal(restored.undo.entries.length, 1);
  assert.equal(serializeBackgroundRemoveState(restored), json);
});

test('deserialization rejects invalid JSON, version, kind, duplicate jobs, and bad undo shape', () => {
  assert.equal(deserializeBackgroundRemoveState('{bad json'), null);
  assert.equal(deserializeBackgroundRemoveState(null), null);
  const state = baseState();
  assert.equal(
    deserializeBackgroundRemoveState({ ...state, version: 99 }),
    null,
  );
  assert.equal(
    deserializeBackgroundRemoveState({ ...state, kind: 'other' }),
    null,
  );
  const job = {
    id: 'dup',
    clipId: 'c1',
    range: { start: 0, end: 10 },
    params: BACKGROUND_REMOVE_DEFAULT_PARAMS,
    background: BACKGROUND_REMOVE_DEFAULT_BACKGROUND,
    status: 'queued',
  };
  assert.equal(
    deserializeBackgroundRemoveState({ ...state, queue: [job, { ...job }] }),
    null,
  );
  assert.equal(
    deserializeBackgroundRemoveState({ ...state, undo: { entries: 'bad' } }),
    null,
  );
  assert.equal(deserializeBackgroundRemoveState(JSON.stringify(state)) !== null, true);
});

test('state normalization restores selectedRange only for existing selected clip', () => {
  const raw = {
    ...baseState(),
    selectedClipId: 'missing',
    selectedRange: { start: 0, end: 10 },
  };
  const normalized = normalizeBackgroundRemoveState(raw);
  assert.equal(normalized.selectedClipId, null);
  assert.equal(normalized.selectedRange, null);
  assert.throws(() => normalizeBackgroundRemoveState(null), /object/);
});

test('command: selection, range, params, background, preview, enqueue, and queue lifecycle', () => {
  let state = baseState();
  let res = executeBackgroundRemoveCommand(state, { type: 'selectClip', clipId: 'c2' });
  assert.equal(res.ok, true);
  assert.equal(res.state.selectedClipId, 'c2');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'selectClip', clipId: 'missing' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'clip-not-found');
  assert.equal(res.state, state);

  res = executeBackgroundRemoveCommand(state, { type: 'setRange', range: { start: 0, end: 20 } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.selectedRange, { start: 0, end: 20 });
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'setRange', range: { start: 0, end: 999 } });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-range');

  res = executeBackgroundRemoveCommand(state, {
    type: 'setParams',
    mode: 'person',
    feather: 0.03,
    shrinkExpand: 0.01,
    spillSuppression: 0.3,
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.params.mode, 'person');
  assert.equal(res.state.params.feather, 0.03);
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'setParams', mode: 'bad' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-params');

  res = executeBackgroundRemoveCommand(state, {
    type: 'setBackground',
    background: { type: 'solid', color: '#abcdef' },
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.background.type, 'solid');
  assert.equal(res.state.background.color, '#ABCDEF');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'setBackground', backgroundType: 'image' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-background');

  res = executeBackgroundRemoveCommand(state, {
    type: 'setPreview',
    mode: 'split',
    comparePosition: 0.25,
    showEdges: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.preview.mode, 'split');
  assert.equal(res.state.preview.comparePosition, 0.25);
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'enqueue' });
  assert.equal(res.ok, true);
  assert.equal(res.result.job.id, 'bg-job-1');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'startJob', jobId: 'bg-job-1' });
  assert.equal(res.ok, true);
  assert.equal(res.result.job.status, 'processing');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, {
    type: 'failJob',
    jobId: 'bg-job-1',
    error: { code: 'X', message: 'boom' },
  });
  assert.equal(res.ok, true);
  assert.equal(res.result.job.status, 'failed');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'retryJob', jobId: 'bg-job-1' });
  assert.equal(res.ok, true);
  assert.equal(res.result.job.status, 'queued');
  assert.equal(res.result.job.retries, 1);
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'startJob', jobId: 'bg-job-1' });
  state = res.state;
  res = executeBackgroundRemoveCommand(state, { type: 'completeJob', jobId: 'bg-job-1' });
  assert.equal(res.ok, true);
  assert.equal(res.result.job.status, 'done');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'apply', jobId: 'bg-job-1' });
  assert.equal(res.ok, true);
  assert.equal(res.state.clips[1].backgroundRemove.background.color, '#ABCDEF');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'preview' });
  assert.equal(res.ok, true);
  assert.equal(res.result.dirty, false);
  assert.equal(res.result.mode, 'split');

  res = executeBackgroundRemoveCommand(state, { type: 'view' });
  assert.equal(res.ok, true);
  assert.equal(res.result.kind, BACKGROUND_REMOVE_VIEW_KIND);

  res = executeBackgroundRemoveCommand(state, { type: 'undo' });
  assert.equal(res.ok, true);
  assert.equal(res.state.clips[1].backgroundRemove, null);
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'undo' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'nothing-to-undo');
});

test('command: cancelJob, clearRange, nextJob, serialize/deserialize, unknown/invalid', () => {
  let state = enqueueBackgroundRemoveJob(baseState());
  let res = executeBackgroundRemoveCommand(state, { type: 'nextJob' });
  assert.equal(res.ok, true);
  assert.equal(res.result.job.id, 'bg-job-1');

  res = executeBackgroundRemoveCommand(state, { type: 'cancelJob', jobId: 'bg-job-1' });
  assert.equal(res.ok, true);
  assert.equal(res.result.job.status, 'cancelled');
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'nextJob' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'job-not-found');

  res = executeBackgroundRemoveCommand(state, { type: 'clearRange' });
  assert.equal(res.ok, true);
  assert.equal(res.state.selectedRange, null);

  res = executeBackgroundRemoveCommand(state, { type: 'serialize' });
  assert.equal(res.ok, true);
  const json = res.result;
  res = executeBackgroundRemoveCommand(state, { type: 'deserialize', json });
  assert.equal(res.ok, true);
  assert.equal(res.state.queue.length, 1);
  state = res.state;

  res = executeBackgroundRemoveCommand(state, { type: 'deserialize', json: 'bad' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-state');

  res = executeBackgroundRemoveCommand(state, { type: 'unknownOp' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'unknown-command');

  res = executeBackgroundRemoveCommand(state, null);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'invalid-command');
});

test('recipe: sequential commands, JSON string, optional skip, and stop on failure', () => {
  const recipe = [
    { type: 'selectClip', clipId: 'c1' },
    { type: 'setRange', range: { start: 0, end: 50 } },
    { type: 'setParams', mode: 'person', feather: 0.04 },
    { type: 'setBackground', background: { type: 'solid', color: '#000000' } },
    { type: 'enqueue' },
    { type: 'startJob', jobId: 'bg-job-1' },
    { type: 'completeJob', jobId: 'bg-job-1' },
    { type: 'apply', jobId: 'bg-job-1' },
  ];
  const run = runBackgroundRemoveRecipe(baseState(), recipe);
  assert.equal(run.ok, true);
  assert.equal(run.results.length, recipe.length);
  assert.equal(run.state.clips[0].backgroundRemove.params.mode, 'person');
  assert.equal(run.state.clips[0].backgroundRemove.range.end, 50);

  const jsonRun = runBackgroundRemoveRecipe(baseState(), JSON.stringify({ steps: recipe.slice(0, 4) }));
  assert.equal(jsonRun.ok, true);
  assert.equal(jsonRun.state.background.type, 'solid');

  const optionalRun = runBackgroundRemoveRecipe(baseState(), {
    steps: [
      { command: { type: 'setRange', range: { start: 0, end: 999 } }, optional: true },
      { command: { type: 'setParams', mode: 'subject' } },
    ],
  });
  assert.equal(optionalRun.ok, true);
  assert.equal(optionalRun.results[0].ok, false);
  assert.equal(optionalRun.state.params.mode, 'subject');

  const failed = runBackgroundRemoveRecipe(baseState(), [
    { type: 'setRange', range: { start: 0, end: 999 } },
    { type: 'setParams', mode: 'person' },
  ]);
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'invalid-range');
  assert.equal(failed.failedStepIndex, 0);
  assert.equal(failed.results.length, 1);
  assert.equal(failed.state.params.mode, 'auto');

  const badRecipe = runBackgroundRemoveRecipe(baseState(), '{bad');
  assert.equal(badRecipe.ok, false);
  assert.equal(badRecipe.reason, 'invalid-recipe');
  const badRecipe2 = runBackgroundRemoveRecipe(baseState(), { nope: true });
  assert.equal(badRecipe2.reason, 'invalid-recipe');
});

test('view: icon-centric tabs, edge controls, background options, preview modes, queue badges, actions', () => {
  let state = baseState();
  state = setBackgroundRemoveParams(state, { mode: 'person', shrinkExpand: -0.02 });
  state = setBackgroundRemoveBackground(state, { type: 'image', imagePath: 'media/bg.png' });
  state = setBackgroundRemovePreview(state, { mode: 'split', showEdges: true });
  state = enqueueBackgroundRemoveJob(state);
  state = startBackgroundRemoveJob(state, 'bg-job-1');
  state = failBackgroundRemoveJob(state, 'bg-job-1', 'oops');
  const view = buildBackgroundRemoveView(state);
  assert.equal(view.kind, BACKGROUND_REMOVE_VIEW_KIND);
  assert.equal(view.clipRows.length, 2);
  assert.equal(view.clipRows[0].selected, true);
  assert.deepEqual(view.modeTabs.map((t) => t.id), ['person', 'subject', 'auto']);
  assert.equal(view.modeTabs.find((t) => t.id === 'person').icon, 'user');
  assert.equal(view.modeTabs.find((t) => t.id === 'subject').icon, 'box');
  assert.equal(view.modeTabs.find((t) => t.id === 'auto').icon, 'sparkles');
  assert.equal(view.edgeControls.find((c) => c.id === 'feather').icon, 'feather');
  assert.equal(view.edgeControls.find((c) => c.id === 'shrinkExpand').icon, 'shrink');
  assert.equal(view.edgeControls.find((c) => c.id === 'spillSuppression').icon, 'droplet');
  assert.equal(view.backgroundOptions.find((b) => b.id === 'image').selected, true);
  assert.equal(view.backgroundOptions.find((b) => b.id === 'solid').icon, 'palette');
  assert.equal(view.backgroundOptions.find((b) => b.id === 'transparent').icon, 'checkerboard');
  assert.equal(view.previewModes.find((m) => m.id === 'split').selected, true);
  assert.equal(view.previewModes.find((m) => m.id === 'split').icon, 'columns');
  assert.equal(view.queueRows.length, 1);
  assert.equal(view.queueRows[0].status, 'failed');
  assert.equal(view.queueRows[0].icon, 'alert');
  assert.equal(view.queueRows[0].canRetry, true);
  assert.equal(view.queueRows[0].canCancel, true);
  assert.equal(view.iconActions.find((a) => a.id === 'enqueue').enabled, true);
  assert.equal(view.iconActions.find((a) => a.id === 'apply').enabled, true);
  assert.equal(view.iconActions.find((a) => a.id === 'undo').enabled, false);
  assert.equal(view.iconActions.find((a) => a.id === 'edgesToggle').active, true);
  assert.equal(view.summary.queueCounts.failed, 1);
  assert.equal(view.summary.canEnqueue, true);
  assert.equal(view.summary.canUndo, false);
});

test('view disables enqueue/apply for locked project or locked clip', () => {
  const lockedProject = buildBackgroundRemoveView(baseState({ project: { readOnly: true } }));
  assert.equal(lockedProject.summary.canEnqueue, false);
  assert.equal(lockedProject.summary.canApply, false);
  const lockedClip = buildBackgroundRemoveView(createBackgroundRemoveState({
    clips: [clip({ locked: true })],
    selectedClipId: 'c1',
  }));
  assert.equal(lockedClip.summary.canEnqueue, false);
  assert.equal(lockedClip.summary.canApply, false);
  assert.equal(lockedClip.clipRows[0].statusIcon, 'lock');
});

test('purity: inputs are not mutated and repeated calls are deterministic', () => {
  const input = {
    clips: [clip()],
    selectedClipId: 'c1',
    selectedRange: { start: 0, end: 30 },
  };
  const snapshot = JSON.stringify(input);
  const s0 = createBackgroundRemoveState(input);
  const s1 = setBackgroundRemoveParams(s0, { mode: 'person', feather: 0.05 });
  const s2 = enqueueBackgroundRemoveJob(s1);
  const s3 = startBackgroundRemoveJob(s2, 'bg-job-1');
  const s4 = completeBackgroundRemoveJob(s3, 'bg-job-1');
  const a = applyBackgroundRemove(s4, { jobId: 'bg-job-1' });
  const b = applyBackgroundRemove(s4, { jobId: 'bg-job-1' });
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(JSON.stringify(a.state), JSON.stringify(b.state));
  assert.equal(JSON.stringify(a.effect), JSON.stringify(b.effect));
  assert.equal(s0.clips[0].backgroundRemove, null);
  assert.equal(s4.clips[0].backgroundRemove, null);
  assert.equal(serializeBackgroundRemoveState(a.state), serializeBackgroundRemoveState(b.state));
  assert.equal(
    JSON.stringify(buildBackgroundRemoveView(a.state)),
    JSON.stringify(buildBackgroundRemoveView(b.state)),
  );
});
