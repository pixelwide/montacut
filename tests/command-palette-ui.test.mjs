import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RISK_LEVELS,
  createCatalog,
  catalogToJSON,
  catalogFromJSON,
  getCategories,
  createPaletteState,
  paletteStateToJSON,
  paletteStateFromJSON,
  queryCommands,
  getPaletteView,
  openPalette,
  cancelPalette,
  setQuery,
  setCategory,
  setPage,
  moveSelection,
  setHovered,
  toggleFavorite,
  recordRecent,
  buildExecutionPlan,
  confirmSelection,
} from '../src/modules/command-palette-ui.mjs';

const RAW = [
  { id: 'cut.split', title: '클립 나누기', category: '편집', keywords: ['split', '자르기'], shortcut: 'S', requires: ['hasClip'], risk: 'low' },
  { id: 'cut.delete', title: '클립 삭제', category: '편집', keywords: ['delete', 'remove'], shortcut: 'Del', requires: ['hasClip'], risk: 'high' },
  { id: 'clip.duplicate', title: '클립 복제', category: '편집', keywords: ['duplicate', 'copy'], shortcut: 'D', requires: ['hasClip'], risk: 'low' },
  { id: 'export.video', title: '영상 내보내기', category: '내보내기', keywords: ['export', 'render'], shortcut: 'E', requires: ['hasProject', 'hasClip'], risk: 'medium' },
  { id: 'project.save', title: '프로젝트 저장', category: '파일', keywords: ['save', 'project'], shortcut: 'Cmd+S', requires: [], risk: 'low' },
];

function catalog() {
  return createCatalog(RAW);
}

function opened(cat = catalog(), opts) {
  return openPalette(createPaletteState(opts), cat);
}

test('createCatalog normalizes and freezes command model', () => {
  const cat = catalog();
  assert.equal(cat.commands.length, 5);
  assert.ok(Object.isFrozen(cat));
  assert.ok(Object.isFrozen(cat.commands));
  const cmd = cat.commands[0];
  assert.deepEqual(cmd, {
    id: 'cut.split',
    title: '클립 나누기',
    category: '편집',
    keywords: ['split', '자르기'],
    shortcut: 'S',
    requires: ['hasClip'],
    risk: 'low',
  });
  assert.ok(Object.isFrozen(cmd));
  assert.ok(Object.isFrozen(cmd.keywords));
  assert.ok(Object.isFrozen(cmd.requires));
  assert.deepEqual(RISK_LEVELS, ['low', 'medium', 'high']);
});

test('createCatalog applies defaults and rejects invalid commands', () => {
  const cat = createCatalog([{ id: 'a', title: 'A', category: 'C' }]);
  assert.deepEqual(cat.commands[0], {
    id: 'a', title: 'A', category: 'C', keywords: [], shortcut: '', requires: [], risk: 'low',
  });
  assert.throws(() => createCatalog(null), /array/);
  assert.throws(() => createCatalog([{ id: '', title: 'A', category: 'C' }]), /id/);
  assert.throws(() => createCatalog([{ id: 'a', title: 'A' }]), /category/);
  assert.throws(() => createCatalog([{ id: 'a', title: 'A', category: 'C', risk: 'extreme' }]), /risk/);
  assert.throws(() => createCatalog([{ id: 'a', title: 'A', category: 'C', keywords: 'x' }]), /keywords/);
  assert.throws(() => createCatalog([{ id: 'a', title: 'A', category: 'C', requires: [1] }]), /requires/);
  assert.throws(() => createCatalog([{ id: 'a', title: 'A', category: 'C', extra: 1 }]), /unknown key/);
});

test('createCatalog rejects duplicate ids', () => {
  assert.throws(
    () => createCatalog([
      { id: 'dup', title: 'One', category: 'C' },
      { id: 'dup', title: 'Two', category: 'C' },
    ]),
    /duplicate command id: dup/,
  );
});

test('empty catalog is valid', () => {
  const cat = createCatalog([]);
  assert.equal(cat.commands.length, 0);
  assert.deepEqual(getCategories(cat), []);
  const res = queryCommands(cat, {});
  assert.equal(res.total, 0);
  assert.equal(res.totalPages, 0);
  assert.deepEqual(res.items, []);
  const state = opened(cat);
  assert.equal(state.selectedId, null);
  assert.equal(getPaletteView(state, cat).selectedCommand, null);
  assert.equal(moveSelection(state, cat, 1), state);
  assert.throws(() => confirmSelection(state, cat), /no command selected/);
});

test('getCategories returns sorted unique categories', () => {
  assert.deepEqual(getCategories(catalog()), ['내보내기', '파일', '편집']);
});

test('queryCommands matches title and keyword substrings case-insensitively', () => {
  const cat = catalog();
  assert.deepEqual(queryCommands(cat, { query: '클립' }).items.map((c) => c.id),
    ['cut.split', 'cut.delete', 'clip.duplicate']);
  assert.deepEqual(queryCommands(cat, { query: 'SPLIT' }).items.map((c) => c.id), ['cut.split']);
  assert.deepEqual(queryCommands(cat, { query: 'render' }).items.map((c) => c.id), ['export.video']);
  assert.deepEqual(queryCommands(cat, { query: '없는검색어' }).items, []);
});

test('queryCommands filters by category', () => {
  const cat = catalog();
  const res = queryCommands(cat, { category: '편집' });
  assert.equal(res.total, 3);
  assert.ok(res.items.every((c) => c.category === '편집'));
  const none = queryCommands(cat, { category: '없는카테고리' });
  assert.equal(none.total, 0);
  assert.equal(none.totalPages, 0);
});

test('empty query sorts recent first then favorites then catalog order', () => {
  const cat = catalog();
  const res = queryCommands(cat, {
    recent: ['project.save', 'cut.delete'],
    favorites: ['export.video', 'cut.split'],
  });
  assert.deepEqual(res.items.map((c) => c.id), [
    'project.save', 'cut.delete', 'export.video', 'cut.split', 'clip.duplicate',
  ]);
});

test('non-empty query still prioritizes recent then title match then favorites', () => {
  const cat = createCatalog([
    { id: 'kw', title: '기타', category: 'C', keywords: ['clip'] },
    { id: 'title', title: 'clip 도구', category: 'C' },
    { id: 'recentKw', title: '기타2', category: 'C', keywords: ['clip'] },
    { id: 'favTitle', title: 'clip 도구2', category: 'C' },
  ]);
  const res = queryCommands(cat, {
    query: 'clip',
    recent: ['recentKw'],
    favorites: ['kw'],
  });
  assert.deepEqual(res.items.map((c) => c.id), ['recentKw', 'title', 'favTitle', 'kw']);
});

test('queryCommands pagination and clamping', () => {
  const cat = catalog();
  const p0 = queryCommands(cat, { page: 0, pageSize: 2 });
  assert.deepEqual(p0.items.map((c) => c.id), ['cut.split', 'cut.delete']);
  assert.equal(p0.total, 5);
  assert.equal(p0.totalPages, 3);
  assert.equal(p0.hasNext, true);
  assert.equal(p0.hasPrev, false);
  const p2 = queryCommands(cat, { page: 2, pageSize: 2 });
  assert.deepEqual(p2.items.map((c) => c.id), ['project.save']);
  assert.equal(p2.hasNext, false);
  assert.equal(p2.hasPrev, true);
  const clamped = queryCommands(cat, { page: 99, pageSize: 2 });
  assert.equal(clamped.page, 2);
  assert.equal(clamped.items.length, 1);
});

test('queryCommands rejects invalid options', () => {
  const cat = catalog();
  assert.throws(() => queryCommands(cat, { query: 1 }), /query/);
  assert.throws(() => queryCommands(cat, { category: '' }), /category/);
  assert.throws(() => queryCommands(cat, { page: -1 }), /page/);
  assert.throws(() => queryCommands(cat, { page: 1.5 }), /page/);
  assert.throws(() => queryCommands(cat, { pageSize: 0 }), /pageSize/);
  assert.throws(() => queryCommands(cat, { pageSize: 101 }), /pageSize/);
  assert.throws(() => queryCommands(cat, { recent: 'x' }), /recent/);
  assert.throws(() => queryCommands(cat, null), /plain object/);
  assert.throws(() => queryCommands({ commands: [] }, {}), /invalid catalog/);
});

test('createPaletteState validates options and starts closed', () => {
  const s = createPaletteState();
  assert.equal(s.open, false);
  assert.equal(s.query, '');
  assert.equal(s.category, null);
  assert.equal(s.selectedId, null);
  assert.equal(s.pageSize, 8);
  assert.equal(s.recentLimit, 10);
  assert.ok(Object.isFrozen(s));
  assert.throws(() => createPaletteState({ pageSize: 0 }), /pageSize/);
  assert.throws(() => createPaletteState({ recentLimit: 0 }), /recentLimit/);
  assert.throws(() => createPaletteState({ recent: ['a', 'a'] }), /duplicates/);
  assert.throws(() => createPaletteState({ recentLimit: 1, recent: ['a', 'b'] }), /exceeds/);
  assert.throws(() => createPaletteState({ bogus: true }), /unknown key/);
});

test('open selects first recent/favorite command and is idempotent', () => {
  const cat = catalog();
  const initial = createPaletteState({ recent: ['project.save'], favorites: ['cut.delete'] });
  const state = openPalette(initial, cat);
  assert.equal(state.open, true);
  assert.equal(state.selectedId, 'project.save');
  assert.equal(openPalette(state, cat), state);
  const view = getPaletteView(state, cat);
  assert.equal(view.selectedId, 'project.save');
  assert.equal(view.selectedIndex, 0);
  assert.equal(view.selectedCommand.id, 'project.save');
  assert.equal(view.canConfirm, true);
});

test('openPalette snapshots previous state and cancel restores it', () => {
  const cat = catalog();
  const raw = JSON.parse(paletteStateToJSON(createPaletteState()));
  const closedSnapshot = paletteStateFromJSON(JSON.stringify({
    ...raw,
    query: '클립',
    category: '편집',
    page: 0,
    selectedId: 'cut.delete',
  }), cat);
  const state = openPalette(closedSnapshot, cat);
  assert.equal(state.open, true);
  assert.equal(state.query, '');
  assert.equal(state.category, null);
  assert.equal(state.selectedId, 'cut.split');
  const searched = setQuery(state, cat, '내보내기');
  const cancelled = cancelPalette(searched);
  assert.equal(cancelled.open, false);
  assert.equal(cancelled.query, '클립');
  assert.equal(cancelled.category, '편집');
  assert.equal(cancelled.page, 0);
  assert.equal(cancelled.selectedId, 'cut.delete');
});

test('openPalette restores fresh closed state on cancel', () => {
  const cat = catalog();
  const closed = createPaletteState();
  const state = openPalette(closed, cat);
  const cancelled = cancelPalette(state);
  assert.equal(cancelled.open, false);
  assert.equal(cancelled.query, '');
  assert.equal(cancelled.category, null);
  assert.equal(cancelled.selectedId, null);
});

test('setQuery updates results, resets page and selection, no-op returns same object', () => {
  const cat = catalog();
  let state = opened(cat);
  state = setQuery(state, cat, '내보내기');
  assert.equal(state.query, '내보내기');
  assert.equal(state.page, 0);
  assert.equal(state.selectedId, 'export.video');
  assert.equal(setQuery(state, cat, '내보내기'), state);
  const empty = setQuery(state, cat, 'zzz');
  assert.equal(empty.selectedId, null);
  assert.throws(() => setQuery(state, cat, 123), /query/);
});

test('setCategory filters and clears with null', () => {
  const cat = catalog();
  let state = opened(cat);
  state = setCategory(state, cat, '파일');
  assert.equal(state.category, '파일');
  assert.equal(state.selectedId, 'project.save');
  assert.equal(setCategory(state, cat, '파일'), state);
  const cleared = setCategory(state, cat, null);
  assert.equal(cleared.category, null);
  assert.equal(cleared.selectedId, 'cut.split');
  assert.throws(() => setCategory(state, cat, ''), /category/);
});

test('moveSelection wraps up/down across all pages and is a no-op for same target', () => {
  const cat = catalog();
  let state = opened(cat);
  assert.equal(state.selectedId, 'cut.split');
  state = moveSelection(state, cat, -1);
  assert.equal(state.selectedId, 'project.save');
  state = moveSelection(state, cat, 1);
  assert.equal(state.selectedId, 'cut.split');
  assert.equal(moveSelection(state, cat, 0), state);
  state = moveSelection(state, cat, 2);
  assert.equal(state.selectedId, 'clip.duplicate');
  assert.throws(() => moveSelection(state, cat, 1.5), /delta/);
});

test('moveSelection crosses page boundaries and updates page', () => {
  const cat = catalog();
  let state = opened(cat, { pageSize: 2 });
  assert.equal(state.page, 0);
  state = moveSelection(state, cat, 1);
  state = moveSelection(state, cat, 1);
  assert.equal(state.selectedId, 'clip.duplicate');
  assert.equal(state.page, 1);
  state = moveSelection(state, cat, 1);
  state = moveSelection(state, cat, 1);
  assert.equal(state.selectedId, 'project.save');
  assert.equal(state.page, 2);
  const view = getPaletteView(state, cat);
  assert.equal(view.selectedCommand.id, 'project.save');
  assert.equal(view.selectedIndex, 0);
});

test('moveSelection with a single result returns same state', () => {
  const cat = createCatalog([{ id: 'only', title: 'Only', category: 'C' }]);
  const state = opened(cat);
  assert.equal(moveSelection(state, cat, 1), state);
  assert.equal(moveSelection(state, cat, -1), state);
});

test('setPage clamps, keeps valid selection or selects first item on page', () => {
  const cat = catalog();
  let state = opened(cat, { pageSize: 2 });
  assert.equal(setPage(state, cat, 0), state);
  state = setPage(state, cat, 1);
  assert.equal(state.page, 1);
  assert.equal(state.selectedId, 'clip.duplicate');
  const clamped = setPage(state, cat, 99);
  assert.equal(clamped.page, 2);
  assert.equal(clamped.selectedId, 'project.save');
  assert.throws(() => setPage(state, cat, -1), /page/);
});

test('setHovered syncs selection to hovered command and rejects unknown/hidden ids', () => {
  const cat = catalog();
  let state = opened(cat, { pageSize: 2 });
  state = setHovered(state, cat, 'cut.delete');
  assert.equal(state.selectedId, 'cut.delete');
  assert.equal(state.page, 0);
  assert.equal(setHovered(state, cat, 'cut.delete'), state);
  const paged = setHovered(state, cat, 'project.save');
  assert.equal(paged.selectedId, 'project.save');
  assert.equal(paged.page, 2);
  assert.throws(() => setHovered(state, cat, 'nope'), /unknown command/);
  const filtered = setQuery(state, cat, '내보내기');
  assert.throws(() => setHovered(filtered, cat, 'cut.split'), /not in current results/);
});

test('toggleFavorite adds/removes and rejects unknown command', () => {
  const cat = catalog();
  let state = opened(cat);
  state = toggleFavorite(state, cat, 'export.video');
  assert.deepEqual(state.favorites, ['export.video']);
  state = toggleFavorite(state, cat, 'cut.split');
  assert.deepEqual(state.favorites, ['export.video', 'cut.split']);
  state = toggleFavorite(state, cat, 'export.video');
  assert.deepEqual(state.favorites, ['cut.split']);
  assert.throws(() => toggleFavorite(state, cat, 'nope'), /unknown command/);
});

test('recordRecent dedupes, moves to front, caps at limit, no-op when already front', () => {
  const cat = catalog();
  let state = opened(cat, { recentLimit: 3 });
  state = recordRecent(state, cat, 'cut.split');
  state = recordRecent(state, cat, 'cut.delete');
  state = recordRecent(state, cat, 'clip.duplicate');
  assert.deepEqual(state.recent, ['clip.duplicate', 'cut.delete', 'cut.split']);
  assert.equal(recordRecent(state, cat, 'clip.duplicate'), state);
  state = recordRecent(state, cat, 'cut.split');
  assert.deepEqual(state.recent, ['cut.split', 'clip.duplicate', 'cut.delete']);
  state = recordRecent(state, cat, 'project.save');
  assert.deepEqual(state.recent, ['project.save', 'cut.split', 'clip.duplicate']);
  assert.throws(() => recordRecent(state, cat, 'nope'), /unknown command/);
});

test('favorites affect empty-query ordering', () => {
  const cat = catalog();
  let state = opened(cat);
  state = toggleFavorite(state, cat, 'project.save');
  assert.equal(state.selectedId, 'cut.split');
  const view = getPaletteView(state, cat);
  assert.equal(view.items[0].id, 'project.save');
  assert.equal(view.items[1].id, 'cut.split');
  assert.equal(view.selectedId, 'cut.split');
  const next = openPalette(cancelPalette(state), cat);
  assert.equal(next.selectedId, 'project.save');
});

test('buildExecutionPlan reports executable and missing conditions', () => {
  const cat = catalog();
  const cmd = cat.commands.find((c) => c.id === 'export.video');
  const ok = buildExecutionPlan(cmd, { hasProject: true, hasClip: true });
  assert.deepEqual(ok, {
    commandId: 'export.video',
    title: '영상 내보내기',
    risk: 'medium',
    executable: true,
    missing: [],
    reason: null,
    requiresConfirmation: false,
    nextStep: 'execute',
  });
  const missing = buildExecutionPlan(cmd, { hasProject: true, hasClip: false });
  assert.equal(missing.executable, false);
  assert.deepEqual(missing.missing, ['hasClip']);
  assert.equal(missing.reason, 'missing:hasClip');
  assert.equal(missing.nextStep, 'blocked');
  const none = buildExecutionPlan(cmd);
  assert.deepEqual(none.missing, ['hasProject', 'hasClip']);
  assert.equal(none.reason, 'missing:hasProject,hasClip');
});

test('buildExecutionPlan marks high-risk commands as requiring confirmation', () => {
  const cat = catalog();
  const cmd = cat.commands.find((c) => c.id === 'cut.delete');
  const plan = buildExecutionPlan(cmd, { hasClip: true });
  assert.equal(plan.executable, true);
  assert.equal(plan.requiresConfirmation, true);
  assert.equal(plan.nextStep, 'confirm');
  const blocked = buildExecutionPlan(cmd, {});
  assert.equal(blocked.executable, false);
  assert.equal(blocked.requiresConfirmation, true);
  assert.equal(blocked.nextStep, 'blocked');
});

test('buildExecutionPlan ignores extra flags and rejects non-boolean flags', () => {
  const cat = catalog();
  const cmd = cat.commands.find((c) => c.id === 'project.save');
  assert.equal(buildExecutionPlan(cmd, { extra: true }).executable, true);
  assert.throws(() => buildExecutionPlan(cmd, { hasClip: 'yes' }), /boolean/);
  assert.throws(() => buildExecutionPlan(cmd, []), /plain object/);
  assert.throws(() => buildExecutionPlan({ id: 'x', title: 'X' }), /requires/);
});

test('confirmSelection executes, closes palette, records recent, resets transient state', () => {
  const cat = catalog();
  let state = opened(cat);
  state = setQuery(state, cat, '클립');
  state = setHovered(state, cat, 'cut.split');
  const { state: next, plan } = confirmSelection(state, cat, { hasClip: true });
  assert.equal(plan.executable, true);
  assert.equal(next.open, false);
  assert.equal(next.query, '');
  assert.equal(next.category, null);
  assert.equal(next.page, 0);
  assert.equal(next.selectedId, null);
  assert.equal(next.previous, null);
  assert.deepEqual(next.recent, ['cut.split']);
  assert.throws(() => confirmSelection(next, cat, {}), /not open/);
});

test('confirmSelection blocked returns same state object with plan', () => {
  const cat = catalog();
  let state = opened(cat);
  state = setHovered(state, cat, 'cut.delete');
  const { state: next, plan } = confirmSelection(state, cat, {});
  assert.equal(next, state);
  assert.equal(plan.executable, false);
  assert.deepEqual(plan.missing, ['hasClip']);
  assert.equal(state.open, true);
});

test('confirmSelection on high-risk executable returns confirmation indicator and closes', () => {
  const cat = catalog();
  let state = opened(cat);
  state = setHovered(state, cat, 'cut.delete');
  const { state: next, plan } = confirmSelection(state, cat, { hasClip: true });
  assert.equal(plan.requiresConfirmation, true);
  assert.equal(plan.nextStep, 'confirm');
  assert.equal(next.open, false);
  assert.deepEqual(next.recent, ['cut.delete']);
});

test('interactive operations reject closed state and invalid state objects', () => {
  const cat = catalog();
  const closed = createPaletteState();
  assert.throws(() => setQuery(closed, cat, 'x'), /not open/);
  assert.throws(() => setCategory(closed, cat, null), /not open/);
  assert.throws(() => setPage(closed, cat, 0), /not open/);
  assert.throws(() => moveSelection(closed, cat, 1), /not open/);
  assert.throws(() => setHovered(closed, cat, 'cut.split'), /not open/);
  assert.throws(() => getPaletteView({}, cat), /invalid palette state/);
  assert.throws(() => openPalette({}, cat), /invalid palette state/);
});

test('catalog JSON roundtrip preserves catalog', () => {
  const cat = catalog();
  const json = catalogToJSON(cat);
  const restored = catalogFromJSON(json);
  assert.deepEqual(restored, cat);
  assert.deepEqual(restored.commands.map((c) => c.id), cat.commands.map((c) => c.id));
  assert.throws(() => catalogFromJSON('{bad'), /invalid catalog JSON/);
  assert.throws(() => catalogFromJSON('{}'), /array/);
  assert.throws(() => catalogFromJSON(123), /string/);
  assert.throws(() => catalogFromJSON('[{"id":"a","title":"A","category":"C"},{"id":"a","title":"B","category":"C"}]'), /duplicate/);
});

test('state JSON roundtrip preserves state exactly', () => {
  const cat = catalog();
  let state = opened(cat, { pageSize: 2, recentLimit: 3 });
  state = toggleFavorite(state, cat, 'project.save');
  state = setQuery(state, cat, '클립');
  state = moveSelection(state, cat, 1);
  const json = paletteStateToJSON(state);
  const restored = paletteStateFromJSON(json, cat);
  assert.deepEqual(restored, state);
  assert.deepEqual(paletteStateFromJSON(paletteStateToJSON(restored)), restored);
});

test('state JSON roundtrip after confirm and cancel', () => {
  const cat = catalog();
  let state = opened(cat);
  state = setQuery(state, cat, '내보내기');
  state = confirmSelection(state, cat, { hasProject: true, hasClip: true }).state;
  const restoredClosed = paletteStateFromJSON(paletteStateToJSON(state), cat);
  assert.deepEqual(restoredClosed, state);
  const reopened = openPalette(restoredClosed, cat);
  const restoredOpen = paletteStateFromJSON(paletteStateToJSON(reopened), cat);
  assert.deepEqual(restoredOpen, reopened);
  assert.equal(restoredOpen.previous.query, '');
});

test('paletteStateFromJSON rejects malformed or inconsistent data', () => {
  const cat = catalog();
  const base = JSON.parse(paletteStateToJSON(createPaletteState()));
  assert.throws(() => paletteStateFromJSON('{bad'), /invalid state JSON/);
  assert.throws(() => paletteStateFromJSON(123), /string/);
  assert.throws(() => paletteStateFromJSON('[]'), /plain object/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, version: 2 })), /version/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, open: 'yes' })), /open/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, query: 5 })), /query/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, category: '' })), /category/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, page: -1 })), /page/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, pageSize: 0 })), /pageSize/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, selectedId: 7 })), /selectedId/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, favorites: ['a', 'a'] })), /duplicates/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, recentLimit: 1, recent: ['a', 'b'] })), /exceeds/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, extra: 1 })), /unknown key/);
  assert.throws(() => paletteStateFromJSON(JSON.stringify({ ...base, previous: { query: 1, category: null, page: 0, selectedId: null } })), /previous.query/);
});

test('paletteStateFromJSON with catalog rejects unknown command references', () => {
  const cat = catalog();
  const base = JSON.parse(paletteStateToJSON(createPaletteState()));
  assert.throws(
    () => paletteStateFromJSON(JSON.stringify({ ...base, favorites: ['ghost'] }), cat),
    /unknown command in favorites/,
  );
  assert.throws(
    () => paletteStateFromJSON(JSON.stringify({ ...base, recent: ['ghost'] }), cat),
    /unknown command in recent/,
  );
  assert.throws(
    () => paletteStateFromJSON(JSON.stringify({ ...base, selectedId: 'ghost' }), cat),
    /unknown command in selectedId/,
  );
  assert.throws(
    () => paletteStateFromJSON(JSON.stringify({
      ...base,
      previous: { query: '', category: null, page: 0, selectedId: 'ghost' },
    }), cat),
    /unknown command in previous.selectedId/,
  );
  assert.throws(() => paletteStateFromJSON(paletteStateToJSON(createPaletteState()), {}), /invalid catalog/);
});

test('no-op transitions return the same object across operations', () => {
  const cat = catalog();
  const closed = createPaletteState();
  assert.equal(cancelPalette(closed), closed);
  const state = opened(cat);
  assert.equal(openPalette(state, cat), state);
  assert.equal(setQuery(state, cat, ''), state);
  assert.equal(setCategory(state, cat, null), state);
  assert.equal(setPage(state, cat, 0), state);
  assert.equal(moveSelection(state, cat, 0), state);
  assert.equal(setHovered(state, cat, state.selectedId), state);
  const recentOnce = recordRecent(state, cat, 'cut.split');
  assert.equal(recordRecent(recentOnce, cat, 'cut.split'), recentOnce);
});

test('state and catalog stay immutable after operations', () => {
  const cat = catalog();
  const state = opened(cat);
  const snapshot = paletteStateToJSON(state);
  const view = getPaletteView(state, cat);
  assert.ok(Object.isFrozen(view));
  assert.ok(Object.isFrozen(view.items));
  setQuery(state, cat, '내보내기');
  toggleFavorite(state, cat, 'cut.split');
  moveSelection(state, cat, 1);
  recordRecent(state, cat, 'cut.split');
  assert.equal(paletteStateToJSON(state), snapshot);
});
