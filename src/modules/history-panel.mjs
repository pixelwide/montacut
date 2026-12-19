/**
 * monta-cut undo/redo history panel core (DOM independent, pure functions).
 *
 * The module models the history stack, the panel list state, multi-step
 * undo/redo plans for clicking a specific row, and save/restore serialization.
 * Actual project mutations (applying/rolling back edits) are the caller's job:
 * this module only computes which steps to run and how the pointer moves.
 *
 * State shape (immutable, frozen):
 *   {
 *     version: 1,
 *     entries: Entry[],   // oldest -> newest, linear timeline
 *     pointer: number,    // 0..entries.length; entries[0..pointer-1] applied, entries[pointer..] undone (redo)
 *     limit: number,      // max entries kept (>= 1)
 *     evictGroups: boolean, // evict whole contiguous group runs when trimming
 *     nextSeq: number,    // monotonically increasing sequence for new entries
 *   }
 *
 * Entry shape (frozen):
 *   {
 *     id: string|number,  // unique
 *     seq: number,        // monotonic sequence
 *     label: string,      // non-empty UI label
 *     kind: string,       // e.g. 'edit' | 'move' | 'trim' | 'delete' | 'group' | ...
 *     at: number,         // finite timestamp (ms)
 *     groupId: string|number|null, // entries sharing a contiguous groupId form a collapsible bundle
 *     groupLabel: string|null,
 *     meta: any|null,     // JSON-safe extra data
 *   }
 */

export const HISTORY_VERSION = 1;
export const DEFAULT_LIMIT = 100;
export const DEFAULT_KIND = 'edit';

/** Suggested kinds for UI icon/label mapping. Validation accepts any non-empty string. */
export const SUGGESTED_KINDS = Object.freeze([
  'edit',
  'move',
  'trim',
  'delete',
  'insert',
  'paste',
  'effect',
  'group',
  'custom',
]);

export const PLAN_ACTIONS = Object.freeze({
  UNDO: 'undo',
  REDO: 'redo',
});

export const ROW_STATUS = Object.freeze({
  APPLIED: 'applied',
  UNDONE: 'undone',
  PARTIAL: 'partial',
});

export const PLAN_ERRORS = Object.freeze({
  INVALID_TARGET: 'INVALID_TARGET',
  UNKNOWN_ENTRY: 'UNKNOWN_ENTRY',
  INDEX_OUT_OF_RANGE: 'INDEX_OUT_OF_RANGE',
  GROUP_NOT_FOUND: 'GROUP_NOT_FOUND',
  INVALID_COUNT: 'INVALID_COUNT',
});

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidId(value) {
  return (
    (typeof value === 'string' && value.length > 0) ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function isValidLabel(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function cloneJsonValue(value) {
  if (value === undefined || value === null) return null;
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    throw new TypeError('command.meta must be JSON-serializable');
  }
  if (text === undefined) {
    throw new TypeError('command.meta must be JSON-serializable');
  }
  return deepFreeze(JSON.parse(text));
}

function isJsonSafe(value) {
  try {
    const text = JSON.stringify(value);
    if (text === undefined) return false;
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function freezeState({ entries, pointer, limit, evictGroups, nextSeq }) {
  return Object.freeze({
    version: HISTORY_VERSION,
    entries: Object.freeze(entries.slice()),
    pointer,
    limit,
    evictGroups,
    nextSeq,
  });
}

function assertStateShape(state) {
  if (
    !isPlainObject(state) ||
    state.version !== HISTORY_VERSION ||
    !Array.isArray(state.entries) ||
    !Number.isInteger(state.pointer) ||
    state.pointer < 0 ||
    state.pointer > state.entries.length ||
    !Number.isInteger(state.limit) ||
    state.limit < 1 ||
    typeof state.evictGroups !== 'boolean' ||
    !Number.isInteger(state.nextSeq) ||
    state.nextSeq < 0
  ) {
    throw new TypeError('invalid history state');
  }
}

function failResult(code, message, extra) {
  return Object.freeze({ code, message, ...(extra ?? {}) });
}

/**
 * Trim oldest entries until the stack fits within `limit`.
 * When `evictGroups` is true, a leading contiguous run sharing a groupId is
 * removed as a unit (the stack may end up below the limit if the run is large).
 * The pointer is shifted left by the number of removed entries (never below 0).
 */
function applyLimit(entries, pointer, limit, evictGroups) {
  const remaining = entries.slice();
  const evicted = [];
  let nextPointer = pointer;
  while (remaining.length > limit) {
    const oldest = remaining[0];
    let removeCount = 1;
    if (evictGroups && oldest.groupId !== null && oldest.groupId !== undefined) {
      while (
        removeCount < remaining.length &&
        remaining[removeCount].groupId === oldest.groupId
      ) {
        removeCount += 1;
      }
    }
    const removed = remaining.splice(0, removeCount);
    for (const entry of removed) evicted.push(entry);
    nextPointer = Math.max(0, nextPointer - removeCount);
  }
  return { entries: remaining, pointer: nextPointer, evicted };
}

function normalizeCommand(command, seq, usedIds, options = {}) {
  if (!isPlainObject(command)) {
    throw new TypeError('command must be an object');
  }

  const rawLabel = command.label;
  if (!isValidLabel(rawLabel)) {
    throw new TypeError('command.label must be a non-empty string');
  }
  const label = rawLabel.trim();

  let kind = command.kind === undefined ? DEFAULT_KIND : command.kind;
  if (typeof kind !== 'string' || kind.trim().length === 0) {
    throw new TypeError('command.kind must be a non-empty string');
  }
  kind = kind.trim();

  let at = command.at;
  if (at === undefined) {
    at = options.now === undefined ? Date.now() : options.now;
  }
  if (!isFiniteNumber(at)) {
    throw new TypeError('command.at must be a finite number');
  }

  let id;
  if (command.id === undefined || command.id === null) {
    const base = `h${seq}`;
    id = base;
    let suffix = 1;
    while (usedIds.has(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
  } else {
    if (!isValidId(command.id)) {
      throw new TypeError('command.id must be a non-empty string or finite number');
    }
    if (usedIds.has(command.id)) {
      throw new TypeError(`duplicate entry id: ${String(command.id)}`);
    }
    id = command.id;
  }

  let groupId = command.groupId === undefined ? null : command.groupId;
  if (groupId !== null && !isValidId(groupId)) {
    throw new TypeError('command.groupId must be null or a valid id');
  }

  let groupLabel = command.groupLabel === undefined ? null : command.groupLabel;
  if (groupLabel !== null) {
    if (!isValidLabel(groupLabel)) {
      throw new TypeError('command.groupLabel must be null or a non-empty string');
    }
    groupLabel = groupLabel.trim();
  }

  const meta = cloneJsonValue(command.meta);

  return Object.freeze({ id, seq, label, kind, at, groupId, groupLabel, meta });
}

// ---------------------------------------------------------------------------
// State creation / stack commands
// ---------------------------------------------------------------------------

/** Create an empty history state. */
export function createHistoryState(options = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError('options must be an object');
  }
  const limit = options.limit === undefined ? DEFAULT_LIMIT : options.limit;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new TypeError('limit must be an integer >= 1');
  }
  const evictGroups = options.evictGroups === undefined ? false : options.evictGroups;
  if (typeof evictGroups !== 'boolean') {
    throw new TypeError('evictGroups must be a boolean');
  }
  return freezeState({
    entries: [],
    pointer: 0,
    limit,
    evictGroups,
    nextSeq: 1,
  });
}

/**
 * Record a new command at the current pointer.
 * Any undone entries after the pointer (redo branch) are discarded, then the
 * stack limit is enforced by evicting oldest entries.
 *
 * Returns { state, changed: true, entry, discarded, evicted, fromPointer, pointer }.
 */
export function pushCommand(state, command, options = {}) {
  assertStateShape(state);
  const seq = state.nextSeq;
  const usedIds = new Set(state.entries.map((entry) => entry.id));
  const entry = normalizeCommand(command, seq, usedIds, options);

  const discarded = state.entries.slice(state.pointer);
  const kept = state.entries.slice(0, state.pointer);
  const appended = [...kept, entry];
  const trimmed = applyLimit(appended, appended.length, state.limit, state.evictGroups);

  const nextState = freezeState({
    entries: trimmed.entries,
    pointer: trimmed.pointer,
    limit: state.limit,
    evictGroups: state.evictGroups,
    nextSeq: seq + 1,
  });

  return Object.freeze({
    state: nextState,
    changed: true,
    entry,
    discarded: Object.freeze(discarded),
    evicted: Object.freeze(trimmed.evicted),
    fromPointer: state.pointer,
    pointer: trimmed.pointer,
  });
}

/** Move the pointer back by one entry (undo). */
export function undo(state) {
  assertStateShape(state);
  if (state.pointer === 0) {
    return Object.freeze({
      state,
      changed: false,
      entry: null,
      fromPointer: 0,
      pointer: 0,
      index: -1,
    });
  }
  const index = state.pointer - 1;
  const entry = state.entries[index];
  const nextState = freezeState({
    entries: state.entries,
    pointer: index,
    limit: state.limit,
    evictGroups: state.evictGroups,
    nextSeq: state.nextSeq,
  });
  return Object.freeze({
    state: nextState,
    changed: true,
    entry,
    fromPointer: state.pointer,
    pointer: index,
    index,
  });
}

/** Move the pointer forward by one entry (redo). */
export function redo(state) {
  assertStateShape(state);
  if (state.pointer >= state.entries.length) {
    return Object.freeze({
      state,
      changed: false,
      entry: null,
      fromPointer: state.pointer,
      pointer: state.pointer,
      index: -1,
    });
  }
  const index = state.pointer;
  const entry = state.entries[index];
  const nextState = freezeState({
    entries: state.entries,
    pointer: index + 1,
    limit: state.limit,
    evictGroups: state.evictGroups,
    nextSeq: state.nextSeq,
  });
  return Object.freeze({
    state: nextState,
    changed: true,
    entry,
    fromPointer: state.pointer,
    pointer: index + 1,
    index,
  });
}

/** Change the stack limit, trimming immediately when it shrinks. */
export function setLimit(state, limit) {
  assertStateShape(state);
  if (!Number.isInteger(limit) || limit < 1) {
    throw new TypeError('limit must be an integer >= 1');
  }
  if (limit === state.limit) {
    return Object.freeze({
      state,
      changed: false,
      evicted: Object.freeze([]),
    });
  }
  const trimmed = applyLimit(state.entries, state.pointer, limit, state.evictGroups);
  const nextState = freezeState({
    entries: trimmed.entries,
    pointer: trimmed.pointer,
    limit,
    evictGroups: state.evictGroups,
    nextSeq: state.nextSeq,
  });
  return Object.freeze({
    state: nextState,
    changed: true,
    evicted: Object.freeze(trimmed.evicted),
  });
}

/** Convenience queries. */
export function canUndo(state) {
  assertStateShape(state);
  return state.pointer > 0;
}

export function canRedo(state) {
  assertStateShape(state);
  return state.pointer < state.entries.length;
}

export function getCurrentEntry(state) {
  assertStateShape(state);
  return state.pointer > 0 ? state.entries[state.pointer - 1] : null;
}

export function getEntry(state, id) {
  assertStateShape(state);
  for (const entry of state.entries) {
    if (entry.id === id) return entry;
  }
  return null;
}

export function getGroupEntries(state, groupId) {
  assertStateShape(state);
  return Object.freeze(state.entries.filter((entry) => entry.groupId === groupId));
}

// ---------------------------------------------------------------------------
// Multi-step plans (pointer movement only; caller executes actual undo/redo)
// ---------------------------------------------------------------------------

function resolveTarget(state, target, options = {}) {
  if (!isPlainObject(options)) {
    return { ok: false, error: PLAN_ERRORS.INVALID_TARGET };
  }
  if (
    options.position !== undefined &&
    options.position !== 'before' &&
    options.position !== 'after'
  ) {
    return { ok: false, error: PLAN_ERRORS.INVALID_TARGET };
  }
  if (options.before !== undefined && typeof options.before !== 'boolean') {
    return { ok: false, error: PLAN_ERRORS.INVALID_TARGET };
  }
  const before = options.before === true || options.position === 'before';

  if (isPlainObject(target)) {
    if ('pointer' in target) {
      const p = target.pointer;
      if (!Number.isInteger(p) || p < 0 || p > state.entries.length) {
        return { ok: false, error: PLAN_ERRORS.INDEX_OUT_OF_RANGE };
      }
      return { ok: true, pointer: p, meta: {} };
    }
    if ('id' in target) {
      const index = state.entries.findIndex((entry) => entry.id === target.id);
      if (index === -1) {
        return {
          ok: false,
          error: PLAN_ERRORS.UNKNOWN_ENTRY,
          meta: { targetEntryId: target.id },
        };
      }
      return {
        ok: true,
        pointer: before ? index : index + 1,
        meta: { targetEntryId: state.entries[index].id },
      };
    }
    if ('index' in target) {
      const index = target.index;
      if (!Number.isInteger(index) || index < 0 || index >= state.entries.length) {
        return { ok: false, error: PLAN_ERRORS.INDEX_OUT_OF_RANGE };
      }
      return {
        ok: true,
        pointer: before ? index : index + 1,
        meta: { targetEntryId: state.entries[index].id },
      };
    }
    if ('groupId' in target) {
      if (!isValidId(target.groupId)) {
        return { ok: false, error: PLAN_ERRORS.INVALID_TARGET };
      }
      let first = -1;
      let last = -1;
      for (let i = 0; i < state.entries.length; i += 1) {
        if (state.entries[i].groupId === target.groupId) {
          if (first === -1) first = i;
          last = i;
        }
      }
      if (last === -1) {
        return {
          ok: false,
          error: PLAN_ERRORS.GROUP_NOT_FOUND,
          meta: { groupId: target.groupId },
        };
      }
      return {
        ok: true,
        pointer: before ? first : last + 1,
        meta: { groupId: target.groupId },
      };
    }
    return { ok: false, error: PLAN_ERRORS.INVALID_TARGET };
  }

  if (isValidId(target)) {
    const index = state.entries.findIndex((entry) => entry.id === target);
    if (index === -1) {
      return {
        ok: false,
        error: PLAN_ERRORS.UNKNOWN_ENTRY,
        meta: { targetEntryId: target },
      };
    }
    return {
      ok: true,
      pointer: before ? index : index + 1,
      meta: { targetEntryId: state.entries[index].id },
    };
  }

  return { ok: false, error: PLAN_ERRORS.INVALID_TARGET };
}

function makePlan(state, targetPointer, meta = {}) {
  const fromPointer = state.pointer;
  const steps = [];

  if (targetPointer < fromPointer) {
    for (let i = fromPointer - 1; i >= targetPointer; i -= 1) {
      steps.push(
        Object.freeze({
          action: PLAN_ACTIONS.UNDO,
          entryId: state.entries[i].id,
          entry: state.entries[i],
          index: i,
          fromPointer: i + 1,
          toPointer: i,
        }),
      );
    }
  } else if (targetPointer > fromPointer) {
    for (let i = fromPointer; i < targetPointer; i += 1) {
      steps.push(
        Object.freeze({
          action: PLAN_ACTIONS.REDO,
          entryId: state.entries[i].id,
          entry: state.entries[i],
          index: i,
          fromPointer: i,
          toPointer: i + 1,
        }),
      );
    }
  }

  const direction =
    targetPointer < fromPointer
      ? PLAN_ACTIONS.UNDO
      : targetPointer > fromPointer
        ? PLAN_ACTIONS.REDO
        : 'none';

  return Object.freeze({
    ok: true,
    error: null,
    direction,
    fromPointer,
    toPointer: targetPointer,
    targetPointer,
    steps: Object.freeze(steps),
    count: steps.length,
    changed: steps.length > 0,
    ...meta,
  });
}

function makeFailedPlan(state, error, meta = {}) {
  return Object.freeze({
    ok: false,
    error,
    direction: 'none',
    fromPointer: state.pointer,
    toPointer: state.pointer,
    targetPointer: null,
    steps: Object.freeze([]),
    count: 0,
    changed: false,
    ...meta,
  });
}

/**
 * Build a plan to move the pointer so the target becomes the boundary.
 * Target forms:
 *   - entry id (string | number)
 *   - { id }        -> pointer after that entry (or before with position:'before')
 *   - { index }     -> entry index (0-based)
 *   - { pointer }   -> absolute pointer 0..entries.length
 *   - { groupId }   -> pointer after the last entry of the group (before with position:'before')
 * Options: { position: 'before' | 'after', before: boolean }
 */
export function planTo(state, target, options = {}) {
  assertStateShape(state);
  const resolved = resolveTarget(state, target, options);
  if (!resolved.ok) {
    return makeFailedPlan(state, resolved.error, resolved.meta ?? {});
  }
  return makePlan(state, resolved.pointer, resolved.meta ?? {});
}

/** Plan up to `count` undo steps (clamped to available applied entries). */
export function planUndo(state, count = 1) {
  assertStateShape(state);
  if (!Number.isInteger(count) || count < 0) {
    return makeFailedPlan(state, PLAN_ERRORS.INVALID_COUNT, { requested: count });
  }
  const available = state.pointer;
  const actual = Math.min(count, available);
  const plan = makePlan(state, state.pointer - actual, { requested: count });
  if (actual < count) {
    return Object.freeze({ ...plan, clamped: true });
  }
  return Object.freeze({ ...plan, clamped: false });
}

/** Plan up to `count` redo steps (clamped to available undone entries). */
export function planRedo(state, count = 1) {
  assertStateShape(state);
  if (!Number.isInteger(count) || count < 0) {
    return makeFailedPlan(state, PLAN_ERRORS.INVALID_COUNT, { requested: count });
  }
  const available = state.entries.length - state.pointer;
  const actual = Math.min(count, available);
  const plan = makePlan(state, state.pointer + actual, { requested: count });
  if (actual < count) {
    return Object.freeze({ ...plan, clamped: true });
  }
  return Object.freeze({ ...plan, clamped: false });
}

/**
 * Apply a plan to the history state (pointer move only).
 * Returns { state, changed, error }.
 * Errors: 'INVALID_PLAN' | 'STALE_PLAN' | null.
 */
export function applyPlan(state, plan) {
  assertStateShape(state);
  if (!isPlainObject(plan) || plan.ok !== true || !Array.isArray(plan.steps)) {
    return Object.freeze({ state, changed: false, error: 'INVALID_PLAN' });
  }
  if (plan.fromPointer !== state.pointer) {
    return Object.freeze({ state, changed: false, error: 'STALE_PLAN' });
  }
  if (
    !Number.isInteger(plan.toPointer) ||
    plan.toPointer < 0 ||
    plan.toPointer > state.entries.length
  ) {
    return Object.freeze({ state, changed: false, error: 'INVALID_PLAN' });
  }

  let cursor = plan.fromPointer;
  for (const step of plan.steps) {
    if (!isPlainObject(step) || step.fromPointer !== cursor) {
      return Object.freeze({ state, changed: false, error: 'INVALID_PLAN' });
    }
    if (step.action === PLAN_ACTIONS.UNDO) {
      if (step.index !== cursor - 1 || step.toPointer !== cursor - 1) {
        return Object.freeze({ state, changed: false, error: 'INVALID_PLAN' });
      }
    } else if (step.action === PLAN_ACTIONS.REDO) {
      if (step.index !== cursor || step.toPointer !== cursor + 1) {
        return Object.freeze({ state, changed: false, error: 'INVALID_PLAN' });
      }
    } else {
      return Object.freeze({ state, changed: false, error: 'INVALID_PLAN' });
    }
    const entry = state.entries[step.index];
    if (!entry || entry.id !== step.entryId) {
      return Object.freeze({ state, changed: false, error: 'STALE_PLAN' });
    }
    cursor = step.toPointer;
  }

  if (cursor !== plan.toPointer) {
    return Object.freeze({ state, changed: false, error: 'INVALID_PLAN' });
  }
  if (plan.toPointer === state.pointer) {
    return Object.freeze({ state, changed: false, error: null });
  }

  const nextState = freezeState({
    entries: state.entries,
    pointer: plan.toPointer,
    limit: state.limit,
    evictGroups: state.evictGroups,
    nextSeq: state.nextSeq,
  });
  return Object.freeze({ state: nextState, changed: true, error: null });
}

/** Convenience: plan to a target and apply the pointer move. */
export function moveTo(state, target, options = {}) {
  const plan = planTo(state, target, options);
  if (!plan.ok) {
    return Object.freeze({ state, changed: false, error: plan.error, plan });
  }
  const applied = applyPlan(state, plan);
  return Object.freeze({
    state: applied.state,
    changed: applied.changed,
    error: applied.error,
    plan,
  });
}

/** Convenience: plan + apply multiple undos. */
export function undoMany(state, count = 1) {
  const plan = planUndo(state, count);
  if (!plan.ok) {
    return Object.freeze({ state, changed: false, error: plan.error, plan, steps: plan.steps });
  }
  const applied = applyPlan(state, plan);
  return Object.freeze({
    state: applied.state,
    changed: applied.changed,
    error: applied.error,
    plan,
    steps: plan.steps,
  });
}

/** Convenience: plan + apply multiple redos. */
export function redoMany(state, count = 1) {
  const plan = planRedo(state, count);
  if (!plan.ok) {
    return Object.freeze({ state, changed: false, error: plan.error, plan, steps: plan.steps });
  }
  const applied = applyPlan(state, plan);
  return Object.freeze({
    state: applied.state,
    changed: applied.changed,
    error: applied.error,
    plan,
    steps: plan.steps,
  });
}

// ---------------------------------------------------------------------------
// Panel list view
// ---------------------------------------------------------------------------

function buildEntryRow(entry, index, pointer) {
  const isUndone = index >= pointer;
  const isCurrent = index === pointer - 1;
  return Object.freeze({
    type: 'entry',
    key: `entry:${String(entry.id)}`,
    entryId: entry.id,
    groupId: entry.groupId,
    groupLabel: entry.groupLabel,
    label: entry.label,
    kind: entry.kind,
    at: entry.at,
    seq: entry.seq,
    meta: entry.meta,
    index,
    firstIndex: index,
    lastIndex: index,
    memberCount: 1,
    memberIds: Object.freeze([entry.id]),
    pointerBefore: index,
    pointerAfter: index + 1,
    status: isUndone ? ROW_STATUS.UNDONE : ROW_STATUS.APPLIED,
    isCurrent,
    isUndone,
    dimmed: isUndone,
    highlight: isCurrent,
    appliedCount: isUndone ? 0 : 1,
    undoneCount: isUndone ? 1 : 0,
    mixed: false,
  });
}

function buildGroupRow(entries, start, end, pointer) {
  const members = entries.slice(start, end);
  const lastIndex = end - 1;
  let appliedCount = 0;
  let undoneCount = 0;
  for (let i = start; i < end; i += 1) {
    if (i < pointer) appliedCount += 1;
    else undoneCount += 1;
  }
  const first = members[0];
  const last = members[members.length - 1];
  const isUndone = appliedCount === 0;
  const mixed = appliedCount > 0 && undoneCount > 0;
  const isCurrent = pointer - 1 >= start && pointer - 1 < end;

  let groupLabel = first.groupLabel;
  if (groupLabel === null) {
    for (const member of members) {
      if (member.groupLabel !== null) {
        groupLabel = member.groupLabel;
        break;
      }
    }
  }
  const label =
    groupLabel !== null
      ? groupLabel
      : members.length === 1
        ? first.label
        : `${first.label} 외 ${members.length - 1}개`;

  let status = ROW_STATUS.APPLIED;
  if (isUndone) status = ROW_STATUS.UNDONE;
  else if (mixed) status = ROW_STATUS.PARTIAL;

  return Object.freeze({
    type: 'group',
    key: `group:${String(first.groupId)}:${start}`,
    entryId: null,
    groupId: first.groupId,
    groupLabel,
    label,
    kind: 'group',
    at: last.at,
    startedAt: first.at,
    endedAt: last.at,
    seq: last.seq,
    meta: null,
    index: lastIndex,
    firstIndex: start,
    lastIndex,
    memberCount: members.length,
    memberIds: Object.freeze(members.map((member) => member.id)),
    memberLabels: Object.freeze(members.map((member) => member.label)),
    pointerBefore: start,
    pointerAfter: end,
    status,
    isCurrent,
    isUndone,
    dimmed: isUndone,
    highlight: isCurrent,
    appliedCount,
    undoneCount,
    mixed,
  });
}

/**
 * Compute the panel row list.
 *
 * Options:
 *   - collapseGroups: boolean (default true) — collapse contiguous groupId runs into one row
 *   - expandedGroupIds: Array | Set — groupIds to show expanded even when collapseGroups is true
 *
 * Row fields: type ('entry' | 'group'), key, label, kind, at, status
 * ('applied' | 'undone' | 'partial'), isCurrent, highlight (current position),
 * isUndone, dimmed (undone/redo rows), pointerBefore, pointerAfter, group info.
 */
export function buildPanelView(state, options = {}) {
  assertStateShape(state);
  if (!isPlainObject(options)) {
    throw new TypeError('options must be an object');
  }
  const collapseGroups =
    options.collapseGroups === undefined ? true : options.collapseGroups;
  if (typeof collapseGroups !== 'boolean') {
    throw new TypeError('collapseGroups must be a boolean');
  }

  let expanded = new Set();
  if (options.expandedGroupIds !== undefined && options.expandedGroupIds !== null) {
    const raw = options.expandedGroupIds;
    if (raw instanceof Set) expanded = new Set(raw);
    else if (Array.isArray(raw)) expanded = new Set(raw);
    else throw new TypeError('expandedGroupIds must be an array or Set');
  }

  const pointer = state.pointer;
  const total = state.entries.length;
  const rows = [];
  let i = 0;
  while (i < total) {
    const entry = state.entries[i];
    if (
      collapseGroups &&
      entry.groupId !== null &&
      !expanded.has(entry.groupId)
    ) {
      let j = i + 1;
      while (
        j < total &&
        state.entries[j].groupId === entry.groupId
      ) {
        j += 1;
      }
      rows.push(buildGroupRow(state.entries, i, j, pointer));
      i = j;
    } else {
      rows.push(buildEntryRow(entry, i, pointer));
      i += 1;
    }
  }

  return Object.freeze({
    pointer,
    total,
    currentIndex: pointer > 0 ? pointer - 1 : -1,
    currentEntryId: pointer > 0 ? state.entries[pointer - 1].id : null,
    canUndo: pointer > 0,
    canRedo: pointer < total,
    undoCount: pointer,
    redoCount: total - pointer,
    rows: Object.freeze(rows),
  });
}

// ---------------------------------------------------------------------------
// Serialization / validation
// ---------------------------------------------------------------------------

/**
 * Validate a live history state. Returns { ok, errors, warnings }.
 * Errors/warnings are frozen objects { code, message, ... }.
 */
export function validateHistoryState(state) {
  const errors = [];
  const warnings = [];
  const err = (code, message, extra) =>
    errors.push(failResult(code, message, extra));
  const warn = (code, message, extra) =>
    warnings.push(failResult(code, message, extra));

  if (!isPlainObject(state)) {
    err('INVALID_STATE', '히스토리 상태는 객체여야 합니다.');
    return Object.freeze({
      ok: false,
      errors: Object.freeze(errors),
      warnings: Object.freeze(warnings),
    });
  }
  if (state.version !== HISTORY_VERSION) {
    err('UNSUPPORTED_VERSION', `지원하지 않는 버전입니다: ${String(state.version)}`);
  }
  const limitValid = Number.isInteger(state.limit) && state.limit >= 1;
  if (!limitValid) {
    err('INVALID_LIMIT', 'limit은 1 이상의 정수여야 합니다.');
  }
  if (typeof state.evictGroups !== 'boolean') {
    err('INVALID_EVICT_GROUPS', 'evictGroups는 불리언이어야 합니다.');
  }
  if (!Array.isArray(state.entries)) {
    err('INVALID_ENTRIES', 'entries는 배열이어야 합니다.');
    return Object.freeze({
      ok: false,
      errors: Object.freeze(errors),
      warnings: Object.freeze(warnings),
    });
  }

  const ids = new Set();
  const seqs = new Set();
  let maxSeq = -1;
  for (let i = 0; i < state.entries.length; i += 1) {
    const entry = state.entries[i];
    if (!isPlainObject(entry)) {
      err('INVALID_ENTRY', `entries[${i}]는 객체여야 합니다.`, { index: i });
      continue;
    }
    if (!isValidId(entry.id)) {
      err('INVALID_ID', `entries[${i}].id가 올바르지 않습니다.`, { index: i });
    } else if (ids.has(entry.id)) {
      err('DUPLICATE_ID', `entries[${i}].id가 중복됩니다: ${String(entry.id)}`, { index: i });
    } else {
      ids.add(entry.id);
    }
    if (!Number.isInteger(entry.seq) || entry.seq < 0) {
      err('INVALID_SEQ', `entries[${i}].seq는 0 이상의 정수여야 합니다.`, { index: i });
    } else if (seqs.has(entry.seq)) {
      err('DUPLICATE_SEQ', `entries[${i}].seq가 중복됩니다: ${entry.seq}`, { index: i });
    } else {
      seqs.add(entry.seq);
      if (entry.seq > maxSeq) maxSeq = entry.seq;
    }
    if (!isValidLabel(entry.label)) {
      err('INVALID_LABEL', `entries[${i}].label은 비어 있지 않은 문자열이어야 합니다.`, { index: i });
    }
    if (typeof entry.kind !== 'string' || entry.kind.trim().length === 0) {
      err('INVALID_KIND', `entries[${i}].kind는 비어 있지 않은 문자열이어야 합니다.`, { index: i });
    }
    if (!isFiniteNumber(entry.at)) {
      err('INVALID_AT', `entries[${i}].at은 유한한 숫자여야 합니다.`, { index: i });
    }
    if (entry.groupId !== null && !isValidId(entry.groupId)) {
      err('INVALID_GROUP_ID', `entries[${i}].groupId가 올바르지 않습니다.`, { index: i });
    }
    if (entry.groupLabel !== null && !isValidLabel(entry.groupLabel)) {
      err('INVALID_GROUP_LABEL', `entries[${i}].groupLabel이 올바르지 않습니다.`, { index: i });
    }
    if (entry.meta !== null && !isJsonSafe(entry.meta)) {
      err('INVALID_META', `entries[${i}].meta는 JSON 직렬화 가능해야 합니다.`, { index: i });
    }
  }

  if (
    !Number.isInteger(state.pointer) ||
    state.pointer < 0 ||
    state.pointer > state.entries.length
  ) {
    err('INVALID_POINTER', `pointer는 0..${state.entries.length} 정수여야 합니다.`);
  }
  if (!Number.isInteger(state.nextSeq) || state.nextSeq < 0) {
    err('INVALID_NEXT_SEQ', 'nextSeq는 0 이상의 정수여야 합니다.');
  } else if (state.nextSeq <= maxSeq) {
    err('INVALID_NEXT_SEQ', 'nextSeq는 모든 entry.seq보다 커야 합니다.');
  }
  if (limitValid && state.entries.length > state.limit) {
    warn('LIMIT_EXCEEDED', 'entries 수가 limit을 초과했습니다.');
  }

  return Object.freeze({
    ok: errors.length === 0,
    errors: Object.freeze(errors),
    warnings: Object.freeze(warnings),
  });
}

/** Deterministic JSON serialization of a valid history state. */
export function serializeHistory(state) {
  const validation = validateHistoryState(state);
  if (!validation.ok) {
    const codes = validation.errors.map((item) => item.code).join(', ');
    throw new TypeError(`invalid history state: ${codes}`);
  }
  const payload = {
    version: HISTORY_VERSION,
    limit: state.limit,
    evictGroups: state.evictGroups,
    pointer: state.pointer,
    nextSeq: state.nextSeq,
    entries: state.entries.map((entry) => ({
      id: entry.id,
      seq: entry.seq,
      label: entry.label,
      kind: entry.kind,
      at: entry.at,
      groupId: entry.groupId,
      groupLabel: entry.groupLabel,
      meta: entry.meta,
    })),
  };
  return JSON.stringify(payload);
}

/**
 * Restore a history state from a JSON string or plain object.
 * Never throws on malformed data: returns
 *   { ok, state, errors, warnings, evicted }
 * - Fatal errors (ok=false) yield state=null.
 * - Repairable issues (missing seq/id/kind/at/pointer/nextSeq, over-limit) are
 *   normalized and reported in warnings.
 */
export function deserializeHistory(input) {
  const errors = [];
  const warnings = [];
  const err = (code, message, extra) =>
    errors.push(failResult(code, message, extra));
  const warn = (code, message, extra) =>
    warnings.push(failResult(code, message, extra));
  const finish = (state, evicted) =>
    Object.freeze({
      ok: errors.length === 0 && state !== null,
      state: errors.length === 0 ? state : null,
      errors: Object.freeze(errors),
      warnings: Object.freeze(warnings),
      evicted: Object.freeze(evicted),
    });

  let raw = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (parseError) {
      err('INVALID_JSON', `JSON 파싱 실패: ${parseError.message}`);
      return finish(null, []);
    }
  }
  if (!isPlainObject(raw)) {
    err('INVALID_ROOT', '히스토리 데이터는 객체여야 합니다.');
    return finish(null, []);
  }

  let version = raw.version;
  if (version === undefined) {
    version = HISTORY_VERSION;
    warn('VERSION_DEFAULTED', `version 누락으로 ${HISTORY_VERSION}을 가정했습니다.`);
  } else if (version !== HISTORY_VERSION) {
    err('UNSUPPORTED_VERSION', `지원하지 않는 버전입니다: ${String(version)}`);
  }

  let limit = raw.limit;
  if (limit === undefined) {
    limit = DEFAULT_LIMIT;
    warn('LIMIT_DEFAULTED', `limit 누락으로 기본값 ${DEFAULT_LIMIT}을 사용했습니다.`);
  } else if (!Number.isInteger(limit) || limit < 1) {
    err('INVALID_LIMIT', 'limit은 1 이상의 정수여야 합니다.');
    limit = DEFAULT_LIMIT;
  }

  let evictGroups = raw.evictGroups;
  if (evictGroups === undefined) {
    evictGroups = false;
    warn('EVICT_GROUPS_DEFAULTED', 'evictGroups 누락으로 false를 사용했습니다.');
  } else if (typeof evictGroups !== 'boolean') {
    err('INVALID_EVICT_GROUPS', 'evictGroups는 불리언이어야 합니다.');
    evictGroups = false;
  }

  let rawEntries = raw.entries;
  if (!Array.isArray(rawEntries)) {
    err('INVALID_ENTRIES', 'entries는 배열이어야 합니다.');
    rawEntries = [];
  }

  const entries = [];
  const ids = new Set();
  const seqs = new Set();
  let maxSeq = -1;

  for (let i = 0; i < rawEntries.length; i += 1) {
    const re = rawEntries[i];
    if (!isPlainObject(re)) {
      err('INVALID_ENTRY', `entries[${i}]는 객체여야 합니다.`, { index: i });
      continue;
    }

    let seq = re.seq;
    if (seq === undefined) {
      seq = maxSeq + 1;
      warn('SEQ_ASSIGNED', `entries[${i}].seq 누락으로 ${seq}을 배정했습니다.`, { index: i });
    } else if (!Number.isInteger(seq) || seq < 0) {
      err('INVALID_SEQ', `entries[${i}].seq는 0 이상의 정수여야 합니다.`, { index: i });
      seq = maxSeq + 1;
    } else if (seqs.has(seq)) {
      err('DUPLICATE_SEQ', `entries[${i}].seq가 중복됩니다: ${seq}`, { index: i });
    }
    seqs.add(seq);
    if (seq > maxSeq) maxSeq = seq;

    let id = re.id;
    if (id === undefined || id === null) {
      const base = `h${seq}`;
      id = base;
      let suffix = 1;
      while (ids.has(id)) {
        id = `${base}-${suffix}`;
        suffix += 1;
      }
      warn('ID_ASSIGNED', `entries[${i}].id 누락으로 ${String(id)}을 배정했습니다.`, { index: i });
    } else if (!isValidId(id)) {
      err('INVALID_ID', `entries[${i}].id가 올바르지 않습니다.`, { index: i });
      id = `invalid-${i}`;
      while (ids.has(id)) id = `${id}-x`;
    } else if (ids.has(id)) {
      err('DUPLICATE_ID', `entries[${i}].id가 중복됩니다: ${String(id)}`, { index: i });
    }
    ids.add(id);

    let label = re.label;
    if (!isValidLabel(label)) {
      err('INVALID_LABEL', `entries[${i}].label은 비어 있지 않은 문자열이어야 합니다.`, { index: i });
      label = typeof label === 'string' && label.length > 0 ? label : '(라벨 없음)';
    } else {
      label = label.trim();
    }

    let kind = re.kind;
    if (kind === undefined) {
      kind = DEFAULT_KIND;
      warn('KIND_DEFAULTED', `entries[${i}].kind 누락으로 '${DEFAULT_KIND}'을 사용했습니다.`, { index: i });
    } else if (typeof kind !== 'string' || kind.trim().length === 0) {
      err('INVALID_KIND', `entries[${i}].kind는 비어 있지 않은 문자열이어야 합니다.`, { index: i });
      kind = DEFAULT_KIND;
    } else {
      kind = kind.trim();
    }

    let at = re.at;
    if (at === undefined) {
      at = 0;
      warn('AT_DEFAULTED', `entries[${i}].at 누락으로 0을 사용했습니다.`, { index: i });
    } else if (!isFiniteNumber(at)) {
      err('INVALID_AT', `entries[${i}].at은 유한한 숫자여야 합니다.`, { index: i });
      at = 0;
    }

    let groupId = re.groupId === undefined ? null : re.groupId;
    if (groupId !== null && !isValidId(groupId)) {
      err('INVALID_GROUP_ID', `entries[${i}].groupId가 올바르지 않습니다.`, { index: i });
      groupId = null;
    }

    let groupLabel = re.groupLabel === undefined ? null : re.groupLabel;
    if (groupLabel !== null) {
      if (!isValidLabel(groupLabel)) {
        err('INVALID_GROUP_LABEL', `entries[${i}].groupLabel이 올바르지 않습니다.`, { index: i });
        groupLabel = null;
      } else {
        groupLabel = groupLabel.trim();
      }
    }

    let meta = re.meta === undefined ? null : re.meta;
    if (meta !== null) {
      if (!isJsonSafe(meta)) {
        err('INVALID_META', `entries[${i}].meta는 JSON 직렬화 가능해야 합니다.`, { index: i });
        meta = null;
      } else {
        meta = deepFreeze(JSON.parse(JSON.stringify(meta)));
      }
    }

    entries.push(
      Object.freeze({ id, seq, label, kind, at, groupId, groupLabel, meta }),
    );
  }

  let pointer = raw.pointer;
  if (pointer === undefined) {
    pointer = entries.length;
    warn('POINTER_DEFAULTED', `pointer 누락으로 ${pointer}를 사용했습니다.`);
  } else if (
    !Number.isInteger(pointer) ||
    pointer < 0 ||
    pointer > entries.length
  ) {
    err('INVALID_POINTER', `pointer는 0..${entries.length} 정수여야 합니다.`);
    pointer = Number.isInteger(pointer)
      ? Math.min(Math.max(pointer, 0), entries.length)
      : entries.length;
  }

  let nextSeq = raw.nextSeq;
  if (nextSeq === undefined) {
    nextSeq = maxSeq + 1;
    warn('NEXT_SEQ_DEFAULTED', `nextSeq 누락으로 ${nextSeq}을 사용했습니다.`);
  } else if (!Number.isInteger(nextSeq) || nextSeq < 0) {
    err('INVALID_NEXT_SEQ', 'nextSeq는 0 이상의 정수여야 합니다.');
    nextSeq = maxSeq + 1;
  } else if (nextSeq <= maxSeq) {
    warn('NEXT_SEQ_REPAIRED', `nextSeq(${nextSeq})가 최대 seq(${maxSeq}) 이하라 ${maxSeq + 1}로 보정했습니다.`);
    nextSeq = maxSeq + 1;
  }
  if (nextSeq < 1) nextSeq = Math.max(maxSeq + 1, 1);

  let finalEntries = entries;
  let finalPointer = pointer;
  const evicted = [];
  if (entries.length > limit) {
    const trimmed = applyLimit(entries, pointer, limit, evictGroups);
    finalEntries = trimmed.entries;
    finalPointer = trimmed.pointer;
    evicted.push(...trimmed.evicted);
    warn(
      'LIMIT_TRUNCATED',
      `상한(${limit}) 초과로 오래된 항목 ${evicted.length}개를 정리했습니다.`,
      { evictedIds: Object.freeze(evicted.map((entry) => entry.id)) },
    );
  }

  if (errors.length > 0) {
    return finish(null, evicted);
  }

  const state = freezeState({
    entries: finalEntries,
    pointer: finalPointer,
    limit,
    evictGroups,
    nextSeq,
  });
  return finish(state, evicted);
}
