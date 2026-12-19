import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/modules/lens-correction-ui.mjs';

const approx = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('normalizeSettings: 기본값·범위 클램프·비strict 대체', () => {
  assert.deepEqual(L.normalizeSettings(), L.DEFAULT_SETTINGS);
  const n = L.normalizeSettings({
    k1: 9, k2: -9, vignette: 300, midpoint: -10, roundness: 500,
    centerX: -2, centerY: 2, cropScale: 99, autoCrop: 'yes', profile: 'nope',
  });
  assert.equal(n.k1, 0.5); assert.equal(n.k2, -0.3); assert.equal(n.vignette, 100);
  assert.equal(n.midpoint, 0); assert.equal(n.roundness, 100);
  assert.equal(n.centerX, -0.5); assert.equal(n.centerY, 0.5);
  assert.equal(n.cropScale, 2); assert.equal(n.autoCrop, true); assert.equal(n.profile, 'custom');
  assert.equal(L.normalizeSettings(null).profile, 'custom');
  assert.equal(L.normalizeSettings({ k1: 0.1 }).profile, 'custom');
  assert.equal(L.normalizeSettings({ k1: 0.1, profile: 'telephoto' }).profile, 'telephoto');
});

test('strict 모드: 타입·열거형·미지 필드 거부, 범위는 클램프', () => {
  assert.throws(() => L.normalizeSettings({ k1: '0.1' }, { strict: true }), { code: 'INVALID_NUMBER' });
  assert.throws(() => L.normalizeSettings({ k1: NaN }, { strict: true }), { code: 'INVALID_NUMBER' });
  assert.throws(() => L.normalizeSettings({ autoCrop: 1 }, { strict: true }), { code: 'INVALID_BOOLEAN' });
  assert.throws(() => L.normalizeSettings({ profile: 'fisheye' }, { strict: true }), { code: 'UNKNOWN_PROFILE' });
  assert.throws(() => L.normalizeSettings({ foo: 1 }, { strict: true }), { code: 'UNKNOWN_FIELD' });
  assert.throws(() => L.normalizeSettings([], { strict: true }), { code: 'INVALID_SETTINGS' });
  assert.equal(L.normalizeSettings({ k1: 9 }, { strict: true }).k1, 0.5);
  assert.equal(L.validateSettings({ k1: 1, profile: 'x', extra: 1, autoCrop: 'y' }).length, 4);
  assert.deepEqual(L.validateSettings({ k1: 0.1 }), []);
  assert.deepEqual(L.validateSettings(null), ['settings must be an object']);
});

test('프로파일 적용·수동 조정 시 custom 표시·역연산', () => {
  const a = L.applyProfile(L.DEFAULT_SETTINGS, 'wideActionCam');
  assert.equal(a.settings.profile, 'wideActionCam');
  assert.equal(a.settings.k1, L.PROFILES.wideActionCam.k1);
  assert.equal(a.settings.vignette, L.PROFILES.wideActionCam.vignette);
  assert.equal(a.settings.autoCrop, true); // 클립 고유 설정은 유지

  const b = L.patchSettings(a.settings, { k1: 0.2 });
  assert.equal(b.settings.profile, 'custom');
  assert.equal(b.settings.k2, a.settings.k2);
  assert.deepEqual(L.applyInverse(b.inverse), a.settings);
  assert.equal(L.patchSettings(a.settings, { k1: a.settings.k1 }).settings.profile, 'wideActionCam');
  assert.equal(L.patchSettings(a.settings, { cropScale: 1.5 }).settings.profile, 'wideActionCam');

  const combo = L.patchSettings(L.DEFAULT_SETTINGS, { profile: 'telephoto', k1: 0 });
  assert.equal(combo.settings.profile, 'custom');
  assert.equal(combo.settings.k2, L.PROFILES.telephoto.k2);
  const presetOnly = L.patchSettings(L.DEFAULT_SETTINGS, { profile: 'smartphoneWide' });
  assert.equal(presetOnly.settings.profile, 'smartphoneWide');
  assert.equal(presetOnly.settings.k1, L.PROFILES.smartphoneWide.k1);

  assert.throws(() => L.applyProfile(L.DEFAULT_SETTINGS, 'fisheye'), { code: 'UNKNOWN_PROFILE' });
  assert.throws(() => L.patchSettings(a.settings, { profile: 'fisheye' }), { code: 'UNKNOWN_PROFILE' });
  assert.throws(() => L.patchSettings(a.settings, { bogus: 1 }), { code: 'UNKNOWN_FIELD' });
  assert.throws(() => L.patchSettings(a.settings, null), { code: 'INVALID_PATCH' });
});

test('클립 간 프로파일 복사·초기화·역연산', () => {
  const source = L.patchSettings(L.applyProfile(L.DEFAULT_SETTINGS, 'telephoto').settings, {
    centerX: 0.1, autoCrop: false, cropScale: 1.4,
  }).settings;
  const target = L.applyProfile(L.DEFAULT_SETTINGS, 'standard').settings;
  const copied = L.copyProfile(target, source);
  assert.deepEqual(copied.settings, source);
  assert.deepEqual(L.applyInverse(copied.inverse), target);
  assert.notEqual(copied.settings, source);
  const reset = L.resetSettings(copied.settings);
  assert.deepEqual(reset.settings, L.DEFAULT_SETTINGS);
  assert.deepEqual(L.applyInverse(reset.inverse), copied.settings);
  assert.deepEqual(L.createInitialSettings(), L.DEFAULT_SETTINGS);
  assert.throws(() => L.applyInverse({ type: 'x' }), { code: 'INVALID_INVERSE' });
  assert.throws(() => L.copyProfile(target, { profile: 'nope' }), { code: 'UNKNOWN_PROFILE' });
});

test('직렬화/역직렬화 왕복과 오류', () => {
  const s = L.patchSettings(L.applyProfile(L.DEFAULT_SETTINGS, 'smartphoneWide').settings, {
    centerY: -0.15, vignette: -30, autoCrop: false, cropScale: 1.25,
  }).settings;
  const text = L.serializeSettings(s);
  assert.equal(JSON.parse(text).v, 1);
  assert.deepEqual(L.deserializeSettings(text), s);
  assert.throws(() => L.deserializeSettings('{bad'), { code: 'INVALID_JSON' });
  assert.throws(() => L.deserializeSettings(JSON.stringify({ v: 2 })), { code: 'INVALID_VERSION' });
  assert.throws(() => L.deserializeSettings(JSON.stringify({ v: 1, k1: 'x' }), { strict: true }), { code: 'INVALID_NUMBER' });
});

test('액션 레시피 실행과 역연산 목록', () => {
  const { settings, inverses } = L.runRecipe(L.DEFAULT_SETTINGS, [
    { type: 'profile', name: 'wideActionCam' },
    { type: 'patch', patch: { k2: 0.02, cropScale: 1.3, autoCrop: false } },
    { type: 'copy', from: L.DEFAULT_SETTINGS },
    { type: 'reset' },
  ]);
  assert.equal(inverses.length, 4);
  assert.deepEqual(settings, L.DEFAULT_SETTINGS);
  const mid = L.applyAction(L.DEFAULT_SETTINGS, { type: 'patch', patch: { k1: 0.1 } });
  assert.equal(mid.settings.profile, 'custom');
  assert.throws(() => L.applyAction(L.DEFAULT_SETTINGS, { type: 'zoom' }), { code: 'UNKNOWN_ACTION' });
  assert.throws(() => L.applyAction(L.DEFAULT_SETTINGS, null), { code: 'INVALID_ACTION' });
  assert.throws(() => L.runRecipe(L.DEFAULT_SETTINGS, 'nope'), { code: 'INVALID_ACTION' });
});

test('기하: 왜곡 없음(중심)은 배율 1·유효 영역 100%', () => {
  const g = L.computeGeometry({ k1: 0, k2: 0 });
  assert.equal(g.requiredScale, 1); assert.equal(g.effectiveScale, 1);
  assert.equal(g.effectiveAreaPct, 100); assert.equal(g.monotonic, true);
  assert.deepEqual(g.warnings, []); assert.equal(g.overcorrected, false);
});

test('기하: 배럴 왜곡 필요 배율·자동 크롭·과보정 경고', () => {
  const s = L.applyProfile(L.DEFAULT_SETTINGS, 'wideActionCam').settings;
  const g = L.computeGeometry(s);
  approx(g.requiredScale, 1 + s.k1 + s.k2, 5e-3);
  assert.equal(g.effectiveScale, g.requiredScale);
  assert.equal(g.autoCrop, true);
  approx(g.effectiveAreaPct, 100, 1e-2);
  assert.equal(g.overcorrected, false);
  const strong = L.computeGeometry({ k1: 0.45, k2: 0.2 });
  assert.ok(strong.requiredScale > L.WARN_CROP_SCALE);
  assert.ok(strong.warnings.includes('over-crop'));
  assert.equal(strong.overcorrected, true);
  approx(strong.effectiveScale, strong.requiredScale, 5e-3);
});

test('기하: 자동 크롭 끔·검은 테두리 경고·상한 capped', () => {
  const off = L.computeGeometry({ k1: 0.28, k2: 0.06, autoCrop: false, cropScale: 1 });
  assert.equal(off.effectiveScale, 1);
  assert.ok(off.warnings.includes('black-border'));
  assert.ok(off.effectiveAreaPct <= 100);
  const manual = L.computeGeometry({ k1: 0.28, k2: 0.06, autoCrop: false, cropScale: 1.5 });
  assert.equal(manual.effectiveScale, 1.5);
  assert.ok(!manual.warnings.includes('black-border'));
  const huge = L.computeGeometry({ k1: 0.5, k2: 0.3, centerX: 0.5, centerY: 0.5 });
  assert.ok(huge.requiredScale > L.MAX_CROP_SCALE);
  assert.equal(huge.effectiveScale, L.MAX_CROP_SCALE);
  assert.ok(huge.warnings.includes('capped'));
  assert.ok(huge.warnings.includes('over-crop'));
});

test('기하: 핀쿠션은 배율 1·유효 영역 감소, 중심 오프셋은 배율 증가', () => {
  const pin = L.computeGeometry({ k1: -0.08, k2: 0.01 });
  assert.equal(pin.requiredScale, 1);
  assert.ok(pin.effectiveAreaPct < 100);
  assert.equal(pin.monotonic, true);
  const centered = L.computeGeometry({ k1: 0.1, k2: 0 });
  const shifted = L.computeGeometry({ k1: 0.1, k2: 0, centerX: 0.2, centerY: -0.1 });
  assert.ok(shifted.requiredScale > centered.requiredScale);
  assert.ok(shifted.maxRadius > centered.maxRadius);
});

test('기하: 비단조 왜곡(fold) 감지', () => {
  const g = L.computeGeometry({ k1: -0.5, k2: -0.3, centerX: 0.5, centerY: 0.5, autoCrop: false });
  assert.equal(g.monotonic, false);
  assert.ok(g.warnings.includes('fold'));
  assert.equal(g.overcorrected, true);
});

test('비네팅: 강도 곡선 샘플·중점·둥글기·부호', () => {
  assert.equal(L.vignetteGain(0, { vignette: 50 }), 1);
  assert.equal(L.vignetteGain(1, { vignette: 0 }), 1);
  const strong = L.vignetteGain(1, { vignette: 100, midpoint: 0 });
  const dark = L.vignetteGain(1, { vignette: -100, midpoint: 0 });
  assert.ok(strong > 1 && dark < 1);
  approx(strong - 1, -(dark - 1), 1e-9);
  const early = L.vignetteGain(0.5, { vignette: 100, midpoint: 0 });
  const late = L.vignetteGain(0.5, { vignette: 100, midpoint: 90 });
  assert.ok(early > late);
  const sharp = L.vignetteGain(0.9, { vignette: 100, midpoint: 40, roundness: 100 });
  const soft = L.vignetteGain(0.9, { vignette: 100, midpoint: 40, roundness: -100 });
  assert.ok(sharp < soft);
  const curve = L.sampleVignetteCurve({ vignette: 40, midpoint: 50 }, 5);
  assert.equal(curve.length, 5);
  assert.equal(curve[0].r, 0); assert.equal(curve[4].r, 1); assert.equal(curve[0].gain, 1);
  assert.ok(curve[4].gain > curve[2].gain);
  assert.throws(() => L.sampleVignetteCurve({}, 1), { code: 'INVALID_SAMPLES' });
  assert.throws(() => L.sampleVignetteCurve({}, 100), { code: 'INVALID_SAMPLES' });
});

test('입력 불변성: 모든 연산이 원본 객체를 변경하지 않는다', () => {
  const base = L.createInitialSettings();
  const snapshot = { ...base };
  L.applyProfile(base, 'telephoto');
  L.patchSettings(base, { k1: 0.3, autoCrop: false });
  L.copyProfile(base, { ...base, k1: 0.2 });
  L.resetSettings(base);
  L.computeGeometry(base);
  L.sampleVignetteCurve(base, 3);
  assert.deepEqual(base, snapshot);
  assert.deepEqual(L.DEFAULT_SETTINGS, snapshot);
});
