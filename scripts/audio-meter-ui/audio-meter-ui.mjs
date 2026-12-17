/**
 * audio-meter-ui.mjs
 *
 * DOM-free audio level meter model for Montacut preview / mixer UI.
 * All functions are pure and deterministic: time is always supplied by the
 * caller (`nowMs`), so the same judgement can be used from the UI, tests,
 * recipes or an AI tool call.
 *
 * State is display-only and never part of the undo/redo document history.
 */

export const METER_API_VERSION = 1;

export const ZONE = Object.freeze({
  SAFE: 'safe',
  WARNING: 'warning',
  DANGER: 'danger',
});

const ZONE_COLOR_STEP = Object.freeze({
  [ZONE.SAFE]: 0,
  [ZONE.WARNING]: 1,
  [ZONE.DANGER]: 2,
});

/**
 * Non-linear -60..0 dBFS scale.
 * Lower levels are compressed, the top 12 dB are given more visual space.
 */
export const DEFAULT_SCALE_BREAKPOINTS = Object.freeze([
  Object.freeze([-60, 0]),
  Object.freeze([-48, 0.08]),
  Object.freeze([-36, 0.18]),
  Object.freeze([-24, 0.34]),
  Object.freeze([-12, 0.55]),
  Object.freeze([-6, 0.72]),
  Object.freeze([-3, 0.86]),
  Object.freeze([0, 1]),
]);

export const DEFAULT_METER_CONFIG = Object.freeze({
  minDb: -60,
  maxDb: 0,
  warningDb: -12,
  dangerDb: -3,
  peakHoldMs: 1500,
  peakDecayDbPerSec: 24,
  clipHoldMs: 2000,
  scaleBreakpoints: DEFAULT_SCALE_BREAKPOINTS,
});

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function assertNonNegativeNumber(value, name) {
  assertFiniteNumber(value, name);
  if (value < 0) {
    throw new RangeError(`${name} must be >= 0`);
  }
}

function validateBreakpoints(breakpoints) {
  if (!Array.isArray(breakpoints) || breakpoints.length < 2) {
    throw new TypeError('scaleBreakpoints must be an array of at least 2 [db, position] pairs');
  }
  const normalized = [];
  for (let i = 0; i < breakpoints.length; i += 1) {
    const pair = breakpoints[i];
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new TypeError(`scaleBreakpoints[${i}] must be a [db, position] pair`);
    }
    const [db, pos] = pair;
    assertFiniteNumber(db, `scaleBreakpoints[${i}][0]`);
    assertFiniteNumber(pos, `scaleBreakpoints[${i}][1]`);
    if (pos < 0 || pos > 1) {
      throw new RangeError(`scaleBreakpoints[${i}][1] must be within 0..1`);
    }
    if (i > 0) {
      const [prevDb, prevPos] = normalized[i - 1];
      if (db <= prevDb) {
        throw new RangeError('scaleBreakpoints must have strictly increasing dB values');
      }
      if (pos <= prevPos) {
        throw new RangeError('scaleBreakpoints must have strictly increasing positions');
      }
    }
    normalized.push(Object.freeze([db, pos]));
  }
  return Object.freeze(normalized);
}

/**
 * Merge user config with defaults and validate it.
 */
export function normalizeConfig(config = {}) {
  if (config === null || typeof config !== 'object') {
    throw new TypeError('config must be an object');
  }
  const merged = { ...DEFAULT_METER_CONFIG, ...config };
  assertFiniteNumber(merged.minDb, 'minDb');
  assertFiniteNumber(merged.maxDb, 'maxDb');
  assertFiniteNumber(merged.warningDb, 'warningDb');
  assertFiniteNumber(merged.dangerDb, 'dangerDb');
  assertNonNegativeNumber(merged.peakHoldMs, 'peakHoldMs');
  assertNonNegativeNumber(merged.peakDecayDbPerSec, 'peakDecayDbPerSec');
  if (merged.peakDecayDbPerSec === 0) {
    throw new RangeError('peakDecayDbPerSec must be > 0');
  }
  assertNonNegativeNumber(merged.clipHoldMs, 'clipHoldMs');

  if (!(merged.minDb < merged.maxDb)) {
    throw new RangeError('minDb must be < maxDb');
  }
  if (!(merged.minDb < merged.warningDb && merged.warningDb < merged.dangerDb)) {
    throw new RangeError('warningDb and dangerDb must satisfy minDb < warningDb < dangerDb');
  }
  if (!(merged.dangerDb <= merged.maxDb)) {
    throw new RangeError('dangerDb must be <= maxDb');
  }

  const breakpoints = config.scaleBreakpoints
    ? validateBreakpoints(config.scaleBreakpoints)
    : DEFAULT_SCALE_BREAKPOINTS;

  return Object.freeze({
    minDb: merged.minDb,
    maxDb: merged.maxDb,
    warningDb: merged.warningDb,
    dangerDb: merged.dangerDb,
    peakHoldMs: merged.peakHoldMs,
    peakDecayDbPerSec: merged.peakDecayDbPerSec,
    clipHoldMs: merged.clipHoldMs,
    scaleBreakpoints: breakpoints,
  });
}

/**
 * Convert dBFS to a normalized meter position (0..1).
 * -Infinity, NaN and anything at/below the first breakpoint map to 0.
 * Anything at/above the last breakpoint maps to 1.
 */
export function dbToPosition(db, config = DEFAULT_METER_CONFIG) {
  const resolved = config.scaleBreakpoints ? config : normalizeConfig(config);
  const breakpoints = resolved.scaleBreakpoints;

  if (typeof db !== 'number' || Number.isNaN(db)) return 0;
  if (db <= breakpoints[0][0]) return breakpoints[0][1];
  const last = breakpoints[breakpoints.length - 1];
  if (db >= last[0]) return last[1];

  for (let i = 1; i < breakpoints.length; i += 1) {
    const [db1, pos1] = breakpoints[i];
    if (db <= db1) {
      const [db0, pos0] = breakpoints[i - 1];
      const t = (db - db0) / (db1 - db0);
      return pos0 + (pos1 - pos0) * t;
    }
  }
  return last[1];
}

/**
 * Inverse of dbToPosition. Position is clamped to 0..1.
 */
export function positionToDb(position, config = DEFAULT_METER_CONFIG) {
  const resolved = config.scaleBreakpoints ? config : normalizeConfig(config);
  const breakpoints = resolved.scaleBreakpoints;

  if (typeof position !== 'number' || Number.isNaN(position)) {
    return breakpoints[0][0];
  }
  const pos = Math.min(1, Math.max(0, position));
  const first = breakpoints[0];
  if (pos <= first[1]) return first[0];
  const last = breakpoints[breakpoints.length - 1];
  if (pos >= last[1]) return last[0];

  for (let i = 1; i < breakpoints.length; i += 1) {
    const [db1, pos1] = breakpoints[i];
    if (pos <= pos1) {
      const [db0, pos0] = breakpoints[i - 1];
      const t = (pos - pos0) / (pos1 - pos0);
      return db0 + (db1 - db0) * t;
    }
  }
  return last[0];
}

/**
 * Classify a dBFS value into safe / warning / danger.
 * Boundaries belong to the louder zone:
 *   db < warningDb                  -> safe
 *   warningDb <= db < dangerDb      -> warning
 *   db >= dangerDb                  -> danger
 */
export function classifyZone(db, config = DEFAULT_METER_CONFIG) {
  const resolved = config.scaleBreakpoints ? config : normalizeConfig(config);
  if (typeof db !== 'number' || Number.isNaN(db)) return ZONE.SAFE;
  if (db >= resolved.dangerDb) return ZONE.DANGER;
  if (db >= resolved.warningDb) return ZONE.WARNING;
  return ZONE.SAFE;
}

function clampLevel(db, config) {
  if (typeof db !== 'number' || Number.isNaN(db)) return -Infinity;
  if (db === -Infinity) return -Infinity;
  return Math.min(config.maxDb, Math.max(config.minDb, db));
}

function isSilentLevel(rawDb, config) {
  if (typeof rawDb !== 'number' || Number.isNaN(rawDb)) return true;
  if (rawDb === -Infinity) return true;
  return rawDb <= config.minDb;
}

function createInitialChannel(index, config) {
  return Object.freeze({
    index,
    levelDb: -Infinity,
    silent: true,
    peakDb: config.minDb,
    peakBaseDb: config.minDb,
    peakAtMs: null,
    clipped: false,
    lastClipAtMs: null,
    clipUntilMs: null,
  });
}

/**
 * Create an initial meter state.
 * Accepts `createMeterState(2)`, `createMeterState({ channelCount: 2 })`
 * or `createMeterState({ channelCount: 2, config: {...} })`.
 * channelCount is 1 (mono source) or 2 (stereo source).
 */
export function createMeterState(options = {}) {
  let channelCount = 2;
  let configInput;
  if (typeof options === 'number') {
    channelCount = options;
  } else if (options && typeof options === 'object') {
    channelCount = options.channelCount ?? 2;
    configInput = options.config;
  } else {
    throw new TypeError('createMeterState expects a number or an options object');
  }
  if (!Number.isInteger(channelCount) || channelCount < 1 || channelCount > 2) {
    throw new RangeError('channelCount must be 1 or 2');
  }
  const config = normalizeConfig(configInput);
  return Object.freeze({
    kind: 'audio-meter-state',
    displayOnly: true,
    undoable: false,
    config,
    updatedAtMs: null,
    channels: Object.freeze(
      Array.from({ length: channelCount }, (_, index) => createInitialChannel(index, config)),
    ),
  });
}

function normalizeChannelInput(input) {
  if (typeof input === 'number') {
    return { levelDb: input };
  }
  if (input === null || input === undefined) {
    return { levelDb: -Infinity };
  }
  if (typeof input !== 'object') {
    throw new TypeError('channel input must be a number or an object');
  }
  return input;
}

function normalizeFrame(frame) {
  if (typeof frame === 'number') {
    return { channels: [frame], nowMs: undefined };
  }
  if (Array.isArray(frame)) {
    return { channels: frame, nowMs: undefined };
  }
  if (frame && typeof frame === 'object') {
    if (!Array.isArray(frame.channels)) {
      throw new TypeError('frame.channels must be an array');
    }
    return { channels: frame.channels, nowMs: frame.nowMs };
  }
  throw new TypeError('frame must be a number, an array or an object with channels');
}

function decayPeak(peakDb, peakAtMs, nowMs, config) {
  if (peakDb <= config.minDb) {
    return { peakDb: config.minDb, peakAtMs };
  }
  if (!Number.isFinite(peakAtMs)) {
    return { peakDb, peakAtMs };
  }
  const holdEndMs = peakAtMs + config.peakHoldMs;
  if (nowMs <= holdEndMs) {
    return { peakDb, peakAtMs };
  }
  const elapsedSec = (nowMs - holdEndMs) / 1000;
  const decayed = peakDb - config.peakDecayDbPerSec * elapsedSec;
  if (decayed <= config.minDb) {
    return { peakDb: config.minDb, peakAtMs };
  }
  return { peakDb: decayed, peakAtMs };
}

function isClipVisible(lastClipAtMs, clipUntilMs, nowMs, config) {
  if (lastClipAtMs === null || clipUntilMs === null) return false;
  if (nowMs < clipUntilMs) return true;
  // With clipHoldMs === 0 the event is still visible on the frame it occurred.
  return config.clipHoldMs === 0 && nowMs === lastClipAtMs;
}

function updateChannel(prev, input, nowMs, config) {
  const channelInput = normalizeChannelInput(input);
  const rawLevel = channelInput.levelDb;
  const levelDb = clampLevel(rawLevel, config);
  const silent = isSilentLevel(rawLevel, config);

  // Peak hold + decay. `peakBaseDb` is the peak value at `peakAtMs`;
  // decay is always derived from that base so sparse updates never compound.
  const decayed = decayPeak(prev.peakBaseDb, prev.peakAtMs, nowMs, config);
  let peakDb = decayed.peakDb;
  let peakBaseDb = prev.peakBaseDb;
  let peakAtMs = decayed.peakAtMs;

  let candidatePeak = levelDb;
  if (typeof channelInput.peakDb === 'number' && !Number.isNaN(channelInput.peakDb)) {
    const inputPeak = clampLevel(channelInput.peakDb, config);
    if (inputPeak > candidatePeak) candidatePeak = inputPeak;
  }
  if (
    candidatePeak > peakDb ||
    (candidatePeak === peakDb && candidatePeak > config.minDb)
  ) {
    peakDb = candidatePeak;
    peakBaseDb = candidatePeak;
    peakAtMs = nowMs;
  }

  // Clipping latch + explicit clear.
  let lastClipAtMs = prev.lastClipAtMs;
  let clipUntilMs = prev.clipUntilMs;

  if (channelInput.clearClip === true) {
    lastClipAtMs = null;
    clipUntilMs = null;
  }

  let clipEventAtMs = null;
  if (channelInput.clipped === true) {
    const suppliedClipAt =
      typeof channelInput.clipAtMs === 'number' && Number.isFinite(channelInput.clipAtMs)
        ? channelInput.clipAtMs
        : typeof channelInput.lastClipAtMs === 'number' &&
            Number.isFinite(channelInput.lastClipAtMs)
          ? channelInput.lastClipAtMs
          : nowMs;
    clipEventAtMs = suppliedClipAt;
  } else if (
    typeof rawLevel === 'number' &&
    Number.isFinite(rawLevel) &&
    rawLevel >= config.maxDb
  ) {
    clipEventAtMs = nowMs;
  }

  if (clipEventAtMs !== null) {
    if (lastClipAtMs === null || clipEventAtMs >= lastClipAtMs) {
      lastClipAtMs = clipEventAtMs;
    }
    const eventUntilMs = clipEventAtMs + config.clipHoldMs;
    clipUntilMs = clipUntilMs === null ? eventUntilMs : Math.max(clipUntilMs, eventUntilMs);
  }

  const clipped = isClipVisible(lastClipAtMs, clipUntilMs, nowMs, config);

  return Object.freeze({
    index: prev.index,
    levelDb,
    silent,
    peakDb,
    peakBaseDb,
    peakAtMs,
    clipped,
    lastClipAtMs,
    clipUntilMs,
  });
}

/**
 * Apply one frame to a meter state and return a new state.
 * `nowMs` may be passed as the third argument or as `frame.nowMs`.
 *
 * frame shape:
 *   { nowMs, channels: [number | { levelDb, peakDb?, clipped?, clipAtMs?, clearClip? }] }
 * A bare number or an array of channel values is also accepted.
 */
export function updateMeterState(state, frame, nowMs) {
  if (!state || state.kind !== 'audio-meter-state') {
    throw new TypeError('state must be created by createMeterState');
  }
  const normalizedFrame = normalizeFrame(frame);
  const resolvedNowMs = nowMs !== undefined ? nowMs : normalizedFrame.nowMs;
  if (typeof resolvedNowMs !== 'number' || !Number.isFinite(resolvedNowMs)) {
    throw new TypeError('nowMs must be a finite number');
  }

  const config = state.config;
  const channels = state.channels.map((prev, index) =>
    updateChannel(prev, normalizedFrame.channels[index], resolvedNowMs, config),
  );

  return Object.freeze({
    kind: 'audio-meter-state',
    displayOnly: true,
    undoable: false,
    config,
    updatedAtMs: resolvedNowMs,
    channels: Object.freeze(channels),
  });
}

function buildChannelView(channel, nowMs, config) {
  const decayed = decayPeak(channel.peakBaseDb, channel.peakAtMs, nowMs, config);
  const peakDb = decayed.peakDb;
  const barPosition = dbToPosition(channel.levelDb, config);
  const peakPosition = dbToPosition(peakDb, config);
  const zone = classifyZone(channel.levelDb, config);
  const clipped = isClipVisible(channel.lastClipAtMs, channel.clipUntilMs, nowMs, config);
  const clipRemainingMs =
    clipped && channel.clipUntilMs !== null ? Math.max(0, channel.clipUntilMs - nowMs) : 0;

  return Object.freeze({
    index: channel.index,
    label: null,
    levelDb: channel.levelDb,
    silent: channel.silent,
    barPosition,
    barPercent: barPosition * 100,
    zone,
    colorStep: ZONE_COLOR_STEP[zone],
    peakDb,
    peakPosition,
    peakVisible: peakDb > config.minDb,
    clipped,
    lastClipAtMs: channel.lastClipAtMs,
    clipRemainingMs,
  });
}

function withLabel(view, label) {
  return Object.freeze({ ...view, label });
}

function mergeMonoViews(views, config) {
  let levelDb = -Infinity;
  let peakDb = config.minDb;
  let barPosition = 0;
  let peakPosition = 0;
  let clipped = false;
  let clipRemainingMs = 0;
  let lastClipAtMs = null;
  let silent = true;

  for (const view of views) {
    if (view.levelDb > levelDb) levelDb = view.levelDb;
    if (view.peakDb > peakDb) peakDb = view.peakDb;
    if (view.barPosition > barPosition) barPosition = view.barPosition;
    if (view.peakPosition > peakPosition) peakPosition = view.peakPosition;
    if (view.clipped) {
      clipped = true;
      if (view.clipRemainingMs > clipRemainingMs) clipRemainingMs = view.clipRemainingMs;
    }
    if (
      view.lastClipAtMs !== null &&
      (lastClipAtMs === null || view.lastClipAtMs > lastClipAtMs)
    ) {
      lastClipAtMs = view.lastClipAtMs;
    }
    if (!view.silent) silent = false;
  }

  const zone = classifyZone(levelDb, config);
  return Object.freeze({
    index: 0,
    label: 'M',
    levelDb,
    silent,
    barPosition,
    barPercent: barPosition * 100,
    zone,
    colorStep: ZONE_COLOR_STEP[zone],
    peakDb,
    peakPosition,
    peakVisible: peakDb > config.minDb,
    clipped,
    lastClipAtMs,
    clipRemainingMs,
  });
}

function resolveRequestedMode(options) {
  if (typeof options === 'number') return { nowMs: options, mode: 'auto' };
  if (options && typeof options === 'object') {
    return { nowMs: options.nowMs, mode: options.mode ?? 'auto' };
  }
  return { nowMs: undefined, mode: 'auto' };
}

/**
 * Build the display-only screen state for the meter.
 *
 * options: { nowMs?, mode?: 'auto' | 'mono' | 'stereo' }
 * - mode 'auto': 2 source channels -> stereo (L/R), 1 source channel -> mono.
 * - mode 'mono': merge all source channels with max / any-clip rules into one 'M' meter.
 * - mode 'stereo': keep L/R when 2 channels exist; fall back to mono with 1 channel.
 */
export function getMeterView(state, options = {}) {
  if (!state || state.kind !== 'audio-meter-state') {
    throw new TypeError('state must be created by createMeterState');
  }
  const { nowMs, mode } = resolveRequestedMode(options);
  const resolvedNowMs =
    nowMs !== undefined
      ? nowMs
      : state.updatedAtMs !== null
        ? state.updatedAtMs
        : 0;
  if (typeof resolvedNowMs !== 'number' || !Number.isFinite(resolvedNowMs)) {
    throw new TypeError('nowMs must be a finite number');
  }
  if (!['auto', 'mono', 'stereo'].includes(mode)) {
    throw new RangeError("mode must be 'auto', 'mono' or 'stereo'");
  }

  const config = state.config;
  const sourceViews = state.channels.map((channel) =>
    buildChannelView(channel, resolvedNowMs, config),
  );

  const shouldMergeMono =
    mode === 'mono' || sourceViews.length === 1 || (mode === 'auto' && sourceViews.length === 1);
  const resolvedMode = shouldMergeMono ? 'mono' : 'stereo';

  let channels;
  if (shouldMergeMono) {
    channels = [mergeMonoViews(sourceViews, config)];
  } else {
    const labels = ['L', 'R'];
    channels = sourceViews.map((view, index) => withLabel(view, labels[index] ?? String(index + 1)));
  }

  const summary = {
    clipped: channels.some((channel) => channel.clipped),
    silent: channels.every((channel) => channel.silent),
    maxLevelDb: channels.reduce(
      (max, channel) => (channel.levelDb > max ? channel.levelDb : max),
      -Infinity,
    ),
    maxPeakDb: channels.reduce(
      (max, channel) => (channel.peakDb > max ? channel.peakDb : max),
      config.minDb,
    ),
    maxPeakPosition: channels.reduce(
      (max, channel) => (channel.peakPosition > max ? channel.peakPosition : max),
      0,
    ),
    worstZone: channels.reduce((worst, channel) => {
      return ZONE_COLOR_STEP[channel.zone] > ZONE_COLOR_STEP[worst] ? channel.zone : worst;
    }, ZONE.SAFE),
  };

  return Object.freeze({
    kind: 'audio-meter-view',
    displayOnly: true,
    undoable: false,
    nowMs: resolvedNowMs,
    layout: Object.freeze({
      mode: resolvedMode,
      requestedMode: mode,
      channelCount: channels.length,
      sourceChannelCount: sourceViews.length,
      labels: Object.freeze(channels.map((channel) => channel.label)),
    }),
    channels: Object.freeze(channels),
    summary: Object.freeze(summary),
  });
}

/**
 * Convenience recipe for UI/AI callers: apply a frame and immediately build
 * the view at the same timestamp.
 *
 * returns { state, view }
 */
export function processMeterFrame(state, frame, options = {}) {
  const normalizedFrame = normalizeFrame(frame);
  const opts = options && typeof options === 'object' ? options : {};
  const nowMs = opts.nowMs !== undefined ? opts.nowMs : normalizedFrame.nowMs;
  const nextState = updateMeterState(state, normalizedFrame, nowMs);
  const view = getMeterView(nextState, { nowMs, mode: opts.mode });
  return Object.freeze({ state: nextState, view });
}
