// preview-resolution-ui.mjs
// DOM-free preview resolution stages + auto quality hysteresis (plain JSON in/out).

export const PREVIEW_STAGES = Object.freeze(['auto', 'full', '1/2', '1/4', '1/8']);
export const CONCRETE_STAGES = Object.freeze(['1/8', '1/4', '1/2', 'full']); // low -> high quality
export const DEFAULT_STAGE = 'auto';
export const DEFAULT_AUTO_STAGE = '1/2';
export const DEFAULT_SOURCE = Object.freeze({ width: 1280, height: 720 });
export const MIN_PREVIEW_SIZE = 64;
export const SCALE_BY_STAGE = Object.freeze({ full: 1, '1/2': 0.5, '1/4': 0.25, '1/8': 0.125 });
export const DEFAULT_POLICY = Object.freeze({
  downshiftAfterDrops: 3,
  upshiftAfterGood: 12,
  cooldownFrames: 4,
  comfortRatio: 0.8,
  minSize: MIN_PREVIEW_SIZE,
});

const ALIASES = Object.freeze({
  auto: 'auto', '자동': 'auto',
  full: 'full', '1': 'full', '1x': 'full', '100': 'full', '100%': 'full',
  '1/2': '1/2', half: '1/2', '0.5': '1/2', '50': '1/2', '50%': '1/2',
  '1/4': '1/4', quarter: '1/4', '0.25': '1/4', '25': '1/4', '25%': '1/4',
  '1/8': '1/8', eighth: '1/8', '0.125': '1/8', '12.5': '1/8', '12.5%': '1/8',
});

function lookupStage(value) {
  if (typeof value !== 'string') return undefined;
  return ALIASES[value.trim().toLowerCase()];
}

export function isValidStage(value) {
  return lookupStage(value) !== undefined;
}

export function normalizeStage(value) {
  return lookupStage(value) ?? DEFAULT_STAGE;
}

export function resolveStage(stage, autoStage = DEFAULT_AUTO_STAGE) {
  const normalized = normalizeStage(stage);
  if (normalized !== 'auto') return normalized;
  const fallback = normalizeStage(autoStage);
  return fallback === 'auto' ? DEFAULT_AUTO_STAGE : fallback;
}

function concreteStage(value, fallback = DEFAULT_AUTO_STAGE) {
  const normalized = normalizeStage(value);
  return normalized === 'auto' ? fallback : normalized;
}

function assertSource(source) {
  const { width, height } = source ?? {};
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError('source width and height must be positive finite numbers');
  }
  return { width, height };
}

const evenFloor = (v) => Math.max(2, Math.floor(v / 2) * 2);
const evenNearest = (v) => Math.max(2, Math.round(v / 2) * 2);

export function computePreviewSize(source, stage, options = {}) {
  const { width, height } = assertSource(source);
  const effective = resolveStage(stage, options.autoStage);
  const scale = SCALE_BY_STAGE[effective];
  const requestedMin = Number.isFinite(options.minSize) && options.minSize > 0 ? options.minSize : MIN_PREVIEW_SIZE;
  const minSize = Math.max(2, Math.ceil(requestedMin / 2) * 2);
  const maxW = evenFloor(width);
  const maxH = evenFloor(height);
  const minW = Math.min(maxW, minSize);
  const minH = Math.min(maxH, minSize);
  const fit = (raw, min, max) => Math.min(max, Math.max(min, evenNearest(raw)));
  return {
    stage: effective,
    scale,
    width: fit(width * scale, minW, maxW),
    height: fit(height * scale, minH, maxH),
  };
}

function nonNegInt(value, fallback = 0) {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function normalizePolicy(policy = {}) {
  const p = policy && typeof policy === 'object' ? { ...DEFAULT_POLICY, ...policy } : { ...DEFAULT_POLICY };
  const minInt = (value, fallback) => (Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback);
  return {
    downshiftAfterDrops: minInt(p.downshiftAfterDrops, DEFAULT_POLICY.downshiftAfterDrops),
    upshiftAfterGood: minInt(p.upshiftAfterGood, DEFAULT_POLICY.upshiftAfterGood),
    cooldownFrames: nonNegInt(p.cooldownFrames, DEFAULT_POLICY.cooldownFrames),
    comfortRatio: Number.isFinite(p.comfortRatio) && p.comfortRatio > 0 && p.comfortRatio <= 1
      ? p.comfortRatio : DEFAULT_POLICY.comfortRatio,
    minSize: Number.isFinite(p.minSize) && p.minSize > 0 ? p.minSize : DEFAULT_POLICY.minSize,
  };
}

export function normalizeAutoState(state) {
  const s = state && typeof state === 'object' ? state : {};
  return {
    stage: concreteStage(s.stage, DEFAULT_AUTO_STAGE),
    dropStreak: nonNegInt(s.dropStreak),
    goodStreak: nonNegInt(s.goodStreak),
    cooldown: nonNegInt(s.cooldown),
    frames: nonNegInt(s.frames),
  };
}

export function serializeAutoState(state) {
  return { version: 1, ...normalizeAutoState(state) };
}

export function deserializeAutoState(input) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { data = null; }
  }
  return normalizeAutoState(data);
}

export function createAutoController(options = {}) {
  const policy = normalizePolicy(options.policy);
  const state = normalizeAutoState({
    stage: options.initialStage ?? options.autoStage,
    ...(options.state ?? {}),
  });

  function getState() {
    return { ...state };
  }

  function hydrate(next) {
    Object.assign(state, normalizeAutoState(next));
    return getState();
  }

  function reset(stage) {
    Object.assign(state, normalizeAutoState({ stage: stage ?? state.stage }));
    return getState();
  }

  function recordFrame(input = {}) {
    const frame = typeof input === 'boolean' ? { dropped: input } : (input ?? {});
    let dropped = frame.dropped === true;
    let comfortable = !dropped;
    if (frame.dropped === undefined && Number.isFinite(frame.frameTimeMs)
      && Number.isFinite(frame.budgetMs) && frame.budgetMs > 0) {
      dropped = frame.frameTimeMs > frame.budgetMs;
      comfortable = !dropped && frame.frameTimeMs <= frame.budgetMs * policy.comfortRatio;
    }

    state.frames += 1;
    if (state.cooldown > 0) state.cooldown -= 1;
    if (dropped) {
      state.dropStreak += 1;
      state.goodStreak = 0;
    } else if (comfortable) {
      state.goodStreak += 1;
      state.dropStreak = 0;
    } else {
      state.dropStreak = 0;
      state.goodStreak = 0;
    }

    let changed = false;
    let direction = null;
    const index = CONCRETE_STAGES.indexOf(state.stage);
    if (state.cooldown === 0 && state.dropStreak >= policy.downshiftAfterDrops && index > 0) {
      state.stage = CONCRETE_STAGES[index - 1];
      state.cooldown = policy.cooldownFrames;
      state.dropStreak = 0;
      state.goodStreak = 0;
      changed = true;
      direction = 'down';
    } else if (state.cooldown === 0 && state.goodStreak >= policy.upshiftAfterGood
      && index < CONCRETE_STAGES.length - 1) {
      state.stage = CONCRETE_STAGES[index + 1];
      state.cooldown = policy.cooldownFrames;
      state.dropStreak = 0;
      state.goodStreak = 0;
      changed = true;
      direction = 'up';
    }
    return { ...getState(), changed, direction };
  }

  return { policy, recordFrame, getState, hydrate, reset };
}

export function createPreviewResolution(options = {}) {
  const policy = normalizePolicy(options.policy);
  const state = {
    stage: normalizeStage(options.stage ?? DEFAULT_STAGE),
    source: assertSource(options.source ?? DEFAULT_SOURCE),
  };
  const controller = createAutoController({ policy });
  if (options.auto) controller.hydrate(options.auto);
  else if (options.autoStage !== undefined) controller.reset(options.autoStage);

  const getStage = () => state.stage;
  const getEffectiveStage = () => (state.stage === 'auto' ? controller.getState().stage : state.stage);
  const getPreviewSize = () => computePreviewSize(state.source, getEffectiveStage(), { minSize: policy.minSize });

  function selectStage(stage) {
    state.stage = normalizeStage(stage);
    return state.stage;
  }

  function setSource(source) {
    state.source = assertSource(source);
    return { ...state.source };
  }

  function recordFrame(input) {
    const result = controller.recordFrame(input);
    return { ...result, effectiveStage: getEffectiveStage(), previewSize: getPreviewSize() };
  }

  function toJSON() {
    return {
      version: 1,
      stage: state.stage,
      source: { ...state.source },
      policy: { ...policy },
      auto: serializeAutoState(controller.getState()),
    };
  }

  return {
    policy, controller, getStage, getEffectiveStage, getPreviewSize,
    selectStage, setSource, recordFrame, toJSON,
  };
}

export function deserializePreviewResolution(input, options = {}) {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch { data = null; }
  }
  const d = data && typeof data === 'object' ? data : {};
  let source = DEFAULT_SOURCE;
  try { source = assertSource(d.source ?? DEFAULT_SOURCE); } catch { source = DEFAULT_SOURCE; }
  return createPreviewResolution({
    stage: d.stage,
    source,
    policy: d.policy ?? options.policy,
    auto: d.auto,
  });
}
