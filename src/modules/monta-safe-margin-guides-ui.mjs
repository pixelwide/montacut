// monta-safe-margin-guides-ui.mjs
// DOM-free model for safe-margin / center / thirds guide overlays.
const VERSION = 1;
const VISIBILITY_KEYS = Object.freeze(['safeArea', 'center', 'thirds']);

export const ASPECT_RATIO_PRESETS = Object.freeze({
  '16:9': Object.freeze({ width: 16, height: 9 }),
  '9:16': Object.freeze({ width: 9, height: 16 }),
  '1:1': Object.freeze({ width: 1, height: 1 }),
  '4:3': Object.freeze({ width: 4, height: 3 }),
  '3:4': Object.freeze({ width: 3, height: 4 }),
  '4:5': Object.freeze({ width: 4, height: 5 }),
  '5:4': Object.freeze({ width: 5, height: 4 }),
  '21:9': Object.freeze({ width: 21, height: 9 }),
});

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
};

const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

const assertPlainObject = (value, name) => {
  if (!isPlainObject(value)) throw new TypeError(`${name} must be a plain object`);
  return value;
};

const assertKeys = (object, allowed, name) => {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) throw new TypeError(`${name} has unknown key: ${key}`);
  }
};

const assertFiniteNumber = (value, name) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
};

const pick = (object, key, fallback) =>
  Object.prototype.hasOwnProperty.call(object, key) ? object[key] : fallback;

const normalizeAspectRatio = (input) => {
  assertPlainObject(input, 'aspectRatio');
  assertKeys(input, ['width', 'height'], 'aspectRatio');
  const width = assertFiniteNumber(input.width, 'aspectRatio.width');
  const height = assertFiniteNumber(input.height, 'aspectRatio.height');
  if (width <= 0 || height <= 0) throw new RangeError('aspectRatio width and height must be > 0');
  return Object.freeze({ width, height });
};

export function parseAspectRatio(input) {
  if (typeof input === 'string') {
    const match = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(input);
    if (!match) throw new TypeError(`Invalid aspect ratio string: ${JSON.stringify(input)}`);
    return normalizeAspectRatio({ width: Number(match[1]), height: Number(match[2]) });
  }
  return normalizeAspectRatio(input);
}

export function formatAspectRatio(input) {
  const { width, height } = parseAspectRatio(input);
  const format = (n) => String(Number(n.toFixed(4)));
  if (Number.isInteger(width) && Number.isInteger(height)) {
    let a = width;
    let b = height;
    while (b !== 0) [a, b] = [b, a % b];
    return `${width / a}:${height / a}`;
  }
  return `${format(width)}:${format(height)}`;
}

const assertSafeMargin = (value) => {
  const margin = assertFiniteNumber(value, 'safeMargin');
  if (margin < 0 || margin >= 0.5) throw new RangeError('safeMargin must be >= 0 and < 0.5');
  return margin;
};

const assertVisibility = (value, name = 'visibility', { allowPartial = false } = {}) => {
  assertPlainObject(value, name);
  assertKeys(value, VISIBILITY_KEYS, name);
  const result = {};
  for (const key of VISIBILITY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      if (!allowPartial) throw new TypeError(`${name}.${key} is required`);
      result[key] = true;
      continue;
    }
    if (typeof value[key] !== 'boolean') throw new TypeError(`${name}.${key} must be a boolean`);
    result[key] = value[key];
  }
  return Object.freeze(result);
};

const assertGuideState = (state) => {
  assertPlainObject(state, 'state');
  assertKeys(state, ['version', 'aspectRatio', 'safeMargin', 'visibility'], 'state');
  if (state.version !== VERSION) throw new TypeError(`Unsupported state version: ${state.version}`);
  const aspectRatio = parseAspectRatio(state.aspectRatio);
  const safeMargin = assertSafeMargin(state.safeMargin);
  const visibility = assertVisibility(state.visibility, 'visibility');
  return deepFreeze({ version: VERSION, aspectRatio, safeMargin, visibility });
};

export function createGuideState(options = {}) {
  assertPlainObject(options, 'options');
  assertKeys(options, ['aspectRatio', 'safeMargin', 'visibility'], 'options');
  const aspectRatio = parseAspectRatio(pick(options, 'aspectRatio', '16:9'));
  const safeMargin = assertSafeMargin(pick(options, 'safeMargin', 0.1));
  const visibility = assertVisibility(pick(options, 'visibility', {}), 'visibility', { allowPartial: true });
  return deepFreeze({ version: VERSION, aspectRatio, safeMargin, visibility });
}

export function setVisibility(state, key, visible) {
  const current = assertGuideState(state);
  if (!VISIBILITY_KEYS.includes(key)) throw new RangeError(`Unknown guide key: ${String(key)}`);
  if (typeof visible !== 'boolean') throw new TypeError('visible must be a boolean');
  return deepFreeze({
    ...current,
    visibility: Object.freeze({ ...current.visibility, [key]: visible }),
  });
}

export function toggleVisibility(state, key) {
  const current = assertGuideState(state);
  if (!VISIBILITY_KEYS.includes(key)) throw new RangeError(`Unknown guide key: ${String(key)}`);
  return setVisibility(current, key, !current.visibility[key]);
}

const normalizeViewport = (viewport) => {
  if (viewport === undefined) return null;
  assertPlainObject(viewport, 'viewport');
  assertKeys(viewport, ['width', 'height'], 'viewport');
  const width = assertFiniteNumber(viewport.width, 'viewport.width');
  const height = assertFiniteNumber(viewport.height, 'viewport.height');
  if (width <= 0 || height <= 0) throw new RangeError('viewport width and height must be > 0');
  return { width, height };
};

export function getGuideGeometry(state, viewport) {
  const s = assertGuideState(state);
  const size = normalizeViewport(viewport);
  const sx = size ? size.width : 1;
  const sy = size ? size.height : 1;
  const margin = s.safeMargin;
  const vertical = (positions) => positions.map((p) => ({ x: p * sx, y1: 0, y2: sy }));
  const horizontal = (positions) => positions.map((p) => ({ x1: 0, x2: sx, y: p * sy }));
  return deepFreeze({
    aspectRatio: s.aspectRatio,
    safeMargin: margin,
    units: size ? 'px' : 'normalized',
    viewport: size ? { ...size } : null,
    visibility: s.visibility,
    safeArea: {
      x: margin * sx,
      y: margin * sy,
      width: (1 - 2 * margin) * sx,
      height: (1 - 2 * margin) * sy,
    },
    center: {
      vertical: vertical([0.5]),
      horizontal: horizontal([0.5]),
    },
    thirds: {
      vertical: vertical([1 / 3, 2 / 3]),
      horizontal: horizontal([1 / 3, 2 / 3]),
    },
  });
}

export function fitFrameRect(aspectRatio, container) {
  const ratio = parseAspectRatio(aspectRatio);
  assertPlainObject(container, 'container');
  assertKeys(container, ['width', 'height'], 'container');
  const width = assertFiniteNumber(container.width, 'container.width');
  const height = assertFiniteNumber(container.height, 'container.height');
  if (width <= 0 || height <= 0) throw new RangeError('container width and height must be > 0');
  const scale = Math.min(width / ratio.width, height / ratio.height);
  const frameWidth = ratio.width * scale;
  const frameHeight = ratio.height * scale;
  return deepFreeze({
    x: (width - frameWidth) / 2,
    y: (height - frameHeight) / 2,
    width: frameWidth,
    height: frameHeight,
    aspectRatio: ratio,
  });
}

export function serializeGuideState(state) {
  const s = assertGuideState(state);
  return JSON.stringify({
    version: s.version,
    aspectRatio: { width: s.aspectRatio.width, height: s.aspectRatio.height },
    safeMargin: s.safeMargin,
    visibility: { ...s.visibility },
  });
}

export function deserializeGuideState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let data;
  try {
    data = JSON.parse(json);
  } catch (error) {
    throw new TypeError(`Invalid JSON: ${error.message}`);
  }
  return assertGuideState(data);
}
