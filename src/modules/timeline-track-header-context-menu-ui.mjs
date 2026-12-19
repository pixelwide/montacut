// Pure, DOM-free timeline track header right-click context menu UI state module (MontaCut prep).
// It does not render or process media: it builds per-kind menu items, computes disabled states,
// manages open/close + keyboard navigation, and emits host action requests.
// Reuses existing track header flag capabilities and height presets instead of redefining them.

import { ALLOWED_FLAGS } from './track-header-ui.mjs';
import { STAGE_ORDER, DEFAULT_STAGE_HEIGHTS } from './track-height-collapse-ui.mjs';

export const TRACK_HEADER_MENU_VERSION = 1;
export const TRACK_HEADER_MENU_KIND = 'timeline-track-header-context-menu';
export const TRACK_HEADER_MENU_VIEW_KIND = 'timeline-track-header-context-menu-view';
export const TRACK_HEADER_MENU_OPERATION_ID = 'montacut.timeline.trackHeaderMenu';

export const TRACK_HEADER_MENU_TRACK_KINDS = Object.freeze(['video', 'audio', 'subtitle', 'text']);
export const TRACK_HEADER_MENU_DIRECTIONS = Object.freeze(['up', 'down', 'next', 'prev', 'home', 'end']);

export const TRACK_HEADER_MENU_KIND_LABELS = Object.freeze({
  video: '비디오',
  audio: '오디오',
  subtitle: '자막',
  text: '텍스트',
});

export const TRACK_HEADER_MENU_STAGES = Object.freeze([...STAGE_ORDER]);
export const TRACK_HEADER_MENU_STAGE_HEIGHTS = Object.freeze({ ...DEFAULT_STAGE_HEIGHTS });

export const TRACK_HEADER_MENU_REASONS = Object.freeze({
  EMPTY_TRACK: 'empty-track',
  TRACK_LOCKED: 'track-locked',
  LAST_TRACK: 'last-track',
  FIRST_TRACK: 'first-track',
});

export const TRACK_HEADER_MENU_REASON_TEXT = Object.freeze({
  EMPTY_TRACK: '트랙이 없습니다',
  EMPTY_TRACK_DUPLICATE: '빈 트랙은 복제할 내용이 없습니다',
  TRACK_LOCKED: '잠긴 트랙입니다',
  LAST_TRACK: '마지막 트랙입니다',
  LAST_REMAINING_TRACK: '마지막 트랙은 삭제할 수 없습니다',
  FIRST_TRACK: '첫 번째 트랙입니다',
});

export const TRACK_HEADER_MENU_ERROR_CODES = Object.freeze({
  INVALID_INPUT: 'INVALID_INPUT',
  INVALID_TRACK: 'INVALID_TRACK',
  INVALID_TRACK_KIND: 'INVALID_TRACK_KIND',
  TRACK_NOT_FOUND: 'TRACK_NOT_FOUND',
  INVALID_POSITION: 'INVALID_POSITION',
  INVALID_STATE: 'INVALID_STATE',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  MENU_CLOSED: 'MENU_CLOSED',
  INVALID_DIRECTION: 'INVALID_DIRECTION',
  UNKNOWN_ITEM: 'UNKNOWN_ITEM',
  ITEM_DISABLED: 'ITEM_DISABLED',
  INVALID_ACTION: 'INVALID_ACTION',
  INVALID_SERIALIZATION: 'INVALID_SERIALIZATION',
  UNKNOWN_INTENT: 'UNKNOWN_INTENT',
});

export const TRACK_HEADER_MENU_ICONS = Object.freeze({
  rename: 'pencil',
  duplicate: 'copy',
  delete: 'trash-2',
  moveUp: 'arrow-up',
  moveDown: 'arrow-down',
  lock: 'lock',
  unlock: 'lock-open',
  mute: 'volume-x',
  unmute: 'volume-2',
  solo: 'headphones',
  heightCollapsed: 'minimize-2',
  heightSmall: 'minus',
  heightNormal: 'equal',
  heightLarge: 'plus',
  groupEdit: 'sliders-horizontal',
  groupOrder: 'arrow-up-down',
  groupFlags: 'flag',
  groupHeight: 'rows-3',
});

export class TrackHeaderMenuError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.name = 'TrackHeaderMenuError';
    this.code = code;
    if (detail) this.detail = detail;
  }
}

const fail = (code, message, detail) => {
  throw new TrackHeaderMenuError(code, message, detail);
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNum = (value) => typeof value === 'number' && Number.isFinite(value);
const freeze = (value) => Object.freeze(value);
const NORMALIZED_STATES = new WeakSet();
const freezeState = (state) => {
  const frozen = freeze(state);
  NORMALIZED_STATES.add(frozen);
  return frozen;
};

// Reuse track-header-ui ALLOWED_FLAGS (video/audio/text) and add subtitle with the same locked/hidden-only rule.
const KIND_FLAGS = Object.freeze({
  ...Object.fromEntries(
    Object.entries(ALLOWED_FLAGS).map(([kind, flags]) => [kind, Object.freeze([...flags])]),
  ),
  subtitle: Object.freeze(['locked', 'hidden']),
});

const GROUP_ORDER = Object.freeze(['edit', 'order', 'flags', 'height']);

const HEIGHT_LABELS = Object.freeze({
  collapsed: '접기',
  small: '작게',
  normal: '보통',
  large: '크게',
});

const ITEM_DEFS = Object.freeze([
  Object.freeze({ id: 'rename', group: 'edit', label: '이름 바꾸기', icon: TRACK_HEADER_MENU_ICONS.rename, shortcut: 'F2', lockedDisabled: true }),
  Object.freeze({ id: 'duplicate', group: 'edit', label: '복제', icon: TRACK_HEADER_MENU_ICONS.duplicate, shortcut: 'D', lockedDisabled: true }),
  Object.freeze({ id: 'delete', group: 'edit', label: '삭제 요청', icon: TRACK_HEADER_MENU_ICONS.delete, shortcut: 'Delete', destructive: true, lockedDisabled: true }),
  Object.freeze({ id: 'moveUp', group: 'order', label: '위로 이동', icon: TRACK_HEADER_MENU_ICONS.moveUp, lockedDisabled: true }),
  Object.freeze({ id: 'moveDown', group: 'order', label: '아래로 이동', icon: TRACK_HEADER_MENU_ICONS.moveDown, lockedDisabled: true }),
  Object.freeze({ id: 'toggleLock', group: 'flags', label: '잠금', icon: TRACK_HEADER_MENU_ICONS.lock, flag: 'locked' }),
  Object.freeze({ id: 'toggleMute', group: 'flags', label: '음소거', icon: TRACK_HEADER_MENU_ICONS.mute, flag: 'muted' }),
  Object.freeze({ id: 'toggleSolo', group: 'flags', label: '솔로', icon: TRACK_HEADER_MENU_ICONS.solo, flag: 'solo' }),
  Object.freeze({ id: 'heightCollapsed', group: 'height', label: HEIGHT_LABELS.collapsed, icon: TRACK_HEADER_MENU_ICONS.heightCollapsed, stage: 'collapsed', lockedDisabled: true }),
  Object.freeze({ id: 'heightSmall', group: 'height', label: HEIGHT_LABELS.small, icon: TRACK_HEADER_MENU_ICONS.heightSmall, stage: 'small', lockedDisabled: true }),
  Object.freeze({ id: 'heightNormal', group: 'height', label: HEIGHT_LABELS.normal, icon: TRACK_HEADER_MENU_ICONS.heightNormal, stage: 'normal', lockedDisabled: true }),
  Object.freeze({ id: 'heightLarge', group: 'height', label: HEIGHT_LABELS.large, icon: TRACK_HEADER_MENU_ICONS.heightLarge, stage: 'large', lockedDisabled: true }),
]);

export const TRACK_HEADER_MENU_ITEM_IDS = Object.freeze(ITEM_DEFS.map((def) => def.id));

const ACTION_TYPES = Object.freeze({
  rename: 'track.rename',
  duplicate: 'track.duplicate',
  delete: 'track.deleteRequest',
  moveUp: 'track.moveUp',
  moveDown: 'track.moveDown',
  toggleLock: 'track.toggleLock',
  toggleMute: 'track.toggleMute',
  toggleSolo: 'track.toggleSolo',
  heightCollapsed: 'track.setHeight',
  heightSmall: 'track.setHeight',
  heightNormal: 'track.setHeight',
  heightLarge: 'track.setHeight',
});

function normalizeTrack(raw) {
  if (!isPlainObject(raw)) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_TRACK, 'track must be an object');
  let id = null;
  if (typeof raw.id === 'string' && raw.id.trim()) id = raw.id.trim();
  else if (isFiniteNum(raw.id)) id = String(raw.id);
  if (!id) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_TRACK, 'track.id must be a non-empty string');

  const kind = raw.kind ?? raw.type ?? 'video';
  if (!TRACK_HEADER_MENU_TRACK_KINDS.includes(kind)) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_TRACK_KIND, `invalid track kind: ${kind}`, { kind });
  }

  let hasClips = true;
  if (Array.isArray(raw.clips)) hasClips = raw.clips.length > 0;
  else if (isFiniteNum(raw.clipCount)) hasClips = raw.clipCount > 0;
  else if (raw.empty === true || raw.isEmpty === true) hasClips = false;

  const height = isFiniteNum(raw.height) && raw.height >= 0
    ? raw.height
    : TRACK_HEADER_MENU_STAGE_HEIGHTS.normal;

  return freeze({
    id,
    kind,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : null,
    locked: raw.locked === true,
    muted: raw.muted === true,
    solo: raw.solo === true,
    height,
    collapsed: raw.collapsed === true,
    hasClips,
  });
}

function normalizeMenuInput(input = {}) {
  if (!isPlainObject(input)) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_INPUT, 'input must be an object');

  let src = input;
  // Convenience: accept a bare track object as input.
  if (
    input.track === undefined && input.tracks === undefined && input.trackId === undefined &&
    input.id !== undefined && (input.kind !== undefined || input.type !== undefined)
  ) {
    src = { ...input, track: input };
  }

  let tracks = [];
  const hasTracks = src.tracks !== undefined;
  if (hasTracks) {
    if (!Array.isArray(src.tracks)) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_INPUT, 'tracks must be an array');
    tracks = src.tracks.map((track) => normalizeTrack(track));
  }

  let track = src.track !== undefined && src.track !== null ? normalizeTrack(src.track) : null;
  if (!track && src.trackId !== undefined && src.trackId !== null) {
    const wanted = String(src.trackId);
    const found = tracks.find((item) => item.id === wanted) ?? null;
    if (!found && hasTracks && tracks.length > 0) {
      fail(TRACK_HEADER_MENU_ERROR_CODES.TRACK_NOT_FOUND, `track not found: ${wanted}`, { trackId: wanted });
    }
    track = found;
  }

  let index = -1;
  let trackCount = 0;
  if (hasTracks) {
    trackCount = tracks.length;
    if (track) {
      index = tracks.findIndex((item) => item.id === track.id);
      if (index < 0) {
        fail(TRACK_HEADER_MENU_ERROR_CODES.TRACK_NOT_FOUND, `track not found: ${track.id}`, { trackId: track.id });
      }
    }
  } else if (track) {
    const rawIndex = Number.isInteger(src.index) && src.index >= 0 ? src.index : 0;
    index = rawIndex;
    trackCount = Number.isInteger(src.trackCount) && src.trackCount >= 1
      ? Math.max(src.trackCount, rawIndex + 1)
      : rawIndex + 1;
  }

  return { track, tracks, index, trackCount };
}

function resolveStage(track) {
  if (track.collapsed || track.height <= TRACK_HEADER_MENU_STAGE_HEIGHTS.collapsed) return 'collapsed';
  let best = 'normal';
  let bestDiff = Infinity;
  for (const stage of TRACK_HEADER_MENU_STAGES) {
    const diff = Math.abs(TRACK_HEADER_MENU_STAGE_HEIGHTS[stage] - track.height);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = stage;
    }
  }
  return best;
}

function kindSupportsFlag(kind, flag) {
  if (!kind) return true;
  return KIND_FLAGS[kind]?.includes(flag) === true;
}

function buildItem(def, ctx) {
  const { track, index, trackCount } = ctx;
  let enabled = true;
  let reason = null;
  let reasonText = null;
  const disable = (nextReason, nextText) => {
    if (!enabled) return;
    enabled = false;
    reason = nextReason;
    reasonText = nextText;
  };

  if (!track) disable(TRACK_HEADER_MENU_REASONS.EMPTY_TRACK, TRACK_HEADER_MENU_REASON_TEXT.EMPTY_TRACK);
  if (track && def.lockedDisabled && track.locked) {
    disable(TRACK_HEADER_MENU_REASONS.TRACK_LOCKED, TRACK_HEADER_MENU_REASON_TEXT.TRACK_LOCKED);
  }
  if (track && !track.hasClips && def.id === 'duplicate') {
    disable(TRACK_HEADER_MENU_REASONS.EMPTY_TRACK, TRACK_HEADER_MENU_REASON_TEXT.EMPTY_TRACK_DUPLICATE);
  }
  if (def.id === 'moveUp' && track && index <= 0) {
    disable(TRACK_HEADER_MENU_REASONS.FIRST_TRACK, TRACK_HEADER_MENU_REASON_TEXT.FIRST_TRACK);
  }
  if (def.id === 'moveDown' && track && index >= trackCount - 1) {
    disable(TRACK_HEADER_MENU_REASONS.LAST_TRACK, TRACK_HEADER_MENU_REASON_TEXT.LAST_TRACK);
  }
  if (def.id === 'delete' && track && trackCount <= 1) {
    disable(TRACK_HEADER_MENU_REASONS.LAST_TRACK, TRACK_HEADER_MENU_REASON_TEXT.LAST_REMAINING_TRACK);
  }

  let label = def.label;
  let icon = def.icon;
  const extra = {};

  if (def.id === 'rename') {
    extra.field = 'name';
    extra.currentName = track?.name ?? null;
  } else if (def.id === 'duplicate') {
    extra.position = 'below';
  } else if (def.id === 'delete') {
    extra.requiresConfirmation = track ? track.hasClips : false;
  } else if (def.id === 'moveUp' || def.id === 'moveDown') {
    extra.direction = def.id === 'moveUp' ? 'up' : 'down';
    extra.fromIndex = track ? index : -1;
    extra.toIndex = def.id === 'moveUp'
      ? Math.max(0, index - 1)
      : Math.min(Math.max(0, trackCount - 1), index + 1);
  } else if (def.flag) {
    const from = track ? track[def.flag] === true : false;
    extra.flag = def.flag;
    extra.from = from;
    extra.to = !from;
    extra.checked = from;
    extra.pressed = from;
    if (def.id === 'toggleLock') {
      label = from ? '잠금 해제' : '잠금';
      icon = from ? TRACK_HEADER_MENU_ICONS.unlock : TRACK_HEADER_MENU_ICONS.lock;
    } else if (def.id === 'toggleMute') {
      label = from ? '음소거 해제' : '음소거';
      icon = from ? TRACK_HEADER_MENU_ICONS.unmute : TRACK_HEADER_MENU_ICONS.mute;
    } else if (def.id === 'toggleSolo') {
      label = from ? '솔로 해제' : '솔로';
      icon = TRACK_HEADER_MENU_ICONS.solo;
    }
  } else if (def.stage) {
    const currentStage = track ? resolveStage(track) : null;
    const checked = currentStage === def.stage;
    extra.stage = def.stage;
    extra.height = TRACK_HEADER_MENU_STAGE_HEIGHTS[def.stage];
    extra.checked = checked;
    extra.pressed = checked;
  }

  return freeze({
    id: def.id,
    group: def.group,
    label,
    icon,
    shortcut: def.shortcut ?? null,
    destructive: def.destructive === true,
    visible: true,
    enabled,
    reason,
    reasonText,
    ariaLabel: def.shortcut ? `${label} (${def.shortcut})` : label,
    ...extra,
  });
}

function buildItems(ctx) {
  const kind = ctx.track?.kind ?? null;
  const defs = ITEM_DEFS.filter((def) => !def.flag || kindSupportsFlag(kind, def.flag));
  return freeze(defs.map((def) => buildItem(def, ctx)));
}

const firstEnabledIndex = (items) => items.findIndex((item) => item.visible && item.enabled);

export function getTrackHeaderMenuModel(input = {}) {
  const ctx = normalizeMenuInput(input);
  const items = buildItems(ctx);
  const enabledIds = freeze(items.filter((item) => item.enabled).map((item) => item.id));
  const disabledIds = freeze(items.filter((item) => !item.enabled).map((item) => item.id));
  return freeze({
    version: TRACK_HEADER_MENU_VERSION,
    kind: TRACK_HEADER_MENU_VIEW_KIND,
    operationId: TRACK_HEADER_MENU_OPERATION_ID,
    trackId: ctx.track?.id ?? null,
    trackKind: ctx.track?.kind ?? null,
    trackKindLabel: ctx.track ? TRACK_HEADER_MENU_KIND_LABELS[ctx.track.kind] : null,
    trackIndex: ctx.track ? ctx.index : -1,
    trackCount: ctx.trackCount,
    hasClips: ctx.track ? ctx.track.hasClips : false,
    emptyTarget: ctx.track === null,
    activeStage: ctx.track ? resolveStage(ctx.track) : null,
    items,
    enabledIds,
    disabledIds,
    defaultActiveId: items[firstEnabledIndex(items)]?.id ?? null,
  });
}

export const queryTrackHeaderMenu = getTrackHeaderMenuModel;

export function openTrackHeaderMenu(input = {}) {
  if (!isPlainObject(input)) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_INPUT, 'input must be an object');
  const x = input.x ?? 0;
  const y = input.y ?? 0;
  if (!isFiniteNum(x) || !isFiniteNum(y)) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_POSITION, 'x/y must be finite numbers');
  }
  const ctx = normalizeMenuInput(input);
  const items = buildItems(ctx);
  const activeIndex = firstEnabledIndex(items);
  return freezeState({
    version: TRACK_HEADER_MENU_VERSION,
    kind: TRACK_HEADER_MENU_KIND,
    open: true,
    x,
    y,
    track: ctx.track,
    trackIndex: ctx.track ? ctx.index : -1,
    trackCount: ctx.trackCount,
    items,
    activeIndex,
    lastAction: null,
    actionSeq: 0,
    revision: 0,
  });
}

function normalizeStateItem(raw, index) {
  if (!isPlainObject(raw)) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, `items[${index}] must be an object`);
  }
  if (typeof raw.id !== 'string' || !raw.id) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, `items[${index}].id required`);
  }
  if (typeof raw.label !== 'string' || !raw.label) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, `items[${index}].label required`);
  }
  if (typeof raw.visible !== 'boolean' || typeof raw.enabled !== 'boolean') {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, `items[${index}] visibility/enabled must be boolean`);
  }
  return freeze({ ...raw });
}

function normalizeState(raw) {
  if (isPlainObject(raw) && NORMALIZED_STATES.has(raw)) return raw;
  if (!isPlainObject(raw)) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, 'state must be an object');
  if (raw.version !== TRACK_HEADER_MENU_VERSION) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.UNSUPPORTED_VERSION, `unsupported schema version: ${raw.version}`);
  }
  if (raw.kind !== TRACK_HEADER_MENU_KIND) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, `invalid state kind: ${raw.kind}`);
  }
  if (typeof raw.open !== 'boolean') fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, 'open must be a boolean');
  if (!isFiniteNum(raw.x) || !isFiniteNum(raw.y)) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_POSITION, 'x/y must be finite numbers');
  }
  if (!Array.isArray(raw.items)) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, 'items must be an array');
  const items = freeze(raw.items.map(normalizeStateItem));
  if (!Number.isInteger(raw.activeIndex) || raw.activeIndex < -1 || raw.activeIndex >= items.length) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, 'activeIndex out of range');
  }
  if (raw.activeIndex >= 0 && !(items[raw.activeIndex].visible && items[raw.activeIndex].enabled)) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, 'activeIndex must point to an enabled item');
  }

  const track = raw.track === null || raw.track === undefined ? null : normalizeTrack(raw.track);
  const trackIndex = Number.isInteger(raw.trackIndex) ? raw.trackIndex : -1;
  const trackCount = Number.isInteger(raw.trackCount) && raw.trackCount >= 0 ? raw.trackCount : 0;
  const actionSeq = Number.isInteger(raw.actionSeq) && raw.actionSeq >= 0 ? raw.actionSeq : 0;
  const revision = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;

  let lastAction = null;
  if (raw.lastAction !== null && raw.lastAction !== undefined) {
    const action = raw.lastAction;
    if (!isPlainObject(action) || typeof action.type !== 'string' || typeof action.itemId !== 'string') {
      fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_STATE, 'invalid lastAction');
    }
    const payload = isPlainObject(action.payload) ? freeze({ ...action.payload }) : freeze({});
    lastAction = freeze({ ...action, payload });
  }

  return freezeState({
    version: TRACK_HEADER_MENU_VERSION,
    kind: TRACK_HEADER_MENU_KIND,
    open: raw.open,
    x: raw.x,
    y: raw.y,
    track,
    trackIndex,
    trackCount,
    items,
    activeIndex: raw.activeIndex,
    lastAction,
    actionSeq,
    revision,
  });
}

export function closeTrackHeaderMenu(state) {
  const s = normalizeState(state);
  if (!s.open && s.activeIndex === -1) return s;
  return freezeState({ ...s, open: false, activeIndex: -1, revision: s.revision + 1 });
}

export function moveTrackHeaderMenuActive(state, direction) {
  const s = normalizeState(state);
  if (!s.open) fail(TRACK_HEADER_MENU_ERROR_CODES.MENU_CLOSED, 'menu is closed');
  if (!TRACK_HEADER_MENU_DIRECTIONS.includes(direction)) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_DIRECTION, `invalid direction: ${direction}`, { direction });
  }
  const enabledIndexes = [];
  s.items.forEach((item, index) => {
    if (item.visible && item.enabled) enabledIndexes.push(index);
  });
  if (enabledIndexes.length === 0) return s;

  const current = enabledIndexes.indexOf(s.activeIndex);
  let nextPos;
  if (direction === 'up' || direction === 'prev') {
    nextPos = current <= 0 ? enabledIndexes.length - 1 : current - 1;
  } else if (direction === 'down' || direction === 'next') {
    nextPos = current < 0 ? 0 : (current + 1) % enabledIndexes.length;
  } else if (direction === 'home') {
    nextPos = 0;
  } else {
    nextPos = enabledIndexes.length - 1;
  }
  const nextIndex = enabledIndexes[nextPos];
  if (nextIndex === s.activeIndex) return s;
  return freezeState({ ...s, activeIndex: nextIndex, revision: s.revision + 1 });
}

export function buildTrackHeaderMenuAction(item, meta = {}) {
  if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_ACTION, 'menu item required');
  }
  const type = ACTION_TYPES[item.id];
  if (!type) fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_ACTION, `unknown menu item: ${item.id}`, { itemId: item.id });

  const seq = Number.isInteger(meta.seq) && meta.seq >= 1 ? meta.seq : 1;
  let payload;
  if (item.id === 'rename') {
    payload = { field: 'name', currentName: item.currentName ?? null };
  } else if (item.id === 'duplicate') {
    payload = { position: item.position ?? 'below' };
  } else if (item.id === 'delete') {
    payload = { requiresConfirmation: item.requiresConfirmation === true };
  } else if (item.id === 'moveUp' || item.id === 'moveDown') {
    payload = { direction: item.direction, fromIndex: item.fromIndex, toIndex: item.toIndex };
  } else if (item.flag) {
    payload = { flag: item.flag, from: item.from === true, to: item.to === true };
  } else {
    payload = { stage: item.stage, height: item.height };
  }

  return freeze({
    type,
    itemId: item.id,
    trackId: meta.trackId ?? null,
    trackKind: meta.trackKind ?? null,
    trackIndex: Number.isInteger(meta.trackIndex) ? meta.trackIndex : -1,
    trackCount: Number.isInteger(meta.trackCount) ? meta.trackCount : 0,
    seq,
    source: 'track-header-context-menu',
    payload: freeze(payload),
  });
}

export function executeTrackHeaderMenuAction(state, itemId) {
  const s = normalizeState(state);
  if (!s.open) fail(TRACK_HEADER_MENU_ERROR_CODES.MENU_CLOSED, 'menu is closed');

  let index;
  if (itemId === undefined || itemId === null) index = s.activeIndex;
  else index = s.items.findIndex((item) => item.id === itemId);

  if (index < 0 || index >= s.items.length) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.UNKNOWN_ITEM, `unknown menu item: ${itemId}`, { itemId });
  }
  const item = s.items[index];
  if (!item.visible) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.UNKNOWN_ITEM, `menu item is not visible: ${item.id}`, { itemId: item.id });
  }
  if (!item.enabled) {
    fail(TRACK_HEADER_MENU_ERROR_CODES.ITEM_DISABLED, item.reasonText ?? 'menu item is disabled', {
      itemId: item.id,
      reason: item.reason,
    });
  }

  const seq = s.actionSeq + 1;
  const action = buildTrackHeaderMenuAction(item, {
    trackId: s.track?.id ?? null,
    trackKind: s.track?.kind ?? null,
    trackIndex: s.trackIndex,
    trackCount: s.trackCount,
    seq,
  });
  const next = freezeState({
    ...s,
    open: false,
    activeIndex: -1,
    lastAction: action,
    actionSeq: seq,
    revision: s.revision + 1,
  });
  return freeze({ state: next, action });
}

export const activateTrackHeaderMenuActive = (state) => executeTrackHeaderMenuAction(state);
export const selectTrackHeaderMenuItem = (state, itemId) => executeTrackHeaderMenuAction(state, itemId);

const KEY_ALIASES = new Map([
  ['arrowup', 'up'],
  ['up', 'up'],
  ['arrowdown', 'down'],
  ['down', 'down'],
  ['enter', 'enter'],
  ['return', 'enter'],
  ['escape', 'escape'],
  ['esc', 'escape'],
]);

export function handleTrackHeaderMenuKey(state, key) {
  const s = normalizeState(state);
  const rawKey = typeof key === 'string' ? key : '';
  const normalized = KEY_ALIASES.get(rawKey.trim().toLowerCase()) ?? null;
  if (!normalized) return freeze({ state: s, handled: false, action: null });

  if (normalized === 'escape') {
    return freeze({ state: closeTrackHeaderMenu(s), handled: true, action: null });
  }
  if (!s.open) return freeze({ state: s, handled: false, action: null });

  if (normalized === 'up' || normalized === 'down') {
    return freeze({
      state: moveTrackHeaderMenuActive(s, normalized),
      handled: true,
      action: null,
    });
  }

  if (s.activeIndex < 0) return freeze({ state: s, handled: false, action: null });
  const result = executeTrackHeaderMenuAction(s);
  return freeze({ state: result.state, handled: true, action: result.action });
}

export function formatTrackHeaderMenuStatus(state) {
  const s = normalizeState(state);
  const kindLabel = s.track ? TRACK_HEADER_MENU_KIND_LABELS[s.track.kind] : '트랙 없음';
  const head = s.open ? `메뉴 열림 · ${kindLabel}` : `메뉴 닫힘 · ${kindLabel}`;
  if (!s.open) return head;
  const active = s.activeIndex >= 0 ? s.items[s.activeIndex] : null;
  return active ? `${head} · ${active.label}` : `${head} · 선택 가능한 항목 없음`;
}

export function buildTrackHeaderMenuView(state) {
  const s = normalizeState(state);
  const active = s.activeIndex >= 0 ? s.items[s.activeIndex] : null;
  const groups = GROUP_ORDER.map((group) => {
    const items = s.items.filter((item) => item.group === group);
    if (items.length === 0) return null;
    return freeze({
      id: group,
      icon: TRACK_HEADER_MENU_ICONS[`group${group[0].toUpperCase()}${group.slice(1)}`],
      items: freeze(items),
    });
  }).filter(Boolean);

  return freeze({
    version: TRACK_HEADER_MENU_VERSION,
    kind: TRACK_HEADER_MENU_VIEW_KIND,
    open: s.open,
    x: s.x,
    y: s.y,
    iconOnly: true,
    trackId: s.track?.id ?? null,
    trackKind: s.track?.kind ?? null,
    trackLabel: s.track
      ? (s.track.name ?? TRACK_HEADER_MENU_KIND_LABELS[s.track.kind])
      : null,
    activeItemId: active?.id ?? null,
    activeLabel: active?.label ?? null,
    groups: freeze(groups),
    items: s.items,
    statusText: formatTrackHeaderMenuStatus(s),
  });
}

export function serializeTrackHeaderMenuState(state) {
  return JSON.stringify(normalizeState(state));
}

export function deserializeTrackHeaderMenuState(text) {
  if (typeof text !== 'string') {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_SERIALIZATION, 'text must be a string');
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    fail(TRACK_HEADER_MENU_ERROR_CODES.INVALID_SERIALIZATION, 'invalid JSON');
  }
  return normalizeState(raw);
}

export const TRACK_HEADER_MENU_API = freeze({
  version: TRACK_HEADER_MENU_VERSION,
  operationId: TRACK_HEADER_MENU_OPERATION_ID,
  intents: freeze({
    build: { input: ['track?', 'tracks?', 'trackId?', 'index?', 'trackCount?'], output: 'model' },
    query: { input: ['track?', 'tracks?', 'trackId?', 'index?', 'trackCount?'], output: 'model' },
    open: { input: ['track?', 'tracks?', 'trackId?', 'index?', 'trackCount?', 'x?', 'y?'], output: 'state' },
    close: { input: ['state'], output: 'state' },
    move: { input: ['state', 'direction'], output: 'state' },
    key: { input: ['state', 'key'], output: '{ state, handled, action }' },
    execute: { input: ['state', 'itemId?'], output: '{ state, action }' },
    view: { input: ['state'], output: 'view' },
    serialize: { input: ['state'], output: 'json' },
    deserialize: { input: ['text'], output: 'state' },
  }),
});

export function runTrackHeaderMenuIntent(intent, payload = {}) {
  switch (intent) {
    case 'build':
    case 'query':
      return getTrackHeaderMenuModel(payload);
    case 'open':
      return openTrackHeaderMenu(payload);
    case 'close':
      return closeTrackHeaderMenu(payload.state);
    case 'move':
      return moveTrackHeaderMenuActive(payload.state, payload.direction);
    case 'key':
      return handleTrackHeaderMenuKey(payload.state, payload.key);
    case 'execute':
      return executeTrackHeaderMenuAction(payload.state, payload.itemId);
    case 'view':
      return buildTrackHeaderMenuView(payload.state);
    case 'serialize':
      return serializeTrackHeaderMenuState(payload.state);
    case 'deserialize':
      return deserializeTrackHeaderMenuState(payload.text);
    default:
      fail(TRACK_HEADER_MENU_ERROR_CODES.UNKNOWN_INTENT, `unknown intent: ${intent}`, { intent });
  }
}
