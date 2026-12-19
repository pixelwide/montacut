// MontaCut timeline A-B loop range pure state module.
// DOM-free, I/O-free, platform-free ESM. All transitions are pure and return
// new frozen states. Times are milliseconds in [0, projectDurationMs].

export const TIMELINE_AB_LOOP_SCHEMA_VERSION = 1;
export const TIMELINE_AB_LOOP_RECIPE_VERSION = 1;
export const AB_LOOP_POINT_ORDER_POLICIES = Object.freeze(['sort', 'reject']);
export const DEFAULT_AB_LOOP_POINT_ORDER_POLICY = 'sort';
export const DEFAULT_AB_LOOP_MIN_RANGE_MS = 100;
export const DEFAULT_AB_LOOP_SNAP_TOLERANCE_MS = 120;

// Icon-centric UI contract: hosts map these keys to their own icon set.
export const TIMELINE_AB_LOOP_ICONS = Object.freeze({
  REPEAT_ON: 'repeat',
  REPEAT_OFF: 'repeat-off',
  POINT_A: 'mark-a',
  POINT_B: 'mark-b',
  SNAP: 'magnet',
  IMPORT_SELECTION: 'selection-range',
  CLEAR: 'x',
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNonNegNum = (v) => isFiniteNum(v) && v >= 0;
const isBool = (v) => typeof v === 'boolean';
const isPolicy = (v) => AB_LOOP_POINT_ORDER_POLICIES.includes(v);

const failType = (msg) => { throw new TypeError(msg); };
const failRange = (msg) => { throw new RangeError(msg); };
const failSyntax = (msg) => { throw new SyntaxError(msg); };

function assertTimeMs(value, name, durationMs) {
  if (!isFiniteNum(value)) failRange(`${name} must be a finite number`);
  if (value < 0) failRange(`${name} must be >= 0`);
  if (value > durationMs) failRange(`${name} must be <= projectDurationMs (${durationMs})`);
  return value;
}

function assertBool(value, name) {
  if (!isBool(value)) failType(`${name} must be a boolean`);
  return value;
}

function assertOptionalTimeMs(value, name, durationMs) {
  if (value == null) return null;
  return assertTimeMs(value, name, durationMs);
}

function normalizeState(raw) {
  if (!isObj(raw)) failType('state must be an object');
  if (raw.version !== TIMELINE_AB_LOOP_SCHEMA_VERSION) {
    failRange(`unsupported timeline ab loop state version: ${String(raw.version)}`);
  }
  if (!isFiniteNum(raw.projectDurationMs) || raw.projectDurationMs <= 0) {
    failRange('projectDurationMs must be a finite number > 0');
  }
  const duration = raw.projectDurationMs;
  if (!isFiniteNum(raw.minRangeMs) || raw.minRangeMs <= 0) {
    failRange('minRangeMs must be a finite number > 0');
  }
  if (!isPolicy(raw.pointOrderPolicy)) {
    failRange(`invalid pointOrderPolicy: ${String(raw.pointOrderPolicy)}`);
  }
  let pointA = assertOptionalTimeMs(raw.pointA, 'pointA', duration);
  let pointB = assertOptionalTimeMs(raw.pointB, 'pointB', duration);
  if (pointA != null && pointB != null) {
    if (pointA === pointB) failRange('pointA and pointB must differ');
    if (pointA > pointB) {
      if (raw.pointOrderPolicy === 'reject') failRange('pointA must be < pointB');
      [pointA, pointB] = [pointB, pointA];
    }
    if (pointB - pointA < raw.minRangeMs) {
      failRange(`range must be at least minRangeMs (${raw.minRangeMs})`);
    }
  }
  if (!isBool(raw.enabled)) failType('enabled must be a boolean');
  if (raw.enabled && (pointA == null || pointB == null)) {
    failRange('enabled loop requires both pointA and pointB');
  }
  if (!isBool(raw.snapToClipEdges)) failType('snapToClipEdges must be a boolean');
  if (!isNonNegNum(raw.playheadMs)) {
    failRange('playheadMs must be a finite non-negative number');
  }
  assertTimeMs(raw.playheadMs, 'playheadMs', duration);
  if (!Number.isInteger(raw.loopCount) || raw.loopCount < 0) {
    failRange('loopCount must be an integer >= 0');
  }
  return Object.freeze({
    version: TIMELINE_AB_LOOP_SCHEMA_VERSION,
    projectDurationMs: duration,
    minRangeMs: raw.minRangeMs,
    pointOrderPolicy: raw.pointOrderPolicy,
    pointA,
    pointB,
    enabled: raw.enabled,
    snapToClipEdges: raw.snapToClipEdges,
    playheadMs: raw.playheadMs,
    loopCount: raw.loopCount,
  });
}

export function createTimelineAbLoopState({
  projectDurationMs,
  minRangeMs = DEFAULT_AB_LOOP_MIN_RANGE_MS,
  pointOrderPolicy = DEFAULT_AB_LOOP_POINT_ORDER_POLICY,
  pointA = null,
  pointB = null,
  enabled = false,
  snapToClipEdges = false,
  playheadMs = 0,
  loopCount = 0,
} = {}) {
  if (!isFiniteNum(projectDurationMs) || projectDurationMs <= 0) {
    failRange('projectDurationMs must be a finite number > 0');
  }
  return normalizeState({
    version: TIMELINE_AB_LOOP_SCHEMA_VERSION,
    projectDurationMs,
    minRangeMs,
    pointOrderPolicy,
    pointA,
    pointB,
    enabled,
    snapToClipEdges,
    playheadMs,
    loopCount,
  });
}

export const normalizeTimelineAbLoopState = normalizeState;

export function getAbLoopRange(state) {
  const s = normalizeState(state);
  const ready = s.pointA != null && s.pointB != null;
  return Object.freeze({
    ready,
    hasA: s.pointA != null,
    hasB: s.pointB != null,
    startMs: ready ? s.pointA : null,
    endMs: ready ? s.pointB : null,
    durationMs: ready ? s.pointB - s.pointA : null,
  });
}

function keepPlayheadInRange(next) {
  if (!next.enabled || next.pointA == null || next.pointB == null) return next;
  if (next.playheadMs < next.pointA || next.playheadMs > next.pointB) {
    return Object.freeze({ ...next, playheadMs: next.pointA });
  }
  return next;
}

function applyRangePoints(state, aMs, bMs) {
  const s = normalizeState(state);
  assertTimeMs(aMs, 'aMs', s.projectDurationMs);
  assertTimeMs(bMs, 'bMs', s.projectDurationMs);
  if (aMs === bMs) failRange('pointA and pointB must differ');
  if (aMs > bMs) {
    if (s.pointOrderPolicy === 'reject') failRange('pointA must be < pointB');
    [aMs, bMs] = [bMs, aMs];
  }
  if (bMs - aMs < s.minRangeMs) {
    failRange(`range must be at least minRangeMs (${s.minRangeMs})`);
  }
  const next = Object.freeze({
    ...s,
    pointA: aMs,
    pointB: bMs,
    loopCount: 0,
  });
  return keepPlayheadInRange(next);
}

export function setAbLoopRange(state, aMs, bMs) {
  return applyRangePoints(state, aMs, bMs);
}

export function setLoopPointA(state, timeMs) {
  const s = normalizeState(state);
  assertTimeMs(timeMs, 'pointA', s.projectDurationMs);
  if (s.pointB == null) {
    return Object.freeze({ ...s, pointA: timeMs, loopCount: 0 });
  }
  if (timeMs === s.pointB) failRange('pointA and pointB must differ');
  let a = timeMs;
  let b = s.pointB;
  if (a > b) {
    if (s.pointOrderPolicy === 'reject') failRange('pointA must be < pointB');
    [a, b] = [b, a];
  }
  if (b - a < s.minRangeMs) {
    failRange(`range must be at least minRangeMs (${s.minRangeMs})`);
  }
  const next = Object.freeze({ ...s, pointA: a, pointB: b, loopCount: 0 });
  return keepPlayheadInRange(next);
}

export function setLoopPointB(state, timeMs) {
  const s = normalizeState(state);
  assertTimeMs(timeMs, 'pointB', s.projectDurationMs);
  if (s.pointA == null) {
    return Object.freeze({ ...s, pointB: timeMs, loopCount: 0 });
  }
  if (timeMs === s.pointA) failRange('pointA and pointB must differ');
  let a = s.pointA;
  let b = timeMs;
  if (b < a) {
    if (s.pointOrderPolicy === 'reject') failRange('pointA must be < pointB');
    [a, b] = [b, a];
  }
  if (b - a < s.minRangeMs) {
    failRange(`range must be at least minRangeMs (${s.minRangeMs})`);
  }
  const next = Object.freeze({ ...s, pointA: a, pointB: b, loopCount: 0 });
  return keepPlayheadInRange(next);
}

export function clearLoopPointA(state) {
  const s = normalizeState(state);
  return Object.freeze({
    ...s,
    pointA: null,
    enabled: false,
    loopCount: 0,
  });
}

export function clearLoopPointB(state) {
  const s = normalizeState(state);
  return Object.freeze({
    ...s,
    pointB: null,
    enabled: false,
    loopCount: 0,
  });
}

export function clearAbLoopRange(state) {
  const s = normalizeState(state);
  return Object.freeze({
    ...s,
    pointA: null,
    pointB: null,
    enabled: false,
    loopCount: 0,
  });
}

export function setAbLoopEnabled(state, enabled) {
  const s = normalizeState(state);
  assertBool(enabled, 'enabled');
  if (!enabled) {
    if (!s.enabled) return s;
    return Object.freeze({ ...s, enabled: false });
  }
  if (s.pointA == null || s.pointB == null) {
    failRange('cannot enable loop without both pointA and pointB');
  }
  let next = { ...s, enabled: true };
  if (next.playheadMs < s.pointA || next.playheadMs > s.pointB) {
    next.playheadMs = s.pointA;
  }
  if (next.playheadMs === s.playheadMs && s.enabled) return s;
  return Object.freeze(next);
}

export function toggleAbLoopEnabled(state) {
  const s = normalizeState(state);
  return setAbLoopEnabled(s, !s.enabled);
}

export function setAbLoopPlayhead(state, playheadMs) {
  const s = normalizeState(state);
  assertTimeMs(playheadMs, 'playheadMs', s.projectDurationMs);
  if (s.playheadMs === playheadMs) return s;
  return Object.freeze({ ...s, playheadMs });
}

// Pure loop transition: when enabled and the playhead moves past B, snap back
// to A and count one completed loop. Exactly at B is not yet a loop.
export function applyAbLoopPlayhead(state, playheadMs) {
  const s = normalizeState(state);
  assertTimeMs(playheadMs, 'playheadMs', s.projectDurationMs);
  if (!s.enabled || s.pointA == null || s.pointB == null) {
    if (s.playheadMs === playheadMs) return s;
    return Object.freeze({ ...s, playheadMs });
  }
  if (playheadMs > s.pointB) {
    return Object.freeze({
      ...s,
      playheadMs: s.pointA,
      loopCount: s.loopCount + 1,
    });
  }
  if (s.playheadMs === playheadMs) return s;
  return Object.freeze({ ...s, playheadMs });
}

export function setAbLoopSnapEnabled(state, enabled) {
  const s = normalizeState(state);
  assertBool(enabled, 'enabled');
  if (s.snapToClipEdges === enabled) return s;
  return Object.freeze({ ...s, snapToClipEdges: enabled });
}

export function snapTimeToClipEdges(
  timeMs,
  clipEdges,
  toleranceMs = DEFAULT_AB_LOOP_SNAP_TOLERANCE_MS,
) {
  if (!isNonNegNum(timeMs)) failRange('timeMs must be a finite non-negative number');
  if (!Array.isArray(clipEdges)) failType('clipEdges must be an array');
  if (!isNonNegNum(toleranceMs)) failRange('toleranceMs must be a finite non-negative number');
  let nearest = null;
  let nearestDist = Infinity;
  for (const [i, edge] of clipEdges.entries()) {
    if (!isNonNegNum(edge)) {
      failRange(`clipEdges[${i}] must be a finite non-negative number`);
    }
    const dist = Math.abs(edge - timeMs);
    if (dist < nearestDist || (dist === nearestDist && nearest != null && edge < nearest)) {
      nearest = edge;
      nearestDist = dist;
    }
  }
  if (nearest == null || nearestDist > toleranceMs) return timeMs;
  return nearest;
}

export function captureAbLoopFromSelection(state, selection, options = {}) {
  const s = normalizeState(state);
  if (!isObj(selection)) failType('selection must be an object');
  const startMs = assertTimeMs(selection.startMs, 'selection.startMs', s.projectDurationMs);
  const endMs = assertTimeMs(selection.endMs, 'selection.endMs', s.projectDurationMs);
  if (!isObj(options)) failType('options must be an object');
  let a = startMs;
  let b = endMs;
  if (s.snapToClipEdges && options.clipEdges !== undefined) {
    if (!Array.isArray(options.clipEdges)) failType('clipEdges must be an array');
    for (const [i, edge] of options.clipEdges.entries()) {
      if (!isNonNegNum(edge)) {
        failRange(`clipEdges[${i}] must be a finite non-negative number`);
      }
      if (edge > s.projectDurationMs) {
        failRange(`clipEdges[${i}] must be <= projectDurationMs (${s.projectDurationMs})`);
      }
    }
    const tolerance = options.snapToleranceMs === undefined
      ? DEFAULT_AB_LOOP_SNAP_TOLERANCE_MS
      : options.snapToleranceMs;
    if (!isNonNegNum(tolerance)) {
      failRange('snapToleranceMs must be a finite non-negative number');
    }
    a = snapTimeToClipEdges(a, options.clipEdges, tolerance);
    b = snapTimeToClipEdges(b, options.clipEdges, tolerance);
  }
  return applyRangePoints(s, a, b);
}

export function getAbLoopUiModel(state) {
  const s = normalizeState(state);
  const range = getAbLoopRange(s);
  const ready = range.ready;
  const status = s.enabled ? 'looping' : ready ? 'ready' : 'incomplete';
  return Object.freeze({
    version: s.version,
    status,
    enabled: s.enabled,
    playheadMs: s.playheadMs,
    loopCount: s.loopCount,
    toggle: Object.freeze({
      icon: s.enabled ? TIMELINE_AB_LOOP_ICONS.REPEAT_ON : TIMELINE_AB_LOOP_ICONS.REPEAT_OFF,
      active: s.enabled,
      disabled: !ready,
    }),
    markers: Object.freeze({
      a: Object.freeze({
        icon: TIMELINE_AB_LOOP_ICONS.POINT_A,
        set: s.pointA != null,
        timeMs: s.pointA,
      }),
      b: Object.freeze({
        icon: TIMELINE_AB_LOOP_ICONS.POINT_B,
        set: s.pointB != null,
        timeMs: s.pointB,
      }),
    }),
    range: Object.freeze({
      ready,
      startMs: range.startMs,
      endMs: range.endMs,
      durationMs: range.durationMs,
      startRatio: ready ? range.startMs / s.projectDurationMs : null,
      endRatio: ready ? range.endMs / s.projectDurationMs : null,
    }),
    snap: Object.freeze({
      icon: TIMELINE_AB_LOOP_ICONS.SNAP,
      active: s.snapToClipEdges,
    }),
    actions: Object.freeze({
      importSelection: Object.freeze({ icon: TIMELINE_AB_LOOP_ICONS.IMPORT_SELECTION }),
      clear: Object.freeze({
        icon: TIMELINE_AB_LOOP_ICONS.CLEAR,
        disabled: s.pointA == null && s.pointB == null,
      }),
    }),
  });
}

export function serializeAbLoopState(state) {
  const s = normalizeState(state);
  return JSON.stringify({
    version: s.version,
    projectDurationMs: s.projectDurationMs,
    minRangeMs: s.minRangeMs,
    pointOrderPolicy: s.pointOrderPolicy,
    pointA: s.pointA,
    pointB: s.pointB,
    enabled: s.enabled,
    snapToClipEdges: s.snapToClipEdges,
    playheadMs: s.playheadMs,
    loopCount: s.loopCount,
  });
}

export function parseAbLoopState(json) {
  let raw;
  if (typeof json === 'string') {
    try {
      raw = JSON.parse(json);
    } catch {
      failSyntax('invalid timeline ab loop JSON');
    }
  } else if (isObj(json)) {
    raw = json;
  } else {
    failType('timeline ab loop state must be a JSON string or object');
  }
  if (!isObj(raw)) failType('timeline ab loop state must be an object');
  return normalizeState(raw);
}

// AI/API command surface. Mirrors the UI transitions exactly.
export function executeAbLoopCommand(state, command) {
  const s = normalizeState(state);
  if (!isObj(command)) failType('command must be an object');
  switch (command.type) {
    case 'setPointA': return setLoopPointA(s, command.timeMs);
    case 'setPointB': return setLoopPointB(s, command.timeMs);
    case 'clearPointA': return clearLoopPointA(s);
    case 'clearPointB': return clearLoopPointB(s);
    case 'clearRange': return clearAbLoopRange(s);
    case 'setRange': return setAbLoopRange(s, command.aMs, command.bMs);
    case 'setEnabled': return setAbLoopEnabled(s, command.enabled);
    case 'enableLoop': return setAbLoopEnabled(s, true);
    case 'disableLoop': return setAbLoopEnabled(s, false);
    case 'toggleLoop': return toggleAbLoopEnabled(s);
    case 'setSnap':
    case 'setSnapToClipEdges': return setAbLoopSnapEnabled(s, command.enabled);
    case 'captureSelection':
      return captureAbLoopFromSelection(s, command.selection, {
        clipEdges: command.clipEdges,
        snapToleranceMs: command.snapToleranceMs,
      });
    case 'setPlayhead': return setAbLoopPlayhead(s, command.playheadMs);
    case 'applyPlayhead': return applyAbLoopPlayhead(s, command.playheadMs);
    default: failRange(`unknown command type: ${String(command.type)}`);
  }
}

export function runAbLoopRecipe(state, recipe) {
  let raw = recipe;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      failSyntax('invalid timeline ab loop recipe JSON');
    }
  }
  let steps;
  if (Array.isArray(raw)) {
    steps = raw;
  } else if (isObj(raw)) {
    if (raw.version !== undefined && raw.version !== TIMELINE_AB_LOOP_RECIPE_VERSION) {
      failRange(`unsupported timeline ab loop recipe version: ${String(raw.version)}`);
    }
    if (!Array.isArray(raw.steps)) failType('recipe.steps must be an array');
    steps = raw.steps;
  } else {
    failType('recipe must be an object, array, or JSON string');
  }
  let next = normalizeState(state);
  for (const [i, step] of steps.entries()) {
    if (!isObj(step)) failType(`steps[${i}] must be an object`);
    next = executeAbLoopCommand(next, step);
  }
  return next;
}
