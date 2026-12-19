import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, LIMITS, PRESETS, SCOPES, MEASURE_STATUS, DEFAULT_PRESET, DEFAULT_SCOPE,
  createState, resetState, applyPreset, setTarget, setScope, computeGain, computeNormalization,
  startMeasurement, advanceMeasurement, completeMeasurement, failMeasurement,
  cancelMeasurement, markRemeasureNeeded, resetMeasurement,
  upsertClip, removeClip, setClipMeasurement, listClipMeasurements,
  serializeState, deserializeState, undo,
} from '../src/modules/loudness-normalize-ui.mjs';

const eq = assert.equal, deq = assert.deepEqual, thr = (fn, E) => assert.throws(fn, E);

test('기본 상태·프리셋·상수', () => {
  const s = createState();
  eq(s.preset, 'youtube');
  deq(s.target, { lufs: -14, truePeakCeiling: -1 });
  eq(s.scope, 'sequence');
  deq(s.measurement, { status: 'idle', progress: 0, error: null, needsRemeasure: false, integratedLufs: null, truePeakDb: null });
  deq(s.clips, []);
  deq(PRESETS.broadcast, { label: '방송', lufs: -23, truePeakCeiling: -1 });
  deq(PRESETS.podcast, { label: '팟캐스트', lufs: -16, truePeakCeiling: -1 });
  deq(SCOPES, ['clip', 'track', 'sequence']);
  deq(MEASURE_STATUS, ['idle', 'measuring', 'done', 'failed']);
  deq(LIMITS.targetLufs, [-30, -8]);
  eq(LIMITS.deviationWarnLufs, 1.5);
  eq(DEFAULT_PRESET, 'youtube'); eq(DEFAULT_SCOPE, 'sequence'); eq(SCHEMA_VERSION, 1);
});

test('프리셋·수동 조정 custom·목표/범위 경계', () => {
  let s = applyPreset(createState(), 'broadcast');
  eq(s.preset, 'broadcast'); eq(s.target.lufs, -23);
  eq(applyPreset(s, 'podcast').target.lufs, -16);
  thr(() => applyPreset(s, 'nope'), RangeError);
  s = applyPreset(s, 'youtube');
  eq(setTarget(s, { lufs: -14 }).preset, 'youtube');
  const custom = setTarget(s, { lufs: -16 });
  eq(custom.preset, 'custom'); eq(custom.target.lufs, -16);
  eq(setTarget(s, { truePeakCeiling: -2 }).preset, 'custom');
  deq(setTarget(createState(), { lufs: -50, truePeakCeiling: 3 }).target, { lufs: -30, truePeakCeiling: 0 });
  deq(setTarget(createState(), { lufs: 5, truePeakCeiling: -99 }).target, { lufs: -8, truePeakCeiling: -6 });
  thr(() => setTarget(s, { lufs: NaN }), TypeError);
  thr(() => setTarget(s, { truePeakCeiling: Infinity }), TypeError);
  thr(() => setTarget(s, { lufs: '-14' }), TypeError);
  thr(() => setTarget(s, { unknown: 1 }), RangeError);
  thr(() => setTarget(s, null), TypeError);
  for (const scope of SCOPES) eq(setScope(s, scope).scope, scope);
  eq(setScope(s, 'sequence'), s);
  thr(() => setScope(s, 'all'), RangeError);
  const m = completeMeasurement(startMeasurement(createState()), { integratedLufs: -20, truePeakDb: -3 });
  const scoped = setScope(m, 'clip');
  eq(scoped.measurement.status, 'idle'); eq(scoped.measurement.needsRemeasure, true); eq(scoped.measurement.integratedLufs, null);
  eq(setScope(createState(), 'track').measurement.needsRemeasure, false);
});

test('게인 산출·피크 제한·리미터 필요·정규화 준비 상태', () => {
  const target = { lufs: -14, truePeakCeiling: -1 };
  const boost = computeGain({ integratedLufs: -20, truePeakDb: -6 }, target);
  eq(boost.desiredGainDb, 6); eq(boost.gainDb, 5); eq(boost.peakHeadroomDb, 5);
  eq(boost.limitedByPeak, true); eq(boost.limiterNeeded, true); eq(boost.shortfallLufs, 1);
  deq(boost.before, { integratedLufs: -20, truePeakDb: -6 });
  deq(boost.after, { integratedLufs: -15, truePeakDb: -1 });
  const normal = computeGain({ integratedLufs: -20, truePeakDb: -12 }, target);
  eq(normal.gainDb, 6); eq(normal.limitedByPeak, false); eq(normal.limiterNeeded, false); eq(normal.shortfallLufs, 0);
  deq(normal.after, { integratedLufs: -14, truePeakDb: -6 });
  const cut = computeGain({ integratedLufs: -9, truePeakDb: -2 }, target);
  eq(cut.desiredGainDb, -5); eq(cut.gainDb, -5); eq(cut.limitedByPeak, false);
  deq(cut.after, { integratedLufs: -14, truePeakDb: -7 });
  const exact = computeGain({ integratedLufs: -20, truePeakDb: -7 }, target);
  eq(exact.gainDb, 6); eq(exact.limitedByPeak, false); eq(exact.shortfallLufs, 0);
  const over = computeGain({ integratedLufs: -14, truePeakDb: 0 }, target);
  eq(over.desiredGainDb, 0); eq(over.gainDb, -1); eq(over.limiterNeeded, true); eq(over.after.truePeakDb, -1);
  thr(() => computeGain({ integratedLufs: NaN, truePeakDb: -3 }, target), TypeError);
  thr(() => computeGain({ integratedLufs: -80, truePeakDb: -3 }, target), RangeError);
  thr(() => computeGain({ integratedLufs: -20, truePeakDb: 7 }, target), RangeError);
  thr(() => computeGain(null, target), TypeError);
  let s = createState();
  deq(computeNormalization(s), { ready: false });
  s = startMeasurement(s);
  eq(computeNormalization(s).ready, false);
  s = completeMeasurement(s, { integratedLufs: -20, truePeakDb: -5 });
  const n = computeNormalization(s);
  eq(n.ready, true); eq(n.gainDb, 4); eq(n.limiterNeeded, true);
  deq(n.after, { integratedLufs: -16, truePeakDb: -1 });
  eq(computeNormalization(applyPreset(s, 'broadcast')).gainDb, -3);
});

test('측정 상태 기계: 진행률·완료·실패·취소·초기화', () => {
  let s = createState();
  thr(() => advanceMeasurement(s, 10), /not running/);
  thr(() => completeMeasurement(s, { integratedLufs: -14, truePeakDb: -1 }), /not running/);
  thr(() => failMeasurement(s), /not running/);
  eq(cancelMeasurement(s), s);
  s = startMeasurement(s);
  eq(s.measurement.status, 'measuring'); eq(s.measurement.progress, 0);
  thr(() => startMeasurement(s), /already running/);
  s = advanceMeasurement(s, 40);
  eq(s.measurement.progress, 40); eq(s.measurement.status, 'measuring');
  s = advanceMeasurement(s, 140);
  eq(s.measurement.progress, 100); eq(s.measurement.status, 'measuring');
  s = completeMeasurement(s, { integratedLufs: -18, truePeakDb: -2 });
  eq(s.measurement.status, 'done'); eq(s.measurement.progress, 100);
  eq(s.measurement.integratedLufs, -18); eq(s.measurement.truePeakDb, -2); eq(s.measurement.needsRemeasure, false);
  thr(() => completeMeasurement(s, { integratedLufs: -18, truePeakDb: -2 }), /not running/);
  thr(() => completeMeasurement(startMeasurement(s), { integratedLufs: 5, truePeakDb: -2 }), RangeError);
  const f = failMeasurement(advanceMeasurement(startMeasurement(createState()), 20), '디코드 오류');
  eq(f.measurement.status, 'failed'); eq(f.measurement.error, '디코드 오류'); eq(f.measurement.progress, 20);
  const c = cancelMeasurement(advanceMeasurement(startMeasurement(createState()), 30));
  eq(c.measurement.status, 'idle'); eq(c.measurement.progress, 0); eq(c.measurement.needsRemeasure, true);
  const marked = markRemeasureNeeded(s);
  eq(marked.measurement.status, 'idle'); eq(marked.measurement.needsRemeasure, true); eq(marked.measurement.integratedLufs, null);
  eq(resetMeasurement(marked).measurement.needsRemeasure, false);
  eq(resetState().measurement.status, 'idle');
});

test('클립 목록 정렬·검증·변경 시 재측정 표시', () => {
  let s = createState();
  s = upsertClip(s, { clipId: 'b', startSec: 10, endSec: 20, volumeDb: 3 });
  s = upsertClip(s, { clipId: 'a', startSec: 0, endSec: 5, volumeDb: -100 });
  s = upsertClip(s, { clipId: 'c', startSec: 10, endSec: 12 });
  deq(s.clips.map((c) => c.clipId), ['a', 'b', 'c']);
  eq(s.clips[0].volumeDb, -24); eq(s.clips[2].volumeDb, 0);
  thr(() => upsertClip(s, { clipId: '', startSec: 0, endSec: 1 }), TypeError);
  thr(() => upsertClip(s, { clipId: 'x', startSec: -1, endSec: 1 }), RangeError);
  thr(() => upsertClip(s, { clipId: 'x', startSec: 5, endSec: 5 }), RangeError);
  thr(() => upsertClip(s, { clipId: 'x', startSec: 0, endSec: 1, volumeDb: NaN }), TypeError);
  s = setClipMeasurement(s, 'b', { integratedLufs: -20, truePeakDb: -4 });
  s = completeMeasurement(startMeasurement(s), { integratedLufs: -19, truePeakDb: -3 });
  const same = upsertClip(s, { clipId: 'b', startSec: 10, endSec: 20, volumeDb: 3 });
  eq(same, s); eq(same.measurement.status, 'done');
  const moved = upsertClip(s, { clipId: 'b', startSec: 11, endSec: 20, volumeDb: 3 });
  eq(moved.clips.find((c) => c.clipId === 'b').integratedLufs, null);
  eq(moved.measurement.status, 'idle'); eq(moved.measurement.needsRemeasure, true);
  const vol = upsertClip(s, { clipId: 'b', startSec: 10, endSec: 20, volumeDb: 2 });
  eq(vol.clips.find((c) => c.clipId === 'b').truePeakDb, null); eq(vol.measurement.needsRemeasure, true);
  const removed = removeClip(s, 'c');
  deq(removed.clips.map((c) => c.clipId), ['a', 'b']); eq(removed.measurement.needsRemeasure, true);
  thr(() => removeClip(s, 'zzz'), RangeError);
  thr(() => setClipMeasurement(s, 'zzz', { integratedLufs: -14, truePeakDb: -1 }), RangeError);
  thr(() => setClipMeasurement(s, 'a', { integratedLufs: -14, truePeakDb: 99 }), RangeError);
});

test('클립별 측정 목록 정렬·목표 이탈 경고 임계', () => {
  let s = createState();
  s = upsertClip(s, { clipId: 'late', startSec: 20, endSec: 30, volumeDb: 0 });
  s = upsertClip(s, { clipId: 'early', startSec: 0, endSec: 10, volumeDb: 0 });
  s = upsertClip(s, { clipId: 'mid', startSec: 10, endSec: 20, volumeDb: 0 });
  s = setClipMeasurement(s, 'late', { integratedLufs: -14, truePeakDb: -2 });
  s = setClipMeasurement(s, 'early', { integratedLufs: -15.5, truePeakDb: -3 });
  s = setClipMeasurement(s, 'mid', { integratedLufs: -11.4, truePeakDb: -1 });
  const rows = listClipMeasurements(s);
  deq(rows.map((r) => r.clipId), ['early', 'mid', 'late']);
  deq(rows.map((r) => r.measured), [true, true, true]);
  eq(rows[0].deviationLufs, -1.5); eq(rows[0].warning, false);
  eq(rows[1].deviationLufs, 2.6); eq(rows[1].warning, true);
  eq(rows[2].warning, false);
  eq(listClipMeasurements(s, { warnLufs: 1 }).find((r) => r.clipId === 'early').warning, true);
  thr(() => listClipMeasurements(s, { warnLufs: -1 }), RangeError);
  thr(() => listClipMeasurements(s, { warnLufs: NaN }), TypeError);
  const row = listClipMeasurements(upsertClip(s, { clipId: 'new', startSec: 30, endSec: 40 })).find((r) => r.clipId === 'new');
  eq(row.measured, false); eq(row.needsRemeasure, true); eq(row.deviationLufs, null); eq(row.warning, false);
});

test('직렬화/역직렬화 왕복과 오류 처리', () => {
  let s = createState();
  s = applyPreset(s, 'broadcast');
  s = setTarget(s, { truePeakCeiling: -2 });
  s = setScope(s, 'track');
  s = upsertClip(s, { clipId: 'b', startSec: 5, endSec: 10, volumeDb: 2 });
  s = upsertClip(s, { clipId: 'a', startSec: 0, endSec: 5, volumeDb: 0 });
  s = setClipMeasurement(s, 'a', { integratedLufs: -25, truePeakDb: -4 });
  s = completeMeasurement(advanceMeasurement(startMeasurement(s), 55), { integratedLufs: -22, truePeakDb: -3 });
  const json = serializeState(s);
  eq(JSON.parse(json).version, SCHEMA_VERSION);
  deq(deserializeState(json), s);
  deq(deserializeState(serializeState(createState())), createState());
  const raw = JSON.parse(json);
  raw.state.target.lufs = -100; raw.state.measurement.progress = 300; raw.state.clips[0].volumeDb = 999;
  const normalized = deserializeState(JSON.stringify(raw));
  eq(normalized.target.lufs, -30); eq(normalized.preset, 'custom');
  eq(normalized.measurement.progress, 100); eq(normalized.clips.find((c) => c.clipId === 'a').volumeDb, 24);
  thr(() => deserializeState('{oops'), SyntaxError);
  thr(() => deserializeState(123), TypeError);
  thr(() => deserializeState(JSON.stringify({ version: 99, state: s })), RangeError);
  thr(() => deserializeState(JSON.stringify({ version: 1, state: { ...s, measurement: { status: 'bad' } } })), RangeError);
  thr(() => deserializeState(JSON.stringify({ version: 1, state: { ...s, scope: 'bad' } })), RangeError);
});

test('되돌리기 스냅샷과 초기화', () => {
  const s0 = createState();
  const s1 = applyPreset(s0, 'podcast');
  const s2 = setTarget(s1, { lufs: -15 });
  const s3 = setScope(s2, 'clip');
  const s4 = upsertClip(s3, { clipId: 'c1', startSec: 0, endSec: 4, volumeDb: 1 });
  eq(s4.preset, 'custom');
  deq(undo(s4), s3); deq(undo(s3), s2); deq(undo(s2), s1); deq(undo(s1), s0); eq(undo(s0), s0);
  deq(undo(deserializeState(serializeState(s4))), s3);
  deq(resetState(), s0); assert.notEqual(resetState(), s0);
  const restored = undo(s4); restored.target.lufs = 0; eq(s4.target.lufs, -15);
});
