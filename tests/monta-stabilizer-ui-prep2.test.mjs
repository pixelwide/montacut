import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERSION, METHODS, ANALYSIS_STATUS, normalizeMethod, normalizeIntensity, normalizeSource, clipDuration,
  createStabilizer, setEnabled, setIntensity, setMethod, setEdgeOptions, setRange, setSource, beginAnalysis,
  updateAnalysisProgress, completeAnalysis, failAnalysis, cancelAnalysis, markNeedsReanalysis, computeEdgeHandling,
  computeApplication, applyStabilizerRecipe, serializeStabilizer, deserializeStabilizer, createUndoInfo,
  applyUndo, applyRedo, resetStabilizer,
} from '../src/modules/monta-stabilizer-ui-prep2.mjs';
const base = () => createStabilizer({ source: { duration: 20, in: 2, out: 12, speed: 1 } });
const analyzed = (state = base()) => completeAnalysis(updateAnalysisProgress(beginAnalysis(state), 50));
test('methods, aliases and intensity clamping', () => {
  assert.equal(normalizeMethod('smooth'), 'smooth');
  assert.equal(normalizeMethod('부드럽게'), 'smooth');
  assert.equal(normalizeMethod('locked'), 'locked');
  assert.equal(normalizeMethod('고정 카메라'), 'locked');
  assert.equal(normalizeMethod('perspective'), 'perspective');
  assert.equal(normalizeMethod('원근 보정'), 'perspective');
  assert.throws(() => normalizeMethod('warp'), /unknown stabilizer method/);
  assert.equal(normalizeIntensity(-20), 0);
  assert.equal(normalizeIntensity(250), 100);
  assert.equal(normalizeIntensity(33.3), 33.3);
  assert.throws(() => normalizeIntensity(NaN), /intensity/);
  assert.equal(base().method, 'smooth'); assert.equal(base().intensity, 50);
  assert.equal(createStabilizer({ method: 'locked' }).intensity, METHODS.locked.defaultIntensity);
  assert.equal(setIntensity(base(), 120).intensity, 100);
  assert.equal(setIntensity(base(), -1).intensity, 0);
});
test('method switching resets method-specific zoom cap only', () => {
  const s = setEdgeOptions(setIntensity(setEnabled(base(), true), 80), { allowBlackBorders: true, maxZoom: 1.1 });
  const locked = setMethod(s, 'locked');
  assert.equal(locked.method, 'locked'); assert.equal(locked.intensity, 80);
  assert.equal(locked.enabled, true);
  assert.equal(locked.edge.allowBlackBorders, true);
  assert.equal(locked.edge.maxZoom, METHODS.locked.maxZoom);
  assert.deepEqual(setMethod(locked, 'locked'), locked);
  assert.throws(() => setMethod(s, 'nope'), /unknown/);
});
test('source validation and clip duration', () => {
  assert.equal(clipDuration({ duration: 20, in: 2, out: 12, speed: 1 }), 10);
  assert.equal(clipDuration({ duration: 20, in: 2, out: 12, speed: 2 }), 5);
  assert.deepEqual(normalizeSource({ duration: 5 }), { duration: 5, in: 0, out: 5, speed: 1 });
  assert.throws(() => normalizeSource({ duration: 0 }), /duration/);
  assert.throws(() => normalizeSource({ duration: 10, in: 5, out: 5 }), /in\/out/);
  assert.throws(() => normalizeSource({ duration: 10, out: 11 }), /in\/out/);
  assert.throws(() => normalizeSource({ duration: 10, speed: 0 }), /speed/);
  assert.throws(() => normalizeSource({ duration: 10, in: 0, out: 5, speed: NaN }), /finite/);
});
test('analysis state machine: progress, complete, fail, cancel', () => {
  let s = base();
  assert.equal(s.analysis.status, ANALYSIS_STATUS.IDLE);
  assert.throws(() => updateAnalysisProgress(s, 10), /analyzing/);
  assert.throws(() => completeAnalysis(s), /analyzing/);
  s = beginAnalysis(s);
  assert.equal(s.analysis.status, 'analyzing'); assert.throws(() => beginAnalysis(s), /already in progress/);
  s = updateAnalysisProgress(s, 40);
  assert.equal(s.analysis.progress, 40);
  s = updateAnalysisProgress(s, 20);
  assert.equal(s.analysis.progress, 40, 'progress is monotonic');
  s = updateAnalysisProgress(s, 300);
  assert.equal(s.analysis.progress, 100);
  s = completeAnalysis(s);
  assert.equal(s.analysis.status, 'done'); assert.equal(s.analysis.progress, 100);
  assert.ok(s.analysis.sourceKey.includes('2|12|1|20'));
  const failed = failAnalysis(beginAnalysis(base()), 'no motion data');
  assert.equal(failed.analysis.status, 'failed'); assert.equal(failed.analysis.error, 'no motion data');
  assert.equal(cancelAnalysis(beginAnalysis(base())).analysis.status, 'idle');
  assert.equal(cancelAnalysis(s).analysis.status, 'idle');
  assert.equal(cancelAnalysis(base()).analysis.status, 'idle');
  assert.throws(() => failAnalysis(base()), /analyzing/);
});
test('source range/speed changes flag reanalysis and adapt range', () => {
  const done = analyzed();
  assert.equal(setSource(done, { in: 2, out: 12, speed: 1 }).analysis.status, 'done');
  const faster = setSource(done, { speed: 2 });
  assert.equal(faster.analysis.status, 'needs-reanalysis');
  assert.equal(faster.analysis.reason, 'source-changed');
  assert.equal(faster.analysis.progress, 0);
  assert.equal(clipDuration(faster.source), 5);
  const range = setRange(done, { mode: 'partial', start: 6, end: 9 });
  const shrunk = setSource(range, { speed: 2 });
  assert.equal(shrunk.range.mode, 'full');
  assert.equal(shrunk.range.end, 5);
  assert.equal(setSource(base(), { speed: 2 }).analysis.status, 'idle');
  const marked = markNeedsReanalysis(done, 'manual');
  assert.equal(marked.analysis.status, 'needs-reanalysis');
  assert.equal(marked.analysis.reason, 'manual');
  assert.equal(markNeedsReanalysis(base()).analysis.status, 'idle');
  assert.equal(setSource(beginAnalysis(base()), { out: 10 }).analysis.status, 'needs-reanalysis');
});
test('edge handling: auto zoom, cap warning, black borders', () => {
  const s = setIntensity(base(), 100);
  const auto = computeEdgeHandling(s);
  assert.equal(auto.requiredZoom, 1.12); assert.equal(auto.zoom, 1.12);
  assert.equal(auto.capped, false);
  assert.equal(auto.warning, null);
  assert.equal(auto.blackBorders, false);
  const capped = computeEdgeHandling(setEdgeOptions(s, { maxZoom: 1.05 }));
  assert.equal(capped.requiredZoom, 1.12);
  assert.equal(capped.zoom, 1.05);
  assert.equal(capped.capped, true);
  assert.equal(capped.status, 'warning');
  assert.equal(capped.warning, 'zoom-cap-exceeded');
  assert.equal(capped.blackBorders, false);
  const allowed = computeEdgeHandling(setEdgeOptions(s, { maxZoom: 1.05, allowBlackBorders: true }));
  assert.equal(allowed.blackBorders, true);
  assert.equal(allowed.warning, 'zoom-cap-exceeded');
  const manual = computeEdgeHandling(setEdgeOptions(s, { autoZoom: false }));
  assert.equal(manual.zoom, 1);
  assert.equal(manual.blackBorders, true);
  assert.throws(() => setEdgeOptions(s, { maxZoom: 0.5 }), /maxZoom/);
});
test('range: full vs partial, boundary handling', () => {
  const full = base();
  assert.equal(full.range.mode, 'full');
  assert.equal(full.range.end, 10);
  const ease = setRange(full, { mode: 'partial', start: 2, end: 6, feather: 1 });
  const app = computeApplication(setEnabled(analyzed(ease), true));
  assert.deepEqual(app.fadeIn, { start: 2, end: 3 });
  assert.deepEqual(app.fadeOut, { start: 5, end: 6 });
  assert.equal(app.range.start, 2);
  assert.equal(app.range.end, 6);
  const hard = computeApplication(setEnabled(analyzed(setRange(full, { mode: 'partial', start: 2, end: 6, boundary: 'hard' })), true));
  assert.equal(hard.fadeIn, null);
  assert.equal(hard.fadeOut, null);
  const tiny = computeApplication(setEnabled(analyzed(setRange(full, { mode: 'partial', start: 2, end: 2.4, feather: 1 })), true));
  assert.deepEqual(tiny.fadeIn, { start: 2, end: 2.2 });
  assert.deepEqual(tiny.fadeOut, { start: 2.2, end: 2.4 });
  assert.throws(() => setRange(full, { mode: 'partial', start: 4, end: 2 }), /partial range/);
  assert.throws(() => setRange(full, { mode: 'partial', start: 0, end: 11 }), /partial range/);
  assert.throws(() => setRange(full, { mode: 'bogus' }), /mode/);
  assert.throws(() => setRange(full, { boundary: 'soft' }), /boundary/);
});
test('application status: disabled, not-ready, needs-reanalysis, warning, ready', () => {
  const off = computeApplication(analyzed());
  assert.equal(off.status, 'disabled'); assert.equal(off.active, false);
  const noAnalysis = computeApplication(setEnabled(base(), true));
  assert.equal(noAnalysis.status, 'not-ready');
  assert.equal(noAnalysis.active, false);
  const needs = computeApplication(setEnabled(setSource(analyzed(), { speed: 2 }), true));
  assert.equal(needs.status, 'needs-reanalysis');
  assert.equal(needs.needsReanalysis, true);
  const warn = computeApplication(setEnabled(setEdgeOptions(setIntensity(analyzed(), 100), { maxZoom: 1.05 }), true));
  assert.equal(warn.status, 'warning');
  assert.equal(warn.edge.warning, 'zoom-cap-exceeded');
  const ready = computeApplication(setEnabled(analyzed(), true));
  assert.equal(ready.status, 'ready');
  assert.equal(ready.active, true);
  assert.equal(ready.edge.zoom, 1.07);
  assert.equal(computeApplication(setEnabled(analyzed(setIntensity(base(), 0)), true)).active, false);
});
test('recipe application for AI/API commands', () => {
  const recipe = { enabled: true, method: '고정 카메라', intensity: 90, edge: { allowBlackBorders: true, maxZoom: 1.2 },
    range: { mode: 'partial', start: 1, end: 4, boundary: 'hard' } };
  const s = applyStabilizerRecipe(base(), recipe);
  assert.equal(s.enabled, true);
  assert.equal(s.method, 'locked');
  assert.equal(s.intensity, 90);
  assert.equal(s.edge.allowBlackBorders, true);
  assert.equal(s.edge.maxZoom, 1.2);
  assert.equal(s.range.mode, 'partial');
  assert.equal(s.range.end, 4);
  assert.equal(applyStabilizerRecipe(analyzed(), { intensity: 70 }).analysis.status, 'done');
  assert.equal(applyStabilizerRecipe(analyzed(), { source: { speed: 2 } }).analysis.status, 'needs-reanalysis');
  assert.throws(() => applyStabilizerRecipe(base(), null), /recipe/);
});
test('serialize/deserialize roundtrip and version guard', () => {
  const s = setEnabled(analyzed(setRange(setEdgeOptions(base(), { maxZoom: 1.3, allowBlackBorders: true }),
    { mode: 'partial', start: 1, end: 5, boundary: 'ease', feather: 0.5 })), true);
  const back = deserializeStabilizer(serializeStabilizer(s));
  assert.deepEqual(back, s);
  assert.equal(back.version, VERSION);
  assert.throws(() => deserializeStabilizer(JSON.stringify({ ...s, version: 2 })), /version/);
  assert.throws(() => deserializeStabilizer('null'), /version/);
});
test('undo info restores before and redo restores after', () => {
  const before = analyzed(setEnabled(base(), true));
  const after = setRange(setMethod(setIntensity(before, 85), 'perspective'), { mode: 'partial', start: 1, end: 3 });
  const info = createUndoInfo(before, after);
  assert.equal(info.type, 'stabilizer-undo');
  assert.deepEqual(applyUndo(after, info), before);
  assert.deepEqual(applyRedo(before, info), after);
  assert.throws(() => applyUndo(after, { version: 1, type: 'other' }), /undo info/);
  assert.throws(() => applyRedo(after, null), /undo info/);
});
test('reset clears settings and analysis but keeps source', () => {
  const s = setEnabled(analyzed(setRange(setEdgeOptions(setIntensity(setMethod(base(), 'perspective'), 90),
    { maxZoom: 1.6 }), { mode: 'partial', start: 1, end: 4 })), true);
  const reset = resetStabilizer(s);
  assert.equal(reset.enabled, false);
  assert.equal(reset.method, 'smooth');
  assert.equal(reset.intensity, METHODS.smooth.defaultIntensity);
  assert.equal(reset.edge.maxZoom, METHODS.smooth.maxZoom);
  assert.equal(reset.edge.allowBlackBorders, false);
  assert.equal(reset.range.mode, 'full');
  assert.equal(reset.range.end, 10);
  assert.equal(reset.analysis.status, 'idle');
  assert.deepEqual(reset.source, s.source);
  assert.equal(resetStabilizer({ duration: 30 }).source.duration, 30);
});
