// 몬타컷 미리보기 재생 품질·해상도 순수 모듈 (DOM 의존 없음)
export const SCHEMA_VERSION = 1;
export const QUALITY_LEVELS = Object.freeze([
  Object.freeze({ id: 'full', denominator: 1, label: '전체' }),
  Object.freeze({ id: 'half', denominator: 2, label: '1/2' }),
  Object.freeze({ id: 'quarter', denominator: 4, label: '1/4' }),
  Object.freeze({ id: 'eighth', denominator: 8, label: '1/8' }),
]);
const LEVEL_IDS = QUALITY_LEVELS.map((l) => l.id);
export const DEFAULT_CONFIG = Object.freeze({
  minDimension: 2, dropRatioDown: 0.1, dropRatioGood: 0.02,
  slowRenderMs: 33, fastRenderMs: 16,
  downConsecutive: 2, upConsecutive: 3,
  autoUpEnabled: true, restoreFullOnPause: true,
});
function assertLevel(level) {
  if (!LEVEL_IDS.includes(level)) throw new RangeError(`Invalid quality level: ${String(level)}`);
  return level;
}
function levelIndex(level) {
  return LEVEL_IDS.indexOf(assertLevel(level));
}
function assertDimension(value, name) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`);
  return Math.round(value);
}
function evenCeil(value, min) {
  const floorEven = Math.ceil(Math.max(min, 2) / 2) * 2;
  return Math.max(Math.ceil(Math.max(value, floorEven) / 2) * 2, floorEven);
}
function mergeConfig(config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  for (const key of ['minDimension', 'dropRatioDown', 'dropRatioGood', 'slowRenderMs', 'fastRenderMs']) {
    if (!Number.isFinite(cfg[key]) || cfg[key] < 0) throw new RangeError(`config.${key} must be a non-negative finite number`);
  }
  if (cfg.minDimension < 2) throw new RangeError('config.minDimension must be >= 2');
  if (cfg.dropRatioGood > cfg.dropRatioDown) throw new RangeError('config.dropRatioGood must be <= config.dropRatioDown');
  if (cfg.fastRenderMs > cfg.slowRenderMs) throw new RangeError('config.fastRenderMs must be <= config.slowRenderMs');
  for (const key of ['downConsecutive', 'upConsecutive']) {
    if (!Number.isInteger(cfg[key]) || cfg[key] < 1) throw new RangeError(`config.${key} must be an integer >= 1`);
  }
  cfg.autoUpEnabled = Boolean(cfg.autoUpEnabled);
  cfg.restoreFullOnPause = Boolean(cfg.restoreFullOnPause);
  return cfg;
}
function cloneState(state) {
  return { ...state, source: { ...state.source }, config: { ...state.config }, counters: { ...state.counters } };
}
function withUndo(prev, next, changed) {
  return { state: next, changed, inverse: changed ? { type: 'restore', snapshot: cloneState(prev) } : null };
}
export function computePreviewSize(sourceWidth, sourceHeight, level, config = {}) {
  const cfg = mergeConfig(config);
  const width = assertDimension(sourceWidth, 'sourceWidth');
  const height = assertDimension(sourceHeight, 'sourceHeight');
  const { denominator } = QUALITY_LEVELS[levelIndex(level)];
  return {
    width: evenCeil(Math.round(width / denominator), cfg.minDimension),
    height: evenCeil(Math.round(height / denominator), cfg.minDimension),
    denominator,
  };
}
export function createState(options = {}) {
  const { sourceWidth = 1920, sourceHeight = 1080, level = 'full', auto = false, paused = false, config } = options;
  return {
    version: SCHEMA_VERSION,
    source: { width: assertDimension(sourceWidth, 'sourceWidth'), height: assertDimension(sourceHeight, 'sourceHeight') },
    level: assertLevel(level),
    auto: Boolean(auto),
    paused: Boolean(paused),
    config: mergeConfig(config),
    counters: { down: 0, up: 0 },
  };
}
export function getEffectiveLevel(state) {
  return state.paused && state.config.restoreFullOnPause ? 'full' : state.level;
}
export function getPreview(state) {
  const level = getEffectiveLevel(state);
  const size = computePreviewSize(state.source.width, state.source.height, level, state.config);
  return {
    level, baseLevel: state.level, auto: state.auto, paused: state.paused,
    fullResolutionOnPause: state.paused && state.config.restoreFullOnPause && state.level !== 'full',
    width: size.width, height: size.height, denominator: size.denominator,
    source: { ...state.source },
  };
}
export function setLevel(state, level, options = {}) {
  assertLevel(level);
  const auto = options.auto === undefined ? false : Boolean(options.auto);
  if (level === state.level && auto === state.auto) return { state: cloneState(state), changed: false, inverse: null };
  const next = cloneState(state);
  next.level = level;
  next.auto = auto;
  next.counters = { down: 0, up: 0 };
  return withUndo(state, next, true);
}
export function setAuto(state, auto) {
  const nextAuto = Boolean(auto);
  if (nextAuto === state.auto) return { state: cloneState(state), changed: false, inverse: null };
  const next = cloneState(state);
  next.auto = nextAuto;
  next.counters = { down: 0, up: 0 };
  return withUndo(state, next, true);
}
export function setPaused(state, paused) {
  const nextPaused = Boolean(paused);
  if (nextPaused === state.paused) return { state: cloneState(state), changed: false, inverse: null };
  const next = cloneState(state);
  next.paused = nextPaused;
  next.counters = { down: 0, up: 0 };
  return withUndo(state, next, true);
}
export function setSource(state, sourceWidth, sourceHeight) {
  const width = assertDimension(sourceWidth, 'sourceWidth');
  const height = assertDimension(sourceHeight, 'sourceHeight');
  if (width === state.source.width && height === state.source.height) {
    return { state: cloneState(state), changed: false, inverse: null };
  }
  const next = cloneState(state);
  next.source = { width, height };
  next.counters = { down: 0, up: 0 };
  return withUndo(state, next, true);
}
export function recordSample(state, sample = {}) {
  const { totalFrames, droppedFrames, renderMs } = sample;
  if (!Number.isInteger(totalFrames) || totalFrames < 0) throw new RangeError('totalFrames must be an integer >= 0');
  if (totalFrames === 0) {
    return { state: cloneState(state), changed: false, ignored: true, direction: null, inverse: null };
  }
  if (!Number.isInteger(droppedFrames) || droppedFrames < 0 || droppedFrames > totalFrames) {
    throw new RangeError('droppedFrames must be an integer between 0 and totalFrames');
  }
  if (!Number.isFinite(renderMs) || renderMs < 0) throw new RangeError('renderMs must be a non-negative finite number');
  if (!state.auto || state.paused) {
    return { state: cloneState(state), changed: false, ignored: true, direction: null, inverse: null };
  }
  const cfg = state.config;
  const dropRatio = droppedFrames / totalFrames;
  const isBad = dropRatio >= cfg.dropRatioDown || renderMs >= cfg.slowRenderMs;
  const isGood = dropRatio <= cfg.dropRatioGood && renderMs <= cfg.fastRenderMs;
  const next = cloneState(state);
  let direction = null;
  if (isBad) {
    next.counters.down += 1;
    next.counters.up = 0;
    if (next.counters.down >= cfg.downConsecutive) {
      const idx = levelIndex(next.level);
      if (idx < LEVEL_IDS.length - 1) {
        next.level = LEVEL_IDS[idx + 1];
        direction = 'down';
      }
      next.counters = { down: 0, up: 0 };
    }
  } else if (isGood) {
    next.counters.up += 1;
    next.counters.down = 0;
    if (next.counters.up >= cfg.upConsecutive) {
      const idx = levelIndex(next.level);
      if (cfg.autoUpEnabled && idx > 0) {
        next.level = LEVEL_IDS[idx - 1];
        direction = 'up';
      }
      next.counters = { down: 0, up: 0 };
    }
  } else {
    next.counters = { down: 0, up: 0 };
  }
  const changed = direction !== null;
  return {
    state: next, changed, ignored: false, direction,
    inverse: changed ? { type: 'restore', snapshot: cloneState(state) } : null,
    metrics: { dropRatio, renderMs, isBad, isGood },
  };
}
export function reset(state, options = {}) {
  const keepSource = options.keepSource !== false;
  const next = createState({
    sourceWidth: keepSource ? state.source.width : options.sourceWidth ?? 1920,
    sourceHeight: keepSource ? state.source.height : options.sourceHeight ?? 1080,
    level: options.level ?? 'full',
    auto: options.auto ?? false,
    paused: false,
    config: options.config ?? state.config,
  });
  return withUndo(state, next, true);
}
export function serialize(state) {
  const counters = state.counters ?? {};
  return JSON.stringify({
    version: SCHEMA_VERSION,
    source: { width: assertDimension(state.source?.width, 'sourceWidth'), height: assertDimension(state.source?.height, 'sourceHeight') },
    level: assertLevel(state.level),
    auto: Boolean(state.auto),
    paused: Boolean(state.paused),
    config: mergeConfig(state.config),
    counters: {
      down: Number.isInteger(counters.down) && counters.down >= 0 ? counters.down : 0,
      up: Number.isInteger(counters.up) && counters.up >= 0 ? counters.up : 0,
    },
  });
}
export function deserialize(text) {
  if (typeof text !== 'string') throw new TypeError('serialized state must be a string');
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new RangeError(`Invalid serialized state: ${err.message}`);
  }
  if (!data || typeof data !== 'object') throw new RangeError('Invalid serialized state');
  if (data.version !== SCHEMA_VERSION) throw new RangeError(`Unsupported schema version: ${String(data.version)}`);
  if (!data.source || typeof data.source !== 'object') throw new RangeError('Invalid serialized source');
  const state = createState({
    sourceWidth: data.source.width, sourceHeight: data.source.height,
    level: data.level, auto: data.auto, paused: data.paused, config: data.config,
  });
  const counters = data.counters ?? {};
  if (Number.isInteger(counters.down) && counters.down >= 0) state.counters.down = counters.down;
  if (Number.isInteger(counters.up) && counters.up >= 0) state.counters.up = counters.up;
  return state;
}
export function restore(state, snapshot) {
  return withUndo(state, deserialize(serialize(snapshot)), true);
}
export function undo(state, inverse) {
  if (!inverse) return { state: cloneState(state), changed: false, inverse: null };
  if (inverse.type !== 'restore') throw new RangeError(`Unsupported inverse type: ${String(inverse.type)}`);
  return restore(state, inverse.snapshot);
}
export function applyDirective(state, directive) {
  if (!directive || typeof directive !== 'object') throw new TypeError('directive must be an object');
  switch (directive.type) {
    case 'setLevel': return setLevel(state, directive.level, { auto: directive.auto });
    case 'setAuto': return setAuto(state, directive.auto);
    case 'setPaused': return setPaused(state, directive.paused);
    case 'setSource': return setSource(state, directive.sourceWidth ?? directive.width, directive.sourceHeight ?? directive.height);
    case 'sample': return recordSample(state, directive);
    case 'reset': return reset(state, directive);
    case 'restore': return restore(state, directive.snapshot);
    default: throw new RangeError(`Unknown directive type: ${String(directive.type)}`);
  }
}
export function applyRecipe(state, directives) {
  if (!Array.isArray(directives)) throw new TypeError('recipe must be an array of directives');
  let next = cloneState(state);
  for (const directive of directives) next = applyDirective(next, directive).state;
  const changed = serialize(next) !== serialize(state);
  return { state: next, changed, inverse: changed ? { type: 'restore', snapshot: cloneState(state) } : null };
}
