/**
 * subtitle-edit-ui.mjs
 *
 * Pure, DOM-free state and operations for a subtitle cue list editor.
 * All times are integer milliseconds. All mutating operations are pure:
 * they return a new state with `previous` set to a deep snapshot of the
 * input state (for undo) and never mutate the input state.
 *
 * Cue model:
 *   { id, startMs, endMs, text, speaker, styleRef, selected, editing }
 *
 * Merge speaker rule:
 *   - same speaker            -> keep it
 *   - different speakers      -> options.speakerStrategy:
 *       'first'  (default)    -> keep the first cue's speaker
 *       'second'              -> use the second cue's speaker
 *       'null'                -> clear the speaker (null)
 *
 * Split rule:
 *   - split time is clamped to strictly inside (startMs, endMs);
 *     boundary or zero-length cues are a no-op.
 *   - first cue keeps the original text by default; second cue text defaults to ''.
 *
 * Timing adjustment overlap rule:
 *   - touching neighbors (start === prev.end, end === next.start) is allowed.
 *   - start is clamped up to previous cue's endMs.
 *   - end is clamped down to next cue's startMs.
 *   - result is always startMs <= endMs (inversion collapses to zero length).
 */

export const DEFAULT_MIN_DURATION_MS = 500;
export const DEFAULT_MAX_CPS = 17;

export const ISSUE_CODES = Object.freeze({
  NEGATIVE_TIME: 'NEGATIVE_TIME',
  INVERTED_RANGE: 'INVERTED_RANGE',
  OVERLAP: 'OVERLAP',
  ZERO_LENGTH: 'ZERO_LENGTH',
  EMPTY_TEXT: 'EMPTY_TEXT',
  MIN_DURATION: 'MIN_DURATION',
  CPS_EXCEEDED: 'CPS_EXCEEDED',
});

const ISSUE_CODE_RANK = Object.freeze({
  NEGATIVE_TIME: 0,
  INVERTED_RANGE: 1,
  OVERLAP: 2,
  ZERO_LENGTH: 10,
  EMPTY_TEXT: 11,
  MIN_DURATION: 12,
  CPS_EXCEEDED: 13,
});

const ID_PATTERN = /^cue-(\d+)$/;

function toFiniteInt(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number`);
  }
  return Math.round(value);
}

function requireString(value, name) {
  if (typeof value !== 'string') {
    throw new TypeError(`${name} must be a string`);
  }
  return value;
}

function normalizeNullableString(value, name) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new TypeError(`${name} must be a string or null`);
  }
  return value;
}

function cloneCue(cue) {
  return {
    id: cue.id,
    startMs: cue.startMs,
    endMs: cue.endMs,
    text: cue.text,
    speaker: cue.speaker ?? null,
    styleRef: cue.styleRef ?? null,
    selected: Boolean(cue.selected),
    editing: Boolean(cue.editing),
  };
}

function normalizeFilter(filter = {}) {
  let speaker = filter.speaker;
  if (speaker === undefined || speaker === null) {
    speaker = null;
  } else if (typeof speaker !== 'string') {
    throw new TypeError('filter.speaker must be a string or null');
  }
  return { speaker, warningsOnly: Boolean(filter.warningsOnly) };
}

function compareCues(a, b) {
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  if (a.endMs !== b.endMs) return a.endMs - b.endMs;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

function snapshotState(state) {
  if (!state) return null;
  // Clone the previous chain iteratively to avoid recursion depth issues.
  const chain = [];
  let cursor = state;
  while (cursor) {
    chain.push(cursor);
    cursor = cursor.previous ?? null;
  }
  let previous = null;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const item = chain[i];
    previous = {
      cues: item.cues.map(cloneCue),
      playheadMs: item.playheadMs,
      filter: normalizeFilter(item.filter),
      nextId: item.nextId,
      previous,
    };
  }
  return previous;
}

function commit(state, patch = {}) {
  const nextCues = (patch.cues ?? state.cues).map(cloneCue).sort(compareCues);
  return {
    cues: nextCues,
    playheadMs: patch.playheadMs ?? state.playheadMs,
    filter: patch.filter ? normalizeFilter(patch.filter) : normalizeFilter(state.filter),
    nextId: patch.nextId ?? state.nextId,
    previous: snapshotState(state),
  };
}

function allocateId(existingIds, startNext) {
  let n = startNext;
  let id = `cue-${n}`;
  while (existingIds.has(id)) {
    n += 1;
    id = `cue-${n}`;
  }
  return { id, nextId: n + 1 };
}

function findCueIndex(state, cueId) {
  const index = state.cues.findIndex((cue) => cue.id === cueId);
  if (index === -1) {
    throw new Error(`Unknown cue: ${cueId}`);
  }
  return index;
}

export function createCue(input = {}) {
  const startMs = toFiniteInt(input.startMs ?? 0, 'startMs');
  const endMs = toFiniteInt(input.endMs ?? startMs, 'endMs');
  let id = input.id;
  if (id !== undefined && id !== null) {
    if (typeof id !== 'string' || id.length === 0) {
      throw new TypeError('id must be a non-empty string');
    }
  } else {
    id = null;
  }
  return {
    id,
    startMs,
    endMs,
    text: input.text === undefined ? '' : requireString(input.text, 'text'),
    speaker: normalizeNullableString(input.speaker, 'speaker'),
    styleRef: normalizeNullableString(input.styleRef, 'styleRef'),
    selected: Boolean(input.selected),
    editing: Boolean(input.editing),
  };
}

export function createState(input = {}) {
  const rawCues = Array.isArray(input.cues) ? input.cues : [];
  const seenIds = new Set();
  let nextId = 1;
  let cues = rawCues.map((raw) => {
    const cue = createCue(raw);
    if (cue.id !== null) {
      if (seenIds.has(cue.id)) {
        throw new Error(`Duplicate cue id: ${cue.id}`);
      }
      seenIds.add(cue.id);
      const match = ID_PATTERN.exec(cue.id);
      if (match) {
        nextId = Math.max(nextId, Number(match[1]) + 1);
      }
    }
    return cue;
  });

  // Sort before allocating ids so auto ids follow timeline order.
  cues.sort(compareCues);
  for (const cue of cues) {
    if (cue.id === null) {
      const allocated = allocateId(seenIds, nextId);
      cue.id = allocated.id;
      nextId = allocated.nextId;
      seenIds.add(cue.id);
    }
  }

  let selectedTaken = false;
  let editingTaken = false;
  for (const cue of cues) {
    if (cue.selected) {
      if (selectedTaken) cue.selected = false;
      else selectedTaken = true;
    }
    if (cue.editing) {
      if (editingTaken) cue.editing = false;
      else editingTaken = true;
    }
  }

  const playheadMs = Math.max(0, toFiniteInt(input.playheadMs ?? 0, 'playheadMs'));

  return {
    cues,
    playheadMs,
    filter: normalizeFilter(input.filter),
    nextId,
    previous: null,
  };
}

export function insertCue(state, cueInput = {}) {
  const cue = createCue(cueInput);
  const ids = new Set(state.cues.map((item) => item.id));
  let nextId = state.nextId;
  if (cue.id === null) {
    const allocated = allocateId(ids, nextId);
    cue.id = allocated.id;
    nextId = allocated.nextId;
  } else {
    if (ids.has(cue.id)) {
      throw new Error(`Duplicate cue id: ${cue.id}`);
    }
    const match = ID_PATTERN.exec(cue.id);
    if (match) {
      nextId = Math.max(nextId, Number(match[1]) + 1);
    }
  }

  const cues = state.cues.map(cloneCue);
  if (cue.selected) {
    for (const item of cues) item.selected = false;
  }
  if (cue.editing) {
    for (const item of cues) item.editing = false;
  }
  cues.push(cloneCue(cue));
  return commit(state, { cues, nextId });
}

export function updateCueText(state, cueId, text) {
  requireString(text, 'text');
  const index = findCueIndex(state, cueId);
  if (state.cues[index].text === text) return state;
  const cues = state.cues.map(cloneCue);
  cues[index].text = text;
  return commit(state, { cues });
}

export function setCueSpeaker(state, cueId, speaker) {
  const normalized = normalizeNullableString(speaker, 'speaker');
  const index = findCueIndex(state, cueId);
  if (state.cues[index].speaker === normalized) return state;
  const cues = state.cues.map(cloneCue);
  cues[index].speaker = normalized;
  return commit(state, { cues });
}

export function setCueStyleRef(state, cueId, styleRef) {
  const normalized = normalizeNullableString(styleRef, 'styleRef');
  const index = findCueIndex(state, cueId);
  if (state.cues[index].styleRef === normalized) return state;
  const cues = state.cues.map(cloneCue);
  cues[index].styleRef = normalized;
  return commit(state, { cues });
}

export function selectCue(state, cueId) {
  if (cueId === null || cueId === undefined) {
    if (!state.cues.some((cue) => cue.selected)) return state;
    const cues = state.cues.map(cloneCue);
    for (const cue of cues) cue.selected = false;
    return commit(state, { cues });
  }
  findCueIndex(state, cueId);
  const already = state.cues.every((cue) => cue.selected === (cue.id === cueId));
  if (already) return state;
  const cues = state.cues.map(cloneCue);
  for (const cue of cues) cue.selected = cue.id === cueId;
  return commit(state, { cues });
}

export function setEditingCue(state, cueId) {
  if (cueId === null || cueId === undefined) {
    if (!state.cues.some((cue) => cue.editing)) return state;
    const cues = state.cues.map(cloneCue);
    for (const cue of cues) cue.editing = false;
    return commit(state, { cues });
  }
  findCueIndex(state, cueId);
  const already = state.cues.every((cue) => cue.editing === (cue.id === cueId));
  if (already) return state;
  const cues = state.cues.map(cloneCue);
  for (const cue of cues) cue.editing = cue.id === cueId;
  return commit(state, { cues });
}

/**
 * Compute the timing a cue would get after neighbor overlap prevention,
 * without changing state. Useful for drag previews in a UI.
 */
export function clampCueTiming(state, cueId, patch = {}) {
  const index = findCueIndex(state, cueId);
  const cue = state.cues[index];
  const prev = index > 0 ? state.cues[index - 1] : null;
  const next = index < state.cues.length - 1 ? state.cues[index + 1] : null;

  const hasStart = patch.startMs !== undefined;
  const hasEnd = patch.endMs !== undefined;
  const requestedStartMs = hasStart ? toFiniteInt(patch.startMs, 'startMs') : cue.startMs;
  const requestedEndMs = hasEnd ? toFiniteInt(patch.endMs, 'endMs') : cue.endMs;

  const lowerBound = prev ? prev.endMs : -Infinity;
  const upperBound = next ? next.startMs : Infinity;

  let startMs = requestedStartMs;
  let endMs = requestedEndMs;

  if (startMs < lowerBound) startMs = lowerBound;
  if (endMs > upperBound) endMs = upperBound;

  if (endMs < startMs) {
    if (hasStart && !hasEnd) {
      // Dragging start past own end: collapse at end.
      startMs = endMs;
    } else if (hasEnd && !hasStart) {
      // Dragging end before own start: collapse at start.
      endMs = startMs;
    } else {
      // Both supplied (or inverted existing data): collapse at clamped requested start.
      const boundedStart = Math.min(
        Math.max(requestedStartMs, lowerBound),
        Math.max(lowerBound, upperBound),
      );
      startMs = boundedStart;
      endMs = boundedStart;
    }
  }

  return {
    cueId,
    startMs,
    endMs,
    requested: { startMs: requestedStartMs, endMs: requestedEndMs },
    clamped: {
      start: startMs !== requestedStartMs,
      end: endMs !== requestedEndMs,
    },
  };
}

export function setCueTiming(state, cueId, patch = {}) {
  const result = clampCueTiming(state, cueId, patch);
  const index = findCueIndex(state, cueId);
  const cue = state.cues[index];
  if (result.startMs === cue.startMs && result.endMs === cue.endMs) return state;
  const cues = state.cues.map(cloneCue);
  cues[index].startMs = result.startMs;
  cues[index].endMs = result.endMs;
  return commit(state, { cues });
}

export function adjustCueStart(state, cueId, startMs) {
  return setCueTiming(state, cueId, { startMs });
}

export function adjustCueEnd(state, cueId, endMs) {
  return setCueTiming(state, cueId, { endMs });
}

/**
 * Split a cue at atMs. No-op unless startMs < atMs < endMs.
 * Works for the last cue (the new second cue becomes the last cue).
 */
export function splitCue(state, cueId, atMs, options = {}) {
  const index = findCueIndex(state, cueId);
  const cue = state.cues[index];
  const splitAt = toFiniteInt(atMs, 'atMs');
  if (cue.endMs <= cue.startMs) return state;
  if (splitAt <= cue.startMs || splitAt >= cue.endMs) return state;

  const firstText = options.firstText === undefined
    ? cue.text
    : requireString(options.firstText, 'firstText');
  const secondText = options.secondText === undefined
    ? ''
    : requireString(options.secondText, 'secondText');

  const ids = new Set(state.cues.map((item) => item.id));
  const allocated = allocateId(ids, state.nextId);

  const cues = state.cues.map(cloneCue);
  cues[index].text = firstText;
  cues[index].endMs = splitAt;
  cues.push({
    id: allocated.id,
    startMs: splitAt,
    endMs: cue.endMs,
    text: secondText,
    speaker: cue.speaker,
    styleRef: cue.styleRef,
    selected: false,
    editing: false,
  });

  return commit(state, { cues, nextId: allocated.nextId });
}

function joinCueText(first, second, separator) {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  return first + separator + second;
}

function resolveMergedSpeaker(firstSpeaker, secondSpeaker, strategy) {
  if (firstSpeaker === secondSpeaker) return firstSpeaker;
  if (strategy === 'first') return firstSpeaker;
  if (strategy === 'second') return secondSpeaker;
  return null; // 'null'
}

/**
 * Merge a cue with its next cue (in canonical start/end/id order).
 * No-op for the last cue.
 */
export function mergeCueWithNext(state, cueId, options = {}) {
  const index = findCueIndex(state, cueId);
  if (index >= state.cues.length - 1) return state;

  const first = state.cues[index];
  const second = state.cues[index + 1];
  const separator = options.separator === undefined
    ? '\n'
    : requireString(options.separator, 'separator');
  const strategy = options.speakerStrategy === undefined
    ? 'first'
    : options.speakerStrategy;
  if (strategy !== 'first' && strategy !== 'second' && strategy !== 'null') {
    throw new RangeError('speakerStrategy must be "first", "second", or "null"');
  }

  const merged = {
    id: first.id,
    startMs: Math.min(first.startMs, second.startMs),
    endMs: Math.max(first.endMs, second.endMs),
    text: joinCueText(first.text, second.text, separator),
    speaker: resolveMergedSpeaker(first.speaker, second.speaker, strategy),
    styleRef: first.styleRef ?? second.styleRef,
    selected: first.selected || second.selected,
    editing: false,
  };

  const cues = state.cues
    .map(cloneCue)
    .filter((_, cueIndex) => cueIndex !== index && cueIndex !== index + 1);
  cues.push(merged);

  return commit(state, { cues });
}

export function deleteCue(state, cueId) {
  findCueIndex(state, cueId);
  const cues = state.cues
    .filter((cue) => cue.id !== cueId)
    .map(cloneCue);
  return commit(state, { cues });
}

export function shiftAllTimes(state, deltaMs, options = {}) {
  const delta = toFiniteInt(deltaMs, 'deltaMs');
  const clampToZero = options.clampToZero !== false;
  let applied = delta;

  if (clampToZero) {
    const minStart = state.cues.length > 0
      ? Math.min(...state.cues.map((cue) => cue.startMs))
      : 0;
    if (minStart + applied < 0) {
      applied = -minStart;
    }
  }

  if (applied === 0) return state;

  const cues = state.cues.map((cue) => {
    const next = cloneCue(cue);
    next.startMs += applied;
    next.endMs += applied;
    return next;
  });
  const playheadMs = Math.max(0, state.playheadMs + applied);
  return commit(state, { cues, playheadMs });
}

export function scaleAllTimes(state, factor, options = {}) {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0) {
    throw new RangeError('factor must be a finite number greater than 0');
  }
  const anchorMs = toFiniteInt(options.anchorMs ?? 0, 'anchorMs');
  if (factor === 1) return state;

  const scale = (ms) => Math.round(anchorMs + (ms - anchorMs) * factor);
  const cues = state.cues.map((cue) => {
    const next = cloneCue(cue);
    next.startMs = scale(cue.startMs);
    next.endMs = scale(cue.endMs);
    return next;
  });
  const playheadMs = Math.max(0, scale(state.playheadMs));
  return commit(state, { cues, playheadMs });
}

export function setPlayhead(state, playheadMs) {
  const nextPlayhead = Math.max(0, toFiniteInt(playheadMs, 'playheadMs'));
  if (nextPlayhead === state.playheadMs) return state;
  return commit(state, { playheadMs: nextPlayhead });
}

export function setFilter(state, patch = {}) {
  const merged = {
    speaker: patch.speaker !== undefined ? patch.speaker : state.filter.speaker,
    warningsOnly: patch.warningsOnly !== undefined
      ? patch.warningsOnly
      : state.filter.warningsOnly,
  };
  const filter = normalizeFilter(merged);
  if (
    filter.speaker === state.filter.speaker
    && filter.warningsOnly === state.filter.warningsOnly
  ) {
    return state;
  }
  return commit(state, { filter });
}

export function countCpsCharacters(text) {
  return Array.from(String(text).replace(/\s+/gu, '')).length;
}

export function validateTimeline(state, options = {}) {
  const minDurationMs = toFiniteInt(
    options.minDurationMs ?? DEFAULT_MIN_DURATION_MS,
    'minDurationMs',
  );
  if (minDurationMs < 0) {
    throw new RangeError('minDurationMs must be >= 0');
  }
  const maxCps = options.maxCps === undefined ? DEFAULT_MAX_CPS : options.maxCps;
  if (typeof maxCps !== 'number' || !Number.isFinite(maxCps) || maxCps <= 0) {
    throw new RangeError('maxCps must be a finite number greater than 0');
  }

  const cues = [...state.cues].map(cloneCue).sort(compareCues);
  const rawIssues = [];

  const addIssue = (cue, code, severity, message, details) => {
    rawIssues.push({
      code,
      severity,
      cueId: cue.id,
      message,
      ...(details ? { details } : {}),
      _cue: cue,
    });
  };

  for (const cue of cues) {
    if (cue.startMs < 0 || cue.endMs < 0) {
      addIssue(
        cue,
        ISSUE_CODES.NEGATIVE_TIME,
        'error',
        'Cue time is negative',
        { startMs: cue.startMs, endMs: cue.endMs },
      );
    }

    if (cue.endMs < cue.startMs) {
      addIssue(
        cue,
        ISSUE_CODES.INVERTED_RANGE,
        'error',
        'Cue end time is before start time',
        { startMs: cue.startMs, endMs: cue.endMs },
      );
    } else if (cue.endMs === cue.startMs) {
      addIssue(
        cue,
        ISSUE_CODES.ZERO_LENGTH,
        'warning',
        'Cue has zero display duration',
        { startMs: cue.startMs, endMs: cue.endMs },
      );
    } else if (cue.endMs - cue.startMs < minDurationMs) {
      addIssue(
        cue,
        ISSUE_CODES.MIN_DURATION,
        'warning',
        'Cue display duration is below the minimum',
        { durationMs: cue.endMs - cue.startMs, minDurationMs },
      );
    }

    if (cue.text.trim().length === 0) {
      addIssue(
        cue,
        ISSUE_CODES.EMPTY_TEXT,
        'warning',
        'Cue text is empty',
      );
    }

    const durationMs = cue.endMs - cue.startMs;
    if (durationMs > 0) {
      const characters = countCpsCharacters(cue.text);
      if (characters > 0) {
        const cps = (characters * 1000) / durationMs;
        if (cps > maxCps) {
          addIssue(
            cue,
            ISSUE_CODES.CPS_EXCEEDED,
            'warning',
            'Cue reading speed exceeds the maximum CPS',
            {
              cps: Math.round(cps * 100) / 100,
              characters,
              durationMs,
              maxCps,
            },
          );
        }
      }
    }
  }

  for (let i = 0; i < cues.length; i += 1) {
    for (let j = i + 1; j < cues.length; j += 1) {
      const earlier = cues[i];
      const later = cues[j];
      if (earlier.startMs < later.endMs && later.startMs < earlier.endMs) {
        const overlapMs = Math.min(earlier.endMs, later.endMs)
          - Math.max(earlier.startMs, later.startMs);
        addIssue(
          later,
          ISSUE_CODES.OVERLAP,
          'error',
          'Cue overlaps a previous cue',
          { otherCueId: earlier.id, overlapMs },
        );
      }
    }
  }

  rawIssues.sort((a, b) => {
    const cueOrder = compareCues(a._cue, b._cue);
    if (cueOrder !== 0) return cueOrder;
    const codeOrder = ISSUE_CODE_RANK[a.code] - ISSUE_CODE_RANK[b.code];
    if (codeOrder !== 0) return codeOrder;
    const aOther = String(a.details?.otherCueId ?? '');
    const bOther = String(b.details?.otherCueId ?? '');
    if (aOther === bOther) return 0;
    return aOther < bOther ? -1 : 1;
  });

  const issues = rawIssues.map(({ _cue, ...rest }) => rest);
  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    issues,
  };
}

export function getActiveCues(state) {
  const playhead = state.playheadMs;
  return state.cues
    .filter((cue) => cue.startMs <= playhead && playhead < cue.endMs)
    .sort(compareCues)
    .map(cloneCue);
}

export function getActiveCue(state) {
  const active = getActiveCues(state);
  return active.length > 0 ? active[0] : null;
}

function filterVisibleCues(state, validation) {
  const filter = normalizeFilter(state.filter);
  let flagged = null;
  if (filter.warningsOnly) {
    flagged = new Set(validation.issues.map((issue) => issue.cueId));
  }
  return state.cues
    .filter((cue) => {
      if (filter.speaker !== null && cue.speaker !== filter.speaker) return false;
      if (flagged && !flagged.has(cue.id)) return false;
      return true;
    })
    .sort(compareCues)
    .map(cloneCue);
}

export function getVisibleCues(state, validationOptions = {}) {
  const validation = state.filter.warningsOnly
    ? validateTimeline(state, validationOptions)
    : null;
  return filterVisibleCues(state, validation);
}

export function getViewState(state, options = {}) {
  const validation = validateTimeline(state, options);
  const activeCues = getActiveCues(state);
  const visibleCues = filterVisibleCues(state, validation);
  return {
    playheadMs: state.playheadMs,
    activeCue: activeCues.length > 0 ? activeCues[0] : null,
    activeCues,
    visibleCues,
    totalCueCount: state.cues.length,
    visibleCueCount: visibleCues.length,
    filter: normalizeFilter(state.filter),
    validation,
    canUndo: Boolean(state.previous),
    previousSnapshot: state.previous ? snapshotState(state.previous) : null,
  };
}

export function createUndoSnapshot(state) {
  return state ? snapshotState(state) : null;
}

export function restoreSnapshot(snapshot) {
  return snapshot ? snapshotState(snapshot) : null;
}

export function undo(state) {
  if (!state.previous) return state;
  return snapshotState(state.previous);
}

/**
 * DOM-free operation dispatcher for API / recipe callers.
 */
export function applyOperation(state, operation) {
  if (!operation || typeof operation !== 'object') {
    throw new TypeError('operation must be an object');
  }
  switch (operation.type) {
    case 'insert':
      return insertCue(state, operation.cue ?? {});
    case 'updateText':
      return updateCueText(state, operation.cueId, operation.text);
    case 'setSpeaker':
      return setCueSpeaker(state, operation.cueId, operation.speaker ?? null);
    case 'setStyleRef':
      return setCueStyleRef(state, operation.cueId, operation.styleRef ?? null);
    case 'setTiming':
      return setCueTiming(state, operation.cueId, {
        startMs: operation.startMs,
        endMs: operation.endMs,
      });
    case 'split':
      return splitCue(state, operation.cueId, operation.atMs, {
        firstText: operation.firstText,
        secondText: operation.secondText,
      });
    case 'mergeWithNext':
      return mergeCueWithNext(state, operation.cueId, {
        separator: operation.separator,
        speakerStrategy: operation.speakerStrategy,
      });
    case 'delete':
      return deleteCue(state, operation.cueId);
    case 'shiftAll':
      return shiftAllTimes(state, operation.deltaMs, {
        clampToZero: operation.clampToZero,
      });
    case 'scaleAll':
      return scaleAllTimes(state, operation.factor, {
        anchorMs: operation.anchorMs,
      });
    case 'select':
      return selectCue(state, operation.cueId ?? null);
    case 'setEditing':
      return setEditingCue(state, operation.cueId ?? null);
    case 'setPlayhead':
      return setPlayhead(state, operation.playheadMs);
    case 'setFilter':
      return setFilter(state, {
        speaker: operation.speaker,
        warningsOnly: operation.warningsOnly,
      });
    case 'undo':
      return undo(state);
    default:
      throw new RangeError(`Unknown operation type: ${operation.type}`);
  }
}

export function applyOperations(state, operations) {
  if (!Array.isArray(operations)) {
    throw new TypeError('operations must be an array');
  }
  return operations.reduce((current, operation) => applyOperation(current, operation), state);
}
