/**
 * monta-cut multicam angle switch core (DOM independent, pure functions).
 *
 * No browser/DOM/framework dependency: UI handlers and AI/API calls share the
 * same functions. All returned objects are frozen; inputs are never mutated.
 *
 * Group shape (created by createMulticamGroup):
 *   {
 *     id: string|number|null,
 *     angles: [{ id, label, offsetFrames, active, muted }], // 2..9, unique ids
 *     baseAngleId: string|number,
 *   }
 *
 * Switch state shape:
 *   { groupId, currentAngleId, history: [entry], seq }
 *
 * Audio config shape:
 *   { mode: 'follow' | 'fixed', fixedAngleId: string|number|null }
 */

export const MIN_ANGLES = 2;
export const MAX_ANGLES = 9;

export const AUDIO_MODES = Object.freeze({
  FOLLOW: 'follow',
  FIXED: 'fixed',
});

export const SWITCH_REASONS = Object.freeze({
  SAME_ANGLE: 'same-angle',
  INACTIVE_ANGLE: 'inactive-angle',
  UNKNOWN_ANGLE: 'unknown-angle',
  NO_UNDO_TARGET: 'no-undo-target',
  NOT_A_NUMBER_KEY: 'not-a-number-key',
  OUT_OF_RANGE: 'out-of-range',
  MUTED_ANGLE: 'muted-angle',
  ALL_MUTED: 'all-muted',
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function fail(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

function normalizeFrame(value, name = 'frame') {
  if (!isFiniteNumber(value)) {
    fail('INVALID_FRAME', `${name} must be a finite number`);
  }
  const rounded = Math.round(value);
  return rounded < 0 ? 0 : rounded;
}

function normalizeAngleInput(raw, index) {
  if (!raw || typeof raw !== 'object') {
    return { error: `angles[${index}] must be an object` };
  }
  if (!isValidId(raw.id)) {
    return { error: `angles[${index}].id must be a non-empty string or finite number` };
  }

  let offsetFrames = raw.offsetFrames;
  if (offsetFrames === undefined || offsetFrames === null) {
    offsetFrames = 0;
  } else if (!Number.isInteger(offsetFrames)) {
    return { error: `angles[${index}].offsetFrames must be an integer` };
  }

  let active = raw.active;
  if (active === undefined) active = true;
  if (typeof active !== 'boolean') {
    return { error: `angles[${index}].active must be a boolean` };
  }

  let muted = raw.muted;
  if (muted === undefined) muted = false;
  if (typeof muted !== 'boolean') {
    return { error: `angles[${index}].muted must be a boolean` };
  }

  const label =
    raw.label === undefined || raw.label === null ? String(raw.id) : String(raw.label);

  return {
    angle: {
      id: raw.id,
      label,
      offsetFrames,
      active,
      muted,
    },
  };
}

function buildGroup(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { errors: ['group must be an object'] };
  }
  if (!Array.isArray(input.angles)) {
    return { errors: ['group.angles must be an array'] };
  }
  if (input.angles.length < MIN_ANGLES || input.angles.length > MAX_ANGLES) {
    errors.push(
      `group.angles must contain ${MIN_ANGLES}..${MAX_ANGLES} angles (got ${input.angles.length})`,
    );
  }

  const angles = [];
  const seen = new Set();
  for (let i = 0; i < input.angles.length; i += 1) {
    const normalized = normalizeAngleInput(input.angles[i], i);
    if (normalized.error) {
      errors.push(normalized.error);
      continue;
    }
    const angle = normalized.angle;
    const key = `${typeof angle.id}:${String(angle.id)}`;
    if (seen.has(key)) {
      errors.push(`duplicate angle id: ${String(angle.id)}`);
      continue;
    }
    seen.add(key);
    angles.push(angle);
  }

  const id = input.id === undefined ? null : input.id;
  if (id !== null && !isValidId(id)) {
    errors.push('group.id must be a non-empty string, finite number, or null');
  }

  let baseAngleId = input.baseAngleId;
  if (baseAngleId !== undefined && baseAngleId !== null) {
    const base = angles.find((angle) => angle.id === baseAngleId);
    if (!base) {
      errors.push(`baseAngleId does not match any angle: ${String(baseAngleId)}`);
    } else if (!base.active) {
      errors.push(`baseAngleId must reference an active angle: ${String(baseAngleId)}`);
    }
  } else {
    const firstActive = angles.find((angle) => angle.active);
    if (firstActive) {
      baseAngleId = firstActive.id;
    } else if (angles.length > 0) {
      errors.push('at least one active angle is required to designate a base angle');
    }
  }

  if (errors.length > 0) return { errors };

  return {
    group: {
      id,
      angles,
      baseAngleId,
    },
  };
}

/** Validate raw group input without throwing. */
export function validateMulticamGroup(input) {
  const built = buildGroup(input);
  if (built.errors) {
    return { valid: false, errors: built.errors };
  }
  return { valid: true, errors: [] };
}

/** Build a frozen, validated multicam group. Throws on invalid input. */
export function createMulticamGroup(input) {
  const built = buildGroup(input);
  if (built.errors) {
    fail('INVALID_GROUP', built.errors.join('; '));
  }
  return deepFreeze(built.group);
}

/** Find an angle by id. Returns the frozen angle or null. */
export function getAngle(group, angleId) {
  if (!group || !Array.isArray(group.angles)) return null;
  return group.angles.find((angle) => angle.id === angleId) ?? null;
}

/** Find an angle by zero-based index. Returns null when out of range. */
export function getAngleByIndex(group, index) {
  if (!group || !Array.isArray(group.angles)) return null;
  if (!Number.isInteger(index) || index < 0 || index >= group.angles.length) return null;
  return group.angles[index];
}

/** The designated base (reference) angle object. */
export function getBaseAngle(group) {
  return getAngle(group, group.baseAngleId);
}

/** Active angles in declaration order. */
export function getActiveAngles(group) {
  return group.angles.filter((angle) => angle.active);
}

/**
 * Change an angle's active/muted/offsetFrames state.
 * Deactivating the base angle re-designates the first remaining active angle.
 * Deactivating the last active angle is rejected (throws).
 */
export function setAngleState(group, angleId, patch = {}) {
  const target = getAngle(group, angleId);
  if (!target) fail('UNKNOWN_ANGLE', `no such angle: ${String(angleId)}`);
  if (!patch || typeof patch !== 'object') {
    fail('INVALID_PATCH', 'patch must be an object');
  }

  const nextAngles = group.angles.map((angle) => {
    if (angle.id !== angleId) return { ...angle };
    const next = { ...angle };
    if (patch.active !== undefined) {
      if (typeof patch.active !== 'boolean') {
        fail('INVALID_PATCH', 'patch.active must be a boolean');
      }
      next.active = patch.active;
    }
    if (patch.muted !== undefined) {
      if (typeof patch.muted !== 'boolean') {
        fail('INVALID_PATCH', 'patch.muted must be a boolean');
      }
      next.muted = patch.muted;
    }
    if (patch.offsetFrames !== undefined) {
      if (!Number.isInteger(patch.offsetFrames)) {
        fail('INVALID_PATCH', 'patch.offsetFrames must be an integer');
      }
      next.offsetFrames = patch.offsetFrames;
    }
    if (patch.label !== undefined) {
      next.label = String(patch.label);
    }
    return next;
  });

  let baseAngleId = group.baseAngleId;
  const baseAfter = nextAngles.find((angle) => angle.id === baseAngleId);
  if (!baseAfter || !baseAfter.active) {
    const firstActive = nextAngles.find((angle) => angle.active);
    if (!firstActive) {
      fail('NO_ACTIVE_ANGLE', 'at least one active angle is required');
    }
    baseAngleId = firstActive.id;
  }

  return createMulticamGroup({
    id: group.id,
    angles: nextAngles,
    baseAngleId,
  });
}

/** Designate a new base angle. Must exist and be active. */
export function setBaseAngle(group, angleId) {
  const angle = getAngle(group, angleId);
  if (!angle) fail('UNKNOWN_ANGLE', `no such angle: ${String(angleId)}`);
  if (!angle.active) {
    fail('INACTIVE_ANGLE', `base angle must be active: ${String(angleId)}`);
  }
  return createMulticamGroup({
    id: group.id,
    angles: group.angles,
    baseAngleId: angleId,
  });
}

// ---------------------------------------------------------------------------
// Switch state / cut point / history / undo
// ---------------------------------------------------------------------------

/** Create initial switch state (current angle defaults to the base angle). */
export function createSwitchState(group, options = {}) {
  if (!group || !Array.isArray(group.angles)) {
    fail('INVALID_GROUP', 'group is required');
  }
  let currentAngleId = group.baseAngleId;
  if (options.currentAngleId !== undefined && options.currentAngleId !== null) {
    const angle = getAngle(group, options.currentAngleId);
    if (!angle) {
      fail('UNKNOWN_ANGLE', `no such angle: ${String(options.currentAngleId)}`);
    }
    if (!angle.active) {
      fail('INACTIVE_ANGLE', `current angle must be active: ${String(options.currentAngleId)}`);
    }
    currentAngleId = angle.id;
  }
  return deepFreeze({
    groupId: group.id,
    currentAngleId,
    history: [],
    seq: 0,
  });
}

export function getCurrentAngle(group, state) {
  return getAngle(group, state.currentAngleId);
}

function rejectedSwitch(state, group, options, reason, extra = {}) {
  return {
    state,
    accepted: false,
    ignored: false,
    rejected: true,
    reason,
    cut: null,
    entry: null,
    audio: options.audio
      ? resolveAudioAngle(group, state.currentAngleId, options.audio)
      : null,
    ...extra,
  };
}

/**
 * Switch the active video angle.
 *
 * Options:
 *   playheadFrame (or frame): timeline frame for the cut point (default 0)
 *   playing: default true. When true, `cut` is produced.
 *   audio: optional audio config; when present `audio` resolution is included.
 *
 * Result:
 *   { state, accepted, ignored, rejected, reason, cut, entry, audio }
 * - same angle -> ignored (no history entry, no cut)
 * - inactive angle -> rejected (state unchanged)
 * - unknown angle -> rejected (state unchanged)
 * - cut: { frame, sourceFrame, angleId, previousAngleId, playing }
 *   sourceFrame = frame + selected angle offsetFrames.
 */
export function switchAngle(state, group, angleId, options = {}) {
  const angle = getAngle(group, angleId);
  if (!angle) {
    return rejectedSwitch(state, group, options, SWITCH_REASONS.UNKNOWN_ANGLE);
  }
  if (!angle.active) {
    return rejectedSwitch(state, group, options, SWITCH_REASONS.INACTIVE_ANGLE);
  }
  if (angle.id === state.currentAngleId) {
    return {
      state,
      accepted: false,
      ignored: true,
      rejected: false,
      reason: SWITCH_REASONS.SAME_ANGLE,
      cut: null,
      entry: null,
      audio: options.audio
        ? resolveAudioAngle(group, state.currentAngleId, options.audio)
        : null,
    };
  }

  const frame = normalizeFrame(
    options.playheadFrame !== undefined ? options.playheadFrame : (options.frame ?? 0),
    'playheadFrame',
  );
  const playing = options.playing !== false;
  const sourceFrame = frame + angle.offsetFrames;
  const previousAngleId = state.currentAngleId;

  const entry = {
    seq: state.seq + 1,
    fromAngleId: previousAngleId,
    toAngleId: angle.id,
    frame,
    sourceFrame,
    playing,
  };

  const cut = playing
    ? {
        frame,
        sourceFrame,
        angleId: angle.id,
        previousAngleId,
        playing: true,
      }
    : null;

  const nextState = deepFreeze({
    groupId: state.groupId,
    currentAngleId: angle.id,
    history: [...state.history, entry],
    seq: state.seq + 1,
  });

  return {
    state: nextState,
    accepted: true,
    ignored: false,
    rejected: false,
    reason: null,
    cut,
    entry,
    audio: options.audio ? resolveAudioAngle(group, angle.id, options.audio) : null,
  };
}

/**
 * Determine the undo target: most recent history entry whose from-angle still
 * exists and is active. Returns the entry or null.
 */
export function getUndoEntry(state, group) {
  if (!state || !Array.isArray(state.history)) return null;
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    const entry = state.history[i];
    if (entry.fromAngleId === entry.toAngleId) continue;
    const fromAngle = getAngle(group, entry.fromAngleId);
    if (fromAngle && fromAngle.active) return entry;
  }
  return null;
}

/** Convenience predicate for UI undo button state. */
export function canUndoSwitch(state, group) {
  return getUndoEntry(state, group) !== null;
}

/**
 * Undo the most recent undoable switch. Restores the previous angle and trims
 * history up to and including the undone entry.
 */
export function undoSwitch(state, group, options = {}) {
  const entry = getUndoEntry(state, group);
  if (!entry) {
    return {
      state,
      undone: false,
      reason: SWITCH_REASONS.NO_UNDO_TARGET,
      entry: null,
      restoredAngleId: null,
      audio: options.audio
        ? resolveAudioAngle(group, state.currentAngleId, options.audio)
        : null,
    };
  }
  let targetIndex = -1;
  for (let i = state.history.length - 1; i >= 0; i -= 1) {
    if (state.history[i].seq === entry.seq) {
      targetIndex = i;
      break;
    }
  }
  const nextHistory = targetIndex >= 0 ? state.history.slice(0, targetIndex) : state.history;
  const nextState = deepFreeze({
    groupId: state.groupId,
    currentAngleId: entry.fromAngleId,
    history: nextHistory,
    seq: state.seq,
  });

  return {
    state: nextState,
    undone: true,
    reason: null,
    entry,
    restoredAngleId: entry.fromAngleId,
    audio: options.audio
      ? resolveAudioAngle(group, entry.fromAngleId, options.audio)
      : null,
  };
}

// ---------------------------------------------------------------------------
// Audio follow rules
// ---------------------------------------------------------------------------

/** Normalize/create an audio config (mode defaults to follow). */
export function createAudioConfig(input = {}) {
  if (!input || typeof input !== 'object') {
    fail('INVALID_AUDIO_CONFIG', 'audio config must be an object');
  }
  const mode = input.mode === undefined ? AUDIO_MODES.FOLLOW : input.mode;
  if (mode !== AUDIO_MODES.FOLLOW && mode !== AUDIO_MODES.FIXED) {
    fail('INVALID_AUDIO_MODE', `unsupported audio mode: ${String(mode)}`);
  }
  let fixedAngleId = input.fixedAngleId === undefined ? null : input.fixedAngleId;
  if (fixedAngleId !== null && !isValidId(fixedAngleId)) {
    fail('INVALID_AUDIO_CONFIG', 'fixedAngleId must be a valid angle id or null');
  }
  if (mode === AUDIO_MODES.FIXED && fixedAngleId === null) {
    fail('INVALID_AUDIO_CONFIG', 'fixed mode requires fixedAngleId');
  }
  return deepFreeze({ mode, fixedAngleId });
}

function pickFallbackAngle(group) {
  const base = getBaseAngle(group);
  if (base && base.active && !base.muted) return base;
  const candidate = group.angles.find((angle) => angle.active && !angle.muted);
  return candidate ?? null;
}

/**
 * Resolve which angle supplies audio.
 *
 * - follow mode: audio follows the current video angle.
 * - fixed mode: audio stays on fixedAngleId.
 * - muted angle conflict: falls back to the base angle if active & unmuted,
 *   otherwise the first active & unmuted angle. If none exist, angleId is null.
 *
 * Returns { angleId, requestedAngleId, mode, source, muted, conflict,
 *           fallbackUsed, reason }.
 */
export function resolveAudioAngle(group, currentAngleId, audioInput = {}) {
  const audio = createAudioConfig(audioInput);
  const requestedAngleId =
    audio.mode === AUDIO_MODES.FIXED ? audio.fixedAngleId : currentAngleId;
  const requested = getAngle(group, requestedAngleId);

  const baseResult = {
    requestedAngleId,
    mode: audio.mode,
    source: audio.mode,
  };

  if (!requested) {
    const fallback = pickFallbackAngle(group);
    return {
      ...baseResult,
      angleId: fallback ? fallback.id : null,
      muted: false,
      conflict: true,
      fallbackUsed: Boolean(fallback),
      reason: SWITCH_REASONS.UNKNOWN_ANGLE,
    };
  }

  if (!requested.active) {
    const fallback = pickFallbackAngle(group);
    return {
      ...baseResult,
      angleId: fallback ? fallback.id : null,
      muted: false,
      conflict: true,
      fallbackUsed: Boolean(fallback),
      reason: SWITCH_REASONS.INACTIVE_ANGLE,
    };
  }

  if (requested.muted) {
    const fallback = pickFallbackAngle(group);
    if (fallback) {
      return {
        ...baseResult,
        angleId: fallback.id,
        muted: false,
        conflict: true,
        fallbackUsed: true,
        reason: SWITCH_REASONS.MUTED_ANGLE,
      };
    }
    return {
      ...baseResult,
      angleId: null,
      muted: true,
      conflict: true,
      fallbackUsed: false,
      reason: SWITCH_REASONS.ALL_MUTED,
    };
  }

  return {
    ...baseResult,
    angleId: requested.id,
    muted: false,
    conflict: false,
    fallbackUsed: false,
    reason: null,
  };
}

/**
 * Change the audio mode and compute the angle that will actually supply audio.
 *
 * Input: group, current audio config, { mode, fixedAngleId?, currentAngleId? }
 * Returns { config, applied, changed }.
 */
export function setAudioMode(group, audioInput, next = {}) {
  if (!next || typeof next !== 'object') {
    fail('INVALID_AUDIO_CONFIG', 'next audio config must be an object');
  }
  const previous = createAudioConfig(audioInput ?? {});
  const mode = next.mode === undefined ? previous.mode : next.mode;
  if (mode !== AUDIO_MODES.FOLLOW && mode !== AUDIO_MODES.FIXED) {
    fail('INVALID_AUDIO_MODE', `unsupported audio mode: ${String(mode)}`);
  }

  let fixedAngleId =
    next.fixedAngleId !== undefined ? next.fixedAngleId : previous.fixedAngleId;

  if (mode === AUDIO_MODES.FIXED) {
    if (fixedAngleId === null || fixedAngleId === undefined) {
      fixedAngleId = next.currentAngleId ?? group.baseAngleId;
    }
    if (!getAngle(group, fixedAngleId)) {
      fail('UNKNOWN_ANGLE', `fixedAngleId does not match any angle: ${String(fixedAngleId)}`);
    }
  } else if (fixedAngleId !== null && fixedAngleId !== undefined) {
    if (!isValidId(fixedAngleId)) {
      fail('INVALID_AUDIO_CONFIG', 'fixedAngleId must be a valid angle id or null');
    }
  } else {
    fixedAngleId = null;
  }

  const config = createAudioConfig({ mode, fixedAngleId });
  const currentAngleId = next.currentAngleId ?? group.baseAngleId;
  const applied = resolveAudioAngle(group, currentAngleId, config);
  const changed =
    previous.mode !== config.mode || previous.fixedAngleId !== config.fixedAngleId;

  return { config, applied, changed };
}

// ---------------------------------------------------------------------------
// Angle grid layout / keyboard number key mapping
// ---------------------------------------------------------------------------

/**
 * Compute grid rows/cols for an angle count (2..9).
 * cols = ceil(sqrt(count)), rows = ceil(count / cols).
 */
export function computeGridLayout(count) {
  if (!Number.isInteger(count) || count < MIN_ANGLES || count > MAX_ANGLES) {
    fail('INVALID_ANGLE_COUNT', `angle count must be ${MIN_ANGLES}..${MAX_ANGLES}`);
  }
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  return deepFreeze({ count, rows, cols });
}

/**
 * Build angle grid cells with selection highlight and recording indicator.
 *
 * Options:
 *   currentAngleId (or selectedAngleId): highlighted angle
 *   recordingAngleId: angle with recording indicator
 *   recording: when true and recordingAngleId is omitted, highlight the selected angle
 */
export function buildAngleGrid(group, options = {}) {
  if (!group || !Array.isArray(group.angles)) {
    fail('INVALID_GROUP', 'group is required');
  }
  const layout = computeGridLayout(group.angles.length);
  const selectedAngleId =
    options.currentAngleId !== undefined
      ? options.currentAngleId
      : (options.selectedAngleId ?? null);
  const recordingAngleId =
    options.recordingAngleId !== undefined
      ? options.recordingAngleId
      : (options.recording ? selectedAngleId : null);

  const cells = group.angles.map((angle, index) => ({
    index,
    angleId: angle.id,
    label: angle.label,
    row: Math.floor(index / layout.cols),
    col: index % layout.cols,
    hotkey: String(index + 1),
    selected: angle.id === selectedAngleId,
    recording: angle.id === recordingAngleId,
    active: angle.active,
    muted: angle.muted,
  }));

  return deepFreeze({
    rows: layout.rows,
    cols: layout.cols,
    count: layout.count,
    cells,
  });
}

/**
 * Map a keyboard number key to an angle.
 * Accepts '1'..'9', 'Digit1'..'Digit9', 'Numpad1'..'Numpad9', or number 0..9.
 *
 * Returns { key, number, index, angleId, valid, reason }.
 * - out of range (0, or > angle count) -> valid:false, reason:'out-of-range'
 * - non-number key -> valid:false, reason:'not-a-number-key'
 */
export function mapNumberKeyToAngle(group, key) {
  if (!group || !Array.isArray(group.angles)) {
    fail('INVALID_GROUP', 'group is required');
  }
  let number = null;
  if (typeof key === 'number' && Number.isInteger(key) && key >= 0 && key <= 9) {
    number = key;
  } else if (typeof key === 'string') {
    const match = /^(?:Digit|Numpad)?([0-9])$/.exec(key.trim());
    if (match) number = Number(match[1]);
  }

  if (number === null) {
    return deepFreeze({
      key,
      number: null,
      index: null,
      angleId: null,
      valid: false,
      reason: SWITCH_REASONS.NOT_A_NUMBER_KEY,
    });
  }

  const index = number - 1;
  if (index < 0 || index >= group.angles.length) {
    return deepFreeze({
      key,
      number,
      index,
      angleId: null,
      valid: false,
      reason: SWITCH_REASONS.OUT_OF_RANGE,
    });
  }

  const angle = group.angles[index];
  return deepFreeze({
    key,
    number,
    index,
    angleId: angle.id,
    valid: true,
    reason: null,
  });
}

/**
 * Select an angle by keyboard number key and run switchAngle.
 * Out-of-range / non-number keys are rejected without changing state.
 * Inactive mapped angles are rejected by switchAngle.
 */
export function selectAngleByKey(state, group, key, options = {}) {
  const mapping = mapNumberKeyToAngle(group, key);
  if (!mapping.valid) {
    const result = rejectedSwitch(state, group, options, mapping.reason);
    return { ...result, key: mapping.key, keyInfo: mapping };
  }
  const result = switchAngle(state, group, mapping.angleId, options);
  return { ...result, key: mapping.key, keyInfo: mapping };
}
