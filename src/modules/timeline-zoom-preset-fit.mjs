// MontaCut timeline zoom presets / fit-to-view pure module.
// No DOM, no I/O, no platform APIs. Times are seconds, positions/sizes are CSS px.
// Every state transition returns a new JSON-serializable object.

export const TIMELINE_ZOOM_VERSION = 1;
export const DEFAULT_ZOOM_VIEWPORT_WIDTH_PX = 1000;
export const DEFAULT_ZOOM_STEP_FACTOR = 1.25;
export const CUSTOM_ZOOM_PRESET_ID = 'custom';

export const ZOOM_PRESETS = Object.freeze([
  Object.freeze({ id: 'all', label: '전체', spanSec: null }),
  Object.freeze({ id: '1m', label: '1분', spanSec: 60 }),
  Object.freeze({ id: '30s', label: '30초', spanSec: 30 }),
  Object.freeze({ id: '10s', label: '10초', spanSec: 10 }),
  Object.freeze({ id: '1s', label: '1초', spanSec: 1 }),
]);

export const ZOOM_PRESET_IDS = Object.freeze(ZOOM_PRESETS.map((preset) => preset.id));

export const ZOOM_BLOCK_REASONS = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_COMMAND: 'INVALID_COMMAND',
  UNKNOWN_COMMAND: 'UNKNOWN_COMMAND',
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_RECIPE: 'INVALID_RECIPE',
});

const EPS = 1e-9;
const PRESET_BY_ID = new Map(ZOOM_PRESETS.map((preset) => [preset.id, preset]));
const FIXED_PRESET_IDS = new Set(ZOOM_PRESET_IDS);
const STATE_PRESET_IDS = new Set([...ZOOM_PRESET_IDS, CUSTOM_ZOOM_PRESET_ID]);

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function assertFinite(value, label) {
  if (typeof value !== 'number') {
    throw new TypeError(`${label}: number required`);
  }
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label}: finite number required`);
  }
  return value;
}

function assertPositive(value, label) {
  assertFinite(value, label);
  if (value <= 0) {
    throw new RangeError(`${label}: must be > 0`);
  }
  return value;
}

function assertNonNegative(value, label) {
  assertFinite(value, label);
  if (value < 0) {
    throw new RangeError(`${label}: must be >= 0`);
  }
  return value;
}

function requireOptions(options, label) {
  if (!isPlainObject(options)) {
    throw new TypeError(`${label}: options object required`);
  }
  return options;
}

function assertPlayhead(playheadSec, projectDurationSec) {
  const playhead = assertFinite(playheadSec, 'playheadSec');
  if (playhead < -EPS || playhead > projectDurationSec + EPS) {
    throw new RangeError(`playheadSec: out of range 0..${projectDurationSec}`);
  }
  return Math.min(projectDurationSec, Math.max(0, playhead));
}

function normalizeTimeRange(range, projectDurationSec, label = 'range') {
  if (!isPlainObject(range)) {
    throw new TypeError(`${label}: range object required`);
  }
  let startSec = assertFinite(range.startSec, `${label}.startSec`);
  let endSec = assertFinite(range.endSec, `${label}.endSec`);
  if (startSec < -EPS || endSec < -EPS) {
    throw new RangeError(`${label}: times must be >= 0`);
  }
  if (startSec > projectDurationSec + EPS || endSec > projectDurationSec + EPS) {
    throw new RangeError(`${label}: times must be <= projectDurationSec (${projectDurationSec})`);
  }
  if (startSec > endSec) {
    [startSec, endSec] = [endSec, startSec];
  }
  startSec = Math.min(projectDurationSec, Math.max(0, startSec));
  endSec = Math.min(projectDurationSec, Math.max(0, endSec));
  if (!(endSec > startSec)) {
    throw new RangeError(`${label}: duration must be > 0`);
  }
  return { startSec, endSec };
}

/** Look up a built-in zoom preset by id. */
export function getZoomPreset(presetId) {
  if (typeof presetId !== 'string') {
    throw new TypeError('presetId: string required');
  }
  const preset = PRESET_BY_ID.get(presetId);
  if (!preset) {
    throw new RangeError(`presetId: unknown preset "${presetId}"`);
  }
  return preset;
}

/** Visible span in seconds for a preset. "all" follows the project duration. */
export function getPresetSpanSec(presetId, projectDurationSec) {
  const preset = getZoomPreset(presetId);
  const duration = assertPositive(projectDurationSec, 'projectDurationSec');
  return preset.spanSec === null ? duration : preset.spanSec;
}

/** Pick the nearest preset to the current visible span (absolute seconds, preset order tie-break). */
export function findNearestZoomPreset(visibleSpanSec, projectDurationSec) {
  const span = assertPositive(visibleSpanSec, 'visibleSpanSec');
  const duration = assertPositive(projectDurationSec, 'projectDurationSec');
  let best = null;
  for (const preset of ZOOM_PRESETS) {
    const targetSpan = preset.spanSec === null ? duration : preset.spanSec;
    const distance = Math.abs(span - targetSpan);
    if (!best || distance < best.distance - EPS) {
      best = { id: preset.id, distance };
    }
  }
  return best.id;
}

export function computeMaxScrollPx(pxPerSec, viewportWidthPx, projectDurationSec) {
  const pps = assertPositive(pxPerSec, 'pxPerSec');
  const width = assertPositive(viewportWidthPx, 'viewportWidthPx');
  const duration = assertPositive(projectDurationSec, 'projectDurationSec');
  return Math.max(0, duration * pps - width);
}

export function clampZoomScrollPx(scrollPx, pxPerSec, viewportWidthPx, projectDurationSec) {
  const scroll = assertFinite(scrollPx, 'scrollPx');
  const maxScroll = computeMaxScrollPx(pxPerSec, viewportWidthPx, projectDurationSec);
  return Math.min(maxScroll, Math.max(0, scroll));
}

/** Fit the whole project into the viewport (px/sec + scroll 0). */
export function computeFitAllZoom(options = {}) {
  const opts = requireOptions(options, 'computeFitAllZoom');
  const duration = assertPositive(opts.projectDurationSec, 'projectDurationSec');
  const width = assertPositive(opts.viewportWidthPx, 'viewportWidthPx');
  return {
    pxPerSec: width / duration,
    scrollPx: 0,
    visibleSpanSec: duration,
    presetId: 'all',
  };
}

/** Fit a selected time range into the viewport with optional horizontal padding. */
export function computeFitRangeZoom(range, options = {}) {
  const opts = requireOptions(options, 'computeFitRangeZoom');
  const duration = assertPositive(opts.projectDurationSec, 'projectDurationSec');
  const width = assertPositive(opts.viewportWidthPx, 'viewportWidthPx');
  const paddingPx =
    opts.paddingPx === undefined ? 0 : assertNonNegative(opts.paddingPx, 'paddingPx');
  const { startSec, endSec } = normalizeTimeRange(range, duration);
  const effectiveWidth = width - paddingPx * 2;
  if (effectiveWidth <= 0) {
    throw new RangeError('paddingPx: leaves no usable viewport width');
  }
  const rangeSpanSec = endSec - startSec;
  const pxPerSec = effectiveWidth / rangeSpanSec;
  const maxScroll = Math.max(0, duration * pxPerSec - width);
  const rawScrollPx = startSec * pxPerSec - paddingPx;
  const scrollPx = Math.min(maxScroll, Math.max(0, rawScrollPx));
  const isAll =
    paddingPx === 0 && startSec <= EPS && endSec >= duration - EPS;
  return {
    pxPerSec,
    scrollPx,
    visibleSpanSec: width / pxPerSec,
    rangeStartSec: startSec,
    rangeEndSec: endSec,
    rangeSpanSec,
    presetId: isAll ? 'all' : CUSTOM_ZOOM_PRESET_ID,
  };
}

/** Union bounds of clip ranges. Rejects null entries, negative starts and non-positive lengths. */
export function computeBoundingClipRange(clips) {
  if (!Array.isArray(clips)) {
    throw new TypeError('clips: array required');
  }
  if (clips.length === 0) {
    throw new RangeError('clips: at least one clip required');
  }
  let startSec = Infinity;
  let endSec = -Infinity;
  for (let index = 0; index < clips.length; index += 1) {
    const clip = clips[index];
    if (!isPlainObject(clip)) {
      throw new TypeError(`clips[${index}]: clip object required`);
    }
    const rawStart = clip.startSec !== undefined ? clip.startSec : clip.start;
    const rawEnd = clip.endSec !== undefined ? clip.endSec : clip.end;
    const clipStart = assertFinite(rawStart, `clips[${index}].startSec`);
    const clipEnd = assertFinite(rawEnd, `clips[${index}].endSec`);
    if (clipStart < -EPS) {
      throw new RangeError(`clips[${index}].startSec: must be >= 0`);
    }
    if (!(clipEnd > clipStart)) {
      throw new RangeError(`clips[${index}]: duration must be > 0`);
    }
    startSec = Math.min(startSec, Math.max(0, clipStart));
    endSec = Math.max(endSec, clipEnd);
  }
  return { startSec, endSec };
}

/** Fit the union of selected clips into the viewport. */
export function fitClipsToViewport(clips, options = {}) {
  const opts = requireOptions(options, 'fitClipsToViewport');
  const duration = assertPositive(opts.projectDurationSec, 'projectDurationSec');
  const range = computeBoundingClipRange(clips);
  if (range.endSec > duration + EPS) {
    throw new RangeError('clips: range exceeds projectDurationSec');
  }
  return computeFitRangeZoom(range, opts);
}

/**
 * Change zoom while keeping the playhead at the same viewport x position.
 * Scroll is clamped to the project bounds; `clamped` reports if anchoring moved.
 */
export function computePlayheadAnchoredZoom(params = {}) {
  const opts = requireOptions(params, 'computePlayheadAnchoredZoom');
  const oldPxPerSec = assertPositive(opts.pxPerSec, 'pxPerSec');
  const newPxPerSec = assertPositive(opts.newPxPerSec, 'newPxPerSec');
  const oldScrollPx = assertNonNegative(opts.scrollPx, 'scrollPx');
  const width = assertPositive(opts.viewportWidthPx, 'viewportWidthPx');
  const duration = assertPositive(opts.projectDurationSec, 'projectDurationSec');
  const playheadSec = assertPlayhead(opts.playheadSec, duration);
  const anchorScreenPx = playheadSec * oldPxPerSec - oldScrollPx;
  const maxScroll = Math.max(0, duration * newPxPerSec - width);
  const rawScrollPx = playheadSec * newPxPerSec - anchorScreenPx;
  const scrollPx = Math.min(maxScroll, Math.max(0, rawScrollPx));
  return {
    pxPerSec: newPxPerSec,
    scrollPx,
    anchorScreenPx,
    playheadScreenPx: playheadSec * newPxPerSec - scrollPx,
    clamped: Math.abs(scrollPx - rawScrollPx) > EPS,
    visibleSpanSec: width / newPxPerSec,
  };
}

/** Create a normalized zoom view state. Defaults to fit-all. */
export function createZoomState(initial = {}) {
  if (!isPlainObject(initial)) {
    throw new TypeError('createZoomState: initial state object required');
  }
  const projectDurationSec = assertPositive(
    initial.projectDurationSec === undefined ? 60 : initial.projectDurationSec,
    'projectDurationSec',
  );
  const viewportWidthPx = assertPositive(
    initial.viewportWidthPx === undefined
      ? DEFAULT_ZOOM_VIEWPORT_WIDTH_PX
      : initial.viewportWidthPx,
    'viewportWidthPx',
  );
  let presetId = initial.presetId;
  let pxPerSec;
  let scrollPx;

  if (presetId === undefined) {
    if (initial.pxPerSec !== undefined) {
      presetId = CUSTOM_ZOOM_PRESET_ID;
      pxPerSec = assertPositive(initial.pxPerSec, 'pxPerSec');
      const rawScroll =
        initial.scrollPx === undefined ? 0 : assertFinite(initial.scrollPx, 'scrollPx');
      scrollPx = clampZoomScrollPx(rawScroll, pxPerSec, viewportWidthPx, projectDurationSec);
    } else {
      presetId = 'all';
      pxPerSec = viewportWidthPx / projectDurationSec;
      scrollPx = 0;
    }
  } else {
    if (typeof presetId !== 'string' || !STATE_PRESET_IDS.has(presetId)) {
      throw new RangeError(`presetId: unknown preset "${String(presetId)}"`);
    }
    if (presetId === 'all') {
      pxPerSec = viewportWidthPx / projectDurationSec;
      scrollPx = 0;
    } else if (presetId === CUSTOM_ZOOM_PRESET_ID) {
      if (initial.pxPerSec === undefined) {
        throw new RangeError('presetId custom: pxPerSec required');
      }
      pxPerSec = assertPositive(initial.pxPerSec, 'pxPerSec');
      const rawScroll =
        initial.scrollPx === undefined ? 0 : assertFinite(initial.scrollPx, 'scrollPx');
      scrollPx = clampZoomScrollPx(rawScroll, pxPerSec, viewportWidthPx, projectDurationSec);
    } else {
      const spanSec = getPresetSpanSec(presetId, projectDurationSec);
      pxPerSec = viewportWidthPx / spanSec;
      const rawScroll =
        initial.scrollPx === undefined ? 0 : assertFinite(initial.scrollPx, 'scrollPx');
      scrollPx = clampZoomScrollPx(rawScroll, pxPerSec, viewportWidthPx, projectDurationSec);
    }
  }

  return {
    version: TIMELINE_ZOOM_VERSION,
    projectDurationSec,
    viewportWidthPx,
    pxPerSec,
    scrollPx,
    presetId,
  };
}

/** Validate and canonicalize a persisted zoom state. */
export function normalizeZoomState(state) {
  if (!isPlainObject(state)) {
    throw new TypeError('zoom state must be a plain object');
  }
  if (state.version !== TIMELINE_ZOOM_VERSION) {
    throw new RangeError(`zoom state version must be ${TIMELINE_ZOOM_VERSION}`);
  }
  const projectDurationSec = assertPositive(state.projectDurationSec, 'projectDurationSec');
  const viewportWidthPx = assertPositive(state.viewportWidthPx, 'viewportWidthPx');
  const presetId = state.presetId;
  if (typeof presetId !== 'string' || !STATE_PRESET_IDS.has(presetId)) {
    throw new RangeError(`presetId: unknown preset "${String(presetId)}"`);
  }
  let pxPerSec;
  let scrollPx;
  if (presetId === 'all') {
    pxPerSec = viewportWidthPx / projectDurationSec;
    scrollPx = 0;
  } else if (presetId === CUSTOM_ZOOM_PRESET_ID) {
    pxPerSec = assertPositive(state.pxPerSec, 'pxPerSec');
    const rawScroll = assertFinite(state.scrollPx, 'scrollPx');
    scrollPx = clampZoomScrollPx(rawScroll, pxPerSec, viewportWidthPx, projectDurationSec);
  } else {
    const spanSec = getPresetSpanSec(presetId, projectDurationSec);
    pxPerSec = viewportWidthPx / spanSec;
    const rawScroll = assertFinite(state.scrollPx, 'scrollPx');
    scrollPx = clampZoomScrollPx(rawScroll, pxPerSec, viewportWidthPx, projectDurationSec);
  }
  return {
    version: TIMELINE_ZOOM_VERSION,
    projectDurationSec,
    viewportWidthPx,
    pxPerSec,
    scrollPx,
    presetId,
  };
}

/** Select a preset. Optional playhead keeps its screen position; "all" always scrolls to 0. */
export function applyZoomPreset(state, presetId, playheadSec) {
  const current = normalizeZoomState(state);
  if (typeof presetId !== 'string' || !FIXED_PRESET_IDS.has(presetId)) {
    throw new RangeError(`presetId: unknown preset "${String(presetId)}"`);
  }
  const duration = current.projectDurationSec;
  const width = current.viewportWidthPx;
  const spanSec = getPresetSpanSec(presetId, duration);
  const nextPxPerSec = width / spanSec;
  if (presetId === 'all') {
    return { ...current, pxPerSec: nextPxPerSec, scrollPx: 0, presetId };
  }
  if (playheadSec === undefined || playheadSec === null) {
    const nextScroll = clampZoomScrollPx(current.scrollPx, nextPxPerSec, width, duration);
    return { ...current, pxPerSec: nextPxPerSec, scrollPx: nextScroll, presetId };
  }
  const anchored = computePlayheadAnchoredZoom({
    pxPerSec: current.pxPerSec,
    newPxPerSec: nextPxPerSec,
    scrollPx: current.scrollPx,
    playheadSec,
    viewportWidthPx: width,
    projectDurationSec: duration,
  });
  return { ...current, pxPerSec: anchored.pxPerSec, scrollPx: anchored.scrollPx, presetId };
}

/** Multiply zoom by a factor while anchoring at the playhead. */
export function zoomStateByFactor(state, factor, playheadSec = 0) {
  const current = normalizeZoomState(state);
  const f = assertPositive(factor, 'factor');
  const anchored = computePlayheadAnchoredZoom({
    pxPerSec: current.pxPerSec,
    newPxPerSec: current.pxPerSec * f,
    scrollPx: current.scrollPx,
    playheadSec,
    viewportWidthPx: current.viewportWidthPx,
    projectDurationSec: current.projectDurationSec,
  });
  return {
    ...current,
    pxPerSec: anchored.pxPerSec,
    scrollPx: anchored.scrollPx,
    presetId: f === 1 ? current.presetId : CUSTOM_ZOOM_PRESET_ID,
  };
}

/** Jump to an explicit px/sec while anchoring at the playhead. */
export function zoomStateTo(state, pxPerSec, playheadSec = 0) {
  const current = normalizeZoomState(state);
  const nextPxPerSec = assertPositive(pxPerSec, 'pxPerSec');
  const anchored = computePlayheadAnchoredZoom({
    pxPerSec: current.pxPerSec,
    newPxPerSec: nextPxPerSec,
    scrollPx: current.scrollPx,
    playheadSec,
    viewportWidthPx: current.viewportWidthPx,
    projectDurationSec: current.projectDurationSec,
  });
  return {
    ...current,
    pxPerSec: anchored.pxPerSec,
    scrollPx: anchored.scrollPx,
    presetId: CUSTOM_ZOOM_PRESET_ID,
  };
}

export function fitZoomStateAll(state) {
  const current = normalizeZoomState(state);
  return applyZoomPreset(current, 'all');
}

export function fitZoomStateRange(state, range, options = {}) {
  const current = normalizeZoomState(state);
  const opts = requireOptions(options, 'fitZoomStateRange');
  const paddingPx =
    opts.paddingPx === undefined ? 0 : assertNonNegative(opts.paddingPx, 'paddingPx');
  const fit = computeFitRangeZoom(range, {
    projectDurationSec: current.projectDurationSec,
    viewportWidthPx: current.viewportWidthPx,
    paddingPx,
  });
  return {
    ...current,
    pxPerSec: fit.pxPerSec,
    scrollPx: fit.scrollPx,
    presetId: fit.presetId,
  };
}

export function fitZoomStateClips(state, clips, options = {}) {
  const current = normalizeZoomState(state);
  const opts = requireOptions(options, 'fitZoomStateClips');
  const paddingPx =
    opts.paddingPx === undefined ? 0 : assertNonNegative(opts.paddingPx, 'paddingPx');
  const range = computeBoundingClipRange(clips);
  if (range.endSec > current.projectDurationSec + EPS) {
    throw new RangeError('clips: range exceeds projectDurationSec');
  }
  return fitZoomStateRange(current, range, { paddingPx });
}

/** Visible time range in the viewport (may extend past project end when zoomed out). */
export function getZoomVisibleRange(state) {
  const current = normalizeZoomState(state);
  return {
    startSec: current.scrollPx / current.pxPerSec,
    endSec: (current.scrollPx + current.viewportWidthPx) / current.pxPerSec,
    spanSec: current.viewportWidthPx / current.pxPerSec,
  };
}

export function findNearestZoomPresetForState(state) {
  const current = normalizeZoomState(state);
  return findNearestZoomPreset(
    current.viewportWidthPx / current.pxPerSec,
    current.projectDurationSec,
  );
}

function okResult(status, state, result = null) {
  return { ok: true, status, state, blocked: null, result };
}

function blockedResult(code, message, state, details = {}) {
  return {
    ok: false,
    status: 'blocked',
    state,
    blocked: { code, message, ...details },
    result: null,
  };
}

function commandPlayhead(command) {
  return command.playheadSec === undefined || command.playheadSec === null
    ? 0
    : command.playheadSec;
}

function commandFactor(command) {
  const raw = command.factor === undefined ? DEFAULT_ZOOM_STEP_FACTOR : command.factor;
  return assertPositive(raw, 'factor');
}

/** Execute one pure zoom command for UI / AI API parity. */
export function executeZoomCommand(state, command) {
  let current;
  try {
    current = normalizeZoomState(state);
  } catch (error) {
    return blockedResult(ZOOM_BLOCK_REASONS.INVALID_STATE, error.message, state);
  }
  if (!isPlainObject(command)) {
    return blockedResult(
      ZOOM_BLOCK_REASONS.INVALID_COMMAND,
      'command: object required',
      state,
    );
  }
  if (typeof command.type !== 'string' || command.type.length === 0) {
    return blockedResult(
      ZOOM_BLOCK_REASONS.INVALID_COMMAND,
      'command.type: non-empty string required',
      state,
    );
  }
  try {
    switch (command.type) {
      case 'setPreset': {
        const next = applyZoomPreset(current, command.presetId, commandPlayhead(command));
        return okResult('applied', next, { presetId: next.presetId });
      }
      case 'zoomIn': {
        const factor = commandFactor(command);
        const next = zoomStateByFactor(current, factor, commandPlayhead(command));
        return okResult('applied', next, { factor });
      }
      case 'zoomOut': {
        const factor = commandFactor(command);
        const next = zoomStateByFactor(current, 1 / factor, commandPlayhead(command));
        return okResult('applied', next, { factor });
      }
      case 'zoomTo': {
        const next = zoomStateTo(current, command.pxPerSec, commandPlayhead(command));
        return okResult('applied', next, { pxPerSec: next.pxPerSec });
      }
      case 'fitAll': {
        const next = fitZoomStateAll(current);
        return okResult('applied', next, { presetId: 'all' });
      }
      case 'fitRange': {
        const next = fitZoomStateRange(current, command.range, {
          paddingPx: command.paddingPx,
        });
        return okResult('applied', next, {
          presetId: next.presetId,
          scrollPx: next.scrollPx,
        });
      }
      case 'fitClips': {
        const next = fitZoomStateClips(current, command.clips, {
          paddingPx: command.paddingPx,
        });
        return okResult('applied', next, {
          presetId: next.presetId,
          scrollPx: next.scrollPx,
        });
      }
      default:
        return blockedResult(
          ZOOM_BLOCK_REASONS.UNKNOWN_COMMAND,
          `unknown zoom command "${command.type}"`,
          state,
        );
    }
  } catch (error) {
    return blockedResult(ZOOM_BLOCK_REASONS.INVALID_INPUT, error.message, state);
  }
}

/** Run an ordered list of zoom commands; stops at the first blocked step. */
export function runZoomRecipe(state, recipe) {
  let current;
  try {
    current = normalizeZoomState(state);
  } catch (error) {
    return {
      ...blockedResult(ZOOM_BLOCK_REASONS.INVALID_STATE, error.message, state),
      results: [],
      failedStepIndex: null,
    };
  }
  let steps;
  if (Array.isArray(recipe)) {
    steps = recipe;
  } else if (isPlainObject(recipe) && Array.isArray(recipe.steps)) {
    steps = recipe.steps;
  } else {
    return {
      ...blockedResult(
        ZOOM_BLOCK_REASONS.INVALID_RECIPE,
        'recipe: command array or { steps } required',
        state,
      ),
      results: [],
      failedStepIndex: null,
    };
  }
  if (steps.length === 0) {
    return {
      ok: true,
      status: 'noop',
      state: current,
      blocked: null,
      results: [],
      failedStepIndex: null,
    };
  }
  const results = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!isPlainObject(step)) {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: {
          code: ZOOM_BLOCK_REASONS.INVALID_RECIPE,
          message: `recipe step ${index}: object required`,
          stepIndex: index,
        },
        results,
        failedStepIndex: index,
      };
    }
    const res = executeZoomCommand(current, step);
    results.push(res);
    if (!res.ok) {
      return {
        ok: false,
        status: 'blocked',
        state: current,
        blocked: { ...res.blocked, stepIndex: index },
        results,
        failedStepIndex: index,
      };
    }
    current = res.state;
  }
  return {
    ok: true,
    status: 'applied',
    state: current,
    blocked: null,
    results,
    failedStepIndex: null,
  };
}

export function serializeZoomState(state) {
  return JSON.stringify(normalizeZoomState(state));
}

/** Restore a saved zoom state. Returns null for malformed input. */
export function deserializeZoomState(jsonOrObject) {
  try {
    const raw = typeof jsonOrObject === 'string' ? JSON.parse(jsonOrObject) : jsonOrObject;
    if (!isPlainObject(raw)) return null;
    return normalizeZoomState(raw);
  } catch {
    return null;
  }
}
