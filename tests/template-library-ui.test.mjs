import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLibrary,
  updateQuery,
  resetQuery,
  queryCatalog,
  selectTemplate,
  previewTemplate,
  cancelPreview,
  toggleFavorite,
  markUsed,
  planApply,
  confirmApply,
  serializeLibrary,
  deserializeLibrary,
} from '../src/modules/template-library-ui.mjs';

const TEMPLATES = [
  { id: 'intro-bold', name: 'Bold Intro', category: 'intro', tags: ['intro', 'bold', 'short'], aspectRatios: ['16:9', '9:16'], requiredSlots: 1, version: '1.0.0' },
  { id: 'sub-clean', name: 'Clean Subtitle', category: 'subtitle', tags: ['subtitle', 'clean'], aspectRatios: ['16:9', '1:1'], requiredSlots: 0, version: '1.2.0' },
  { id: 'trans-whip', name: 'Whip Transition Pack', category: 'transition', tags: ['transition', 'fast'], aspectRatios: ['16:9'], requiredSlots: 2, version: '2.0.0' },
  { id: 'sub-neon', name: 'Neon Subtitle', category: 'subtitle', tags: ['subtitle', 'neon', 'bold'], aspectRatios: ['9:16', '1:1'], requiredSlots: 2, version: '1.1.0' },
];

function base(options) {
  return createLibrary(TEMPLATES, options);
}

function range(aspectRatio = '16:9', start = 0, end = 5) {
  return { start, end, aspectRatio };
}

test('createLibrary: normalizes catalog and starts in browse phase', () => {
  const state = createLibrary([TEMPLATES[0]], { pageSize: 5, recentLimit: 3 });
  assert.equal(state.phase, 'browse');
  assert.equal(state.query.pageSize, 5);
  assert.equal(state.recentLimit, 3);
  assert.deepEqual(state.catalog, [TEMPLATES[0]]);
  assert.deepEqual(state.favorites, []);
  assert.deepEqual(state.recent, []);
  assert.equal(state.selectedId, null);
  assert.equal(state.previewId, null);
  assert.equal(state.rollback, null);
  assert.equal(state.lastApplied, null);
});

test('createLibrary: empty catalog is valid', () => {
  const state = createLibrary([]);
  const page = queryCatalog(state);
  assert.deepEqual(page, { items: [], total: 0, page: 1, pageSize: 10, totalPages: 0 });
});

test('createLibrary: rejects duplicate ids', () => {
  assert.throws(() => createLibrary([TEMPLATES[0], { ...TEMPLATES[0], name: 'Other' }]), (err) => err.code === 'DUPLICATE_TEMPLATE_ID');
});

test('createLibrary: rejects invalid templates and options', () => {
  const bad = [
    { ...TEMPLATES[0], id: '' },
    { ...TEMPLATES[0], name: ' ' },
    { ...TEMPLATES[0], category: 1 },
    { ...TEMPLATES[0], tags: ['ok', ''] },
    { ...TEMPLATES[0], tags: 'bold' },
    { ...TEMPLATES[0], aspectRatios: [] },
    { ...TEMPLATES[0], aspectRatios: ['16:9', 9] },
    { ...TEMPLATES[0], requiredSlots: -1 },
    { ...TEMPLATES[0], requiredSlots: 1.5 },
    { ...TEMPLATES[0], version: '' },
  ];
  for (const template of bad) {
    assert.throws(() => createLibrary([template]), (err) => err.code === 'INVALID_TEMPLATE');
  }
  assert.throws(() => createLibrary(null), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => createLibrary([], { pageSize: 0 }), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => createLibrary([], { pageSize: 101 }), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => createLibrary([], { recentLimit: 0 }), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => createLibrary([], { recentLimit: 1.2 }), (err) => err.code === 'INVALID_INPUT');
});

test('queryCatalog: filters by category, search (name/tag), and aspect ratio', () => {
  let state = base();
  state = updateQuery(state, { category: 'subtitle' });
  assert.deepEqual(queryCatalog(state).items.map((t) => t.id), ['sub-clean', 'sub-neon']);

  state = base();
  state = updateQuery(state, { search: '  BOLD ' });
  assert.deepEqual(queryCatalog(state).items.map((t) => t.id), ['intro-bold', 'sub-neon']);

  state = base();
  state = updateQuery(state, { search: 'whip' });
  assert.deepEqual(queryCatalog(state).items.map((t) => t.id), ['trans-whip']);

  state = base();
  state = updateQuery(state, { aspectRatio: '9:16' });
  assert.deepEqual(queryCatalog(state).items.map((t) => t.id), ['intro-bold', 'sub-neon']);

  state = updateQuery(state, { category: 'subtitle', aspectRatio: '16:9' });
  assert.deepEqual(queryCatalog(state).items.map((t) => t.id), ['sub-clean']);
});

test('queryCatalog: sorts by name and by recently used', () => {
  let state = base();
  assert.deepEqual(queryCatalog(state).items.map((t) => t.id), ['intro-bold', 'sub-clean', 'sub-neon', 'trans-whip']);

  state = markUsed(state, 'sub-neon');
  state = markUsed(state, 'trans-whip');
  state = updateQuery(state, { sort: 'recent' });
  assert.deepEqual(queryCatalog(state).items.map((t) => t.id), ['trans-whip', 'sub-neon', 'intro-bold', 'sub-clean']);
});

test('queryCatalog: paginates and reports totals', () => {
  let state = base({ pageSize: 2 });
  let page = queryCatalog(state);
  assert.deepEqual(page.items.map((t) => t.id), ['intro-bold', 'sub-clean']);
  assert.equal(page.total, 4);
  assert.equal(page.totalPages, 2);

  state = updateQuery(state, { page: 2 });
  page = queryCatalog(state);
  assert.deepEqual(page.items.map((t) => t.id), ['sub-neon', 'trans-whip']);
  assert.equal(page.page, 2);

  state = updateQuery(state, { page: 9 });
  assert.deepEqual(queryCatalog(state).items, []);

  state = updateQuery(state, { search: 'nothing-matches' });
  assert.equal(state.query.page, 1);
  assert.equal(queryCatalog(state).totalPages, 0);
});

test('updateQuery: validation, page reset, and same-object on no change', () => {
  let state = base({ pageSize: 2 });
  state = updateQuery(state, { page: 2 });
  const next = updateQuery(state, { search: 'sub' });
  assert.equal(next.query.page, 1);
  assert.equal(next.query.search, 'sub');

  const same = updateQuery(next, { search: 'sub' });
  assert.equal(same, next);
  const emptyPatch = updateQuery(next, {});
  assert.equal(emptyPatch, next);

  for (const patch of [
    null,
    { category: '' },
    { aspectRatio: 16 },
    { search: 3 },
    { sort: 'popular' },
    { page: 0 },
    { pageSize: 101 },
    { unknown: true },
  ]) {
    assert.throws(() => updateQuery(next, patch), (err) => err.code === 'INVALID_INPUT');
  }
});

test('resetQuery: restores defaults but keeps pageSize', () => {
  let state = base({ pageSize: 3 });
  assert.equal(resetQuery(state), state);
  state = updateQuery(state, { category: 'subtitle', search: 'neon', aspectRatio: '1:1', sort: 'recent', page: 2 });
  const reset = resetQuery(state);
  assert.deepEqual(reset.query, { category: null, search: '', aspectRatio: null, sort: 'name', page: 1, pageSize: 3 });
  assert.equal(resetQuery(reset), reset);
});

test('selectTemplate: single selection, no-op same id, rejects unknown id', () => {
  let state = base();
  state = selectTemplate(state, 'sub-clean');
  assert.equal(state.selectedId, 'sub-clean');
  assert.equal(selectTemplate(state, 'sub-clean'), state);

  state = selectTemplate(state, 'intro-bold');
  assert.equal(state.selectedId, 'intro-bold');
  assert.throws(() => selectTemplate(state, 'missing'), (err) => err.code === 'TEMPLATE_NOT_FOUND');
  assert.throws(() => selectTemplate(state, ''), (err) => err.code === 'INVALID_INPUT');
});

test('previewTemplate/cancelPreview: transitions and restore previous state', () => {
  let state = selectTemplate(base(), 'sub-clean');
  state = previewTemplate(state, 'intro-bold');
  assert.equal(state.phase, 'preview');
  assert.equal(state.previewId, 'intro-bold');
  assert.equal(state.selectedId, 'intro-bold');
  assert.deepEqual(state.rollback, { phase: 'browse', selectedId: 'sub-clean', previewId: null });
  assert.equal(previewTemplate(state, 'intro-bold'), state);

  const switched = previewTemplate(state, 'sub-neon');
  assert.equal(switched.previewId, 'sub-neon');
  assert.deepEqual(switched.rollback, { phase: 'browse', selectedId: 'sub-clean', previewId: null });

  const cancelled = cancelPreview(switched);
  assert.equal(cancelled.phase, 'browse');
  assert.equal(cancelled.selectedId, 'sub-clean');
  assert.equal(cancelled.previewId, null);
  assert.equal(cancelled.rollback, null);
  assert.equal(cancelPreview(cancelled), cancelled);
  assert.throws(() => previewTemplate(state, 'missing'), (err) => err.code === 'TEMPLATE_NOT_FOUND');
});

test('cancelPreview: restores applied phase when preview started from applied', () => {
  let state = previewTemplate(base(), 'sub-clean');
  state = confirmApply(state, { targetRange: range('16:9') });
  assert.equal(state.phase, 'applied');
  state = previewTemplate(state, 'sub-neon');
  const cancelled = cancelPreview(state);
  assert.equal(cancelled.phase, 'applied');
  assert.equal(cancelled.selectedId, 'sub-clean');
  assert.equal(cancelled.previewId, null);
  assert.equal(cancelled.lastApplied.templateId, 'sub-clean');
});

test('toggleFavorite: toggles membership and rejects unknown ids', () => {
  let state = base();
  state = toggleFavorite(state, 'sub-clean');
  assert.deepEqual(state.favorites, ['sub-clean']);
  state = toggleFavorite(state, 'intro-bold');
  assert.deepEqual(state.favorites, ['sub-clean', 'intro-bold']);
  state = toggleFavorite(state, 'sub-clean');
  assert.deepEqual(state.favorites, ['intro-bold']);
  assert.throws(() => toggleFavorite(state, 'missing'), (err) => err.code === 'TEMPLATE_NOT_FOUND');
});

test('markUsed: dedupes, moves to front, caps length, no-op at head', () => {
  let state = base({ recentLimit: 2 });
  state = markUsed(state, 'sub-clean');
  state = markUsed(state, 'intro-bold');
  assert.deepEqual(state.recent, ['intro-bold', 'sub-clean']);
  assert.equal(markUsed(state, 'intro-bold'), state);

  state = markUsed(state, 'sub-clean');
  assert.deepEqual(state.recent, ['sub-clean', 'intro-bold']);
  state = markUsed(state, 'trans-whip');
  assert.deepEqual(state.recent, ['trans-whip', 'sub-clean']);
  assert.throws(() => markUsed(state, 'missing'), (err) => err.code === 'TEMPLATE_NOT_FOUND');
});

test('planApply: builds commands from previewed/selected template and slots', () => {
  let state = previewTemplate(base(), 'trans-whip');
  const plan = planApply(state, { targetRange: range('16:9', 1, 9), slots: ['fade', { color: '#fff' }] });
  assert.equal(plan.ok, true);
  assert.equal(plan.templateId, 'trans-whip');
  assert.deepEqual(plan.commands, [
    { type: 'apply-template', templateId: 'trans-whip', version: '2.0.0', range: { start: 1, end: 9, aspectRatio: '16:9' } },
    { type: 'fill-slot', templateId: 'trans-whip', slot: 0, value: 'fade' },
    { type: 'fill-slot', templateId: 'trans-whip', slot: 1, value: { color: '#fff' } },
  ]);

  state = selectTemplate(base(), 'intro-bold');
  const fromSelection = planApply(state, { templateId: 'intro-bold', targetRange: range('9:16'), slots: ['Title'] });
  assert.equal(fromSelection.ok, true);
  assert.equal(fromSelection.commands.length, 2);
});

test('planApply: zero required slots works without slots', () => {
  const state = base();
  const plan = planApply(state, { templateId: 'sub-clean', targetRange: range('1:1') });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.commands, [
    { type: 'apply-template', templateId: 'sub-clean', version: '1.2.0', range: { start: 0, end: 5, aspectRatio: '1:1' } },
  ]);
});

test('planApply: returns rejection reasons for insufficient slots, aspect mismatch, missing template', () => {
  let state = base();
  const slots = planApply(state, { templateId: 'trans-whip', targetRange: range('16:9'), slots: ['only-one'] });
  assert.equal(slots.ok, false);
  assert.equal(slots.reason, 'SLOT_INSUFFICIENT');
  assert.equal(slots.required, 2);
  assert.equal(slots.provided, 1);

  const aspect = planApply(state, { templateId: 'trans-whip', targetRange: range('9:16'), slots: ['a', 'b'] });
  assert.equal(aspect.ok, false);
  assert.equal(aspect.reason, 'ASPECT_MISMATCH');
  assert.deepEqual(aspect.supported, ['16:9']);

  const missing = planApply(state, { templateId: 'nope', targetRange: range('16:9') });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'TEMPLATE_NOT_FOUND');
});

test('planApply: rejects malformed input', () => {
  const state = base();
  const cases = [
    null,
    { targetRange: range('16:9') },
    { templateId: 'sub-clean' },
    { templateId: 'sub-clean', targetRange: { start: -1, end: 2, aspectRatio: '16:9' } },
    { templateId: 'sub-clean', targetRange: { start: 3, end: 3, aspectRatio: '16:9' } },
    { templateId: 'sub-clean', targetRange: { start: 0, end: 2, aspectRatio: '' } },
    { templateId: 'sub-clean', targetRange: range('16:9'), slots: 'bad' },
    { templateId: 'sub-clean', targetRange: range('16:9'), slots: [undefined] },
  ];
  for (const input of cases) {
    assert.throws(() => planApply(state, input), (err) => err.code === 'INVALID_INPUT');
  }
});

test('confirmApply: transitions preview -> applied and records recent/lastApplied', () => {
  let state = previewTemplate(base({ recentLimit: 2 }), 'trans-whip');
  state = confirmApply(state, { targetRange: range('16:9'), slots: ['in', 'out'] });
  assert.equal(state.phase, 'applied');
  assert.equal(state.previewId, null);
  assert.equal(state.rollback, null);
  assert.equal(state.selectedId, 'trans-whip');
  assert.deepEqual(state.recent, ['trans-whip']);
  assert.equal(state.lastApplied.templateId, 'trans-whip');
  assert.equal(state.lastApplied.commands.length, 3);
});

test('confirmApply: failure or wrong phase returns the same state object', () => {
  const browse = base();
  assert.equal(confirmApply(browse, { targetRange: range('16:9') }), browse);

  const preview = previewTemplate(base(), 'trans-whip');
  assert.equal(confirmApply(preview, { targetRange: range('16:9'), slots: ['one'] }), preview);
  assert.equal(confirmApply(preview, { targetRange: range('9:16'), slots: ['a', 'b'] }), preview);
  assert.throws(() => confirmApply(preview, null), (err) => err.code === 'INVALID_INPUT');
});

test('serializeLibrary/deserializeLibrary: round-trips complete state', () => {
  let state = base({ pageSize: 2, recentLimit: 3 });
  state = updateQuery(state, { category: 'subtitle', search: 'sub', sort: 'recent' });
  state = toggleFavorite(state, 'sub-clean');
  state = markUsed(state, 'sub-neon');
  state = previewTemplate(state, 'sub-clean');

  const restored = deserializeLibrary(serializeLibrary(state));
  assert.deepEqual(restored, state);
  assert.deepEqual(queryCatalog(restored), queryCatalog(state));
  assert.equal(previewTemplate(restored, 'sub-clean'), restored);
  const applied = confirmApply(restored, { targetRange: range('16:9') });
  assert.equal(applied.phase, 'applied');

  const emptyRestored = deserializeLibrary(serializeLibrary(createLibrary([])));
  assert.deepEqual(emptyRestored, createLibrary([]));
});

test('deserializeLibrary: rejects malformed JSON, bad versions, unknown ids and duplicates', () => {
  assert.throws(() => deserializeLibrary(123), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => deserializeLibrary('{'), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => deserializeLibrary('[]'), (err) => err.code === 'INVALID_STATE');

  const raw = JSON.parse(serializeLibrary(base({ recentLimit: 2 })));
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, stateVersion: 99 })), (err) => err.code === 'INVALID_STATE');
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, favorites: ['ghost'] })), (err) => err.code === 'TEMPLATE_NOT_FOUND');
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, recent: ['sub-clean', 'sub-clean'] })), (err) => err.code === 'INVALID_STATE');
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, recent: ['sub-clean', 'intro-bold', 'sub-neon'] })), (err) => err.code === 'INVALID_STATE');
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, phase: 'preview', previewId: 'sub-clean', rollback: null })), (err) => err.code === 'INVALID_STATE');
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, selectedId: 'ghost' })), (err) => err.code === 'TEMPLATE_NOT_FOUND');
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, query: { ...raw.query, sort: 'popular' } })), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => deserializeLibrary(JSON.stringify({ ...raw, catalog: [{ ...TEMPLATES[0] }, { ...TEMPLATES[0] }] })), (err) => err.code === 'DUPLICATE_TEMPLATE_ID');
});

test('end-to-end: browse -> preview -> cancel -> preview -> confirm', () => {
  let state = createLibrary(TEMPLATES, { pageSize: 2, recentLimit: 2 });
  state = updateQuery(state, { category: 'subtitle' });
  assert.equal(queryCatalog(state).total, 2);
  state = selectTemplate(state, 'sub-clean');
  state = previewTemplate(state, 'sub-neon');
  assert.equal(state.phase, 'preview');
  state = cancelPreview(state);
  assert.equal(state.phase, 'browse');
  assert.equal(state.selectedId, 'sub-clean');

  state = previewTemplate(state, 'sub-clean');
  const bad = confirmApply(state, { targetRange: range('9:16') });
  assert.equal(bad, state);
  state = confirmApply(state, { targetRange: range('16:9') });
  assert.equal(state.phase, 'applied');
  assert.deepEqual(state.recent, ['sub-clean']);
  state = updateQuery(state, { sort: 'recent', category: null });
  assert.equal(queryCatalog(state).items[0].id, 'sub-clean');
});
