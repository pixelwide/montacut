import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/modules/monta-stabilizer-ui-prep.mjs';

const approx = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('normalizeSettings: 범위 클램프와 기본값 대체', () => {
  const n = S.normalizeSettings({
    strength: 150,
    smoothness: -5,
    cropMode: 'bad',
    rollingShutter: 'yes',
    analysisResolution: 'huge',
  });
  assert.equal(n.strength, 100);
  assert.equal(n.smoothness, 0);
  assert.equal(n.cropMode, 'auto');
  assert.equal(n.rollingShutter, false);
  assert.equal(n.analysisResolution, 'half');
  assert.equal(n.preset, 'custom');
  assert.deepEqual(S.normalizeSettings(), S.DEFAULT_SETTINGS);
  assert.equal(S.normalizeSettings({ strength: 12.5 }).strength, 12.5);
});

test('strict 모드: 잘못된 타입·열거형·미지 필드 거부, 범위는 클램프', () => {
  assert.throws(() => S.normalizeSettings({ strength: '50' }, { strict: true }), { code: 'INVALID_NUMBER' });
  assert.throws(() => S.normalizeSettings({ cropMode: 'zoom' }, { strict: true }), { code: 'INVALID_ENUM' });
  assert.throws(() => S.normalizeSettings({ rollingShutter: 1 }, { strict: true }), { code: 'INVALID_BOOLEAN' });
  assert.throws(() => S.normalizeSettings({ foo: 1 }, { strict: true }), { code: 'UNKNOWN_FIELD' });
  assert.throws(() => S.normalizeSettings({ preset: 'ultra' }, { strict: true }), { code: 'UNKNOWN_PRESET' });
  assert.equal(S.normalizeSettings({ strength: 150 }, { strict: true }).strength, 100);
  assert.equal(S.normalizeSettings({ strength: 50 }, { strict: true }).preset, 'custom');
  assert.equal(S.validateSettings({ strength: 101, cropMode: 'x', extra: 1 }).length, 3);
  assert.deepEqual(S.validateSettings({ strength: 50 }), []);
});

test('프리셋 적용·수동 조정 커스텀 표시·역연산', () => {
  const a = S.applyPreset('walking');
  assert.equal(a.settings.preset, 'walking');
  assert.equal(a.settings.cropMode, 'fill');
  assert.equal(a.settings.rollingShutter, true);

  const b = S.patchSettings(a.settings, { strength: 70 });
  assert.equal(b.settings.preset, 'custom');
  assert.equal(b.settings.strength, 70);
  assert.equal(b.settings.smoothness, a.settings.smoothness);
  assert.deepEqual(S.applyInverse(b.inverse), a.settings);

  const same = S.patchSettings(a.settings, { strength: a.settings.strength });
  assert.equal(same.settings.preset, 'walking');

  const combo = S.patchSettings(S.DEFAULT_SETTINGS, { preset: 'strong', strength: 90 });
  assert.equal(combo.settings.preset, 'custom');
  assert.equal(combo.settings.smoothness, S.PRESETS.strong.smoothness);

  const presetOnly = S.patchSettings(S.DEFAULT_SETTINGS, { preset: 'light' });
  assert.deepEqual(presetOnly.settings, { ...S.PRESETS.light, preset: 'light' });
  assert.throws(() => S.applyPreset('ultra'), { code: 'UNKNOWN_PRESET' });
  assert.throws(() => S.patchSettings(a.settings, { unknown: 1 }), { code: 'UNKNOWN_FIELD' });
  assert.throws(() => S.applyInverse({ type: 'x' }), { code: 'INVALID_INVERSE' });
});

test('직렬화/역직렬화 왕복과 오류', () => {
  const s = S.patchSettings(S.applyPreset('strong').settings, { cropMode: 'none', smoothness: 12 }).settings;
  const text = S.serializeSettings(s);
  assert.deepEqual(S.deserializeSettings(text), s);

  assert.throws(() => S.deserializeSettings('{bad'), { code: 'INVALID_JSON' });
  assert.throws(() => S.deserializeSettings(JSON.stringify({ v: 2 })), { code: 'INVALID_VERSION' });

  const extra = JSON.parse(text);
  extra.extra = true;
  assert.throws(() => S.deserializeSettings(JSON.stringify(extra), { strict: true }), { code: 'UNKNOWN_FIELD' });

  const clamped = S.deserializeSettings(JSON.stringify({ v: 1, strength: 999 }));
  assert.equal(clamped.strength, 100);
  assert.equal(clamped.cropMode, 'auto');
});

test('분석 상태 기계: 진행/완료/실패/취소', () => {
  const key = S.makeSourceKey({ start: 0, end: 5, speed: 1 });
  assert.equal(key, '0:5@1');
  let st = S.createAnalysisState();
  assert.equal(st.status, 'idle');
  assert.equal(S.updateAnalysisProgress(st, 0.5).progress, 0);

  st = S.startAnalysis(st, key);
  assert.equal(st.status, 'analyzing');
  assert.equal(S.updateAnalysisProgress(st, 0.4).progress, 0.4);
  assert.equal(S.updateAnalysisProgress(st, 2).progress, 1);
  assert.equal(S.updateAnalysisProgress(st, -1).progress, 0);
  assert.throws(() => S.updateAnalysisProgress(st, NaN), { code: 'INVALID_PROGRESS' });

  const done = S.completeAnalysis(st);
  assert.equal(done.status, 'done');
  assert.equal(done.analyzedKey, key);
  assert.equal(S.startAnalysis(done, key).status, 'analyzing');

  const failed = S.failAnalysis(S.startAnalysis(done, 'new'), 'boom');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'boom');
  assert.equal(S.completeAnalysis(failed), failed);

  const analyzing = S.updateAnalysisProgress(S.startAnalysis(S.createAnalysisState(), key), 0.3);
  const cancelled = S.cancelAnalysis(analyzing);
  assert.equal(cancelled.status, 'idle');
  assert.equal(cancelled.progress, 0);
  assert.equal(S.cancelAnalysis(done), done);

  assert.throws(() => S.makeSourceKey({ start: 5, end: 1 }), { code: 'INVALID_SOURCE' });
  assert.throws(() => S.makeSourceKey({ start: 0, end: 1, speed: 0 }), { code: 'INVALID_SOURCE' });
  assert.throws(() => S.makeSourceKey({ start: 0, end: '1' }), { code: 'INVALID_SOURCE' });
  assert.throws(() => S.startAnalysis(st, ''), { code: 'INVALID_SOURCE' });
});

test('원본 구간·속도 변경 시 재분석 필요(stale)와 취소 복귀', () => {
  const k1 = S.makeSourceKey({ start: 0, end: 5, speed: 1 });
  const k2 = S.makeSourceKey({ start: 0, end: 5, speed: 2 });
  const k3 = S.makeSourceKey({ start: 1, end: 5, speed: 1 });
  const done = S.completeAnalysis(S.startAnalysis(S.createAnalysisState(), k1));

  const stale = S.syncSource(done, k2);
  assert.equal(stale.status, 'stale');
  assert.equal(stale.sourceKey, k2);
  assert.equal(stale.analyzedKey, k1);
  assert.equal(S.syncSource(done, k1).status, 'done');
  assert.equal(S.syncSource(S.createAnalysisState(), k3).status, 'idle');

  const reanalyzing = S.updateAnalysisProgress(S.startAnalysis(stale, k2), 0.5);
  const cancelled = S.cancelAnalysis(reanalyzing);
  assert.equal(cancelled.status, 'stale');
  assert.equal(cancelled.progress, 0);

  const sameKey = S.updateAnalysisProgress(S.startAnalysis(done, k1), 0.5);
  assert.equal(S.cancelAnalysis(sameKey).status, 'done');
});

test('자동 크롭: 정지/이동/회전/모드/경고/상한', () => {
  const still = S.computeAutoCrop([{ tx: 0, ty: 0, rot: 0 }, { tx: 0, ty: 0, rot: 0 }]);
  assert.equal(still.scale, 1);
  assert.equal(still.resolutionLossPct, 0);
  assert.equal(still.warning, false);
  assert.equal(still.capped, false);

  const shift = S.computeAutoCrop([{ tx: 0.1, ty: 0, rot: 0 }]);
  approx(shift.requiredScale, 1.25);
  approx(shift.scale, 1.25);
  assert.equal(shift.warning, true);
  approx(shift.resolutionLossPct, 36, 0.01);

  const rot = S.computeAutoCrop([{ tx: 0, ty: 0, rot: 45 }]);
  approx(rot.requiredScale, Math.SQRT2, 0.001);

  const fill = S.computeAutoCrop([{ tx: 0.1, ty: 0 }], { cropMode: 'fill' });
  assert.equal(fill.scale, 1);
  assert.equal(fill.resolutionLossPct, 0);
  approx(fill.requiredScale, 1.25);
  assert.equal(fill.warning, true);

  const none = S.computeAutoCrop([{ tx: 0.1, ty: 0 }], { cropMode: 'none' });
  assert.equal(none.scale, 1);
  assert.equal(none.cropMode, 'none');

  const extreme = S.computeAutoCrop([{ tx: 0.8, ty: 0 }]);
  assert.equal(extreme.capped, true);
  assert.equal(extreme.requiredScale, S.MAX_CROP_SCALE);
  assert.equal(extreme.warning, true);

  const empty = S.computeAutoCrop([]);
  assert.equal(empty.scale, 1);
  assert.equal(empty.frameCount, 0);
  assert.equal(S.computeAutoCrop([{ tx: 0.1, ty: 0 }], { warnScale: 1.5 }).warning, false);
});

test('크롭 경계: 잘못된 입력 거부와 손실률', () => {
  assert.throws(() => S.computeAutoCrop('nope'), { code: 'INVALID_SAMPLES' });
  assert.throws(() => S.computeAutoCrop([], { cropMode: 'zoom' }), { code: 'INVALID_CROP_MODE' });
  assert.throws(() => S.computeAutoCrop([{ tx: NaN }]), { code: 'INVALID_SAMPLE' });
  assert.throws(() => S.computeAutoCrop([null]), { code: 'INVALID_SAMPLE' });
  assert.throws(() => S.computeAutoCrop([], { warnScale: 0.5 }), { code: 'INVALID_SCALE_LIMIT' });
  assert.equal(S.resolutionLossPct(1), 0);
  approx(S.resolutionLossPct(2), 75);
  assert.equal(S.resolutionLossPct(0.5), 0);
});
