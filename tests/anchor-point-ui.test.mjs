import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANCHOR_PRESETS, ANCHOR_NAMES, getAnchorPreset, normalizeAnchor, isAnchorInRange,
  normalizeRotation, anchorToPixels, computeAnchorDelta,
  applyAnchorChange, revertAnchorChange, serializeAnchorState, deserializeAnchorState,
} from '../src/modules/anchor-point-ui.mjs';

const close = (actual, expected, eps = 1e-9) => {
  assert.ok(Math.abs(actual - expected) <= eps, `expected ${actual} ≈ ${expected}`);
};
const closePoint = (p, x, y, eps = 1e-9) => {
  close(p.x, x, eps);
  close(p.y, y, eps);
};
// 월드 앵커 위치: position + R(rot)·S(scale)·anchorPx (검증용 독립 계산)
function worldAnchor(clip) {
  const a = normalizeAnchor(clip.anchor);
  const px = anchorToPixels(a, clip.size);
  const s = typeof clip.scale === 'number' || clip.scale == null ? { x: clip.scale ?? 1, y: clip.scale ?? 1 } : clip.scale;
  const rad = (normalizeRotation(clip.rotation ?? 0) * Math.PI) / 180;
  const c = Math.cos(rad), sn = Math.sin(rad);
  const x = px.x * s.x, y = px.y * s.y;
  return {
    x: clip.position.x + c * x - sn * y,
    y: clip.position.y + sn * x + c * y,
  };
}

test('9개 프리셋과 조회/오류', () => {
  assert.equal(ANCHOR_NAMES.length, 9);
  assert.equal(Object.keys(ANCHOR_PRESETS).length, 9);
  closePoint(getAnchorPreset('top-left'), 0, 0);
  closePoint(getAnchorPreset('center'), 0.5, 0.5);
  closePoint(getAnchorPreset('bottom-right'), 1, 1);
  assert.ok(Object.isFrozen(ANCHOR_PRESETS.center));
  assert.throws(() => getAnchorPreset('middle'), TypeError);
  assert.throws(() => getAnchorPreset(null), TypeError);
});

test('정규화 좌표 검증·범위 밖 클램프·strict 모드', () => {
  closePoint(normalizeAnchor({ x: 0.25, y: 0.75 }), 0.25, 0.75);
  closePoint(normalizeAnchor({ preset: 'top-right' }), 1, 0);
  closePoint(normalizeAnchor({ x: -2, y: 3 }), 0, 1);
  assert.throws(() => normalizeAnchor({ x: 1.2, y: 0 }, { clamp: false }), RangeError);
  assert.throws(() => normalizeAnchor({ x: NaN, y: 0 }), TypeError);
  assert.throws(() => normalizeAnchor({ x: '0.5', y: 0 }), TypeError);
  assert.throws(() => normalizeAnchor(42), TypeError);
  assert.equal(isAnchorInRange({ x: 0, y: 1 }), true);
  assert.equal(isAnchorInRange({ x: -0.1, y: 0.5 }), false);
  assert.equal(isAnchorInRange('center'), true);
  assert.equal(isAnchorInRange('nope'), false);
  assert.equal(isAnchorInRange(null), false);
});

test('픽셀 좌표 변환과 크기 0 클립', () => {
  closePoint(anchorToPixels('center', { width: 200, height: 100 }), 0, 0);
  closePoint(anchorToPixels('top-left', { width: 200, height: 100 }), -100, -50);
  closePoint(anchorToPixels('bottom-right', { width: 200, height: 100 }), 100, 50);
  closePoint(anchorToPixels({ x: 0.25, y: 0.5 }, { width: 200, height: 100 }), -50, 0);
  closePoint(anchorToPixels('bottom-right', { width: 0, height: 100 }), 0, 0);
  closePoint(anchorToPixels('bottom-right', { width: 0, height: 0 }), 0, 0);
  assert.throws(() => anchorToPixels('center', null), TypeError);
  assert.throws(() => anchorToPixels('center', { width: NaN, height: 10 }), TypeError);
});

test('보정량: 회전 0·스케일 1, 앵커 화면 위치 유지', () => {
  const size = { width: 200, height: 100 };
  const delta = computeAnchorDelta('center', 'top-left', { size });
  closePoint(delta, 100, 50);
  const clip = { anchor: 'center', position: { x: 400, y: 300 }, size, rotation: 0, scale: 1 };
  const before = worldAnchor(clip);
  const { clip: next } = applyAnchorChange(clip, 'top-left');
  closePoint(next.position, 500, 350);
  closePoint(worldAnchor(next), before.x, before.y);
});

test('보정량: 회전 90도·스케일 반영', () => {
  const size = { width: 200, height: 100 };
  // 로컬 diff (100,50) → R(90) = (-50,100)
  closePoint(computeAnchorDelta('center', 'top-left', { size, rotation: 90 }), -50, 100);
  closePoint(computeAnchorDelta('center', 'top-left', { size, scale: 2 }), 200, 100);
  const clip = { anchor: 'center', position: { x: 100, y: 100 }, size, rotation: 90, scale: 1.5 };
  const before = worldAnchor(clip);
  const { clip: next } = applyAnchorChange(clip, { x: 1, y: 1 });
  closePoint(worldAnchor(next), before.x, before.y);
  // 비균일 스케일
  const clip2 = { anchor: 'top-left', position: { x: 0, y: 0 }, size, rotation: 30, scale: { x: 2, y: 0.5 } };
  const before2 = worldAnchor(clip2);
  const { clip: next2 } = applyAnchorChange(clip2, 'bottom-right');
  closePoint(worldAnchor(next2), before2.x, before2.y);
});

test('회전 360도·음수 각도 정규화', () => {
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(720), 0);
  assert.equal(normalizeRotation(-360), 0);
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(450), 90);
  assert.throws(() => normalizeRotation(Infinity), TypeError);
  const size = { width: 200, height: 100 };
  const d0 = computeAnchorDelta('center', 'bottom-right', { size, rotation: 0 });
  const d360 = computeAnchorDelta('center', 'bottom-right', { size, rotation: 360 });
  const dNeg = computeAnchorDelta('center', 'bottom-right', { size, rotation: -360 });
  assert.deepEqual(d360, d0);
  assert.deepEqual(dNeg, d0);
  closePoint(d0, -100, -50);
});

test('키프레임 정책: shift(기본)와 keep', () => {
  const size = { width: 100, height: 100 };
  const clip = {
    id: 'c1', anchor: 'center', position: { x: 0, y: 0 }, size, rotation: 0, scale: 1,
    keyframes: [
      { time: 0, position: { x: 10, y: 20 } },
      { time: 1, position: { x: 50, y: 60 } },
      { time: 2, opacity: 0.5 },
    ],
  };
  const { clip: shifted, delta, undo } = applyAnchorChange(clip, 'top-left');
  closePoint(delta, 50, 50);
  closePoint(shifted.keyframes[0].position, 60, 70);
  closePoint(shifted.keyframes[1].position, 100, 110);
  assert.deepEqual(shifted.keyframes[2], { time: 2, opacity: 0.5 });
  closePoint(shifted.position, 0, 0);
  assert.equal(shifted.anchor.x, 0);
  // 원본 불변
  closePoint(clip.keyframes[0].position, 10, 20);
  assert.equal(clip.anchor, 'center');

  const { clip: kept } = applyAnchorChange(clip, 'top-left', { keyframePolicy: 'keep' });
  closePoint(kept.position, 50, 50);
  closePoint(kept.keyframes[0].position, 10, 20);
  assert.throws(() => applyAnchorChange(clip, 'center', { keyframePolicy: 'bogus' }), TypeError);

  // 되돌리기
  const reverted = revertAnchorChange(shifted, undo);
  closePoint(reverted.position, 0, 0);
  closePoint(reverted.keyframes[0].position, 10, 20);
  closePoint(reverted.keyframes[1].position, 50, 60);
  assert.equal(reverted.anchor.x, 0.5);
  assert.throws(() => revertAnchorChange({ ...shifted, id: 'other' }, undo), Error);
});

test('키프레임 없는 클립과 keep 되돌리기', () => {
  const clip = { anchor: 'top-left', position: { x: 10, y: 10 }, size: { width: 80, height: 40 }, rotation: 0, scale: 1 };
  const { clip: next, undo } = applyAnchorChange(clip, 'bottom-right');
  closePoint(next.position, -70, -30);
  const back = revertAnchorChange(next, undo);
  closePoint(back.position, 10, 10);
  closePoint(back.anchor, 0, 0);

  const withKf = { ...clip, keyframes: [{ time: 0, position: { x: 5, y: 5 } }] };
  const r = applyAnchorChange(withKf, 'center', { keyframePolicy: 'keep' });
  const backKeep = revertAnchorChange(r.clip, r.undo);
  closePoint(backKeep.position, 10, 10);
  closePoint(backKeep.keyframes[0].position, 5, 5);
});

test('직렬화/역직렬화 왕복과 검증', () => {
  const state = {
    id: 'clip-7',
    anchor: { x: 0.2, y: 0.8 },
    position: { x: 12.5, y: -3 },
    size: { width: 1920, height: 1080 },
    rotation: 360,
    scale: 1.25,
    keyframes: [{ time: 0, position: { x: 1, y: 2 } }, { time: 0.5, position: { x: 3, y: 4 } }],
  };
  const json = serializeAnchorState(state);
  const parsed = deserializeAnchorState(json);
  assert.equal(parsed.id, 'clip-7');
  closePoint(parsed.anchor, 0.2, 0.8);
  assert.equal(parsed.rotation, 0);
  assert.equal(parsed.scale, 1.25);
  assert.deepEqual(deserializeAnchorState(serializeAnchorState(parsed)), parsed);

  const clamped = deserializeAnchorState(JSON.stringify({ ...state, anchor: { x: 5, y: -1 }, scale: { x: 2, y: 2 } }));
  closePoint(clamped.anchor, 1, 0);
  assert.equal(clamped.scale, 2);
  const nonUniform = deserializeAnchorState(JSON.stringify({ ...state, scale: { x: 2, y: 0.5 } }));
  assert.deepEqual(nonUniform.scale, { x: 2, y: 0.5 });

  assert.throws(() => deserializeAnchorState('{bad json'), SyntaxError);
  assert.throws(() => deserializeAnchorState(123), TypeError);
  assert.throws(() => deserializeAnchorState(JSON.stringify({ ...state, size: { width: -1, height: 10 } })), RangeError);
  assert.throws(() => deserializeAnchorState(JSON.stringify({ ...state, keyframes: [{ position: { x: 0, y: 0 } }] })), TypeError);
});
