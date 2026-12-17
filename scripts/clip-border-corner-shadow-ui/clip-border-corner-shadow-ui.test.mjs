import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, BORDER_PRESETS, BORDER_PRESET_NAMES, CORNER_KEYS,
  isValidColor, normalizeColor, hexToRgba,
  normalizeBorder, validateBorder, getBorderPreset, applyBorderPreset,
  cornerRadiusLimit, normalizeCornerRadius, validateCornerRadius,
  normalizeShadow, validateShadow, toBoxShadow,
  toCssBorder, toCssBorderRadius, normalizeClipStyle, validateClipStyle,
  toCssClipStyle, serializeClipStyle, deserializeClipStyle,
} from './clip-border-corner-shadow-ui.mjs';

const ZERO_RADIUS = { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 };
test('limits and presets are exposed as frozen metadata', () => {
  assert.deepEqual(LIMITS.borderWidth, [0, 40]);
  assert.deepEqual(LIMITS.cornerRadius, [0, 200]);
  assert.deepEqual(BORDER_PRESET_NAMES, ['none', 'thinWhite', 'thickBlack']);
  assert.equal(Object.isFrozen(BORDER_PRESETS), true);
  assert.equal(BORDER_PRESETS.thinWhite.width, 2);
  assert.equal(BORDER_PRESETS.thickBlack.color, '#000000');
});
test('isValidColor accepts 3/4/6/8 digit hex only', () => {
  for (const ok of ['#fff', '#FFFF', '#a1b2c3', '#A1B2C3D4', ' #abc ']) assert.equal(isValidColor(ok), true, ok);
  for (const bad of ['fff', '#12', '#12345', '#gggggg', '', null, 123, 'red']) assert.equal(isValidColor(bad), false, String(bad));
});
test('normalizeColor expands shorthand and falls back on invalid input', () => {
  assert.equal(normalizeColor('#ABC'), '#aabbcc');
  assert.equal(normalizeColor('#AbCd'), '#aabbccdd');
  assert.equal(normalizeColor('  #FF00AA '), '#ff00aa');
  assert.equal(normalizeColor('#11223344'), '#11223344');
  assert.equal(normalizeColor('nope', '#FFF'), '#ffffff');
  assert.equal(normalizeColor('nope', 'also-bad'), '#000000');
  assert.equal(normalizeColor(undefined), '#000000');
});
test('hexToRgba merges color alpha with shadow opacity', () => {
  assert.equal(hexToRgba('#000000', 0.5), 'rgba(0, 0, 0, 0.5)');
  assert.equal(hexToRgba('#ff8000', 1), 'rgba(255, 128, 0, 1)');
  assert.equal(hexToRgba('#00000080', 1), 'rgba(0, 0, 0, 0.502)');
  assert.equal(hexToRgba('#000000', 5), 'rgba(0, 0, 0, 1)');
});
test('normalizeBorder clamps width and falls back on bad color/position', () => {
  assert.deepEqual(normalizeBorder(), { width: 0, color: '#ffffff', position: 'inside' });
  assert.deepEqual(normalizeBorder({ width: 99, color: '#ABC', position: 'outside' }), { width: 40, color: '#aabbcc', position: 'outside' });
  assert.deepEqual(normalizeBorder({ width: -5, color: 'not-hex', position: 'diagonal' }), { width: 0, color: '#ffffff', position: 'inside' });
  assert.deepEqual(normalizeBorder(null), { width: 0, color: '#ffffff', position: 'inside' });
});
test('validateBorder throws on out-of-range and invalid fields', () => {
  assert.deepEqual(validateBorder({ width: 3, color: '#fff', position: 'center' }), { width: 3, color: '#ffffff', position: 'center' });
  assert.throws(() => validateBorder({ width: 41 }), RangeError);
  assert.throws(() => validateBorder({ width: -1 }), RangeError);
  assert.throws(() => validateBorder({ width: '4' }), TypeError);
  assert.throws(() => validateBorder({ width: 2, color: 'red' }), TypeError);
  assert.throws(() => validateBorder({ width: 2, position: 'inner' }), RangeError);
  assert.throws(() => validateBorder(null), TypeError);
});
test('border presets: none / thinWhite / thickBlack, unknown throws', () => {
  assert.deepEqual(getBorderPreset('none'), { width: 0, color: '#ffffff', position: 'inside' });
  assert.deepEqual(getBorderPreset('thinWhite'), { width: 2, color: '#ffffff', position: 'inside' });
  assert.deepEqual(getBorderPreset('thickBlack'), { width: 8, color: '#000000', position: 'inside' });
  for (const bad of ['neon', '', undefined, 'toString']) assert.throws(() => getBorderPreset(bad), RangeError);
});
test('applyBorderPreset returns a new style without mutating input', () => {
  const base = { border: { width: 1, color: '#123456' }, cornerRadius: 12, shadow: { offsetY: 4, blur: 8 } };
  const next = applyBorderPreset(base, 'thickBlack');
  assert.deepEqual(next.border, { width: 8, color: '#000000', position: 'inside' });
  assert.deepEqual(next.cornerRadius, { topLeft: 12, topRight: 12, bottomRight: 12, bottomLeft: 12 });
  assert.equal(next.shadow.offsetY, 4);
  assert.equal(base.border.width, 1);
  assert.throws(() => applyBorderPreset(base, 'bogus'), RangeError);
});
test('cornerRadiusLimit uses min(short side / 2, 200)', () => {
  assert.equal(cornerRadiusLimit(undefined), 200);
  assert.equal(cornerRadiusLimit(1000), 200);
  assert.equal(cornerRadiusLimit(80), 40);
  assert.equal(cornerRadiusLimit({ width: 300, height: 90 }), 45);
  assert.equal(cornerRadiusLimit({ width: 60, height: 400 }), 30);
  assert.equal(cornerRadiusLimit({ width: 60 }), 30);
  assert.equal(cornerRadiusLimit(0), 0);
});
test('normalizeCornerRadius supports bulk, per-corner, and clamping', () => {
  assert.deepEqual(normalizeCornerRadius(), ZERO_RADIUS);
  assert.deepEqual(normalizeCornerRadius(16), { topLeft: 16, topRight: 16, bottomRight: 16, bottomLeft: 16 });
  assert.deepEqual(normalizeCornerRadius({ all: 10, topLeft: 4 }), { topLeft: 4, topRight: 10, bottomRight: 10, bottomLeft: 10 });
  assert.deepEqual(normalizeCornerRadius({ topLeft: 500, topRight: -8, bottomLeft: 'x' }, { width: 50, height: 100 }), { topLeft: 25, topRight: 0, bottomRight: 0, bottomLeft: 0 });
  assert.deepEqual(normalizeCornerRadius(999).topLeft, 200);
  for (const key of CORNER_KEYS) assert.equal(typeof normalizeCornerRadius(1)[key], 'number');
});
test('validateCornerRadius throws when a corner exceeds the clip limit', () => {
  assert.deepEqual(validateCornerRadius({ all: 10 }, 40), { topLeft: 10, topRight: 10, bottomRight: 10, bottomLeft: 10 });
  assert.throws(() => validateCornerRadius(25, 40), RangeError);
  assert.throws(() => validateCornerRadius({ topLeft: -1 }), RangeError);
  assert.throws(() => validateCornerRadius({ topLeft: '5' }), TypeError);
  assert.throws(() => validateCornerRadius(null), TypeError);
});
test('normalizeShadow clamps offsets, blur, opacity and normalizes color', () => {
  assert.deepEqual(normalizeShadow(), { offsetX: 0, offsetY: 0, blur: 0, opacity: 1, color: '#000000' });
  assert.deepEqual(normalizeShadow({ offsetX: -300, offsetY: 250, blur: 500, opacity: 2, color: '#FFF' }), { offsetX: -100, offsetY: 100, blur: 100, opacity: 1, color: '#ffffff' });
  assert.deepEqual(normalizeShadow({ offsetX: 'x', offsetY: -20, blur: -4, opacity: -0.5, color: 'bad' }), { offsetX: 0, offsetY: -20, blur: 0, opacity: 0, color: '#000000' });
});
test('validateShadow throws on out-of-range and non-numeric values', () => {
  assert.equal(validateShadow({ offsetX: 10, blur: 20, opacity: 0.4 }).blur, 20);
  assert.throws(() => validateShadow({ offsetX: 101 }), RangeError);
  assert.throws(() => validateShadow({ offsetY: -101 }), RangeError);
  assert.throws(() => validateShadow({ blur: 101 }), RangeError);
  assert.throws(() => validateShadow({ opacity: 1.5 }), RangeError);
  assert.throws(() => validateShadow({ opacity: '0.5' }), TypeError);
  assert.throws(() => validateShadow({ color: '#12' }), TypeError);
  assert.throws(() => validateShadow(null), TypeError);
});
test('toBoxShadow generates CSS strings and none for invisible shadows', () => {
  assert.equal(toBoxShadow(), 'none');
  assert.equal(toBoxShadow({ offsetX: 4, offsetY: 4, blur: 8 }), '4px 4px 8px rgba(0, 0, 0, 1)');
  assert.equal(toBoxShadow({ offsetX: 4, offsetY: -6, blur: 12, opacity: 0.25, color: '#000000' }), '4px -6px 12px rgba(0, 0, 0, 0.25)');
  assert.equal(toBoxShadow({ offsetX: 1, offsetY: 2, blur: 3, opacity: 0.5, color: '#ff0000' }), '1px 2px 3px rgba(255, 0, 0, 0.5)');
  assert.equal(toBoxShadow({ offsetX: 50, offsetY: 0, blur: 0, opacity: 0 }), 'none');
});
test('toCssBorder and toCssBorderRadius format CSS values', () => {
  assert.equal(toCssBorder({ width: 0, color: '#000000' }), 'none');
  assert.equal(toCssBorder({ width: 5, color: '#ABC' }), '5px solid #aabbcc');
  assert.equal(toCssBorderRadius(8), '8px');
  assert.equal(toCssBorderRadius({ topLeft: 8, topRight: 4, bottomRight: 8, bottomLeft: 4 }), '8px 4px 8px 4px');
  assert.equal(toCssBorderRadius(100, { width: 40, height: 80 }), '20px');
});
test('normalizeClipStyle and validateClipStyle handle partial and invalid styles', () => {
  assert.deepEqual(normalizeClipStyle(), {
    border: { width: 0, color: '#ffffff', position: 'inside' }, cornerRadius: ZERO_RADIUS,
    shadow: { offsetX: 0, offsetY: 0, blur: 0, opacity: 1, color: '#000000' },
  });
  const ok = validateClipStyle({
    border: { width: 2, color: '#fff', position: 'outside' }, cornerRadius: 20,
    shadow: { offsetX: 2, offsetY: 2, blur: 4, opacity: 0.3 },
  }, 40);
  assert.equal(ok.cornerRadius.bottomLeft, 20);
  assert.equal(ok.border.position, 'outside');
  assert.throws(() => validateClipStyle({ border: { width: 99 } }), RangeError);
  assert.throws(() => validateClipStyle({ cornerRadius: 30 }, 20), RangeError);
  assert.throws(() => validateClipStyle({ shadow: { blur: -1 } }), RangeError);
  assert.throws(() => validateClipStyle('bad'), TypeError);
});
test('toCssClipStyle maps border position to border / inset shadow / outline', () => {
  const inside = toCssClipStyle({
    border: { width: 4, color: '#fff', position: 'inside' }, cornerRadius: 10,
    shadow: { offsetX: 2, offsetY: 3, blur: 6, opacity: 0.5, color: '#000' },
  });
  assert.equal(inside.border, 'none');
  assert.equal(inside.outline, 'none');
  assert.equal(inside.borderRadius, '10px');
  assert.equal(inside.boxShadow, '2px 3px 6px rgba(0, 0, 0, 0.5), inset 0 0 0 4px #ffffff');
  const center = toCssClipStyle({ border: { width: 4, color: '#000', position: 'center' } });
  assert.equal(center.border, '4px solid #000000');
  assert.equal(center.boxShadow, 'none');
  const outside = toCssClipStyle({ border: { width: 6, color: '#f00', position: 'outside' } });
  assert.equal(outside.border, 'none');
  assert.equal(outside.outline, '6px solid #ff0000');
  assert.equal(outside.boxShadow, 'none');
  const bare = toCssClipStyle({ border: { width: 0 }, shadow: { opacity: 0 } });
  assert.equal(bare.boxShadow, 'none');
  assert.equal(bare.border, 'none');
  assert.equal(bare.outline, 'none');
});
test('serializeClipStyle / deserializeClipStyle round-trip canonical styles', () => {
  const input = {
    border: { width: 50, color: '#ABC', position: 'outside' }, cornerRadius: { all: 24, topLeft: 6 },
    shadow: { offsetX: 5, offsetY: -5, blur: 15, opacity: 0.4, color: '#123' },
  };
  const json = serializeClipStyle(input, 60);
  const parsed = deserializeClipStyle(json, 60);
  assert.deepEqual(parsed, normalizeClipStyle(input, 60));
  assert.equal(parsed.border.width, 40);
  assert.equal(parsed.cornerRadius.topLeft, 6);
  assert.equal(parsed.cornerRadius.topRight, 24);
  assert.equal(parsed.shadow.color, '#112233');
  assert.deepEqual(deserializeClipStyle(JSON.parse(json), 60), parsed);
  assert.deepEqual(deserializeClipStyle(json), parsed);
});
test('deserializeClipStyle rejects malformed JSON and non-object payloads', () => {
  assert.throws(() => deserializeClipStyle('{bad json'), SyntaxError);
  assert.throws(() => deserializeClipStyle('null'), TypeError);
  assert.throws(() => deserializeClipStyle('[1,2]'), TypeError);
  assert.throws(() => deserializeClipStyle('42'), TypeError);
  assert.throws(() => deserializeClipStyle(undefined), TypeError);
  assert.deepEqual(deserializeClipStyle('{}'), normalizeClipStyle());
});
test('module stays pure: no DOM globals are referenced', () => {
  assert.equal(typeof globalThis.document, 'undefined');
  assert.equal(typeof globalThis.window, 'undefined');
  const css = toCssClipStyle({ border: { width: 2, color: '#fff' }, cornerRadius: 4 });
  assert.equal(typeof css.boxShadow, 'string');
});
