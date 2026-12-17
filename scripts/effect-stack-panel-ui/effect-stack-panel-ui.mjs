/**
 * Effect stack panel UI — pure, DOM-free state and view helpers.
 *
 * All state transitions are immutable: input state/items are never mutated and
 * a new state object is returned (or the same reference when nothing changed).
 * Safe to call from UI code, recipes, or AI tool actions.
 */

export const DEFAULT_COALESCE_WINDOW_MS = 500;

export const EMPTY_STACK_TITLE = 'No effects in this clip';
export const EMPTY_STACK_MESSAGE = 'Add an effect to start adjusting this clip.';

export class EffectStackError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'EffectStackError';
    this.code = code;
    this.details = details;
  }
}

/* -------------------------------------------------------------------------- */
/* Internal helpers                                                           */
/* -------------------------------------------------------------------------- */

function decimalPlaces(value) {
  if (!Number.isFinite(value)) return 0;
  const text = String(value);
  if (text.includes('e-')) {
    const [mantissa, exponent] = text.split('e-');
    const fraction = (mantissa.split('.')[1] ?? '').length;
    return fraction + Number(exponent);
  }
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

function roundTo(value, precision) {
  if (!Number.isFinite(value)) return value;
  const safePrecision = Math.max(0, Math.min(12, Math.trunc(precision)));
  let result;
  if (safePrecision === 0) {
    result = Math.round(value);
  } else {
    const factor = 10 ** safePrecision;
    result = Math.round(value * factor) / factor;
  }
  return Object.is(result, -0) ? 0 : result;
}

function getParamPrecision(param) {
  if (Number.isFinite(param.precision)) return param.precision;
  return Math.min(
    10,
    Math.max(
      decimalPlaces(param.step ?? 1),
      decimalPlaces(param.min ?? 0),
      decimalPlaces(param.max ?? 0),
    ),
  );
}

function normalizeNumeric(rawValue, param, fallback) {
  const { min, max, step, precision } = param;
  let numeric;
  if (typeof rawValue === 'number') {
    numeric = rawValue;
  } else if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    numeric = trimmed === '' ? Number.NaN : Number(trimmed);
  } else if (typeof rawValue === 'boolean' || rawValue === null || rawValue === undefined) {
    numeric = Number.NaN;
  } else {
    numeric = Number(rawValue);
  }
  if (!Number.isFinite(numeric)) {
    numeric = Number.isFinite(fallback) ? fallback : min;
  }
  const clamped = Math.min(max, Math.max(min, numeric));
  const snapped = min + Math.round((clamped - min) / step) * step;
  const rounded = roundTo(snapped, precision);
  const result = Math.min(max, Math.max(min, rounded));
  return Object.is(result, -0) ? 0 : result;
}

function formatNumber(value, precision) {
  if (precision <= 0) return String(Math.round(value));
  return String(Number(value.toFixed(precision)));
}

function validateIndex(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new EffectStackError(
      'INVALID_INDEX',
      `${name} must be an integer between ${min} and ${max}`,
      { [name]: value },
    );
  }
}

function findEffectIndex(items, id) {
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) {
    throw new EffectStackError('NOT_FOUND', `Effect "${id}" not found`, { effectId: id });
  }
  return index;
}

function findParamRef(state, effectId, paramId) {
  const effectIndex = findEffectIndex(state.items, effectId);
  const effect = state.items[effectIndex];
  const paramIndex = effect.params.findIndex((param) => param.id === paramId);
  if (paramIndex === -1) {
    throw new EffectStackError(
      'NOT_FOUND',
      `Parameter "${paramId}" not found in effect "${effectId}"`,
      { effectId, paramId },
    );
  }
  return { effectIndex, effect, paramIndex, param: effect.params[paramIndex] };
}

function replaceParamValue(state, effectId, paramId, nextValue) {
  const { effectIndex, effect, paramIndex, param } = findParamRef(state, effectId, paramId);
  if (Object.is(param.value, nextValue)) return state;
  const params = [...effect.params];
  params[paramIndex] = { ...param, value: nextValue };
  const items = [...state.items];
  items[effectIndex] = { ...effect, params };
  return { ...state, items };
}

function makeUniqueId(baseId, existingIds) {
  let candidate = `${baseId}-copy`;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    candidate = `${baseId}-copy-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

function cloneEffectItem(item, newId) {
  return {
    ...item,
    id: newId,
    params: item.params.map((param) => ({ ...param })),
  };
}

/* -------------------------------------------------------------------------- */
/* State model                                                                */
/* -------------------------------------------------------------------------- */

export function createParam(options = {}) {
  const { id, label, min, max, step = 1, defaultValue, value, unit = '' } = options ?? {};
  if (typeof id !== 'string' || id.trim() === '') {
    throw new EffectStackError('INVALID_PARAM', 'Parameter id must be a non-empty string', { id });
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    throw new EffectStackError('INVALID_PARAM', `Parameter "${id}" requires finite min and max`, { id, min, max });
  }
  if (min > max) {
    throw new EffectStackError('INVALID_PARAM', `Parameter "${id}" has min greater than max`, { id, min, max });
  }
  if (!Number.isFinite(step) || step <= 0) {
    throw new EffectStackError('INVALID_PARAM', `Parameter "${id}" requires a positive step`, { id, step });
  }
  const precision = Math.min(
    10,
    Math.max(
      decimalPlaces(step),
      decimalPlaces(min),
      decimalPlaces(max),
      decimalPlaces(defaultValue ?? 0),
      decimalPlaces(value ?? 0),
    ),
  );
  const base = { id, label: label ?? id, type: 'number', min, max, step, unit, precision };
  const defaultRaw = defaultValue ?? value ?? min;
  const normalizedDefault = normalizeNumeric(defaultRaw, base, min);
  const valueRaw = value ?? normalizedDefault;
  const normalizedValue = normalizeNumeric(valueRaw, base, normalizedDefault);
  return { ...base, default: normalizedDefault, value: normalizedValue };
}

export function createEffectItem(options = {}) {
  const { id, kind, label, enabled = true, params = [] } = options ?? {};
  if (typeof id !== 'string' || id.trim() === '') {
    throw new EffectStackError('INVALID_ITEM', 'Effect id must be a non-empty string', { id });
  }
  if (typeof kind !== 'string' || kind.trim() === '') {
    throw new EffectStackError('INVALID_ITEM', 'Effect kind must be a non-empty string', { id, kind });
  }
  if (!Array.isArray(params)) {
    throw new EffectStackError('INVALID_ITEM', 'Effect params must be an array', { id });
  }
  const normalizedParams = params.map((param) => createParam(param));
  const seenParams = new Set();
  for (const param of normalizedParams) {
    if (seenParams.has(param.id)) {
      throw new EffectStackError(
        'DUPLICATE_PARAM_ID',
        `Duplicate parameter id "${param.id}" in effect "${id}"`,
        { effectId: id, paramId: param.id },
      );
    }
    seenParams.add(param.id);
  }
  return {
    id,
    kind,
    label: label ?? kind,
    enabled: Boolean(enabled),
    params: normalizedParams,
  };
}

export function createStackState(options = {}) {
  const { items = [], selectedId = null, collapsed = false } = options ?? {};
  if (!Array.isArray(items)) {
    throw new EffectStackError('INVALID_STATE', 'items must be an array');
  }
  const normalizedItems = items.map((item) => createEffectItem(item));
  const seenIds = new Set();
  for (const item of normalizedItems) {
    if (seenIds.has(item.id)) {
      throw new EffectStackError('DUPLICATE_ID', `Duplicate effect id "${item.id}"`, { effectId: item.id });
    }
    seenIds.add(item.id);
  }
  if (selectedId !== null && !seenIds.has(selectedId)) {
    throw new EffectStackError('NOT_FOUND', `Selected effect "${selectedId}" not found`, { effectId: selectedId });
  }
  return { items: normalizedItems, selectedId, collapsed: Boolean(collapsed) };
}

export function addEffect(state, effect, { index } = {}) {
  const item = createEffectItem(effect);
  if (state.items.some((existing) => existing.id === item.id)) {
    throw new EffectStackError('DUPLICATE_ID', `Effect id "${item.id}" already exists`, { effectId: item.id });
  }
  const insertAt = index === undefined ? state.items.length : index;
  validateIndex(insertAt, 0, state.items.length, 'index');
  const items = [...state.items];
  items.splice(insertAt, 0, item);
  return { ...state, items, selectedId: item.id };
}

export function removeEffect(state, id) {
  const index = findEffectIndex(state.items, id);
  const items = state.items.filter((_, itemIndex) => itemIndex !== index);
  let selectedId = state.selectedId;
  if (selectedId === id) {
    selectedId = items.length === 0 ? null : items[Math.min(index, items.length - 1)].id;
  }
  return { ...state, items, selectedId };
}

export function duplicateEffect(state, id, { newId, select = true } = {}) {
  const index = findEffectIndex(state.items, id);
  const source = state.items[index];
  const existingIds = new Set(state.items.map((item) => item.id));
  const targetId = newId ?? makeUniqueId(source.id, existingIds);
  if (typeof targetId !== 'string' || targetId.trim() === '') {
    throw new EffectStackError('INVALID_ITEM', 'Duplicate effect id must be a non-empty string', { newId: targetId });
  }
  if (existingIds.has(targetId)) {
    throw new EffectStackError('DUPLICATE_ID', `Effect id "${targetId}" already exists`, { effectId: targetId });
  }
  const clone = cloneEffectItem(source, targetId);
  const items = [...state.items];
  items.splice(index + 1, 0, clone);
  return { ...state, items, selectedId: select ? targetId : state.selectedId };
}

export function moveEffect(state, fromIndex, toIndex) {
  validateIndex(fromIndex, 0, state.items.length - 1, 'fromIndex');
  validateIndex(toIndex, 0, state.items.length - 1, 'toIndex');
  if (fromIndex === toIndex) return state;
  const items = [...state.items];
  const [moved] = items.splice(fromIndex, 1);
  items.splice(toIndex, 0, moved);
  return { ...state, items };
}

export function moveEffectById(state, id, toIndex) {
  const fromIndex = findEffectIndex(state.items, id);
  return moveEffect(state, fromIndex, toIndex);
}

export function moveEffectBy(state, id, delta) {
  if (!Number.isInteger(delta)) {
    throw new EffectStackError('INVALID_INDEX', 'delta must be an integer', { delta });
  }
  const fromIndex = findEffectIndex(state.items, id);
  const toIndex = Math.max(0, Math.min(state.items.length - 1, fromIndex + delta));
  if (toIndex === fromIndex) return state;
  return moveEffect(state, fromIndex, toIndex);
}

export function setEffectEnabled(state, id, enabled) {
  const index = findEffectIndex(state.items, id);
  const nextEnabled = Boolean(enabled);
  if (state.items[index].enabled === nextEnabled) return state;
  const items = [...state.items];
  items[index] = { ...items[index], enabled: nextEnabled };
  return { ...state, items };
}

export function toggleEffectEnabled(state, id) {
  const index = findEffectIndex(state.items, id);
  return setEffectEnabled(state, id, !state.items[index].enabled);
}

export function selectEffect(state, id) {
  if (id === null || id === undefined) {
    return state.selectedId === null ? state : { ...state, selectedId: null };
  }
  findEffectIndex(state.items, id);
  return state.selectedId === id ? state : { ...state, selectedId: id };
}

export function setCollapsed(state, collapsed) {
  const next = Boolean(collapsed);
  return state.collapsed === next ? state : { ...state, collapsed: next };
}

export function toggleCollapsed(state) {
  return setCollapsed(state, !state.collapsed);
}

/* -------------------------------------------------------------------------- */
/* Parameter adjustment                                                       */
/* -------------------------------------------------------------------------- */

export function normalizeParamValue(param, rawValue, options = {}) {
  if (!param || typeof param !== 'object') {
    throw new EffectStackError('INVALID_PARAM', 'param descriptor is required');
  }
  const { min, max, step = 1 } = param;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max || !Number.isFinite(step) || step <= 0) {
    throw new EffectStackError('INVALID_PARAM', 'param descriptor has an invalid range or step', { param });
  }
  const precision = getParamPrecision(param);
  const fallback = options?.fallback ?? param.value ?? param.default ?? min;
  return normalizeNumeric(rawValue, { min, max, step, precision }, fallback);
}

export function setParamValue(state, effectId, paramId, rawValue) {
  const { param } = findParamRef(state, effectId, paramId);
  const nextValue = normalizeParamValue(param, rawValue, { fallback: param.value });
  return replaceParamValue(state, effectId, paramId, nextValue);
}

export function adjustParamValue(state, effectId, paramId, delta) {
  const { param } = findParamRef(state, effectId, paramId);
  const numericDelta = Number(delta);
  if (!Number.isFinite(numericDelta)) {
    throw new EffectStackError('INVALID_PARAM', 'delta must be a finite number', { effectId, paramId, delta });
  }
  const nextValue = normalizeParamValue(param, param.value + numericDelta);
  return replaceParamValue(state, effectId, paramId, nextValue);
}

export function resetParamValue(state, effectId, paramId) {
  const { param } = findParamRef(state, effectId, paramId);
  const nextValue = normalizeParamValue(param, param.default, { fallback: param.default });
  return replaceParamValue(state, effectId, paramId, nextValue);
}

export function resetEffectParams(state, effectId) {
  const effectIndex = findEffectIndex(state.items, effectId);
  const effect = state.items[effectIndex];
  let changed = false;
  const params = effect.params.map((param) => {
    const nextValue = normalizeParamValue(param, param.default, { fallback: param.default });
    if (Object.is(nextValue, param.value)) return param;
    changed = true;
    return { ...param, value: nextValue };
  });
  if (!changed) return state;
  const items = [...state.items];
  items[effectIndex] = { ...effect, params };
  return { ...state, items };
}

export function isParamChanged(param) {
  return !Object.is(param.value, param.default);
}

export function isEffectChanged(effect) {
  return effect.params.some((param) => isParamChanged(param));
}

export function getParamView(param) {
  const precision = getParamPrecision(param);
  const value = param.value;
  const isDefault = !isParamChanged(param);
  const range = param.max - param.min;
  const percent = range === 0 ? 0 : roundTo(((value - param.min) / range) * 100, 4);
  return {
    id: param.id,
    label: param.label,
    value,
    sliderValue: value,
    inputValue: formatNumber(value, precision),
    min: param.min,
    max: param.max,
    step: param.step,
    unit: param.unit ?? '',
    isDefault,
    isChanged: !isDefault,
    canReset: !isDefault,
    percent,
  };
}

/* -------------------------------------------------------------------------- */
/* Panel view state                                                           */
/* -------------------------------------------------------------------------- */

export function computePanelView(state, options = {}) {
  const isEmpty = state.items.length === 0;
  const showEmptyState = isEmpty && !state.collapsed;
  const items = state.items.map((item, index) => {
    const params = item.params.map((param) => ({
      ...getParamView(param),
      dimmed: !item.enabled,
    }));
    const selected = item.id === state.selectedId;
    return {
      id: item.id,
      kind: item.kind,
      label: item.label,
      index,
      enabled: item.enabled,
      dimmed: !item.enabled,
      selected,
      highlighted: selected,
      changed: params.some((param) => param.isChanged),
      canMoveUp: index > 0,
      canMoveDown: index < state.items.length - 1,
      params,
    };
  });
  const selectedItem = items.find((item) => item.selected) ?? null;
  return {
    collapsed: state.collapsed,
    expanded: !state.collapsed,
    bodyVisible: !state.collapsed,
    isEmpty,
    showEmptyState,
    emptyState: {
      visible: showEmptyState,
      title: options.emptyTitle ?? EMPTY_STACK_TITLE,
      message: options.emptyMessage ?? EMPTY_STACK_MESSAGE,
    },
    itemCount: items.length,
    selectedId: state.selectedId,
    hasSelection: selectedItem !== null,
    selectedItem,
    items,
  };
}

/* -------------------------------------------------------------------------- */
/* Undo coalescing                                                            */
/* -------------------------------------------------------------------------- */

export function createUndoState() {
  return { active: null, history: [] };
}

export function getCoalesceKey(action = {}) {
  const { type, effectId, paramId } = action ?? {};
  if (type === 'param' || type === 'param-adjust') {
    if (
      typeof effectId !== 'string' || effectId === ''
      || typeof paramId !== 'string' || paramId === ''
    ) {
      throw new EffectStackError('INVALID_ACTION', 'param coalesce key requires effectId and paramId', { action });
    }
    return `param:${effectId}:${paramId}`;
  }
  if (type === 'enabled' || type === 'effect-enabled') {
    if (typeof effectId !== 'string' || effectId === '') {
      throw new EffectStackError('INVALID_ACTION', 'enabled coalesce key requires effectId', { action });
    }
    return `enabled:${effectId}`;
  }
  if (type === 'order' || type === 'effect-order') {
    if (typeof effectId !== 'string' || effectId === '') {
      throw new EffectStackError('INVALID_ACTION', 'order coalesce key requires effectId', { action });
    }
    return `order:${effectId}`;
  }
  return null;
}

export function createParamUndoEvent({ effectId, paramId, timestamp, before, after, label = null }) {
  return {
    coalesceKey: getCoalesceKey({ type: 'param', effectId, paramId }),
    coalesceable: true,
    timestamp,
    label: label ?? paramId,
    before,
    after,
    payload: after,
  };
}

function createActiveUnit(event) {
  return {
    coalesceKey: event.coalesceKey ?? null,
    label: event.label ?? null,
    startedAt: event.timestamp,
    lastAt: event.timestamp,
    count: 1,
    before: event.before,
    after: event.after,
    payload: event.payload,
    commitReason: null,
  };
}

function createCommittedEntry(unit, endedAt, commitReason) {
  return {
    coalesceKey: unit.coalesceKey,
    label: unit.label,
    startedAt: unit.startedAt,
    endedAt,
    count: unit.count,
    before: unit.before,
    after: unit.after,
    payload: unit.payload,
    commitReason,
  };
}

function createStandaloneEntry(event) {
  return {
    coalesceKey: event.coalesceKey ?? null,
    label: event.label ?? null,
    startedAt: event.timestamp,
    endedAt: event.timestamp,
    count: 1,
    before: event.before,
    after: event.after,
    payload: event.payload,
    commitReason: 'discrete',
  };
}

export function applyUndoEvent(undoState, event, options = {}) {
  const { windowMs = DEFAULT_COALESCE_WINDOW_MS } = options ?? {};
  if (!event || typeof event !== 'object') {
    throw new EffectStackError('INVALID_EVENT', 'undo event must be an object');
  }
  const timestamp = event.timestamp;
  if (!Number.isFinite(timestamp)) {
    throw new EffectStackError('INVALID_EVENT', 'event.timestamp must be a finite number', { timestamp });
  }
  const coalesceKey = event.coalesceKey ?? null;
  const coalesceable = event.coalesceable ?? coalesceKey !== null;
  if (coalesceable && coalesceKey === null) {
    throw new EffectStackError('INVALID_EVENT', 'coalesceable event requires a coalesceKey');
  }
  const history = undoState.history ?? [];
  const active = undoState.active ?? null;

  const canMerge = Boolean(
    active
    && coalesceable
    && active.coalesceKey !== null
    && active.coalesceKey === coalesceKey
    && timestamp >= active.lastAt
    && timestamp - active.lastAt <= windowMs,
  );

  if (active && canMerge) {
    const merged = {
      ...active,
      lastAt: timestamp,
      count: active.count + 1,
      label: event.label ?? active.label,
      after: event.after !== undefined ? event.after : active.after,
      payload: event.payload !== undefined ? event.payload : active.payload,
    };
    return {
      state: { ...undoState, active: merged, history },
      action: 'merge',
      active: merged,
      entry: null,
      committedEntry: null,
    };
  }

  if (active) {
    let commitReason = 'superseded';
    if (!coalesceable) commitReason = 'action-change';
    else if (active.coalesceKey === coalesceKey && timestamp - active.lastAt > windowMs) commitReason = 'timeout';
    const committed = createCommittedEntry(active, active.lastAt, commitReason);
    const nextHistory = [...history, committed];

    if (coalesceable) {
      const nextActive = createActiveUnit(event);
      return {
        state: { ...undoState, active: nextActive, history: nextHistory },
        action: 'commit-and-start',
        active: nextActive,
        entry: null,
        committedEntry: committed,
      };
    }

    const standalone = createStandaloneEntry(event);
    return {
      state: { ...undoState, active: null, history: [...nextHistory, standalone] },
      action: 'commit-and-push',
      active: null,
      entry: standalone,
      committedEntry: committed,
    };
  }

  if (coalesceable) {
    const nextActive = createActiveUnit(event);
    return {
      state: { ...undoState, active: nextActive, history },
      action: 'start',
      active: nextActive,
      entry: null,
      committedEntry: null,
    };
  }

  const standalone = createStandaloneEntry(event);
  return {
    state: { ...undoState, active: null, history: [...history, standalone] },
    action: 'push',
    active: null,
    entry: standalone,
    committedEntry: null,
  };
}

export function commitUndoUnit(undoState, { timestamp, reason = 'explicit' } = {}) {
  const active = undoState?.active ?? null;
  const history = undoState?.history ?? [];
  if (!active) {
    return { state: undoState ?? { active: null, history }, entry: null };
  }
  const endedAt = Number.isFinite(timestamp) ? Math.max(timestamp, active.lastAt) : active.lastAt;
  const entry = createCommittedEntry(active, endedAt, reason);
  return {
    state: { active: null, history: [...history, entry] },
    entry,
  };
}

export function shouldCommitUndo(active, { now, windowMs = DEFAULT_COALESCE_WINDOW_MS } = {}) {
  if (!active) return false;
  if (!Number.isFinite(now)) return false;
  return now - active.lastAt >= windowMs;
}

const COMMIT_PHASES = new Set([
  'change',
  'pointerup',
  'mouseup',
  'touchend',
  'blur',
  'enter',
  'keyup',
  'timeout',
  'action-change',
  'explicit',
]);

const CONTINUOUS_PHASES = new Set(['input', 'slide', 'drag', 'pointerdown', 'keydown']);

export function resolveUndoCommit({ phase, now, lastAt, windowMs = DEFAULT_COALESCE_WINDOW_MS } = {}) {
  if (COMMIT_PHASES.has(phase)) {
    return { shouldCommit: true, reason: phase };
  }
  if (CONTINUOUS_PHASES.has(phase)) {
    if (Number.isFinite(lastAt) && Number.isFinite(now) && now - lastAt >= windowMs) {
      return { shouldCommit: true, reason: 'timeout' };
    }
    return { shouldCommit: false, reason: null };
  }
  return { shouldCommit: false, reason: null };
}

export function applyUndoCommit(undoState, decision, { timestamp } = {}) {
  if (!decision?.shouldCommit) {
    return { state: undoState, entry: null };
  }
  return commitUndoUnit(undoState, { timestamp, reason: decision.reason });
}

/* -------------------------------------------------------------------------- */
/* Action dispatcher (UI / AI recipe entry point)                             */
/* -------------------------------------------------------------------------- */

export function applyPanelAction(state, action) {
  if (!action || typeof action !== 'object') {
    throw new EffectStackError('INVALID_ACTION', 'action must be an object');
  }
  switch (action.type) {
    case 'add-effect':
      return addEffect(state, action.effect, { index: action.index });
    case 'remove-effect':
      return removeEffect(state, action.id);
    case 'duplicate-effect':
      return duplicateEffect(state, action.id, { newId: action.newId, select: action.select });
    case 'move-effect':
      if (action.id !== undefined) return moveEffectById(state, action.id, action.toIndex);
      return moveEffect(state, action.fromIndex, action.toIndex);
    case 'shift-effect':
      return moveEffectBy(state, action.id, action.delta);
    case 'set-enabled':
      return setEffectEnabled(state, action.id, action.enabled);
    case 'toggle-enabled':
      return toggleEffectEnabled(state, action.id);
    case 'select-effect':
      return selectEffect(state, action.id ?? null);
    case 'set-collapsed':
      return setCollapsed(state, action.collapsed);
    case 'toggle-collapsed':
      return toggleCollapsed(state);
    case 'set-param':
      return setParamValue(state, action.effectId, action.paramId, action.value);
    case 'adjust-param':
      return adjustParamValue(state, action.effectId, action.paramId, action.delta);
    case 'reset-param':
      return resetParamValue(state, action.effectId, action.paramId);
    case 'reset-effect-params':
      return resetEffectParams(state, action.effectId);
    default:
      throw new EffectStackError('UNKNOWN_ACTION', `Unknown panel action "${action.type}"`, { type: action.type });
  }
}
