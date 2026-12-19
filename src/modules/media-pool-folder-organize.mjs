/**
 * MontaCut media pool folder organize (pure ESM).
 *
 * DOM-free, I/O-free, platform-free. Every API returns frozen,
 * JSON-serializable data and never mutates its inputs. UI handlers and
 * AI/API recipe runners share the exact same judgment functions.
 *
 * Folder names are intentionally short (<= FOLDER_NAME_MAX_LENGTH) because
 * the UI is icon-first: a folder is shown as an icon plus a short name.
 * `null` folder id is the built-in "미분류" (uncategorized) bucket.
 */

export const MEDIA_POOL_FOLDER_ORGANIZE_VERSION = 1;

export const ROOT_FOLDER_ID = null;
export const UNCATEGORIZED_FOLDER_ID = null;

export const FOLDER_NAME_MAX_LENGTH = 20;
export const FOLDER_ICON_DEFAULT = 'folder';
export const FOLDER_ICON_EMPTY = 'folder-empty';
export const UNCATEGORIZED_ICON = 'inbox';

export const FOLDER_ICONS = Object.freeze({
  FOLDER: FOLDER_ICON_DEFAULT,
  EMPTY: FOLDER_ICON_EMPTY,
  UNCATEGORIZED: UNCATEGORIZED_ICON,
});

export const FOLDER_DISPLAY_SPECS = Object.freeze({
  folder: Object.freeze({ icon: FOLDER_ICON_DEFAULT, kind: 'folder' }),
  empty: Object.freeze({ icon: FOLDER_ICON_EMPTY, kind: 'folder' }),
  uncategorized: Object.freeze({
    icon: UNCATEGORIZED_ICON,
    kind: 'uncategorized',
    name: '미분류',
  }),
});

/**
 * Empty folder display rule:
 *  - `show` (default, organize view): empty folders stay visible with the
 *    `folder-empty` icon and a `0` count label so they remain drop targets.
 *  - `hide` (picker view): a folder is hidden when its whole subtree has no
 *    items (empty leaf subtrees are pruned bottom-up).
 */
export const EMPTY_FOLDER_RULES = Object.freeze({
  SHOW: 'show',
  HIDE: 'hide',
});

export const ERROR_CODES = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_FOLDER: 'INVALID_FOLDER',
  INVALID_FOLDER_NAME: 'INVALID_FOLDER_NAME',
  INVALID_FOLDER_ICON: 'INVALID_FOLDER_ICON',
  DUPLICATE_FOLDER_ID: 'DUPLICATE_FOLDER_ID',
  UNKNOWN_FOLDER: 'UNKNOWN_FOLDER',
  FOLDER_CYCLE: 'FOLDER_CYCLE',
  INVALID_ITEMS: 'INVALID_ITEMS',
  UNKNOWN_ITEM: 'UNKNOWN_ITEM',
  INVALID_OPTIONS: 'INVALID_OPTIONS',
  INVALID_RECIPE: 'INVALID_RECIPE',
  UNKNOWN_ACTION: 'UNKNOWN_ACTION',
  INVALID_SERIALIZED_STATE: 'INVALID_SERIALIZED_STATE',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
});

export const MOVE_SKIP_REASONS = Object.freeze({
  ALREADY_IN_FOLDER: 'ALREADY_IN_FOLDER',
  UNKNOWN_ITEM: 'UNKNOWN_ITEM',
});

export class FolderOrganizeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FolderOrganizeError';
    this.code = code;
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function fail(code, message) {
  throw new FolderOrganizeError(code, message);
}

function normalizeId(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

export function normalizeFolderName(value) {
  if (typeof value !== 'string') {
    fail(ERROR_CODES.INVALID_FOLDER_NAME, 'Folder name must be a string.');
  }
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length === 0) {
    fail(ERROR_CODES.INVALID_FOLDER_NAME, 'Folder name must not be empty.');
  }
  if (name.length > FOLDER_NAME_MAX_LENGTH) {
    fail(
      ERROR_CODES.INVALID_FOLDER_NAME,
      `Folder name must be at most ${FOLDER_NAME_MAX_LENGTH} characters.`,
    );
  }
  return name;
}

function normalizeFolderIcon(value) {
  if (value === undefined || value === null) return FOLDER_ICON_DEFAULT;
  if (typeof value !== 'string') {
    fail(ERROR_CODES.INVALID_FOLDER_ICON, 'Folder icon must be a string.');
  }
  const icon = value.trim();
  if (icon.length === 0 || icon.length > 32) {
    fail(ERROR_CODES.INVALID_FOLDER_ICON, 'Folder icon must be 1..32 characters.');
  }
  return icon;
}

export function isItemUsed(item) {
  if (!isPlainObject(item)) return false;
  if (item.used === true || item.inUse === true) return true;
  if (isPlainObject(item.usage) && item.usage.used === true) return true;
  if (Number.isFinite(item.clipCount) && item.clipCount > 0) return true;
  if (Number.isFinite(item.usageCount) && item.usageCount > 0) return true;
  return false;
}

function normalizeItem(raw) {
  if (!isPlainObject(raw)) {
    fail(ERROR_CODES.INVALID_ITEMS, 'Each item must be an object.');
  }
  const id = normalizeId(raw.id ?? raw.assetId ?? raw.asset_id);
  if (id === null) {
    fail(ERROR_CODES.INVALID_ITEMS, 'Each item needs a non-empty id.');
  }
  const rawFolderId = raw.folderId ?? raw.folder_id ?? null;
  let folderId = null;
  if (rawFolderId !== null && rawFolderId !== undefined) {
    folderId = normalizeId(rawFolderId);
    if (folderId === null) {
      fail(ERROR_CODES.INVALID_ITEMS, `Item ${id} has an invalid folderId.`);
    }
  }
  const clipCount =
    Number.isFinite(raw.clipCount) && raw.clipCount > 0 ? Math.floor(raw.clipCount) : 0;
  const used = isItemUsed(raw);
  return {
    id,
    folderId,
    used,
    clipCount,
  };
}

function normalizeFolder(raw) {
  if (!isPlainObject(raw)) {
    fail(ERROR_CODES.INVALID_FOLDER, 'Each folder must be an object.');
  }
  const id = normalizeId(raw.id);
  if (id === null) {
    fail(ERROR_CODES.INVALID_FOLDER, 'Each folder needs a non-empty id.');
  }
  const name = normalizeFolderName(raw.name);
  const rawParent = raw.parentId ?? raw.parent_id ?? null;
  let parentId = null;
  if (rawParent !== null && rawParent !== undefined) {
    parentId = normalizeId(rawParent);
    if (parentId === null) {
      fail(ERROR_CODES.INVALID_FOLDER, `Folder ${id} has an invalid parentId.`);
    }
  }
  const icon = normalizeFolderIcon(raw.icon);
  return { id, name, parentId, icon };
}

function detectFolderCycle(foldersById, folder) {
  const seen = new Set([folder.id]);
  let current = folder;
  while (current.parentId !== null) {
    const parent = foldersById.get(current.parentId);
    if (!parent) return false;
    if (seen.has(parent.id)) return true;
    seen.add(parent.id);
    current = parent;
  }
  return false;
}

/**
 * Validate and normalize a folder organize state.
 * Returns a frozen, JSON-serializable state:
 * `{ version, folders: [{ id, name, parentId, icon }], items: [{ id, folderId, used, clipCount }] }`.
 */
export function normalizeFolderState(state) {
  if (!isPlainObject(state)) {
    fail(ERROR_CODES.INVALID_STATE, 'State must be an object.');
  }
  if (state.version !== undefined && state.version !== MEDIA_POOL_FOLDER_ORGANIZE_VERSION) {
    fail(
      ERROR_CODES.UNSUPPORTED_VERSION,
      `Unsupported state version: ${String(state.version)}.`,
    );
  }
  const rawFolders = state.folders === undefined ? [] : state.folders;
  const rawItems = state.items === undefined ? [] : state.items;
  if (!Array.isArray(rawFolders)) {
    fail(ERROR_CODES.INVALID_STATE, 'state.folders must be an array.');
  }
  if (!Array.isArray(rawItems)) {
    fail(ERROR_CODES.INVALID_STATE, 'state.items must be an array.');
  }

  const folders = [];
  const foldersById = new Map();
  for (const raw of rawFolders) {
    const folder = normalizeFolder(raw);
    if (foldersById.has(folder.id)) {
      fail(ERROR_CODES.DUPLICATE_FOLDER_ID, `Duplicate folder id: ${folder.id}.`);
    }
    foldersById.set(folder.id, folder);
    folders.push(folder);
  }

  for (const folder of folders) {
    if (folder.parentId !== null) {
      if (folder.parentId === folder.id) {
        fail(ERROR_CODES.FOLDER_CYCLE, `Folder ${folder.id} cannot be its own parent.`);
      }
      if (!foldersById.has(folder.parentId)) {
        fail(
          ERROR_CODES.UNKNOWN_FOLDER,
          `Folder ${folder.id} references unknown parent ${folder.parentId}.`,
        );
      }
    }
  }
  for (const folder of folders) {
    if (detectFolderCycle(foldersById, folder)) {
      fail(ERROR_CODES.FOLDER_CYCLE, `Folder tree contains a cycle at ${folder.id}.`);
    }
  }

  const items = [];
  const seenItems = new Set();
  for (const raw of rawItems) {
    const item = normalizeItem(raw);
    if (seenItems.has(item.id)) {
      fail(ERROR_CODES.INVALID_ITEMS, `Duplicate item id: ${item.id}.`);
    }
    if (item.folderId !== null && !foldersById.has(item.folderId)) {
      // An item pointing at a missing folder is repaired to uncategorized.
      item.folderId = null;
    }
    seenItems.add(item.id);
    items.push(item);
  }

  return deepFreeze({
    version: MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
    folders,
    items,
  });
}

function nextFolderId(folders) {
  const used = new Set(folders.map((folder) => folder.id));
  let index = 1;
  while (used.has(`fld_${index}`)) index += 1;
  return `fld_${index}`;
}

function collectDescendantIds(folders, rootId) {
  const childrenByParent = new Map();
  for (const folder of folders) {
    const key = folder.parentId === null ? '__root__' : folder.parentId;
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(folder.id);
  }
  const result = [];
  const stack = [...(childrenByParent.get(rootId) ?? [])];
  while (stack.length > 0) {
    const id = stack.shift();
    result.push(id);
    stack.push(...(childrenByParent.get(id) ?? []));
  }
  return result;
}

function isDescendantOf(foldersById, candidateId, ancestorId) {
  let current = foldersById.get(candidateId);
  const seen = new Set();
  while (current && current.parentId !== null) {
    if (current.parentId === ancestorId) return true;
    if (seen.has(current.parentId)) return false;
    seen.add(current.parentId);
    current = foldersById.get(current.parentId);
  }
  return false;
}

/** Create a folder. Throws FolderOrganizeError on invalid input. */
export function createFolder(state, input = {}) {
  const normalized = normalizeFolderState(state);
  if (!isPlainObject(input)) {
    fail(ERROR_CODES.INVALID_FOLDER, 'Folder input must be an object.');
  }
  const name = normalizeFolderName(input.name);
  const parentId =
    input.parentId === undefined || input.parentId === null
      ? null
      : normalizeId(input.parentId);
  if (input.parentId !== undefined && input.parentId !== null && parentId === null) {
    fail(ERROR_CODES.INVALID_FOLDER, 'Invalid parentId.');
  }
  if (parentId !== null && !normalized.folders.some((f) => f.id === parentId)) {
    fail(ERROR_CODES.UNKNOWN_FOLDER, `Unknown parent folder: ${parentId}.`);
  }
  let id;
  if (input.id === undefined || input.id === null) {
    id = nextFolderId(normalized.folders);
  } else {
    id = normalizeId(input.id);
    if (id === null) {
      fail(ERROR_CODES.INVALID_FOLDER, 'Folder id must be a non-empty string.');
    }
    if (normalized.folders.some((f) => f.id === id)) {
      fail(ERROR_CODES.DUPLICATE_FOLDER_ID, `Duplicate folder id: ${id}.`);
    }
  }
  const icon = normalizeFolderIcon(input.icon);
  const folder = deepFreeze({ id, name, parentId, icon });
  const nextState = normalizeFolderState({
    version: MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
    folders: [...normalized.folders, folder],
    items: normalized.items,
  });
  return deepFreeze({ state: nextState, folder, created: true });
}

/** Rename a folder. Throws FolderOrganizeError on invalid input. */
export function renameFolder(state, folderId, name) {
  const normalized = normalizeFolderState(state);
  const id = normalizeId(folderId);
  if (id === null) fail(ERROR_CODES.INVALID_FOLDER, 'Invalid folder id.');
  const target = normalized.folders.find((f) => f.id === id);
  if (!target) fail(ERROR_CODES.UNKNOWN_FOLDER, `Unknown folder: ${id}.`);
  const nextName = normalizeFolderName(name);
  const changed = nextName !== target.name;
  const folders = normalized.folders.map((folder) =>
    folder.id === id ? { ...folder, name: nextName } : folder,
  );
  const nextState = normalizeFolderState({
    version: MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
    folders,
    items: normalized.items,
  });
  const folder = nextState.folders.find((f) => f.id === id);
  return deepFreeze({ state: nextState, folder, changed });
}

/**
 * Delete a folder.
 *  - `includeChildren: false` (default): direct child folders are reparented
 *    to the deleted folder's parent; their items stay where they are.
 *  - `includeChildren: true`: the folder and all descendant folders are
 *    deleted; every item inside any deleted folder moves to uncategorized.
 * Items directly inside the deleted folder always move to uncategorized.
 */
export function deleteFolder(state, folderId, options = {}) {
  const normalized = normalizeFolderState(state);
  const id = normalizeId(folderId);
  if (id === null) fail(ERROR_CODES.INVALID_FOLDER, 'Invalid folder id.');
  const target = normalized.folders.find((f) => f.id === id);
  if (!target) fail(ERROR_CODES.UNKNOWN_FOLDER, `Unknown folder: ${id}.`);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail(ERROR_CODES.INVALID_OPTIONS, 'Delete options must be an object.');
  }
  const includeChildren = options.includeChildren ?? false;
  if (typeof includeChildren !== 'boolean') {
    fail(ERROR_CODES.INVALID_OPTIONS, 'includeChildren must be a boolean.');
  }

  const descendantIds = collectDescendantIds(normalized.folders, id);
  const deletedIds = includeChildren ? [id, ...descendantIds] : [id];
  const deletedSet = new Set(deletedIds);
  const reparentedChildFolderIds = [];
  const folders = [];
  for (const folder of normalized.folders) {
    if (deletedSet.has(folder.id)) continue;
    if (!includeChildren && folder.parentId === id) {
      reparentedChildFolderIds.push(folder.id);
      folders.push({ ...folder, parentId: target.parentId });
    } else {
      folders.push(folder);
    }
  }

  const movedItemIds = [];
  const items = normalized.items.map((item) => {
    if (item.folderId !== null && deletedSet.has(item.folderId)) {
      movedItemIds.push(item.id);
      return { ...item, folderId: null };
    }
    return item;
  });

  const nextState = normalizeFolderState({
    version: MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
    folders,
    items,
  });
  return deepFreeze({
    state: nextState,
    deletedFolderIds: deletedIds,
    reparentedChildFolderIds,
    movedItemIds,
    includeChildren,
  });
}

/**
 * Judge whether a folder may be moved under `newParentId`.
 * Blocks moving a folder into itself or any of its descendants.
 * `newParentId === null` moves the folder to the top level.
 */
export function canMoveFolder(state, folderId, newParentId) {
  const normalized = normalizeFolderState(state);
  const id = normalizeId(folderId);
  if (id === null || !normalized.folders.some((f) => f.id === id)) {
    return deepFreeze({
      ok: false,
      code: ERROR_CODES.UNKNOWN_FOLDER,
      message: 'Folder not found.',
    });
  }
  const parentId =
    newParentId === undefined || newParentId === null ? null : normalizeId(newParentId);
  if (newParentId !== undefined && newParentId !== null && parentId === null) {
    return deepFreeze({
      ok: false,
      code: ERROR_CODES.UNKNOWN_FOLDER,
      message: 'Invalid target parent folder.',
    });
  }
  if (parentId !== null && !normalized.folders.some((f) => f.id === parentId)) {
    return deepFreeze({
      ok: false,
      code: ERROR_CODES.UNKNOWN_FOLDER,
      message: 'Target parent folder not found.',
    });
  }
  if (parentId === id) {
    return deepFreeze({
      ok: false,
      code: ERROR_CODES.FOLDER_CYCLE,
      message: 'A folder cannot be moved into itself.',
    });
  }
  const foldersById = new Map(normalized.folders.map((f) => [f.id, f]));
  if (parentId !== null && isDescendantOf(foldersById, parentId, id)) {
    return deepFreeze({
      ok: false,
      code: ERROR_CODES.FOLDER_CYCLE,
      message: 'A folder cannot be moved into its own descendant.',
    });
  }
  const target = normalized.folders.find((f) => f.id === id);
  return deepFreeze({
    ok: true,
    code: null,
    message: null,
    changed: target.parentId !== parentId,
  });
}

/** Move a folder under a new parent. Throws FOLDER_CYCLE / UNKNOWN_FOLDER on invalid moves. */
export function moveFolder(state, folderId, newParentId) {
  const normalized = normalizeFolderState(state);
  const id = normalizeId(folderId);
  const check = canMoveFolder(normalized, id, newParentId);
  if (!check.ok) fail(check.code, check.message);
  const parentId =
    newParentId === undefined || newParentId === null ? null : normalizeId(newParentId);
  const folders = normalized.folders.map((folder) =>
    folder.id === id ? { ...folder, parentId } : folder,
  );
  const nextState = normalizeFolderState({
    version: MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
    folders,
    items: normalized.items,
  });
  const folder = nextState.folders.find((f) => f.id === id);
  return deepFreeze({ state: nextState, folder, changed: check.changed });
}

/**
 * Move a multi-selected set of items into a folder (null = uncategorized).
 * Items already in the target folder are excluded from `movedItemIds` and
 * reported in `alreadyInFolderItemIds` / `skipped`.
 */
export function moveItemsToFolder(state, itemIds, folderId = null) {
  const normalized = normalizeFolderState(state);
  if (!Array.isArray(itemIds)) {
    fail(ERROR_CODES.INVALID_ITEMS, 'itemIds must be an array.');
  }
  const targetFolderId =
    folderId === undefined || folderId === null ? null : normalizeId(folderId);
  if (folderId !== undefined && folderId !== null && targetFolderId === null) {
    fail(ERROR_CODES.UNKNOWN_FOLDER, 'Invalid target folder id.');
  }
  if (
    targetFolderId !== null &&
    !normalized.folders.some((f) => f.id === targetFolderId)
  ) {
    fail(ERROR_CODES.UNKNOWN_FOLDER, `Unknown target folder: ${targetFolderId}.`);
  }

  const itemsById = new Map(normalized.items.map((item) => [item.id, item]));
  const seen = new Set();
  const orderedIds = [];
  for (const rawId of itemIds) {
    const id = normalizeId(rawId);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    orderedIds.push(id);
  }

  const movedItemIds = [];
  const alreadyInFolderItemIds = [];
  const unknownItemIds = [];
  const skipped = [];
  const moveSet = new Set();
  for (const id of orderedIds) {
    const item = itemsById.get(id);
    if (!item) {
      unknownItemIds.push(id);
      skipped.push({ id, reason: MOVE_SKIP_REASONS.UNKNOWN_ITEM });
      continue;
    }
    if (item.folderId === targetFolderId) {
      alreadyInFolderItemIds.push(id);
      skipped.push({ id, reason: MOVE_SKIP_REASONS.ALREADY_IN_FOLDER });
      continue;
    }
    movedItemIds.push(id);
    moveSet.add(id);
  }

  const items = normalized.items.map((item) =>
    moveSet.has(item.id) ? { ...item, folderId: targetFolderId } : item,
  );
  const nextState = normalizeFolderState({
    version: MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
    folders: normalized.folders,
    items,
  });
  return deepFreeze({
    state: nextState,
    targetFolderId,
    movedItemIds,
    alreadyInFolderItemIds,
    unknownItemIds,
    skipped,
    changed: movedItemIds.length > 0,
  });
}

function emptyCounts() {
  return { itemCount: 0, usedItemCount: 0, unusedItemCount: 0 };
}

/**
 * Count items per folder (direct items only) and in uncategorized.
 * Returns frozen `{ byFolderId, uncategorized, totals }`.
 */
export function computeFolderCounts(state) {
  const normalized = normalizeFolderState(state);
  const byFolderId = {};
  for (const folder of normalized.folders) {
    byFolderId[folder.id] = emptyCounts();
  }
  const uncategorized = emptyCounts();
  const totals = emptyCounts();
  for (const item of normalized.items) {
    const bucket = item.folderId === null ? uncategorized : byFolderId[item.folderId];
    bucket.itemCount += 1;
    totals.itemCount += 1;
    if (item.used) {
      bucket.usedItemCount += 1;
      totals.usedItemCount += 1;
    } else {
      bucket.unusedItemCount += 1;
      totals.unusedItemCount += 1;
    }
  }
  return deepFreeze({
    byFolderId,
    uncategorized,
    totals,
  });
}

function buildNodeDisplay({ name, icon, count, usedCount, kind }) {
  const countLabel = `${count}개`;
  const usedLabel = usedCount > 0 ? `사용 중 ${usedCount}개` : '사용 안 함';
  return {
    icon,
    name,
    countLabel,
    usedLabel,
    ariaLabel: `${name}, 항목 ${countLabel}, ${usedLabel}`,
    kind,
  };
}

/**
 * Build the folder tree for the icon-first media pool UI.
 * `options.emptyFolderRule`: 'show' (default) | 'hide'.
 * `options.includeEmpty` is accepted as an alias for 'show'/'hide'.
 */
export function buildFolderTree(state, options = {}) {
  const normalized = normalizeFolderState(state);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail(ERROR_CODES.INVALID_OPTIONS, 'Options must be an object.');
  }
  let rule = options.emptyFolderRule ?? EMPTY_FOLDER_RULES.SHOW;
  if (typeof options.includeEmpty === 'boolean') {
    rule = options.includeEmpty ? EMPTY_FOLDER_RULES.SHOW : EMPTY_FOLDER_RULES.HIDE;
  }
  if (rule !== EMPTY_FOLDER_RULES.SHOW && rule !== EMPTY_FOLDER_RULES.HIDE) {
    fail(ERROR_CODES.INVALID_OPTIONS, 'emptyFolderRule must be "show" or "hide".');
  }

  const counts = computeFolderCounts(normalized);
  const childrenByParent = new Map();
  for (const folder of normalized.folders) {
    const key = folder.parentId === null ? '__root__' : folder.parentId;
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(folder);
  }
  const emptyFolderIds = [];
  for (const folder of normalized.folders) {
    if (counts.byFolderId[folder.id].itemCount === 0) emptyFolderIds.push(folder.id);
  }

  const visibleFolderIds = [];

  function buildNode(folder, depth) {
    const count = counts.byFolderId[folder.id];
    const empty = count.itemCount === 0;
    const childFolders = childrenByParent.get(folder.id) ?? [];
    let children = childFolders.map((child) => buildNode(child, depth + 1));
    let subtreeItemCount =
      count.itemCount + children.reduce((sum, child) => sum + child.subtreeItemCount, 0);
    if (rule === EMPTY_FOLDER_RULES.HIDE) {
      children = children.filter((child) => child.subtreeItemCount > 0);
      if (count.itemCount === 0 && children.length === 0) {
        return {
          hidden: true,
          subtreeItemCount: 0,
        };
      }
    }
    visibleFolderIds.push(folder.id);
    const icon = empty ? FOLDER_ICON_EMPTY : folder.icon;
    return {
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId,
      icon,
      kind: 'folder',
      depth,
      empty,
      itemCount: count.itemCount,
      usedItemCount: count.usedItemCount,
      unusedItemCount: count.unusedItemCount,
      subtreeItemCount,
      visible: true,
      selectable: true,
      dropTarget: true,
      display: buildNodeDisplay({
        name: folder.name,
        icon,
        count: count.itemCount,
        usedCount: count.usedItemCount,
        kind: 'folder',
      }),
      children: children.filter((child) => !child.hidden),
    };
  }

  const tree = (childrenByParent.get('__root__') ?? [])
    .map((folder) => buildNode(folder, 0))
    .filter((node) => !node.hidden);

  const uncounted = counts.uncategorized;
  const uncategorized = {
    id: UNCATEGORIZED_FOLDER_ID,
    name: FOLDER_DISPLAY_SPECS.uncategorized.name,
    parentId: null,
    icon: UNCATEGORIZED_ICON,
    kind: 'uncategorized',
    depth: 0,
    empty: uncounted.itemCount === 0,
    itemCount: uncounted.itemCount,
    usedItemCount: uncounted.usedItemCount,
    unusedItemCount: uncounted.unusedItemCount,
    subtreeItemCount: uncounted.itemCount,
    visible: true,
    selectable: false,
    dropTarget: true,
    display: buildNodeDisplay({
      name: FOLDER_DISPLAY_SPECS.uncategorized.name,
      icon: UNCATEGORIZED_ICON,
      count: uncounted.itemCount,
      usedCount: uncounted.usedItemCount,
      kind: 'uncategorized',
    }),
    children: [],
  };

  return deepFreeze({
    emptyFolderRule: rule,
    tree,
    uncategorized,
    emptyFolderIds,
    visibleFolderIds,
    folderCounts: counts,
  });
}

/**
 * Serialize state to a deterministic JSON string.
 * Round-trips through `deserializeFolderState` without data loss.
 */
export function serializeFolderState(state) {
  const normalized = normalizeFolderState(state);
  const payload = {
    version: MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
    folders: normalized.folders.map((folder) => ({
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId,
      icon: folder.icon,
    })),
    items: normalized.items.map((item) => ({
      id: item.id,
      folderId: item.folderId,
      used: item.used,
      clipCount: item.clipCount,
    })),
  };
  return JSON.stringify(payload);
}

/** Deserialize a JSON string (or plain payload object) into a normalized frozen state. */
export function deserializeFolderState(input) {
  let payload = input;
  if (typeof input === 'string') {
    try {
      payload = JSON.parse(input);
    } catch (error) {
      fail(ERROR_CODES.INVALID_SERIALIZED_STATE, `Invalid JSON: ${error.message}`);
    }
  }
  if (!isPlainObject(payload)) {
    fail(ERROR_CODES.INVALID_SERIALIZED_STATE, 'Serialized state must be an object.');
  }
  if (payload.version !== MEDIA_POOL_FOLDER_ORGANIZE_VERSION) {
    fail(
      ERROR_CODES.UNSUPPORTED_VERSION,
      `Unsupported serialized state version: ${String(payload.version)}.`,
    );
  }
  return normalizeFolderState(payload);
}

function errorPayload(error) {
  if (error instanceof FolderOrganizeError) {
    return { code: error.code, message: error.message };
  }
  return { code: 'UNEXPECTED_ERROR', message: String(error?.message ?? error) };
}

function resolveStateFromRecipe(recipe) {
  const raw = recipe.state ?? recipe.folderState ?? recipe.folder_state;
  if (typeof raw === 'string') return deserializeFolderState(raw);
  return normalizeFolderState(raw);
}

/**
 * AI/API recipe runner. Never throws; returns a frozen result object.
 * Actions: 'create-folder', 'rename-folder', 'delete-folder', 'move-folder',
 * 'move-items', 'can-move-folder', 'summary', 'analyze', 'serialize',
 * 'deserialize'.
 */
export function runFolderOrganizeRecipe(recipe) {
  if (!isPlainObject(recipe)) {
    return deepFreeze({
      ok: false,
      action: null,
      error: { code: ERROR_CODES.INVALID_RECIPE, message: 'Recipe must be an object.' },
    });
  }
  const action = typeof recipe.action === 'string' ? recipe.action.trim() : '';
  if (action.length === 0) {
    return deepFreeze({
      ok: false,
      action: null,
      error: {
        code: ERROR_CODES.INVALID_RECIPE,
        message: 'Recipe needs an action.',
      },
    });
  }
  try {
    switch (action) {
      case 'create-folder': {
        const state = resolveStateFromRecipe(recipe);
        const input = {
          id: recipe.id ?? recipe.folderId ?? recipe.folder_id,
          name: recipe.name ?? recipe.folderName ?? recipe.folder_name,
          parentId: recipe.parentId ?? recipe.parent_id ?? null,
          icon: recipe.icon,
        };
        const result = createFolder(state, input);
        return deepFreeze({ ok: true, action, state: result.state, result: { folder: result.folder } });
      }
      case 'rename-folder': {
        const state = resolveStateFromRecipe(recipe);
        const result = renameFolder(
          state,
          recipe.folderId ?? recipe.folder_id,
          recipe.name ?? recipe.folderName ?? recipe.folder_name,
        );
        return deepFreeze({
          ok: true,
          action,
          state: result.state,
          result: { folder: result.folder, changed: result.changed },
        });
      }
      case 'delete-folder': {
        const state = resolveStateFromRecipe(recipe);
        const result = deleteFolder(
          state,
          recipe.folderId ?? recipe.folder_id,
          {
            includeChildren:
              recipe.includeChildren ?? recipe.include_children ?? false,
          },
        );
        return deepFreeze({
          ok: true,
          action,
          state: result.state,
          result: {
            deletedFolderIds: result.deletedFolderIds,
            reparentedChildFolderIds: result.reparentedChildFolderIds,
            movedItemIds: result.movedItemIds,
            includeChildren: result.includeChildren,
          },
        });
      }
      case 'move-folder': {
        const state = resolveStateFromRecipe(recipe);
        const result = moveFolder(
          state,
          recipe.folderId ?? recipe.folder_id,
          recipe.newParentId ?? recipe.new_parent_id ?? recipe.parentId ?? null,
        );
        return deepFreeze({
          ok: true,
          action,
          state: result.state,
          result: { folder: result.folder, changed: result.changed },
        });
      }
      case 'can-move-folder': {
        const state = resolveStateFromRecipe(recipe);
        const result = canMoveFolder(
          state,
          recipe.folderId ?? recipe.folder_id,
          recipe.newParentId ?? recipe.new_parent_id ?? recipe.parentId ?? null,
        );
        return deepFreeze({ ok: true, action, state, result });
      }
      case 'move-items': {
        const state = resolveStateFromRecipe(recipe);
        const itemIds =
          recipe.itemIds ?? recipe.item_ids ?? recipe.selectedItemIds ?? recipe.selected_item_ids;
        const folderId =
          recipe.folderId ?? recipe.folder_id ?? recipe.targetFolderId ?? recipe.target_folder_id ?? null;
        const result = moveItemsToFolder(state, itemIds, folderId);
        return deepFreeze({
          ok: true,
          action,
          state: result.state,
          result: {
            targetFolderId: result.targetFolderId,
            movedItemIds: result.movedItemIds,
            alreadyInFolderItemIds: result.alreadyInFolderItemIds,
            unknownItemIds: result.unknownItemIds,
            skipped: result.skipped,
            changed: result.changed,
          },
        });
      }
      case 'summary':
      case 'analyze': {
        const state = resolveStateFromRecipe(recipe);
        const tree = buildFolderTree(state, {
          emptyFolderRule: recipe.emptyFolderRule ?? recipe.empty_folder_rule,
          includeEmpty: recipe.includeEmpty ?? recipe.include_empty,
        });
        return deepFreeze({ ok: true, action, state, result: tree });
      }
      case 'serialize': {
        const state = resolveStateFromRecipe(recipe);
        return deepFreeze({
          ok: true,
          action,
          state,
          result: { serialized: serializeFolderState(state) },
        });
      }
      case 'deserialize': {
        const raw = recipe.serialized ?? recipe.state;
        const state = deserializeFolderState(raw);
        return deepFreeze({ ok: true, action, state, result: { state } });
      }
      default:
        return deepFreeze({
          ok: false,
          action,
          error: {
            code: ERROR_CODES.UNKNOWN_ACTION,
            message: `Unknown action: ${action}.`,
          },
        });
    }
  } catch (error) {
    return deepFreeze({
      ok: false,
      action,
      error: errorPayload(error),
    });
  }
}
