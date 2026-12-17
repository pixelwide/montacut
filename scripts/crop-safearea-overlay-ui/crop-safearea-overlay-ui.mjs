// Pure, DOM-free module for clip crop rects, platform safe areas, and overlay state.
// All rects are normalized to a 0..1 frame: { x, y, w, h } with x/y top-left.

export const MIN_CROP_SIZE = 0.05;
export const OVERLAY_STATE_VERSION = 1;
export const DEFAULT_SAFE_AREA = 'youtube-shorts';

// aspect values are pixel ratios (width / height).
export const ASPECT_PRESETS = Object.freeze({
  free: null,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
});

export const SAFE_AREA_PRESETS = Object.freeze({
  'youtube-shorts': Object.freeze({
    id: 'youtube-shorts',
    platform: 'YouTube Shorts',
    aspect: '9:16',
    occluded: Object.freeze([
      { id: 'top', x: 0, y: 0, w: 1, h: 0.08 },
      { id: 'bottom', x: 0, y: 0.82, w: 1, h: 0.18 },
      { id: 'right-actions', x: 0.82, y: 0.55, w: 0.18, h: 0.28 },
    ]),
  }),
  'instagram-reels': Object.freeze({
    id: 'instagram-reels',
    platform: 'Instagram Reels',
    aspect: '9:16',
    occluded: Object.freeze([
      { id: 'top', x: 0, y: 0, w: 1, h: 0.09 },
      { id: 'bottom', x: 0, y: 0.78, w: 1, h: 0.22 },
      { id: 'right-actions', x: 0.84, y: 0.42, w: 0.16, h: 0.4 },
    ]),
  }),
  tiktok: Object.freeze({
    id: 'tiktok',
    platform: 'TikTok',
    aspect: '9:16',
    occluded: Object.freeze([
      { id: 'top', x: 0, y: 0, w: 1, h: 0.07 },
      { id: 'bottom', x: 0, y: 0.8, w: 1, h: 0.2 },
      { id: 'right-actions', x: 0.82, y: 0.45, w: 0.18, h: 0.42 },
      { id: 'left-caption', x: 0, y: 0.72, w: 0.55, h: 0.1 },
    ]),
  }),
});

const SAFE_AREA_ALIASES = Object.freeze({
  'youtube-shorts': 'youtube-shorts', youtube: 'youtube-shorts', shorts: 'youtube-shorts',
  'instagram-reels': 'instagram-reels', instagram: 'instagram-reels', reels: 'instagram-reels',
  tiktok: 'tiktok',
});
const ANCHORS = Object.freeze({
  nw: [0, 0], n: [0.5, 0], ne: [1, 0],
  w: [0, 0.5], center: [0.5, 0.5], e: [1, 0.5],
  sw: [0, 1], s: [0.5, 1], se: [1, 1],
});
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clampMinSize = (v) => clamp(num(v, MIN_CROP_SIZE), 0.001, 1);
function clampCrop(rect, minSize) {
  const o = rect && typeof rect === 'object' ? rect : {};
  const w = clamp(num(o.w, 1), minSize, 1);
  const h = clamp(num(o.h, 1), minSize, 1);
  const x = clamp(num(o.x, 0), 0, 1 - w);
  const y = clamp(num(o.y, 0), 0, 1 - h);
  return { x, y, w, h };
}

// Returns normalized width/height ratio, or null for free/invalid aspect.
export function resolveAspect(aspect, sourceAspect = 1) {
  if (aspect == null || aspect === 'free') return null;
  const ratio = typeof aspect === 'string'
    ? (Object.prototype.hasOwnProperty.call(ASPECT_PRESETS, aspect) ? ASPECT_PRESETS[aspect] : null)
    : aspect;
  if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio <= 0) return null;
  const src = num(sourceAspect, 1) > 0 ? num(sourceAspect, 1) : 1;
  return ratio / src;
}

function fitAspectInBox(box, r, minSize, anchor = 'center') {
  if (Math.abs(box.w / box.h - r) < 1e-9) return { ...box };
  let w = Math.min(box.w, box.h * r);
  let h = w / r;
  if (w > 1) { w = 1; h = w / r; }
  if (h > 1) { h = 1; w = h * r; }
  const minW = Math.min(1, Math.max(minSize, minSize * r));
  if (w < minW) { w = minW; h = w / r; }
  if (h > 1) { h = 1; w = h * r; }
  if (w > 1) { w = 1; h = w / r; }
  const [fx, fy] = ANCHORS[typeof anchor === 'string' ? anchor.toLowerCase() : 'center'] || ANCHORS.center;
  const x = clamp(box.x + (box.w - w) * fx, 0, Math.max(0, 1 - w));
  const y = clamp(box.y + (box.h - h) * fy, 0, Math.max(0, 1 - h));
  return { x, y, w, h };
}

// options: { minSize, aspect, sourceAspect, anchor }
export function normalizeCrop(rect, options = {}) {
  const minSize = clampMinSize(options.minSize);
  let { x, y, w, h } = clampCrop(rect, minSize);
  const r = resolveAspect(options.aspect, options.sourceAspect);
  if (r) ({ x, y, w, h } = fitAspectInBox({ x, y, w, h }, r, minSize, options.anchor));
  return { x: clamp(x, 0, 1 - w), y: clamp(y, 0, 1 - h), w, h };
}

export function moveCrop(crop, dx = 0, dy = 0, options = {}) {
  const minSize = clampMinSize(options.minSize);
  const c = clampCrop(crop, minSize);
  return {
    x: clamp(c.x + num(dx, 0), 0, 1 - c.w),
    y: clamp(c.y + num(dy, 0), 0, 1 - c.h),
    w: c.w,
    h: c.h,
  };
}

// handle: n/s/e/w/ne/nw/se/sw. dx/dy are normalized drag deltas.
export function resizeCrop(crop, handle, dx = 0, dy = 0, options = {}) {
  const minSize = clampMinSize(options.minSize);
  const r = resolveAspect(options.aspect, options.sourceAspect);
  const c = clampCrop(crop, minSize);
  const hnd = typeof handle === 'string' ? handle.toLowerCase() : 'se';
  let left = c.x, top = c.y, right = c.x + c.w, bottom = c.y + c.h;
  const ddx = num(dx, 0), ddy = num(dy, 0);
  if (hnd.includes('w')) left = clamp(left + ddx, 0, right - minSize);
  if (hnd.includes('e')) right = clamp(right + ddx, left + minSize, 1);
  if (hnd.includes('n')) top = clamp(top + ddy, 0, bottom - minSize);
  if (hnd.includes('s')) bottom = clamp(bottom + ddy, top + minSize, 1);
  let w = right - left, h = bottom - top;
  if (!r) return { x: left, y: top, w, h };

  const moveW = hnd.includes('w'), moveE = hnd.includes('e');
  const moveN = hnd.includes('n'), moveS = hnd.includes('s');
  const cx = left + w / 2, cy = top + h / 2;
  if ((moveW || moveE) && (moveN || moveS)) {
    const nw = Math.min(w, h * r); w = nw; h = nw / r;
  } else if (moveW || moveE) {
    w = h * r;
  } else if (moveN || moveS) {
    h = w / r;
  }
  const maxW = moveW ? right : moveE ? 1 - left : 2 * Math.min(cx, 1 - cx);
  const maxH = moveN ? bottom : moveS ? 1 - top : 2 * Math.min(cy, 1 - cy);
  const limitW = Math.max(0, Math.min(maxW, maxH * r, 1, r));
  const minW = Math.min(limitW, Math.max(minSize, minSize * r));
  w = clamp(w, minW, limitW);
  h = w / r;
  let x = moveW ? right - w : moveE ? left : cx - w / 2;
  let y = moveN ? bottom - h : moveS ? top : cy - h / 2;
  return { x: clamp(x, 0, Math.max(0, 1 - w)), y: clamp(y, 0, Math.max(0, 1 - h)), w, h };
}

export function intersectionRect(a, b) {
  if (!a || !b) return null;
  const x = Math.max(num(a.x, 0), num(b.x, 0));
  const y = Math.max(num(a.y, 0), num(b.y, 0));
  const right = Math.min(num(a.x, 0) + Math.max(0, num(a.w, 0)), num(b.x, 0) + Math.max(0, num(b.w, 0)));
  const bottom = Math.min(num(a.y, 0) + Math.max(0, num(a.h, 0)), num(b.y, 0) + Math.max(0, num(b.h, 0)));
  if (right <= x || bottom <= y) return null;
  return { x, y, w: right - x, h: bottom - y };
}

export function rectsOverlap(a, b) {
  return intersectionRect(a, b) !== null;
}

export function getSafeAreaPreset(name) {
  if (typeof name !== 'string') return null;
  const id = SAFE_AREA_ALIASES[name.trim().toLowerCase()];
  return id ? SAFE_AREA_PRESETS[id] : null;
}

export function normalizeSafeAreaName(name, fallback = DEFAULT_SAFE_AREA) {
  if (name === null) return null;
  const preset = getSafeAreaPreset(name);
  if (preset) return preset.id;
  if (fallback === null) return null;
  const fb = getSafeAreaPreset(fallback);
  return fb ? fb.id : DEFAULT_SAFE_AREA;
}

// elements: [{ id, x, y, w, h }] or [{ id, rect: { x, y, w, h } }]
export function findSafeAreaCollisions(presetName, elements = []) {
  const preset = typeof presetName === 'string' ? getSafeAreaPreset(presetName) : presetName;
  if (!preset || !Array.isArray(preset.occluded)) {
    throw new RangeError(`Unknown safe area preset: ${String(presetName)}`);
  }
  const out = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el) continue;
    const src = el.rect && typeof el.rect === 'object' ? el.rect : el;
    const rect = clampCrop(src, 0);
    const area = rect.w * rect.h;
    if (area <= 0) continue;
    for (const occ of preset.occluded) {
      const overlap = intersectionRect(rect, occ);
      if (!overlap) continue;
      const overlapArea = overlap.w * overlap.h;
      out.push({
        elementId: el.id ?? null,
        occludedId: occ.id ?? null,
        overlap,
        overlapArea,
        coverage: overlapArea / area,
      });
    }
  }
  return out;
}
// Recipe/state object: { crop, aspect, sourceAspect, safeArea, showCrop, showSafeArea }
export function createOverlayState(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const aspect = typeof src.aspect === 'string' && Object.prototype.hasOwnProperty.call(ASPECT_PRESETS, src.aspect)
    ? src.aspect
    : 'free';
  const sourceAspect = num(src.sourceAspect, 1) > 0 ? num(src.sourceAspect, 1) : 1;
  const crop = normalizeCrop(src.crop, {
    minSize: src.minSize,
    aspect,
    sourceAspect,
    anchor: src.anchor,
  });
  return {
    version: OVERLAY_STATE_VERSION,
    crop,
    aspect,
    sourceAspect,
    safeArea: normalizeSafeAreaName(src.safeArea, DEFAULT_SAFE_AREA),
    showCrop: src.showCrop !== false,
    showSafeArea: src.showSafeArea !== false,
  };
}
export function serializeOverlayState(state) {
  return JSON.stringify(createOverlayState(state));
}
export function deserializeOverlayState(value) {
  if (typeof value === 'string') {
    try {
      return createOverlayState(JSON.parse(value));
    } catch {
      return createOverlayState();
    }
  }
  return createOverlayState(value);
}
