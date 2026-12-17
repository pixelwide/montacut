// Pure progress-bar overlay model/geometry. No DOM dependencies.
const COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const POSITIONS = new Set(['top', 'bottom']);
const LIMITS = Object.freeze({
  minThickness: 1,
  maxThickness: 64,
  maxInset: 400,
  maxMarkers: 200,
  maxLabel: 120,
});

export const DEFAULTS = Object.freeze({
  position: 'bottom',
  thickness: 6,
  trackColor: '#00000080',
  fillColor: '#ff3b30',
  inset: 0,
  markers: [],
});

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (message) => {
  throw new TypeError(message);
};
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const finiteNumber = (value, name) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`${name} must be a finite number`);
  }
  return value;
};
const assertColor = (value, name) => {
  if (typeof value !== 'string' || !COLOR_RE.test(value)) {
    fail(`${name} must be a #rgb, #rrggbb, or #rrggbbaa color`);
  }
  return value;
};
const assertRange = (value, name, min, max) => {
  if (value < min || value > max) {
    throw new RangeError(`${name} must be between ${min} and ${max}`);
  }
  return value;
};

export function clamp01(value) {
  return clamp(finiteNumber(value, 'value'), 0, 1);
}

export function computeProgress(current, duration) {
  finiteNumber(current, 'current');
  finiteNumber(duration, 'duration');
  if (duration <= 0) throw new RangeError('duration must be > 0');
  return clamp(current, 0, duration) / duration;
}

function normalizeMarker(marker, index) {
  const name = `markers[${index}]`;
  if (!isObject(marker)) fail(`${name} must be an object`);
  const ratio = finiteNumber(marker.ratio, `${name}.ratio`);
  assertRange(ratio, `${name}.ratio`, 0, 1);
  const out = { ratio };
  if (marker.color !== undefined) {
    out.color = assertColor(marker.color, `${name}.color`);
  }
  if (marker.label !== undefined) {
    if (typeof marker.label !== 'string' || marker.label.length > LIMITS.maxLabel) {
      fail(`${name}.label must be a string of at most ${LIMITS.maxLabel} chars`);
    }
    out.label = marker.label;
  }
  return Object.freeze(out);
}

export function normalizeConfig(input = {}) {
  if (!isObject(input)) fail('config must be an object');
  const merged = { ...DEFAULTS, ...input };
  if (!POSITIONS.has(merged.position)) {
    fail('position must be one of: top, bottom');
  }
  finiteNumber(merged.thickness, 'thickness');
  assertRange(merged.thickness, 'thickness', LIMITS.minThickness, LIMITS.maxThickness);
  finiteNumber(merged.inset, 'inset');
  assertRange(merged.inset, 'inset', 0, LIMITS.maxInset);
  assertColor(merged.trackColor, 'trackColor');
  assertColor(merged.fillColor, 'fillColor');
  if (!Array.isArray(merged.markers)) fail('markers must be an array');
  if (merged.markers.length > LIMITS.maxMarkers) {
    throw new RangeError(`markers must have at most ${LIMITS.maxMarkers} items`);
  }
  const markers = merged.markers.map(normalizeMarker);
  return Object.freeze({
    position: merged.position,
    thickness: merged.thickness,
    trackColor: merged.trackColor,
    fillColor: merged.fillColor,
    inset: merged.inset,
    markers: Object.freeze(markers),
  });
}

export function markerFromTime(time, duration, options = {}) {
  finiteNumber(time, 'time');
  if (!isObject(options)) fail('marker options must be an object');
  const marker = { ratio: computeProgress(time, duration) };
  if (options.color !== undefined) {
    marker.color = assertColor(options.color, 'marker.color');
  }
  if (options.label !== undefined) {
    if (typeof options.label !== 'string' || options.label.length > LIMITS.maxLabel) {
      fail(`marker.label must be a string of at most ${LIMITS.maxLabel} chars`);
    }
    marker.label = options.label;
  }
  return marker;
}

function normalizeViewport(viewport) {
  if (!isObject(viewport)) fail('viewport must be an object');
  const width = finiteNumber(viewport.width, 'viewport.width');
  const height = finiteNumber(viewport.height, 'viewport.height');
  assertRange(width, 'viewport.width', 0, Infinity);
  assertRange(height, 'viewport.height', 0, Infinity);
  return { width, height };
}

export function computeOverlayLayout(inputConfig, viewport, progress) {
  const config = normalizeConfig(inputConfig);
  const { width: viewportWidth, height: viewportHeight } = normalizeViewport(viewport);
  const ratio = clamp01(progress);

  const insetX = Math.min(config.inset, viewportWidth / 2);
  const insetY = Math.min(config.inset, viewportHeight / 2);
  const width = Math.max(0, viewportWidth - insetX * 2);
  const height = Math.min(config.thickness, Math.max(0, viewportHeight - insetY * 2));
  const x = clamp(insetX, 0, Math.max(0, viewportWidth - width));
  const rawY = config.position === 'top' ? insetY : viewportHeight - insetY - height;
  const y = clamp(rawY, 0, Math.max(0, viewportHeight - height));

  const bar = { x, y, width, height };
  const fill = { x, y, width: width * ratio, height };
  const markers = config.markers.map((marker) => ({
    ...marker,
    x: clamp(x + width * marker.ratio, x, x + width),
    y,
    height,
  }));

  return {
    ratio,
    position: config.position,
    bar,
    fill,
    colors: { track: config.trackColor, fill: config.fillColor },
    markers,
  };
}

export function serializeOverlayConfig(config) {
  return JSON.stringify(normalizeConfig(config));
}

export function deserializeOverlayConfig(serialized) {
  if (typeof serialized !== 'string') fail('serialized config must be a JSON string');
  let parsed;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new SyntaxError('serialized config is not valid JSON');
  }
  return normalizeConfig(parsed);
}
