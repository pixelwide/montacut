import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MEDIA_POOL_FOLDER_ORGANIZE_VERSION,
  ROOT_FOLDER_ID,
  UNCATEGORIZED_FOLDER_ID,
  FOLDER_NAME_MAX_LENGTH,
  FOLDER_ICONS,
  FOLDER_DISPLAY_SPECS,
  EMPTY_FOLDER_RULES,
  ERROR_CODES,
  MOVE_SKIP_REASONS,
  FolderOrganizeError,
  normalizeFolderName,
  isItemUsed,
  normalizeFolderState,
  createFolder,
  renameFolder,
  deleteFolder,
  canMoveFolder,
  moveFolder,
  moveItemsToFolder,
  computeFolderCounts,
  buildFolderTree,
  serializeFolderState,
  deserializeFolderState,
  runFolderOrganizeRecipe,
} from '../src/modules/media-pool-folder-organize.mjs';

const baseState = () => ({
  folders: [
    { id: 'fld_a', name: '인터뷰', parentId: null },
    { id: 'fld_b', name: '현장', parentId: 'fld_a' },
    { id: 'fld_c', name: 'B롤', parentId: null },
  ],
  items: [
    { id: 'ast_1', folderId: 'fld_a', used: true, clipCount: 2 },
    { id: 'ast_2', folderId: 'fld_a', used: false },
    { id: 'ast_3', folderId: 'fld_b', used: true },
    { id: 'ast_4', folderId: null, used: false },
    { id: 'ast_5', folderId: 'fld_c', used: false },
  ],
});

test('constants expose version, icons and short-name limit', () => {
  assert.equal(MEDIA_POOL_FOLDER_ORGANIZE_VERSION, 1);
  assert.equal(ROOT_FOLDER_ID, null);
  assert.equal(UNCATEGORIZED_FOLDER_ID, null);
  assert.equal(FOLDER_NAME_MAX_LENGTH, 20);
  assert.equal(FOLDER_ICONS.FOLDER, 'folder');
  assert.equal(FOLDER_ICONS.EMPTY, 'folder-empty');
  assert.equal(FOLDER_ICONS.UNCATEGORIZED, 'inbox');
  assert.equal(FOLDER_DISPLAY_SPECS.uncategorized.name, '미분류');
  assert.ok(Object.isFrozen(FOLDER_ICONS));
  assert.ok(Object.isFrozen(FOLDER_DISPLAY_SPECS));
  assert.ok(Object.isFrozen(EMPTY_FOLDER_RULES));
  assert.ok(Object.isFrozen(ERROR_CODES));
});

test('normalizeFolderName trims, collapses spaces and enforces short names', () => {
  assert.equal(normalizeFolderName('  인터뷰   컷  '), '인터뷰 컷');
  assert.equal(normalizeFolderName('가'.repeat(20)).length, 20);
  assert.throws(
    () => normalizeFolderName('가'.repeat(21)),
    (err) => err instanceof FolderOrganizeError && err.code === ERROR_CODES.INVALID_FOLDER_NAME,
  );
  assert.throws(() => normalizeFolderName('   '), { code: ERROR_CODES.INVALID_FOLDER_NAME });
  assert.throws(() => normalizeFolderName(42), { code: ERROR_CODES.INVALID_FOLDER_NAME });
});

test('isItemUsed detects usage flags and clip counts', () => {
  assert.equal(isItemUsed({ used: true }), true);
  assert.equal(isItemUsed({ inUse: true }), true);
  assert.equal(isItemUsed({ usage: { used: true } }), true);
  assert.equal(isItemUsed({ clipCount: 1 }), true);
  assert.equal(isItemUsed({ usageCount: 3 }), true);
  assert.equal(isItemUsed({ used: false, clipCount: 0 }), false);
  assert.equal(isItemUsed(null), false);
});

test('normalizeFolderState validates, repairs missing folder refs and freezes', () => {
  const normalized = normalizeFolderState(baseState());
  assert.equal(normalized.version, 1);
  assert.ok(Object.isFrozen(normalized));
  assert.ok(Object.isFrozen(normalized.folders[0]));
  assert.ok(Object.isFrozen(normalized.items[0]));
  assert.deepEqual(normalized.folders[0], {
    id: 'fld_a',
    name: '인터뷰',
    parentId: null,
    icon: 'folder',
  });
  const repaired = normalizeFolderState({
    folders: [],
    items: [{ id: 'ast_x', folderId: 'fld_missing' }],
  });
  assert.equal(repaired.items[0].folderId, null);

  assert.throws(
    () =>
      normalizeFolderState({
        folders: [
          { id: 'a', name: 'A', parentId: null },
          { id: 'a', name: 'B', parentId: null },
        ],
      }),
    { code: ERROR_CODES.DUPLICATE_FOLDER_ID },
  );
  assert.throws(
    () =>
      normalizeFolderState({
        folders: [{ id: 'a', name: 'A', parentId: 'nope' }],
      }),
    { code: ERROR_CODES.UNKNOWN_FOLDER },
  );
  assert.throws(
    () =>
      normalizeFolderState({
        folders: [
          { id: 'a', name: 'A', parentId: 'b' },
          { id: 'b', name: 'B', parentId: 'a' },
        ],
      }),
    { code: ERROR_CODES.FOLDER_CYCLE },
  );
  assert.throws(
    () => normalizeFolderState({ folders: [{ id: 'a', name: 'A', parentId: 'a' }] }),
    { code: ERROR_CODES.FOLDER_CYCLE },
  );
  assert.throws(() => normalizeFolderState({ version: 9 }), {
    code: ERROR_CODES.UNSUPPORTED_VERSION,
  });
  assert.throws(
    () => normalizeFolderState({ items: [{ id: 'x' }, { id: 'x' }] }),
    { code: ERROR_CODES.INVALID_ITEMS },
  );
  assert.throws(() => normalizeFolderState({ folders: 'nope' }), {
    code: ERROR_CODES.INVALID_STATE,
  });
});

test('createFolder appends folder, generates deterministic ids and rejects duplicates', () => {
  const state = normalizeFolderState({ folders: [], items: [] });
  const first = createFolder(state, { name: '  인터뷰  ', parentId: null });
  assert.equal(first.folder.id, 'fld_1');
  assert.equal(first.folder.name, '인터뷰');
  assert.equal(first.folder.icon, 'folder');
  assert.equal(first.state.folders.length, 1);
  assert.equal(state.folders.length, 0);

  const second = createFolder(first.state, { name: '현장', parentId: 'fld_1', icon: 'mic' });
  assert.equal(second.folder.id, 'fld_2');
  assert.equal(second.folder.parentId, 'fld_1');
  assert.equal(second.folder.icon, 'mic');

  const explicit = createFolder(second.state, { id: 'fld_9', name: 'B롤' });
  assert.equal(explicit.folder.id, 'fld_9');

  assert.throws(() => createFolder(explicit.state, { id: 'fld_9', name: '중복' }), {
    code: ERROR_CODES.DUPLICATE_FOLDER_ID,
  });
  assert.throws(() => createFolder(explicit.state, { name: 'X', parentId: 'nope' }), {
    code: ERROR_CODES.UNKNOWN_FOLDER,
  });
  assert.throws(() => createFolder(explicit.state, { name: '' }), {
    code: ERROR_CODES.INVALID_FOLDER_NAME,
  });
});

test('renameFolder updates name immutably and validates folder/name', () => {
  const state = normalizeFolderState(baseState());
  const result = renameFolder(state, 'fld_a', '  메인   인터뷰 ');
  assert.equal(result.changed, true);
  assert.equal(result.folder.name, '메인 인터뷰');
  assert.equal(result.state.folders.find((f) => f.id === 'fld_a').name, '메인 인터뷰');
  assert.equal(state.folders.find((f) => f.id === 'fld_a').name, '인터뷰');

  const same = renameFolder(state, 'fld_a', '인터뷰');
  assert.equal(same.changed, false);

  assert.throws(() => renameFolder(state, 'missing', 'X'), {
    code: ERROR_CODES.UNKNOWN_FOLDER,
  });
  assert.throws(() => renameFolder(state, 'fld_a', '가'.repeat(21)), {
    code: ERROR_CODES.INVALID_FOLDER_NAME,
  });
});

test('deleteFolder without includeChildren reparents children and keeps their items', () => {
  const state = normalizeFolderState(baseState());
  const result = deleteFolder(state, 'fld_a', { includeChildren: false });
  assert.deepEqual(result.deletedFolderIds, ['fld_a']);
  assert.deepEqual(result.reparentedChildFolderIds, ['fld_b']);
  assert.deepEqual([...result.movedItemIds].sort(), ['ast_1', 'ast_2']);
  assert.equal(result.includeChildren, false);
  const child = result.state.folders.find((f) => f.id === 'fld_b');
  assert.equal(child.parentId, null);
  assert.equal(result.state.items.find((i) => i.id === 'ast_1').folderId, null);
  assert.equal(result.state.items.find((i) => i.id === 'ast_3').folderId, 'fld_b');
  assert.equal(result.state.folders.some((f) => f.id === 'fld_a'), false);
});

test('deleteFolder with includeChildren removes descendants and uncategorizes all items', () => {
  const state = normalizeFolderState(baseState());
  const result = deleteFolder(state, 'fld_a', { includeChildren: true });
  assert.deepEqual([...result.deletedFolderIds].sort(), ['fld_a', 'fld_b']);
  assert.deepEqual(result.reparentedChildFolderIds, []);
  assert.deepEqual([...result.movedItemIds].sort(), ['ast_1', 'ast_2', 'ast_3']);
  assert.deepEqual(
    result.state.folders.map((f) => f.id).sort(),
    ['fld_c'],
  );
  for (const id of ['ast_1', 'ast_2', 'ast_3']) {
    assert.equal(result.state.items.find((i) => i.id === id).folderId, null);
  }
  assert.equal(result.state.items.find((i) => i.id === 'ast_5').folderId, 'fld_c');

  assert.throws(() => deleteFolder(state, 'missing'), { code: ERROR_CODES.UNKNOWN_FOLDER });
  assert.throws(() => deleteFolder(state, 'fld_a', { includeChildren: 'yes' }), {
    code: ERROR_CODES.INVALID_OPTIONS,
  });
  assert.throws(() => deleteFolder(state, 'fld_a', null), {
    code: ERROR_CODES.INVALID_OPTIONS,
  });
});

test('moveItemsToFolder moves multi-selection and excludes items already in target', () => {
  const state = normalizeFolderState(baseState());
  const result = moveItemsToFolder(
    state,
    ['ast_1', 'ast_4', 'ast_1', 'ast_3', 'ast_missing', 'ast_5'],
    'fld_b',
  );
  assert.equal(result.targetFolderId, 'fld_b');
  assert.deepEqual(result.movedItemIds, ['ast_1', 'ast_4', 'ast_5']);
  assert.deepEqual(result.alreadyInFolderItemIds, ['ast_3']);
  assert.deepEqual(result.unknownItemIds, ['ast_missing']);
  assert.deepEqual(result.skipped, [
    { id: 'ast_3', reason: MOVE_SKIP_REASONS.ALREADY_IN_FOLDER },
    { id: 'ast_missing', reason: MOVE_SKIP_REASONS.UNKNOWN_ITEM },
  ]);
  assert.equal(result.changed, true);
  for (const id of ['ast_1', 'ast_4', 'ast_5']) {
    assert.equal(result.state.items.find((i) => i.id === id).folderId, 'fld_b');
  }
  assert.equal(state.items.find((i) => i.id === 'ast_4').folderId, null);

  const toUncategorized = moveItemsToFolder(state, ['ast_3'], null);
  assert.equal(toUncategorized.state.items.find((i) => i.id === 'ast_3').folderId, null);
  assert.equal(toUncategorized.changed, true);

  const noop = moveItemsToFolder(state, ['ast_3'], 'fld_b');
  assert.equal(noop.changed, false);
  assert.deepEqual(noop.movedItemIds, []);
  assert.deepEqual(noop.alreadyInFolderItemIds, ['ast_3']);

  assert.throws(() => moveItemsToFolder(state, ['ast_1'], 'nope'), {
    code: ERROR_CODES.UNKNOWN_FOLDER,
  });
  assert.throws(() => moveItemsToFolder(state, 'ast_1', 'fld_b'), {
    code: ERROR_CODES.INVALID_ITEMS,
  });
});

test('canMoveFolder and moveFolder block self and descendant cycles', () => {
  const state = normalizeFolderState(baseState());

  assert.deepEqual(canMoveFolder(state, 'fld_a', 'fld_a'), {
    ok: false,
    code: ERROR_CODES.FOLDER_CYCLE,
    message: 'A folder cannot be moved into itself.',
  });
  const intoDescendant = canMoveFolder(state, 'fld_a', 'fld_b');
  assert.equal(intoDescendant.ok, false);
  assert.equal(intoDescendant.code, ERROR_CODES.FOLDER_CYCLE);

  const valid = canMoveFolder(state, 'fld_b', 'fld_c');
  assert.equal(valid.ok, true);
  assert.equal(valid.changed, true);

  const toRoot = canMoveFolder(state, 'fld_b', null);
  assert.equal(toRoot.ok, true);

  assert.equal(canMoveFolder(state, 'missing', null).ok, false);
  assert.equal(canMoveFolder(state, 'missing', null).code, ERROR_CODES.UNKNOWN_FOLDER);
  assert.equal(canMoveFolder(state, 'fld_a', 'missing').code, ERROR_CODES.UNKNOWN_FOLDER);

  const moved = moveFolder(state, 'fld_b', 'fld_c');
  assert.equal(moved.folder.parentId, 'fld_c');
  assert.equal(moved.state.folders.find((f) => f.id === 'fld_b').parentId, 'fld_c');
  assert.equal(state.folders.find((f) => f.id === 'fld_b').parentId, 'fld_a');

  assert.throws(() => moveFolder(state, 'fld_a', 'fld_b'), {
    code: ERROR_CODES.FOLDER_CYCLE,
  });
  assert.throws(() => moveFolder(state, 'fld_a', 'fld_a'), {
    code: ERROR_CODES.FOLDER_CYCLE,
  });
  assert.throws(() => moveFolder(state, 'fld_a', 'nope'), {
    code: ERROR_CODES.UNKNOWN_FOLDER,
  });

  const sameParent = moveFolder(state, 'fld_b', 'fld_a');
  assert.equal(sameParent.changed, false);
});

test('computeFolderCounts aggregates item and used counts per folder and uncategorized', () => {
  const state = normalizeFolderState(baseState());
  const counts = computeFolderCounts(state);
  assert.deepEqual(counts.byFolderId.fld_a, {
    itemCount: 2,
    usedItemCount: 1,
    unusedItemCount: 1,
  });
  assert.deepEqual(counts.byFolderId.fld_b, {
    itemCount: 1,
    usedItemCount: 1,
    unusedItemCount: 0,
  });
  assert.deepEqual(counts.byFolderId.fld_c, {
    itemCount: 1,
    usedItemCount: 0,
    unusedItemCount: 1,
  });
  assert.deepEqual(counts.uncategorized, {
    itemCount: 1,
    usedItemCount: 0,
    unusedItemCount: 1,
  });
  assert.deepEqual(counts.totals, {
    itemCount: 5,
    usedItemCount: 2,
    unusedItemCount: 3,
  });
  assert.ok(Object.isFrozen(counts));
  assert.ok(Object.isFrozen(counts.byFolderId.fld_a));
});

test('buildFolderTree shows empty folders with folder-empty icon by default', () => {
  const state = normalizeFolderState({
    folders: [
      { id: 'fld_full', name: '인터뷰', parentId: null },
      { id: 'fld_empty', name: '빈폴더', parentId: null },
      { id: 'fld_empty_child', name: '하위빈', parentId: 'fld_empty' },
    ],
    items: [
      { id: 'ast_1', folderId: 'fld_full', used: true },
      { id: 'ast_2', folderId: null },
    ],
  });
  const tree = buildFolderTree(state);
  assert.equal(tree.emptyFolderRule, EMPTY_FOLDER_RULES.SHOW);
  assert.deepEqual([...tree.emptyFolderIds].sort(), ['fld_empty', 'fld_empty_child']);
  assert.deepEqual(
    tree.tree.map((node) => node.id),
    ['fld_full', 'fld_empty'],
  );
  const full = tree.tree[0];
  assert.equal(full.icon, 'folder');
  assert.equal(full.empty, false);
  assert.equal(full.itemCount, 1);
  assert.equal(full.usedItemCount, 1);
  assert.equal(full.display.icon, 'folder');
  assert.equal(full.display.name, '인터뷰');
  assert.equal(full.display.countLabel, '1개');
  assert.equal(full.display.usedLabel, '사용 중 1개');
  assert.equal(full.display.ariaLabel, '인터뷰, 항목 1개, 사용 중 1개');

  const empty = tree.tree[1];
  assert.equal(empty.icon, FOLDER_ICONS.EMPTY);
  assert.equal(empty.empty, true);
  assert.equal(empty.itemCount, 0);
  assert.equal(empty.display.icon, 'folder-empty');
  assert.equal(empty.display.countLabel, '0개');
  assert.equal(empty.display.usedLabel, '사용 안 함');
  assert.equal(empty.children[0].icon, FOLDER_ICONS.EMPTY);
  assert.equal(empty.children[0].depth, 1);
  assert.equal(empty.dropTarget, true);

  const uncategorized = tree.uncategorized;
  assert.equal(uncategorized.id, null);
  assert.equal(uncategorized.icon, FOLDER_ICONS.UNCATEGORIZED);
  assert.equal(uncategorized.name, '미분류');
  assert.equal(uncategorized.itemCount, 1);
  assert.equal(uncategorized.selectable, false);
  assert.equal(uncategorized.dropTarget, true);
});

test('buildFolderTree hide rule prunes empty subtrees only', () => {
  const state = normalizeFolderState({
    folders: [
      { id: 'fld_full', name: '인터뷰', parentId: null },
      { id: 'fld_empty', name: '빈폴더', parentId: null },
      { id: 'fld_child', name: '하위', parentId: 'fld_empty' },
      { id: 'fld_parent', name: '상위', parentId: null },
      { id: 'fld_nested', name: '하위항목', parentId: 'fld_parent' },
    ],
    items: [
      { id: 'ast_1', folderId: 'fld_full' },
      { id: 'ast_2', folderId: 'fld_nested' },
    ],
  });
  const hidden = buildFolderTree(state, { emptyFolderRule: EMPTY_FOLDER_RULES.HIDE });
  assert.deepEqual(
    hidden.tree.map((node) => node.id),
    ['fld_full', 'fld_parent'],
  );
  assert.deepEqual(
    hidden.tree[1].children.map((node) => node.id),
    ['fld_nested'],
  );
  assert.equal(hidden.tree[1].subtreeItemCount, 1);
  assert.ok(hidden.emptyFolderIds.includes('fld_empty'));
  assert.equal(hidden.visibleFolderIds.includes('fld_empty'), false);

  const viaAlias = buildFolderTree(state, { includeEmpty: false });
  assert.equal(viaAlias.emptyFolderRule, EMPTY_FOLDER_RULES.HIDE);
  assert.deepEqual(
    viaAlias.tree.map((node) => node.id),
    ['fld_full', 'fld_parent'],
  );
  assert.throws(() => buildFolderTree(state, { emptyFolderRule: 'weird' }), {
    code: ERROR_CODES.INVALID_OPTIONS,
  });
});

test('serializeFolderState and deserializeFolderState round-trip deterministically', () => {
  const state = normalizeFolderState(baseState());
  const serialized = serializeFolderState(state);
  assert.equal(typeof serialized, 'string');
  assert.equal(serialized, serializeFolderState(state));
  const restored = deserializeFolderState(serialized);
  assert.deepEqual(restored, state);
  assert.ok(Object.isFrozen(restored));
  assert.equal(serializeFolderState(restored), serialized);

  const fromObject = deserializeFolderState(JSON.parse(serialized));
  assert.deepEqual(fromObject, state);

  assert.throws(() => deserializeFolderState('{bad json'), {
    code: ERROR_CODES.INVALID_SERIALIZED_STATE,
  });
  assert.throws(() => deserializeFolderState(JSON.stringify({ version: 99, folders: [], items: [] })), {
    code: ERROR_CODES.UNSUPPORTED_VERSION,
  });
  assert.throws(() => deserializeFolderState(null), {
    code: ERROR_CODES.INVALID_SERIALIZED_STATE,
  });
});

test('runFolderOrganizeRecipe executes folder and item actions without throwing', () => {
  const state = normalizeFolderState(baseState());
  const serialized = serializeFolderState(state);

  const created = runFolderOrganizeRecipe({
    action: 'create-folder',
    state: serialized,
    name: 'BGM',
    parentId: 'fld_c',
  });
  assert.equal(created.ok, true);
  assert.equal(created.result.folder.name, 'BGM');
  assert.equal(created.result.folder.parentId, 'fld_c');
  assert.ok(Object.isFrozen(created));
  assert.ok(Object.isFrozen(created.result.folder));

  const renamed = runFolderOrganizeRecipe({
    action: 'rename-folder',
    state: created.state,
    folderId: created.result.folder.id,
    folderName: '음악',
  });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.result.folder.name, '음악');

  const movedItems = runFolderOrganizeRecipe({
    action: 'move-items',
    state: renamed.state,
    selectedItemIds: ['ast_1', 'ast_2'],
    targetFolderId: 'fld_c',
  });
  assert.equal(movedItems.ok, true);
  assert.deepEqual(movedItems.result.movedItemIds, ['ast_1', 'ast_2']);
  assert.equal(movedItems.state.items.find((i) => i.id === 'ast_1').folderId, 'fld_c');

  const cycle = runFolderOrganizeRecipe({
    action: 'move-folder',
    state,
    folderId: 'fld_a',
    newParentId: 'fld_b',
  });
  assert.equal(cycle.ok, false);
  assert.equal(cycle.error.code, ERROR_CODES.FOLDER_CYCLE);

  const canMove = runFolderOrganizeRecipe({
    action: 'can-move-folder',
    state,
    folderId: 'fld_a',
    newParentId: 'fld_b',
  });
  assert.equal(canMove.ok, true);
  assert.equal(canMove.result.ok, false);
  assert.equal(canMove.result.code, ERROR_CODES.FOLDER_CYCLE);

  const deleted = runFolderOrganizeRecipe({
    action: 'delete-folder',
    state,
    folderId: 'fld_a',
    includeChildren: true,
  });
  assert.equal(deleted.ok, true);
  assert.deepEqual([...deleted.result.deletedFolderIds].sort(), ['fld_a', 'fld_b']);

  const analyzed = runFolderOrganizeRecipe({
    action: 'analyze',
    state,
    emptyFolderRule: 'hide',
  });
  assert.equal(analyzed.ok, true);
  assert.equal(analyzed.result.folderCounts.totals.itemCount, 5);
  assert.equal(analyzed.result.emptyFolderRule, 'hide');

  const roundTrip = runFolderOrganizeRecipe({
    action: 'serialize',
    state,
  });
  assert.equal(roundTrip.ok, true);
  const restored = runFolderOrganizeRecipe({
    action: 'deserialize',
    serialized: roundTrip.result.serialized,
  });
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.state, state);
});

test('runFolderOrganizeRecipe returns structured errors for invalid recipes', () => {
  const badRecipe = runFolderOrganizeRecipe(null);
  assert.equal(badRecipe.ok, false);
  assert.equal(badRecipe.error.code, ERROR_CODES.INVALID_RECIPE);

  const noAction = runFolderOrganizeRecipe({ state: baseState() });
  assert.equal(noAction.ok, false);
  assert.equal(noAction.error.code, ERROR_CODES.INVALID_RECIPE);

  const unknown = runFolderOrganizeRecipe({ action: 'explode', state: baseState() });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, ERROR_CODES.UNKNOWN_ACTION);

  const badName = runFolderOrganizeRecipe({
    action: 'create-folder',
    state: baseState(),
    name: '가'.repeat(21),
  });
  assert.equal(badName.ok, false);
  assert.equal(badName.error.code, ERROR_CODES.INVALID_FOLDER_NAME);

  const badState = runFolderOrganizeRecipe({ action: 'summary', state: { version: 7 } });
  assert.equal(badState.ok, false);
  assert.equal(badState.error.code, ERROR_CODES.UNSUPPORTED_VERSION);
});

test('inputs are never mutated and every public result is frozen', () => {
  const state = normalizeFolderState(baseState());
  const snapshot = JSON.stringify(state);
  createFolder(state, { name: '새 폴더' });
  renameFolder(state, 'fld_a', '변경');
  deleteFolder(state, 'fld_a', { includeChildren: true });
  moveFolder(state, 'fld_b', null);
  moveItemsToFolder(state, ['ast_1', 'ast_4'], 'fld_c');
  buildFolderTree(state, { emptyFolderRule: 'hide' });
  serializeFolderState(state);
  assert.equal(JSON.stringify(state), snapshot);

  const outputs = [
    createFolder(state, { name: '새 폴더' }),
    renameFolder(state, 'fld_a', '변경'),
    deleteFolder(state, 'fld_a'),
    moveFolder(state, 'fld_b', null),
    moveItemsToFolder(state, ['ast_1'], 'fld_c'),
    computeFolderCounts(state),
    buildFolderTree(state),
  ];
  for (const output of outputs) {
    assert.ok(Object.isFrozen(output));
    assert.doesNotThrow(() => JSON.stringify(output));
  }
});
