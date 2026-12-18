import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECT_PRESETS, EDGES, MIN_CROP_SIZE, SCHEMA_VERSION,
  normalizeCrop, createState, setAspect, setMargins, adjustMargin,
  toPixelRect, serializeState, deserializeState, applyAction, runRecipe,
} from '../src/modules/monta-clip-crop-aspect-lock-ui-prep.mjs';
const SRC = { width: 1920, height: 1080 }, VERT = { width: 1080, height: 1920 };
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~= ${b}`);
const ratioOf = (r) => r.width / r.height;
const centerOf = (c) => ({ x: (c.left + 1 - c.right) / 2, y: (c.top + 1 - c.bottom) / 2 });
test('constants and normalizeCrop', () => {
  assert.equal(ASPECT_PRESETS['16:9'], 16 / 9); assert.equal(ASPECT_PRESETS['9:16'], 9 / 16);
  assert.equal(ASPECT_PRESETS['1:1'], 1); assert.equal(ASPECT_PRESETS['4:5'], 4 / 5);
  assert.equal(ASPECT_PRESETS.free, null); assert.equal(SCHEMA_VERSION, 1); assert.equal(MIN_CROP_SIZE, 0.05);
  assert.deepEqual([...EDGES], ['left', 'top', 'right', 'bottom']);
  assert.deepEqual(normalizeCrop(), { left: 0, top: 0, right: 0, bottom: 0 });
  assert.deepEqual(normalizeCrop({ left: 0.3, right: 0.3, top: 0.1, bottom: 0.2 }), { left: 0.3, top: 0.1, right: 0.3, bottom: 0.2 });
  const c = normalizeCrop({ left: 0.8, right: 0.6, top: 0.9, bottom: 0.9 }, { minSize: 0.2 });
  near(c.left + c.right, 0.8); near(c.top + c.bottom, 0.8); near(c.left / (c.left + c.right), 0.8 / 1.4);
  assert.ok(Object.isFrozen(c));
  assert.throws(() => normalizeCrop(null), TypeError); assert.throws(() => normalizeCrop([]), TypeError);
  assert.throws(() => normalizeCrop({ left: -0.1 }), RangeError); assert.throws(() => normalizeCrop({ top: 1.1 }), RangeError);
  assert.throws(() => normalizeCrop({ right: NaN }), TypeError); assert.throws(() => normalizeCrop({ bottom: '0.2' }), TypeError);
  assert.throws(() => normalizeCrop({}, { minSize: 0 }), RangeError); assert.throws(() => normalizeCrop({}, { minSize: 2 }), RangeError);
});
test('createState: defaults, immutability, validation', () => {
  const s = createState({ source: SRC });
  assert.deepEqual(s.crop, { left: 0, top: 0, right: 0, bottom: 0 }); assert.equal(s.aspect, 'free');
  assert.ok(Object.isFrozen(s) && Object.isFrozen(s.source) && Object.isFrozen(s.crop));
  assert.throws(() => createState(), TypeError);
  assert.throws(() => createState({ source: { width: 0, height: 1080 } }), RangeError);
  assert.throws(() => createState({ source: { width: 1920, height: -1 } }), RangeError);
  assert.throws(() => createState({ source: { width: NaN, height: 1080 } }), RangeError);
  assert.throws(() => createState({ source: SRC, aspect: '3:2' }), RangeError);
  assert.throws(() => createState({ source: SRC, aspect: null }), RangeError);
});
test('presets lock pixel aspect ratio, centered, inside frame', () => {
  for (const [name, ratio] of Object.entries(ASPECT_PRESETS)) {
    if (ratio == null) continue;
    for (const src of [SRC, VERT]) {
      const s = createState({ source: src, aspect: name });
      near(ratioOf(toPixelRect(s, { round: false })), ratio);
      near(centerOf(s.crop).x, 0.5); near(centerOf(s.crop).y, 0.5);
      assert.ok(s.crop.left >= 0 && s.crop.top >= 0 && s.crop.right >= 0 && s.crop.bottom >= 0);
    }
  }
});
test('adjustMargin locked: opposite axis auto-corrects, center preserved', () => {
  let s = createState({ source: SRC, aspect: '16:9' }); // 1920x1080 => normalized k=1
  s = adjustMargin(s, 'left', 0.2);
  near(s.crop.left, 0.2); near(s.crop.right, 0); near(s.crop.top, 0.1); near(s.crop.bottom, 0.1);
  near(centerOf(s.crop).y, 0.5); near(ratioOf(toPixelRect(s, { round: false })), 16 / 9);
  const before = s;
  s = adjustMargin(s, 'top', 0.2);
  near(s.crop.top, 0.3); near(s.crop.bottom, 0.1); near(centerOf(s.crop).x, centerOf(before.crop).x);
  near(ratioOf(toPixelRect(s, { round: false })), 16 / 9); assert.notEqual(s, before);
});
test('adjustMargin free: clamps to min size, rejects bad args', () => {
  let s = createState({ source: SRC });
  s = adjustMargin(s, 'left', -0.5); near(s.crop.left, 0);
  s = adjustMargin(s, 'left', 2); near(1 - s.crop.left - s.crop.right, MIN_CROP_SIZE);
  s = adjustMargin(s, 'right', 0.2); near(1 - s.crop.left - s.crop.right, MIN_CROP_SIZE);
  assert.throws(() => adjustMargin(s, 'center', 0.1), RangeError);
  assert.throws(() => adjustMargin(s, 'left', NaN), TypeError);
  assert.throws(() => adjustMargin(s, 'left', '0.1'), TypeError);
  assert.throws(() => adjustMargin({}, 'left', 0.1), TypeError);
});
test('locked adjustMargin extreme keeps min size and aspect', () => {
  let s = createState({ source: SRC, aspect: '16:9' });
  s = adjustMargin(s, 'left', 5);
  near(1 - s.crop.left - s.crop.right, MIN_CROP_SIZE); near(1 - s.crop.top - s.crop.bottom, MIN_CROP_SIZE);
  near(ratioOf(toPixelRect(s, { round: false })), 16 / 9);
});
test('setAspect keeps center, fits inside crop, free keeps margins', () => {
  const crop = { left: 0.1, right: 0.3, top: 0.1, bottom: 0.1 };
  let s = createState({ source: SRC, crop });
  const before = s.crop;
  s = setAspect(s, '1:1');
  near(centerOf(s.crop).x, centerOf(before).x); near(centerOf(s.crop).y, centerOf(before).y);
  near(ratioOf(toPixelRect(s, { round: false })), 1);
  assert.ok(s.crop.left >= before.left - 1e-9 && s.crop.right >= before.right - 1e-9);
  assert.ok(s.crop.top >= before.top - 1e-9 && s.crop.bottom >= before.bottom - 1e-9);
  const locked = s;
  s = setAspect(s, 'free');
  assert.equal(s.aspect, 'free'); assert.deepEqual(s.crop, locked.crop);
  assert.throws(() => setAspect(s, 'bad'), RangeError);
});
test('setMargins: locked aspect re-fits and preserves center', () => {
  let s = createState({ source: SRC, aspect: '4:5' });
  s = setMargins(s, { left: 0.2, right: 0, top: 0.1, bottom: 0.3 });
  near(centerOf(s.crop).x, 0.6); near(centerOf(s.crop).y, 0.4);
  near(ratioOf(toPixelRect(s, { round: false })), 4 / 5); assert.ok(Object.isFrozen(s.crop));
});
test('toPixelRect: pixel conversion, rounding and bounds', () => {
  const s = createState({ source: SRC, crop: { left: 0.1, right: 0.1, top: 0.1, bottom: 0.1 } });
  assert.deepEqual(toPixelRect(s), { x: 192, y: 108, width: 1536, height: 864 });
  const exact = toPixelRect(s, { round: false });
  near(exact.x, 192); near(exact.width, 1536); near(exact.height, 864);
  const odd = createState({ source: { width: 100, height: 100 }, crop: { left: 0.333, right: 0.333, top: 0.001, bottom: 0.001 } });
  const r = toPixelRect(odd);
  assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= 100 && r.y + r.height <= 100);
  assert.ok(Number.isInteger(r.width) && r.width >= 1);
});
test('serialize/deserialize: roundtrip and invalid rejection', () => {
  const s = createState({ source: VERT, crop: { left: 0.1, right: 0.2, top: 0.05, bottom: 0.15 }, aspect: '9:16' });
  const json = serializeState(s);
  assert.deepEqual(deserializeState(json), s);
  assert.throws(() => deserializeState(123), TypeError); assert.throws(() => deserializeState('{bad'), SyntaxError);
  assert.throws(() => deserializeState('[]'), TypeError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 2, source: SRC, crop: {} })), RangeError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 1, source: SRC })), TypeError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 1, source: SRC, crop: { left: -1 } })), RangeError);
  assert.throws(() => deserializeState(JSON.stringify({ version: 1, source: SRC, crop: {}, aspect: '3:2' })), RangeError);
  assert.throws(() => serializeState({ source: SRC, crop: {}, aspect: 'bad' }), RangeError);
});
test('applyAction/runRecipe: AI recipe drives the same operations', () => {
  const base = createState({ source: SRC });
  const byAction = applyAction(base, { type: 'setAspect', aspect: '9:16' });
  assert.deepEqual(byAction, setAspect(base, '9:16'));
  const moved = applyAction(byAction, { type: 'adjustMargin', edge: 'left', delta: 0.05 });
  assert.deepEqual(moved, adjustMargin(byAction, 'left', 0.05));
  const { state, steps } = runRecipe(base, [
    { type: 'setAspect', aspect: '9:16' },
    { type: 'adjustMargin', edge: 'left', delta: 0.05 },
    { type: 'query', query: 'pixelRect' },
    { type: 'query', query: 'state' },
  ]);
  assert.deepEqual(state, moved); assert.equal(steps.length, 4);
  assert.deepEqual(steps[2].result, toPixelRect(moved)); assert.deepEqual(steps[3].result, moved);
  near(ratioOf(steps[2].result), 9 / 16, 1e-2);
  assert.throws(() => applyAction(base, { type: 'nope' }), RangeError);
  assert.throws(() => applyAction(base, null), TypeError);
  assert.throws(() => runRecipe(base, 'bad'), TypeError);
  assert.throws(() => runRecipe(base, [{ type: 'query', query: 'nope' }]), RangeError);
});
