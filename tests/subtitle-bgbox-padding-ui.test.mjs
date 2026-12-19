import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANGES,
  DEFAULT_STATE,
  PRESETS,
  isValidColor,
  validateState,
  normalizeState,
  createState,
  applyPreset,
  paddingToPx,
  estimateTextWidth,
  estimateBox,
  checkOverflow,
  serializeState,
  deserializeState,
} from '../src/modules/subtitle-bgbox-padding-ui.mjs';

test('color validation accepts valid formats and rejects invalid', () => {
  for (const c of ['#000', '#fff8', '#a1b2c3', '#a1b2c3d4', 'rgb(0, 128, 255)', 'rgba(0,0,0,0.5)', 'transparent', ' #ABCDEF ']) {
    assert.equal(isValidColor(c), true, c);
  }
  for (const c of ['', '#12', '#12345', '#zzzzzz', 'rgb(256,0,0)', 'rgba(0,0,0,1.5)', 'rgba(0,0,0,-0.1)', 'red-ish', null, 42]) {
    assert.equal(isValidColor(c), false, String(c));
  }
});

test('default state is valid and complete', () => {
  const res = validateState(DEFAULT_STATE);
  assert.equal(res.valid, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.state, DEFAULT_STATE);
});

test('out-of-range numbers clamp and report errors', () => {
  const res = validateState({ ...DEFAULT_STATE, opacity: 2, cornerRadiusPx: -5, paddingVerticalRatio: 9 });
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 3);
  assert.equal(res.state.opacity, RANGES.opacity.max);
  assert.equal(res.state.cornerRadiusPx, RANGES.cornerRadiusPx.min);
  assert.equal(res.state.paddingVerticalRatio, RANGES.paddingVerticalRatio.max);
});

test('non-numeric values fall back to defaults with errors', () => {
  const res = validateState({ ...DEFAULT_STATE, opacity: '0.5', paddingHorizontalRatio: NaN });
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 2);
  assert.equal(res.state.opacity, DEFAULT_STATE.opacity);
  assert.equal(res.state.paddingHorizontalRatio, DEFAULT_STATE.paddingHorizontalRatio);
});

test('boundary values are accepted exactly', () => {
  const res = validateState({ ...DEFAULT_STATE, opacity: 0, cornerRadiusPx: 0, paddingVerticalRatio: 0, paddingHorizontalRatio: 0 });
  assert.equal(res.valid, true);
  assert.equal(res.state.opacity, 0);
  assert.equal(res.state.paddingVerticalRatio, 0);
  const max = validateState({ ...DEFAULT_STATE, opacity: 1, cornerRadiusPx: 100, paddingVerticalRatio: 2, paddingHorizontalRatio: 2 });
  assert.equal(max.valid, true);
  assert.equal(max.state.opacity, 1);
});

test('invalid color falls back to default and reports error', () => {
  const res = validateState({ ...DEFAULT_STATE, backgroundColor: '#zzzzzz' });
  assert.equal(res.valid, false);
  assert.match(res.errors[0], /backgroundColor/);
  assert.equal(res.state.backgroundColor, DEFAULT_STATE.backgroundColor);
  assert.equal(normalizeState({ backgroundColor: 'nope' }).backgroundColor, '#000000');
});

test('createState merges overrides and ignores null/array input', () => {
  const s = createState({ opacity: 0.2, backgroundColor: '#ffffff' });
  assert.equal(s.opacity, 0.2);
  assert.equal(s.backgroundColor, '#ffffff');
  assert.equal(s.cornerRadiusPx, DEFAULT_STATE.cornerRadiusPx);
  assert.deepEqual(normalizeState(null), DEFAULT_STATE);
  assert.deepEqual(normalizeState([1, 2]), DEFAULT_STATE);
});

test('presets apply expected box styles', () => {
  assert.equal(applyPreset(createState(), 'none').opacity, 0);
  assert.equal(applyPreset(createState(), 'none').paddingVerticalRatio, 0);
  const tb = applyPreset(createState(), 'translucentBlack');
  assert.equal(tb.backgroundColor, '#000000');
  assert.equal(tb.opacity, PRESETS.translucentBlack.opacity);
  const wb = applyPreset(createState(), 'whiteBox');
  assert.equal(wb.backgroundColor, '#ffffff');
  assert.equal(wb.opacity, PRESETS.whiteBox.opacity);
  assert.equal(wb.cornerRadiusPx, PRESETS.whiteBox.cornerRadiusPx);
});

test('preset returns a new state without mutating input', () => {
  const base = createState();
  const next = applyPreset(base, 'whiteBox');
  assert.notEqual(next, base);
  assert.equal(base.backgroundColor, DEFAULT_STATE.backgroundColor);
  assert.throws(() => applyPreset(base, 'missing'), RangeError);
});

test('paddingToPx converts ratios relative to font size', () => {
  const s = createState({ paddingVerticalRatio: 0.25, paddingHorizontalRatio: 0.5 });
  const pad = paddingToPx(s, 40);
  assert.equal(pad.vertical, 10);
  assert.equal(pad.horizontal, 20);
  assert.equal(pad.top, 10);
  assert.equal(pad.bottom, 10);
  assert.equal(pad.left, 20);
  assert.equal(pad.right, 20);
  assert.throws(() => paddingToPx(s, 0), RangeError);
  assert.throws(() => paddingToPx(s, -1), RangeError);
});

test('estimateTextWidth treats CJK as 1em and ASCII as 0.55em', () => {
  assert.equal(estimateTextWidth('abc', 20), 33);
  assert.equal(estimateTextWidth('한글', 20), 40);
  assert.equal(estimateTextWidth('', 20), 0);
  assert.throws(() => estimateTextWidth('a', NaN), RangeError);
});

test('estimateBox accounts for multiple lines and padding', () => {
  const s = createState({ paddingVerticalRatio: 0.2, paddingHorizontalRatio: 0.5 });
  const box = estimateBox(s, { lines: ['hi', 'hello world'], fontSizePx: 20, lineHeightRatio: 1.5 });
  assert.equal(box.padding.vertical, 4);
  assert.equal(box.padding.horizontal, 10);
  assert.equal(box.lines.length, 2);
  assert.equal(box.contentWidth, estimateTextWidth('hello world', 20));
  assert.equal(box.width, box.contentWidth + 20);
  assert.equal(box.height, 2 * 20 * 1.5 + 8);
});

test('estimateBox wraps long lines when maxWidthPx is given', () => {
  const s = createState({ paddingVerticalRatio: 0, paddingHorizontalRatio: 0 });
  const box = estimateBox(s, { lines: ['abcdefghij'], fontSizePx: 20, maxWidthPx: 55 });
  assert.equal(box.lines.length, 2);
  assert.ok(box.width <= 55);
  assert.equal(box.height, 2 * 20 * 1.2);
});

test('estimateBox handles empty input and zero padding', () => {
  const s = applyPreset(createState(), 'none');
  const box = estimateBox(s, { lines: [], fontSizePx: 24 });
  assert.equal(box.lines.length, 1);
  assert.equal(box.width, 0);
  assert.equal(box.height, 24 * 1.2);
  assert.throws(() => estimateBox(s, { lines: ['a'], fontSizePx: 0 }), RangeError);
  assert.throws(() => estimateBox(s, { lines: ['a'], fontSizePx: 20, lineHeightRatio: 0 }), RangeError);
});

test('checkOverflow detects edges and respects margin', () => {
  const vp = { width: 1080, height: 1920 };
  assert.equal(checkOverflow({ x: 100, y: 100, width: 300, height: 100 }, vp, 20).overflow, false);
  const right = checkOverflow({ x: 900, y: 100, width: 300, height: 100 }, vp, 20);
  assert.equal(right.overflow, true);
  assert.deepEqual(right.edges, ['right']);
  assert.equal(right.overflowRight, 140);
  const all = checkOverflow({ x: -10, y: -5, width: 1200, height: 2000 }, vp);
  assert.deepEqual(all.edges, ['left', 'right', 'top', 'bottom']);
  assert.equal(all.overflowLeft, 10);
  assert.equal(all.overflowTop, 5);
  assert.throws(() => checkOverflow({ x: 0, y: 0, width: 'a', height: 1 }, vp), RangeError);
});

test('serialize/deserialize roundtrip preserves state', () => {
  const s = createState({ backgroundColor: 'rgba(10, 20, 30, 0.5)', opacity: 0, cornerRadiusPx: 12, paddingVerticalRatio: 0.3, paddingHorizontalRatio: 0.7 });
  const json = serializeState(s);
  assert.equal(JSON.parse(json).version, 1);
  assert.deepEqual(deserializeState(json), s);
});

test('deserialize tolerates bad JSON, missing fields, and bad values', () => {
  assert.deepEqual(deserializeState('{not json'), DEFAULT_STATE);
  assert.deepEqual(deserializeState('null'), DEFAULT_STATE);
  assert.deepEqual(deserializeState('[]'), DEFAULT_STATE);
  assert.deepEqual(deserializeState(undefined), DEFAULT_STATE);
  assert.deepEqual(deserializeState('{}'), DEFAULT_STATE);
  const recovered = deserializeState(JSON.stringify({ backgroundColor: 'bad', opacity: 5, cornerRadiusPx: 0 }));
  assert.equal(recovered.backgroundColor, DEFAULT_STATE.backgroundColor);
  assert.equal(recovered.opacity, 1);
  assert.equal(recovered.cornerRadiusPx, 0);
  assert.equal(recovered.paddingVerticalRatio, DEFAULT_STATE.paddingVerticalRatio);
});
