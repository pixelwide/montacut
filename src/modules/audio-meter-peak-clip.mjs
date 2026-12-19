/**
 * audio-meter-peak-clip.mjs
 *
 * DOM-free, pure audio meter peak-hold / clipping-warning model for Montacut.
 *
 * - Input: sample peak in dBFS (per track and per master bus).
 * - Output: narrow vertical meter data (0..1 bar position), peak-hold marker,
 *   and a small clipping warning badge state.
 * - Time is always injected by the caller (`nowMs`), so UI frames, tests,
 *   AI recipes and tool calls share the exact same judgement.
 * - State is display-only and must not be written into undo/redo history.
 */

export const PEAK_CLIP_API_VERSION = 1;
export const PEAK_CLIP_STATE_VERSION = 1;

export const ENTITY_KIND = Object.freeze({
  TRACK: 'track',
  MASTER: 'master',
});

export const DEFAULT_PEAK_CLIP_CONFIG = Object.freeze({
  minDb: -60,
  maxDb: 0,
  // "Near 0 dBFS" warning threshold. Sample peaks at/above this latch a clip.
  clipThresholdDb: -0.1,
  peakHoldMs: 1500,
  peakDecayDbPerSec: 24,
  clipHoldMs: 1500,
});

const STATE_KIND = 'audio-meter-peak-clip-state';
const RESERVED_TRACK_IDS = new Set(['master', 'all']);
const MAX_TRACK_ID_LENGTH = 128;

const configCache = new WeakMap();

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function assertFiniteNumber(value, name) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function assertNonNegativeNumber(value, name) {
  assertFiniteNumber(value, name);
  if (value < 0) throw new RangeError(`${name} must be >= 0`);
}

function assertTime(nowMs, name = 'nowMs') {
  assertFiniteNumber(nowMs, name);
  if (nowMs < 0) throw new RangeError(`${name} must be >= 0`);
}

/**
 * Validate and freeze a partial config. Missing keys use defaults.
 */
export function normalizePeakClipConfig(config = {}) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('config must be an object');
  }
  if (Object.isFrozen(config) && configCache.has(config)) return configCache.get(config);

  const merged = { ...DEFAULT_PEAK_CLIP_CONFIG, ...config };
  assertFiniteNumber(merged.minDb, 'minDb');
  assertFiniteNumber(merged.maxDb, 'maxDb');
  assertFiniteNumber(merged.clipThresholdDb, 'clipThresholdDb');
  assertNonNegativeNumber(merged.peakHoldMs, 'peakHoldMs');
  assertNonNegativeNumber(merged.peakDecayDbPerSec, 'peakDecayDbPerSec');
  assertNonNegativeNumber(merged.clipHoldMs, 'clipHoldMs');

  if (!(merged.minDb < merged.maxDb)) {
    throw new RangeError('minDb must be < maxDb');
  }
  if (merged.clipThresholdDb < merged.minDb || merged.clipThresholdDb > merged.maxDb) {
    throw new RangeError('clipThresholdDb must be within minDb..maxDb');
  }
  if (!(merged.peakDecayDbPerSec > 0)) {
    throw new RangeError('peakDecayDbPerSec must be > 0');
  }

  const normalized = Object.freeze({
    minDb: merged.minDb,
    maxDb: merged.maxDb,
    clipThresholdDb: merged.clipThresholdDb,
    peakHoldMs: merged.peakHoldMs,
    peakDecayDbPerSec: merged.peakDecayDbPerSec,
    clipHoldMs: merged.clipHoldMs,
  });
  configCache.set(normalized, normalized);
  if (Object.isFrozen(config)) configCache.set(config, normalized);
  return normalized;
}

function resolveConfig(config) {
  if (config === undefined) return DEFAULT_PEAK_CLIP_CONFIG;
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('config must be an object');
  }
  if (configCache.has(config)) return configCache.get(config);
  return normalizePeakClipConfig(config);
}

/**
 * Sanitize a raw sample peak (dBFS) into a finite display dB value.
 * -Infinity, NaN, undefined, null and non-numbers -> minDb (silence).
 * +Infinity and values above maxDb -> maxDb.
 */
export function sanitizePeakDb(value, config = DEFAULT_PEAK_CLIP_CONFIG) {
  const cfg = resolveConfig(config);
  if (value === Infinity) return cfg.maxDb;
  if (typeof value !== 'number' || Number.isNaN(value) || value === -Infinity) {
    return cfg.minDb;
  }
  const clamped = Math.min(cfg.maxDb, Math.max(cfg.minDb, value));
  return clamped === 0 ? 0 : clamped;
}

/**
 * Map a dBFS value to a 0..1 vertical meter position (linear in dB).
 */
export function dbToMeterPosition(db, config = DEFAULT_PEAK_CLIP_CONFIG) {
  const cfg = resolveConfig(config);
  const level = sanitizePeakDb(db, cfg);
  return (level - cfg.minDb) / (cfg.maxDb - cfg.minDb);
}

function normalizeHold(hold) {
  if (hold === null || hold === undefined) {
    return { peakDb: null, setAtMs: null };
  }
  if (typeof hold !== 'object' || Array.isArray(hold)) {
    throw new TypeError('peak hold must be an object');
  }
  const peakDb = hold.peakDb ?? null;
  const setAtMs = hold.setAtMs ?? null;
  if (peakDb !== null) assertFiniteNumber(peakDb, 'peakDb');
  if (setAtMs !== null) assertTime(setAtMs, 'setAtMs');
  if ((peakDb === null) !== (setAtMs === null)) {
    throw new RangeError('peak hold requires both peakDb and setAtMs, or both null');
  }
  return { peakDb, setAtMs };
}

function computeHoldAt(hold, nowMs, cfg) {
  if (hold.setAtMs === null) {
    return {
      valueDb: cfg.minDb,
      holdUntilMs: null,
      remainingMs: 0,
      active: false,
      decaying: false,
    };
  }
  const holdUntilMs = hold.setAtMs + cfg.peakHoldMs;
  if (nowMs <= holdUntilMs) {
    return {
      valueDb: hold.peakDb,
      holdUntilMs,
      remainingMs: holdUntilMs - nowMs,
      active: hold.peakDb > cfg.minDb,
      decaying: false,
    };
  }
  const elapsedSec = (nowMs - holdUntilMs) / 1000;
  const decayed = hold.peakDb - cfg.peakDecayDbPerSec * elapsedSec;
  const valueDb = Math.max(cfg.minDb, decayed);
  return {
    valueDb,
    holdUntilMs,
    remainingMs: 0,
    active: false,
    decaying: valueDb < hold.peakDb,
  };
}

/**
 * Advance the peak-hold anchor. Returns the new anchor `{ peakDb, setAtMs }`.
 * The anchor stores the absolute peak time, so sparse updates never
 * double-apply decay.
 */
export function stepPeakHold(hold, currentDb, nowMs, config = DEFAULT_PEAK_CLIP_CONFIG) {
  const cfg = resolveConfig(config);
  assertTime(nowMs);
  const prev = normalizeHold(hold);
  const current = sanitizePeakDb(currentDb, cfg);
  const base = computeHoldAt(prev, nowMs, cfg);

  if (prev.setAtMs === null) {
    if (current > cfg.minDb) return Object.freeze({ peakDb: current, setAtMs: nowMs });
    return Object.freeze({ peakDb: cfg.minDb, setAtMs: null });
  }

  if (current > cfg.minDb && current >= base.valueDb) {
    return Object.freeze({ peakDb: current, setAtMs: nowMs });
  }
  return Object.freeze({ peakDb: sanitizePeakDb(prev.peakDb, cfg), setAtMs: prev.setAtMs });
}

/**
 * Read the displayed peak-hold value at `nowMs`, including hold expiry decay.
 * The marker never falls below the current live level.
 */
export function readPeakHold(hold, currentDb, nowMs, config = DEFAULT_PEAK_CLIP_CONFIG) {
  const cfg = resolveConfig(config);
  assertTime(nowMs);
  const prev = normalizeHold(hold);
  const current = sanitizePeakDb(currentDb, cfg);
  const base = computeHoldAt(prev, nowMs, cfg);
  const peakHoldDb = Math.max(base.valueDb, current);
  return Object.freeze({
    peakHoldDb,
    peakHoldPosition: dbToMeterPosition(peakHoldDb, cfg),
    holdUntilMs: base.holdUntilMs,
    holdRemainingMs: base.remainingMs,
    holdActive: base.active && peakHoldDb > cfg.minDb,
    decaying: base.decaying && peakHoldDb < prev.peakDb,
  });
}

function normalizeLatch(latch) {
  if (latch === null || latch === undefined) {
    return { clipUntilMs: null, lastClipAtMs: null, clipPeakDb: null };
  }
  if (typeof latch !== 'object' || Array.isArray(latch)) {
    throw new TypeError('clip latch must be an object');
  }
  const clipUntilMs = latch.clipUntilMs ?? null;
  const lastClipAtMs = latch.lastClipAtMs ?? null;
  const clipPeakDb = latch.clipPeakDb ?? null;
  if (clipUntilMs !== null) assertTime(clipUntilMs, 'clipUntilMs');
  if (lastClipAtMs !== null) assertTime(lastClipAtMs, 'lastClipAtMs');
  if (clipPeakDb !== null) assertFiniteNumber(clipPeakDb, 'clipPeakDb');
  return { clipUntilMs, lastClipAtMs, clipPeakDb };
}

function normalizeLatchInput(input) {
  if (typeof input === 'number' || input === null || input === undefined) {
    return { peakDb: input };
  }
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('clip input must be a number, null or object');
  }
  return {
    peakDb: input.peakDb,
    clipped: input.clipped,
    clearClip: input.clearClip,
  };
}

function isClipEvent(rawPeak, threshold) {
  if (typeof rawPeak !== 'number' || Number.isNaN(rawPeak)) return false;
  if (rawPeak === -Infinity) return false;
  if (rawPeak === Infinity) return true;
  return rawPeak >= threshold;
}

/**
 * Update the clip-warning latch for one entity.
 * A peak at/above `clipThresholdDb` (or an explicit `clipped: true`) latches
 * the warning for `clipHoldMs`. `clearClip: true` clears it before the same
 * frame's clip event is evaluated (so a simultaneous clip re-latches).
 */
export function stepClipWarning(latch, input, nowMs, config = DEFAULT_PEAK_CLIP_CONFIG) {
  const cfg = resolveConfig(config);
  assertTime(nowMs);
  const prev = normalizeLatch(latch);
  const data = normalizeLatchInput(input);

  let { clipUntilMs, lastClipAtMs, clipPeakDb } = prev;
  if (data.clearClip === true) {
    clipUntilMs = null;
    lastClipAtMs = null;
    clipPeakDb = null;
  }

  const event = data.clipped === true || isClipEvent(data.peakDb, cfg.clipThresholdDb);
  if (event) {
    const eventPeakDb =
      data.peakDb === undefined
        ? cfg.maxDb
        : sanitizePeakDb(data.peakDb, cfg);
    const eventUntilMs = nowMs + cfg.clipHoldMs;
    clipUntilMs =
      clipUntilMs === null ? eventUntilMs : Math.max(clipUntilMs, eventUntilMs);
    lastClipAtMs = lastClipAtMs === null ? nowMs : Math.max(lastClipAtMs, nowMs);
    clipPeakDb =
      clipPeakDb === null ? eventPeakDb : Math.max(clipPeakDb, eventPeakDb);
  }

  return Object.freeze({ clipUntilMs, lastClipAtMs, clipPeakDb });
}

/**
 * Read the clip-warning badge state at `nowMs`.
 */
export function readClipWarning(latch, nowMs, config = DEFAULT_PEAK_CLIP_CONFIG) {
  const cfg = resolveConfig(config);
  assertTime(nowMs);
  const prev = normalizeLatch(latch);
  if (prev.lastClipAtMs === null || prev.clipUntilMs === null) {
    return Object.freeze({
      clipping: false,
      clipRemainingMs: 0,
      lastClipAtMs: null,
      clipPeakDb: null,
      clipUntilMs: null,
    });
  }
  const active =
    nowMs < prev.clipUntilMs ||
    (cfg.clipHoldMs === 0 && nowMs === prev.lastClipAtMs);
  return Object.freeze({
    clipping: active,
    clipRemainingMs: active ? Math.max(0, prev.clipUntilMs - nowMs) : 0,
    lastClipAtMs: prev.lastClipAtMs,
    clipPeakDb: prev.clipPeakDb,
    clipUntilMs: prev.clipUntilMs,
  });
}

function assertTrackId(trackId) {
  if (typeof trackId !== 'string') throw new TypeError('track id must be a string');
  if (trackId.length === 0 || trackId.length > MAX_TRACK_ID_LENGTH) {
    throw new RangeError(`track id length must be 1..${MAX_TRACK_ID_LENGTH}`);
  }
  if (RESERVED_TRACK_IDS.has(trackId)) {
    throw new RangeError(`track id "${trackId}" is reserved`);
  }
}

function createEmptyEntity(id, kind, cfg) {
  return Object.freeze({
    id,
    kind,
    levelDb: cfg.minDb,
    peakHoldDb: cfg.minDb,
    peakHoldSetAtMs: null,
    clipUntilMs: null,
    lastClipAtMs: null,
    clipPeakDb: null,
  });
}

/**
 * Create an initial meter state with separate per-track and master entities.
 */
export function createPeakClipState(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  const trackIds = options.trackIds ?? [];
  if (!Array.isArray(trackIds)) throw new TypeError('trackIds must be an array');
  const seen = new Set();
  for (const id of trackIds) {
    assertTrackId(id);
    if (seen.has(id)) throw new RangeError(`duplicate track id: ${id}`);
    seen.add(id);
  }
  const config = normalizePeakClipConfig(options.config);
  const tracks = trackIds.map((id) => createEmptyEntity(id, ENTITY_KIND.TRACK, config));
  return Object.freeze({
    version: PEAK_CLIP_STATE_VERSION,
    kind: STATE_KIND,
    displayOnly: true,
    undoable: false,
    config,
    updatedAtMs: null,
    tracks: Object.freeze(tracks),
    master: createEmptyEntity(ENTITY_KIND.MASTER, ENTITY_KIND.MASTER, config),
  });
}

function assertEntity(entity, kind, id, cfg) {
  if (!entity || typeof entity !== 'object' || Array.isArray(entity)) {
    throw new TypeError('entity must be an object');
  }
  if (entity.kind !== kind || entity.id !== id) {
    throw new RangeError(`entity must be ${kind}:${id}`);
  }
  if (!isFiniteNumber(entity.levelDb) || entity.levelDb < cfg.minDb || entity.levelDb > cfg.maxDb) {
    throw new RangeError('entity.levelDb must be within minDb..maxDb');
  }
  if (
    !isFiniteNumber(entity.peakHoldDb) ||
    entity.peakHoldDb < cfg.minDb ||
    entity.peakHoldDb > cfg.maxDb
  ) {
    throw new RangeError('entity.peakHoldDb must be within minDb..maxDb');
  }
  if (entity.peakHoldSetAtMs !== null) assertTime(entity.peakHoldSetAtMs, 'peakHoldSetAtMs');
  if (entity.peakHoldSetAtMs === null && entity.peakHoldDb !== cfg.minDb) {
    throw new RangeError('peakHoldDb without peakHoldSetAtMs must be minDb');
  }
  if (entity.clipUntilMs !== null) assertTime(entity.clipUntilMs, 'clipUntilMs');
  if (entity.lastClipAtMs !== null) assertTime(entity.lastClipAtMs, 'lastClipAtMs');
  if ((entity.clipUntilMs === null) !== (entity.lastClipAtMs === null)) {
    throw new RangeError('clipUntilMs and lastClipAtMs must both be set or both null');
  }
  if (entity.clipPeakDb !== null) {
    assertFiniteNumber(entity.clipPeakDb, 'clipPeakDb');
    if (entity.clipPeakDb < cfg.minDb || entity.clipPeakDb > cfg.maxDb) {
      throw new RangeError('clipPeakDb must be within minDb..maxDb');
    }
  }
  if (entity.lastClipAtMs === null && entity.clipPeakDb !== null) {
    throw new RangeError('clipPeakDb requires lastClipAtMs');
  }
  if (entity.lastClipAtMs !== null && entity.clipPeakDb === null) {
    throw new RangeError('lastClipAtMs requires clipPeakDb');
  }
  if (
    entity.clipUntilMs !== null &&
    entity.lastClipAtMs !== null &&
    entity.clipUntilMs < entity.lastClipAtMs
  ) {
    throw new RangeError('clipUntilMs must be >= lastClipAtMs');
  }
}

function assertState(state) {
  if (!state || typeof state !== 'object' || state.kind !== STATE_KIND) {
    throw new TypeError('state must be created by createPeakClipState');
  }
  if (state.version !== PEAK_CLIP_STATE_VERSION) {
    throw new RangeError(`unsupported state version: ${state.version}`);
  }
  const cfg = state.config;
  if (!cfg || typeof cfg !== 'object') throw new TypeError('state.config is missing');
  if (state.updatedAtMs !== null) assertTime(state.updatedAtMs, 'state.updatedAtMs');
  if (!Array.isArray(state.tracks)) throw new TypeError('state.tracks must be an array');
  const seen = new Set();
  for (const track of state.tracks) {
    if (!track || typeof track !== 'object') throw new TypeError('track must be an object');
    assertTrackId(track.id);
    if (seen.has(track.id)) throw new RangeError(`duplicate track id: ${track.id}`);
    seen.add(track.id);
    assertEntity(track, ENTITY_KIND.TRACK, track.id, cfg);
  }
  assertEntity(state.master, ENTITY_KIND.MASTER, ENTITY_KIND.MASTER, cfg);
  return cfg;
}

function normalizeEntityInput(input) {
  if (typeof input === 'number' || input === null) return { peakDb: input };
  if (input === undefined) return { peakDb: undefined };
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('entity input must be a number, null or object');
  }
  const peakDb = input.peakDb !== undefined ? input.peakDb : input.peak;
  return {
    peakDb,
    clipped: input.clipped,
    clearClip: input.clearClip,
  };
}

function normalizeFrame(frame, explicitNowMs) {
  if (typeof frame === 'number') {
    return { nowMs: explicitNowMs, hasMaster: true, master: frame, tracks: [] };
  }
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
    throw new TypeError('frame must be a number or an object');
  }
  const nowMs = explicitNowMs !== undefined ? explicitNowMs : frame.nowMs;
  const hasMaster = frame.master !== undefined || frame.peakDb !== undefined;
  const master = frame.master !== undefined ? frame.master : frame.peakDb;
  let tracks = [];
  if (frame.tracks !== undefined) {
    if (Array.isArray(frame.tracks)) {
      tracks = frame.tracks.map((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          throw new TypeError('track frame entries must be objects with an id');
        }
        return [entry.id, entry];
      });
    } else if (frame.tracks && typeof frame.tracks === 'object') {
      tracks = Object.entries(frame.tracks);
    } else {
      throw new TypeError('frame.tracks must be an object map or an array');
    }
  }
  return { nowMs, hasMaster, master, tracks };
}

function applyEntityInput(entity, input, nowMs, cfg) {
  const levelDb = sanitizePeakDb(input.peakDb, cfg);
  const hold = stepPeakHold(
    {
      peakDb: entity.peakHoldSetAtMs === null ? null : entity.peakHoldDb,
      setAtMs: entity.peakHoldSetAtMs,
    },
    levelDb,
    nowMs,
    cfg,
  );
  const latch = stepClipWarning(
    {
      clipUntilMs: entity.clipUntilMs,
      lastClipAtMs: entity.lastClipAtMs,
      clipPeakDb: entity.clipPeakDb,
    },
    { peakDb: input.peakDb, clipped: input.clipped, clearClip: input.clearClip },
    nowMs,
    cfg,
  );
  return Object.freeze({
    id: entity.id,
    kind: entity.kind,
    levelDb,
    peakHoldDb: hold.peakDb,
    peakHoldSetAtMs: hold.setAtMs,
    clipUntilMs: latch.clipUntilMs,
    lastClipAtMs: latch.lastClipAtMs,
    clipPeakDb: latch.clipPeakDb,
  });
}

/**
 * Apply one audio frame to the state and return a new immutable state.
 *
 * frame:
 *   number -> master sample peak dBFS
 *   {
 *     nowMs,
 *     master: number | { peakDb, clipped?, clearClip? } | null,
 *     tracks: { [trackId]: number | { peakDb, clipped?, clearClip? } | null }
 *           | [{ id, peakDb, clipped?, clearClip? }],
 *   }
 * Missing master/tracks keep their previous state. `null` means silence.
 * Unknown track ids in `frame.tracks` are appended automatically.
 */
export function updatePeakClipState(state, frame, nowMs) {
  const cfg = assertState(state);
  const normalized = normalizeFrame(frame, nowMs);
  const t = normalized.nowMs;
  assertTime(t);
  if (state.updatedAtMs !== null && t < state.updatedAtMs) {
    throw new RangeError('nowMs must not go backwards');
  }

  let tracks = state.tracks;
  if (normalized.tracks.length > 0) {
    const list = [...state.tracks];
    const indexById = new Map(list.map((entity, index) => [entity.id, index]));
    for (const [id, rawInput] of normalized.tracks) {
      assertTrackId(id);
      const input = normalizeEntityInput(rawInput);
      const existingIndex = indexById.get(id);
      const entity =
        existingIndex === undefined
          ? createEmptyEntity(id, ENTITY_KIND.TRACK, cfg)
          : list[existingIndex];
      const updated = applyEntityInput(entity, input, t, cfg);
      if (existingIndex === undefined) {
        indexById.set(id, list.length);
        list.push(updated);
      } else {
        list[existingIndex] = updated;
      }
    }
    tracks = Object.freeze(list);
  }

  let master = state.master;
  if (normalized.hasMaster) {
    master = applyEntityInput(
      master,
      normalizeEntityInput(normalized.master),
      t,
      cfg,
    );
  }

  return Object.freeze({
    ...state,
    config: cfg,
    updatedAtMs: t,
    tracks,
    master,
  });
}

function buildEntityView(entity, nowMs, cfg) {
  const levelDb = entity.levelDb;
  const levelPosition = dbToMeterPosition(levelDb, cfg);
  const hold = readPeakHold(
    {
      peakDb: entity.peakHoldSetAtMs === null ? null : entity.peakHoldDb,
      setAtMs: entity.peakHoldSetAtMs,
    },
    levelDb,
    nowMs,
    cfg,
  );
  const clip = readClipWarning(
    {
      clipUntilMs: entity.clipUntilMs,
      lastClipAtMs: entity.lastClipAtMs,
      clipPeakDb: entity.clipPeakDb,
    },
    nowMs,
    cfg,
  );
  return Object.freeze({
    kind: entity.kind,
    id: entity.id,
    levelDb,
    levelPosition,
    levelPercent: levelPosition * 100,
    silent: levelDb <= cfg.minDb,
    peakHoldDb: hold.peakHoldDb,
    peakHoldPosition: hold.peakHoldPosition,
    peakHoldVisible: hold.peakHoldDb > cfg.minDb,
    holdActive: hold.holdActive,
    holdRemainingMs: hold.holdRemainingMs,
    holdUntilMs: hold.holdUntilMs,
    holdDecaying: hold.decaying,
    clipping: clip.clipping,
    clipWarning: clip.clipping,
    clipPeakDb: clip.clipPeakDb,
    clipRemainingMs: clip.clipRemainingMs,
    lastClipAtMs: clip.lastClipAtMs,
  });
}

function resolveViewNowMs(state, nowOrOptions) {
  if (typeof nowOrOptions === 'number') return nowOrOptions;
  if (nowOrOptions && typeof nowOrOptions === 'object') {
    if (nowOrOptions.nowMs !== undefined) return nowOrOptions.nowMs;
  } else if (nowOrOptions !== undefined) {
    throw new TypeError('view time must be a number or { nowMs }');
  }
  return state.updatedAtMs === null ? 0 : state.updatedAtMs;
}

/**
 * Build the display-only view for the narrow vertical meter and small clip badge.
 */
export function getPeakClipView(state, nowOrOptions) {
  const cfg = assertState(state);
  const nowMs = resolveViewNowMs(state, nowOrOptions);
  assertTime(nowMs);

  const master = buildEntityView(state.master, nowMs, cfg);
  const tracks = Object.freeze(
    state.tracks.map((entity) => buildEntityView(entity, nowMs, cfg)),
  );
  const clippingTrackIds = Object.freeze(
    tracks.filter((track) => track.clipping).map((track) => track.id),
  );

  return Object.freeze({
    apiVersion: PEAK_CLIP_API_VERSION,
    kind: STATE_KIND,
    displayOnly: true,
    undoable: false,
    nowMs,
    master,
    tracks,
    masterClipping: master.clipping,
    clippingTrackIds,
    clippingTrackCount: clippingTrackIds.length,
    anyClipping: master.clipping || clippingTrackIds.length > 0,
  });
}

/**
 * Convenience helper for UI/AI frames: update then return `{ state, view }`.
 */
export function processPeakClipFrame(state, frame, options = {}) {
  const explicitNowMs =
    typeof options === 'number' ? options : options && options.nowMs;
  const next = updatePeakClipState(state, frame, explicitNowMs);
  const view = getPeakClipView(next, next.updatedAtMs === null ? 0 : next.updatedAtMs);
  return Object.freeze({ state: next, view });
}

function clearEntityClip(entity) {
  return Object.freeze({
    ...entity,
    clipUntilMs: null,
    lastClipAtMs: null,
    clipPeakDb: null,
  });
}

/**
 * Clear clipping warning latches.
 * target: 'all' | undefined (all), 'master', or a track id.
 */
export function clearClipWarning(state, target) {
  assertState(state);
  if (target === undefined || target === 'all') {
    return Object.freeze({
      ...state,
      tracks: Object.freeze(state.tracks.map(clearEntityClip)),
      master: clearEntityClip(state.master),
    });
  }
  if (typeof target !== 'string') throw new TypeError('clear target must be a string');
  if (target === ENTITY_KIND.MASTER) {
    return Object.freeze({ ...state, master: clearEntityClip(state.master) });
  }
  const index = state.tracks.findIndex((track) => track.id === target);
  if (index === -1) throw new RangeError(`unknown track id: ${target}`);
  const tracks = [...state.tracks];
  tracks[index] = clearEntityClip(tracks[index]);
  return Object.freeze({ ...state, tracks: Object.freeze(tracks) });
}

/**
 * Ensure a track entity exists before frames arrive (for UI construction).
 */
export function ensurePeakClipTrack(state, trackId) {
  const cfg = assertState(state);
  assertTrackId(trackId);
  if (state.tracks.some((track) => track.id === trackId)) return state;
  const tracks = [...state.tracks, createEmptyEntity(trackId, ENTITY_KIND.TRACK, cfg)];
  return Object.freeze({ ...state, tracks: Object.freeze(tracks) });
}

/**
 * Reset all meter values while keeping config, track ids and time anchor.
 */
export function resetPeakClipState(state) {
  const cfg = assertState(state);
  return Object.freeze({
    ...state,
    tracks: Object.freeze(
      state.tracks.map((track) => createEmptyEntity(track.id, ENTITY_KIND.TRACK, cfg)),
    ),
    master: createEmptyEntity(ENTITY_KIND.MASTER, ENTITY_KIND.MASTER, cfg),
  });
}

function serializeEntity(entity) {
  return {
    id: entity.id,
    kind: entity.kind,
    levelDb: entity.levelDb,
    peakHoldDb: entity.peakHoldDb,
    peakHoldSetAtMs: entity.peakHoldSetAtMs,
    clipUntilMs: entity.clipUntilMs,
    lastClipAtMs: entity.lastClipAtMs,
    clipPeakDb: entity.clipPeakDb,
  };
}

/**
 * Serialize state to a JSON string (for session/layout snapshots).
 */
export function serializePeakClipState(state) {
  assertState(state);
  const payload = {
    version: PEAK_CLIP_STATE_VERSION,
    kind: STATE_KIND,
    config: { ...state.config },
    updatedAtMs: state.updatedAtMs,
    master: serializeEntity(state.master),
    tracks: state.tracks.map(serializeEntity),
  };
  return JSON.stringify(payload);
}

function reviveEntity(raw, kind, id, cfg) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('serialized entity must be an object');
  }
  const entity = {
    id: raw.id,
    kind: raw.kind,
    levelDb: raw.levelDb,
    peakHoldDb: raw.peakHoldDb,
    peakHoldSetAtMs: raw.peakHoldSetAtMs,
    clipUntilMs: raw.clipUntilMs,
    lastClipAtMs: raw.lastClipAtMs,
    clipPeakDb: raw.clipPeakDb,
  };
  assertEntity(entity, kind, id, cfg);
  return Object.freeze(entity);
}

/**
 * Parse and validate a serialized state. Throws on bad JSON/version/shape.
 */
export function deserializePeakClipState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new TypeError(`invalid state JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('serialized state must be an object');
  }
  if (parsed.version !== PEAK_CLIP_STATE_VERSION) {
    throw new RangeError(`unsupported state version: ${parsed.version}`);
  }
  if (parsed.kind !== STATE_KIND) {
    throw new RangeError(`unexpected state kind: ${parsed.kind}`);
  }
  const config = normalizePeakClipConfig(parsed.config);
  if (parsed.updatedAtMs !== null) assertTime(parsed.updatedAtMs, 'updatedAtMs');
  if (!Array.isArray(parsed.tracks)) throw new TypeError('tracks must be an array');

  const seen = new Set();
  const tracks = parsed.tracks.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new TypeError('track must be an object');
    assertTrackId(raw.id);
    if (seen.has(raw.id)) throw new RangeError(`duplicate track id: ${raw.id}`);
    seen.add(raw.id);
    return reviveEntity(raw, ENTITY_KIND.TRACK, raw.id, config);
  });
  const master = reviveEntity(parsed.master, ENTITY_KIND.MASTER, ENTITY_KIND.MASTER, config);

  return Object.freeze({
    version: PEAK_CLIP_STATE_VERSION,
    kind: STATE_KIND,
    displayOnly: true,
    undoable: false,
    config,
    updatedAtMs: parsed.updatedAtMs,
    tracks: Object.freeze(tracks),
    master,
  });
}

/**
 * Declarative recipe runner for AI/tool calls.
 *
 * ops:
 *   { op: 'update', atMs, master?, tracks?, peakDb? }
 *   { op: 'clearClip', target? }
 *   { op: 'ensureTrack', id }
 *   { op: 'reset' }
 */
export function applyPeakClipRecipe(state, steps) {
  assertState(state);
  if (!Array.isArray(steps)) throw new TypeError('recipe steps must be an array');
  let current = state;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (!step || typeof step !== 'object' || Array.isArray(step)) {
      throw new TypeError(`recipe step ${i} must be an object`);
    }
    switch (step.op) {
      case 'update': {
        const atMs = step.atMs !== undefined ? step.atMs : step.nowMs;
        if (atMs === undefined) throw new TypeError(`recipe step ${i} requires atMs`);
        const master =
          step.master !== undefined
            ? step.master
            : step.peakDb !== undefined
              ? {
                  peakDb: step.peakDb,
                  clipped: step.clipped,
                  clearClip: step.clearClip,
                }
              : undefined;
        current = updatePeakClipState(
          current,
          { nowMs: atMs, master, tracks: step.tracks },
          atMs,
        );
        break;
      }
      case 'clearClip':
        current = clearClipWarning(current, step.target);
        break;
      case 'ensureTrack':
        current = ensurePeakClipTrack(current, step.id);
        break;
      case 'reset':
        current = resetPeakClipState(current);
        break;
      default:
        throw new RangeError(`unknown recipe op: ${step.op}`);
    }
  }
  return current;
}
