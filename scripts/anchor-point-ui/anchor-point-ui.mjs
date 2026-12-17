// anchor-point-ui.mjs — 클립 앵커 포인트(회전·확대 중심) 순수 연산 모듈
// 좌표 규약: 정규화 앵커 {x,y} ∈ [0,1] (0,0)=좌상단, (1,1)=우하단.
// 클립 로컬 픽셀 좌표는 클립 중심 기준이며, 월드 앵커 = position + R(rotation)·S(scale)·anchorPx.

const PRESET_TABLE = {
  'top-left': [0, 0], 'top-center': [0.5, 0], 'top-right': [1, 0],
  'center-left': [0, 0.5], center: [0.5, 0.5], 'center-right': [1, 0.5],
  'bottom-left': [0, 1], 'bottom-center': [0.5, 1], 'bottom-right': [1, 1],
};

export const ANCHOR_PRESETS = Object.freeze(
  Object.fromEntries(Object.entries(PRESET_TABLE).map(([k, [x, y]]) => [k, Object.freeze({ x, y })])),
);
export const ANCHOR_NAMES = Object.freeze(Object.keys(PRESET_TABLE));
export const KEYFRAME_POLICIES = Object.freeze(['shift', 'keep']);

const EPS = 1e-12;
const clean = (n) => (Math.abs(n) < EPS ? 0 : n);
const isFiniteNum = (n) => typeof n === 'number' && Number.isFinite(n);

function cleanPoint(p) {
  return { x: clean(p.x), y: clean(p.y) };
}

export function getAnchorPreset(name) {
  if (typeof name !== 'string' || !Object.hasOwn(PRESET_TABLE, name)) {
    throw new TypeError(`Unknown anchor preset: ${String(name)}`);
  }
  const [x, y] = PRESET_TABLE[name];
  return { x, y };
}

function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}

/** 프리셋 문자열 / {x,y} / {preset} 입력을 정규화 좌표로 변환. 기본은 [0,1] 클램프. */
export function normalizeAnchor(input, { clamp = true } = {}) {
  let raw;
  if (typeof input === 'string') raw = getAnchorPreset(input);
  else if (input && typeof input === 'object' && typeof input.preset === 'string') raw = getAnchorPreset(input.preset);
  else if (input && typeof input === 'object') raw = input;
  else throw new TypeError('Anchor must be a preset name or {x,y}');
  if (!isFiniteNum(raw.x) || !isFiniteNum(raw.y)) {
    throw new TypeError('Anchor x and y must be finite numbers');
  }
  if (!clamp && (raw.x < 0 || raw.x > 1 || raw.y < 0 || raw.y > 1)) {
    throw new RangeError(`Anchor out of range: (${raw.x}, ${raw.y})`);
  }
  return cleanPoint({ x: clamp01(raw.x), y: clamp01(raw.y) });
}

export function isAnchorInRange(input) {
  try {
    const raw = typeof input === 'string' ? getAnchorPreset(input)
      : input && typeof input === 'object' && typeof input.preset === 'string' ? getAnchorPreset(input.preset) : input;
    return !!raw && isFiniteNum(raw.x) && isFiniteNum(raw.y)
      && raw.x >= 0 && raw.x <= 1 && raw.y >= 0 && raw.y <= 1;
  } catch {
    return false;
  }
}

export function normalizeRotation(deg = 0) {
  if (!isFiniteNum(deg)) throw new TypeError('Rotation must be a finite number');
  const r = ((deg % 360) + 360) % 360;
  return clean(r === 360 ? 0 : r);
}

function cosSin(deg) {
  const r = normalizeRotation(deg);
  const q = r % 90;
  if (q === 0) {
    const idx = Math.round(r / 90) % 4;
    return [[1, 0], [0, 1], [-1, 0], [0, -1]][idx];
  }
  const rad = (r * Math.PI) / 180;
  return [clean(Math.cos(rad)), clean(Math.sin(rad))];
}

function resolveScale(scale) {
  if (scale === undefined || scale === null) return { x: 1, y: 1 };
  if (isFiniteNum(scale)) return { x: scale, y: scale };
  if (scale && typeof scale === 'object' && isFiniteNum(scale.x) && isFiniteNum(scale.y)) {
    return { x: scale.x, y: scale.y };
  }
  throw new TypeError('Scale must be a finite number or {x,y}');
}

function resolveSize(size) {
  if (!size || typeof size !== 'object') throw new TypeError('Clip size {width,height} is required');
  const { width, height } = size;
  if (!isFiniteNum(width) || !isFiniteNum(height)) {
    throw new TypeError('Clip size width/height must be finite numbers');
  }
  return { width, height };
}

/** 정규화 앵커를 클립 중심 기준 로컬 픽셀 좌표로 변환. 크기 0 이하이면 {0,0}. */
export function anchorToPixels(anchor, size) {
  const a = normalizeAnchor(anchor);
  const { width, height } = resolveSize(size);
  if (width <= 0 || height <= 0) return { x: 0, y: 0 };
  return cleanPoint({ x: (a.x - 0.5) * width, y: (a.y - 0.5) * height });
}

/** 앵커 old→new 변경 시 화면 앵커를 고정하기 위해 position에 더할 보정량. */
export function computeAnchorDelta(fromAnchor, toAnchor, { size, rotation = 0, scale = 1 } = {}) {
  const from = normalizeAnchor(fromAnchor);
  const to = normalizeAnchor(toAnchor);
  const fromPx = anchorToPixels(from, size);
  const toPx = anchorToPixels(to, size);
  const diffX = fromPx.x - toPx.x;
  const diffY = fromPx.y - toPx.y;
  const s = resolveScale(scale);
  const sx = diffX * s.x;
  const sy = diffY * s.y;
  const [c, sn] = cosSin(rotation);
  return cleanPoint({ x: c * sx - sn * sy, y: sn * sx + c * sy });
}

const addPoint = (p, d) => cleanPoint({ x: (p?.x ?? 0) + d.x, y: (p?.y ?? 0) + d.y });
const negPoint = (p) => cleanPoint({ x: -p.x, y: -p.y });

function cloneKeyframes(keyframes) {
  if (keyframes === undefined) return undefined;
  if (!Array.isArray(keyframes)) throw new TypeError('keyframes must be an array');
  return keyframes.map((kf) => {
    if (!kf || typeof kf !== 'object') throw new TypeError('Each keyframe must be an object');
    const copy = { ...kf };
    if (kf.position !== undefined) {
      if (!kf.position || !isFiniteNum(kf.position.x) || !isFiniteNum(kf.position.y)) {
        throw new TypeError('Keyframe position must be {x,y} finite numbers');
      }
      copy.position = { x: kf.position.x, y: kf.position.y };
    }
    return copy;
  });
}

function shiftPositions(clip, delta, policy) {
  const hasPositionKey = Array.isArray(clip.keyframes) && clip.keyframes.some((k) => k && k.position);
  if (policy === 'shift' && hasPositionKey) {
    clip.keyframes = clip.keyframes.map((k) => (k.position ? { ...k, position: addPoint(k.position, delta) } : { ...k }));
  } else {
    const base = clip.position ?? { x: 0, y: 0 };
    clip.position = addPoint(base, delta);
  }
  return clip;
}

/**
 * 앵커를 nextAnchor로 변경하고 위치를 보정한 새 클립과 되돌리기 정보를 반환.
 * 키프레임 정책: 'shift'(기본) = 위치 키프레임 전부를 delta만큼 이동, 없으면 position 이동.
 * 'keep' = 키프레임 유지, position만 이동.
 */
export function applyAnchorChange(clip, nextAnchor, { keyframePolicy = 'shift' } = {}) {
  if (!clip || typeof clip !== 'object') throw new TypeError('clip object is required');
  if (!KEYFRAME_POLICIES.includes(keyframePolicy)) {
    throw new TypeError(`Unknown keyframePolicy: ${String(keyframePolicy)}`);
  }
  const prevAnchor = normalizeAnchor(clip.anchor ?? 'center');
  const anchor = normalizeAnchor(nextAnchor);
  const delta = computeAnchorDelta(prevAnchor, anchor, {
    size: clip.size, rotation: clip.rotation ?? 0, scale: clip.scale ?? 1,
  });
  const updated = { ...clip, anchor, keyframes: cloneKeyframes(clip.keyframes) };
  if (clip.position !== undefined) updated.position = { ...clip.position };
  shiftPositions(updated, delta, keyframePolicy);
  const undo = {
    clipId: clip.id ?? null,
    anchor: prevAnchor,
    delta: negPoint(delta),
    keyframePolicy,
  };
  return { clip: updated, delta, undo };
}

/** applyAnchorChange가 돌려준 undo 정보로 원래 앵커·위치를 복원한 새 클립을 반환. */
export function revertAnchorChange(clip, undo) {
  if (!clip || typeof clip !== 'object') throw new TypeError('clip object is required');
  if (!undo || typeof undo !== 'object' || !undo.anchor || !undo.delta) {
    throw new TypeError('undo info {anchor, delta} is required');
  }
  if (!isFiniteNum(undo.delta.x) || !isFiniteNum(undo.delta.y)) {
    throw new TypeError('undo delta must be {x,y} finite numbers');
  }
  if (undo.clipId != null && clip.id != null && undo.clipId !== clip.id) {
    throw new Error(`Undo clipId mismatch: expected ${undo.clipId}, got ${clip.id}`);
  }
  const policy = undo.keyframePolicy ?? 'shift';
  if (!KEYFRAME_POLICIES.includes(policy)) throw new TypeError(`Unknown keyframePolicy: ${policy}`);
  const restored = {
    ...clip,
    anchor: normalizeAnchor(undo.anchor),
    keyframes: cloneKeyframes(clip.keyframes),
  };
  if (clip.position !== undefined) restored.position = { ...clip.position };
  shiftPositions(restored, cleanPoint(undo.delta), policy);
  return restored;
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object') throw new TypeError('Anchor state object is required');
  const size = resolveSize(raw.size);
  if (size.width < 0 || size.height < 0) throw new RangeError('Clip size cannot be negative');
  const position = raw.position ?? { x: 0, y: 0 };
  if (!isFiniteNum(position.x) || !isFiniteNum(position.y)) {
    throw new TypeError('position must be {x,y} finite numbers');
  }
  const scale = resolveScale(raw.scale);
  const keyframes = raw.keyframes === undefined ? [] : cloneKeyframes(raw.keyframes);
  for (const kf of keyframes) {
    if (!isFiniteNum(kf.time)) throw new TypeError('Keyframe time must be a finite number');
  }
  return {
    id: raw.id ?? null,
    anchor: normalizeAnchor(raw.anchor ?? 'center'),
    position: cleanPoint(position),
    size: { width: clean(size.width), height: clean(size.height) },
    rotation: normalizeRotation(raw.rotation ?? 0),
    scale: scale.x === scale.y ? clean(scale.x) : { x: clean(scale.x), y: clean(scale.y) },
    keyframes,
  };
}

/** 앵커 관련 클립 상태를 정규화해 JSON 문자열로 직렬화. */
export function serializeAnchorState(clip) {
  return JSON.stringify(normalizeState(clip));
}

/** serializeAnchorState 결과를 검증·정규화해 역직렬화. */
export function deserializeAnchorState(json) {
  if (typeof json !== 'string') throw new TypeError('Serialized state must be a JSON string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new SyntaxError(`Invalid anchor state JSON: ${err.message}`);
  }
  return normalizeState(parsed);
}
