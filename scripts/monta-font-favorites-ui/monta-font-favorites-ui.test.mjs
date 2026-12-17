import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RECENT_DEFAULT,
  STATE_VERSION,
  normalizeFontName,
  createState,
  isFavorite,
  toggleFavorite,
  touchRecent,
  searchFonts,
  sortFonts,
  visibleFonts,
  serializeState,
  deserializeState,
  applyRecipe,
  runRecipe,
} from './monta-font-favorites-ui.mjs';

const FONTS = [
  { id: 'a', name: 'Noto Sans KR' },
  { id: 'b', name: 'Pretendard' },
  { id: 'c', name: 'Noto Serif KR' },
  { id: 'd', name: 'Nanum Gothic' },
];

test('normalizeFontName trims and rejects empty or non-string names', () => {
  assert.equal(normalizeFontName('  Noto Sans  '), 'Noto Sans');
  assert.throws(() => normalizeFontName(''), /empty/);
  assert.throws(() => normalizeFontName('   '), /empty/);
  assert.throws(() => normalizeFontName(null), TypeError);
  assert.throws(() => normalizeFontName(42), TypeError);
});

test('createState normalizes, dedupes, and caps recent', () => {
  const state = createState({
    favorites: [' A ', 'A', 'B'],
    recent: ['r1', 'r2', 'r3'],
    maxRecent: 2,
  });
  assert.deepEqual(state.favorites, ['A', 'B']);
  assert.deepEqual(state.recent, ['r1', 'r2']);
  assert.equal(state.maxRecent, 2);
  assert.equal(createState().maxRecent, MAX_RECENT_DEFAULT);
  assert.throws(() => createState({ maxRecent: -1 }), RangeError);
  assert.throws(() => createState({ maxRecent: 1.5 }), RangeError);
});

test('toggleFavorite adds then removes without mutating input', () => {
  const s0 = createState();
  const s1 = toggleFavorite(s0, 'Pretendard');
  assert.deepEqual(s0.favorites, []);
  assert.deepEqual(s1.favorites, ['Pretendard']);
  assert.equal(isFavorite(s1, ' Pretendard '), true);
  const s2 = toggleFavorite(s1, 'Pretendard');
  assert.deepEqual(s2.favorites, []);
  assert.equal(isFavorite(s2, 'Pretendard'), false);
  assert.throws(() => toggleFavorite(s0, '  '), /empty/);
});

test('touchRecent moves to front, dedupes, and enforces the cap', () => {
  let state = createState({ maxRecent: 3 });
  for (const name of ['A', 'B', 'C']) state = touchRecent(state, name);
  assert.deepEqual(state.recent, ['C', 'B', 'A']);
  state = touchRecent(state, 'A');
  assert.deepEqual(state.recent, ['A', 'C', 'B']);
  state = touchRecent(state, 'D');
  assert.deepEqual(state.recent, ['D', 'A', 'C']);
  const zero = touchRecent(createState({ maxRecent: 0 }), 'A');
  assert.deepEqual(zero.recent, []);
  assert.throws(() => touchRecent(state, ''), /empty/);
});

test('searchFonts matches partial names case-insensitively', () => {
  assert.deepEqual(searchFonts(FONTS, 'noto').map((f) => f.id), ['a', 'c']);
  assert.deepEqual(searchFonts(FONTS, '  PRETEND  ').map((f) => f.id), ['b']);
  assert.deepEqual(searchFonts(FONTS, '').map((f) => f.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(searchFonts(FONTS, 'zzz'), []);
  assert.deepEqual(searchFonts(FONTS, null), FONTS);
});

test('sortFonts puts favorites first and is otherwise stable', () => {
  const state = createState({ favorites: ['Nanum Gothic', 'Noto Serif KR'] });
  assert.deepEqual(sortFonts(FONTS, state).map((f) => f.id), ['c', 'd', 'a', 'b']);
  assert.deepEqual(sortFonts(FONTS, createState()).map((f) => f.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(sortFonts(FONTS, createState({ favorites: ['Unknown'] })).map((f) => f.id), [
    'a', 'b', 'c', 'd',
  ]);
});

test('visibleFonts combines search and favorite-first sorting', () => {
  const state = createState({ favorites: ['Noto Serif KR'] });
  assert.deepEqual(visibleFonts(FONTS, state, 'noto').map((f) => f.id), ['c', 'a']);
  assert.deepEqual(visibleFonts(FONTS, state, 'gothic').map((f) => f.id), ['d']);
});

test('serializeState and deserializeState round-trip with validation', () => {
  let state = createState({ favorites: ['Pretendard'], maxRecent: 2 });
  state = touchRecent(state, 'A');
  state = touchRecent(state, 'B');
  const json = serializeState(state);
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, STATE_VERSION);
  assert.deepEqual(deserializeState(json), state);

  const capped = JSON.parse(json);
  capped.recent = ['A', 'B', 'C'];
  assert.deepEqual(deserializeState(JSON.stringify(capped)).recent, ['A', 'B']);

  assert.throws(() => deserializeState('{bad'), /malformed JSON/);
  assert.throws(() => deserializeState('[]'), /expected object/);
  assert.throws(
    () => deserializeState(JSON.stringify({ ...parsed, version: 99 })),
    /unsupported version/,
  );
  assert.throws(
    () => deserializeState(JSON.stringify({ ...parsed, favorites: 'x' })),
    /must be arrays/,
  );
  assert.throws(
    () => deserializeState(JSON.stringify({ ...parsed, favorites: [' '] })),
    /empty/,
  );
});

test('applyRecipe and runRecipe drive state via declarative recipes', () => {
  const steps = [
    { action: 'toggleFavorite', name: 'Pretendard' },
    { action: 'recordUse', name: 'Noto Sans KR' },
    { action: 'recordUse', name: 'Pretendard' },
  ];
  const state = runRecipe(createState(), steps);
  assert.deepEqual(state.favorites, ['Pretendard']);
  assert.deepEqual(state.recent, ['Pretendard', 'Noto Sans KR']);

  const listed = applyRecipe(state, { action: 'listFonts', fonts: FONTS, query: 'noto' });
  assert.deepEqual(listed.map((f) => f.id), ['a', 'c']);

  const reset = applyRecipe(state, { action: 'reset' });
  assert.deepEqual(reset.favorites, []);
  assert.deepEqual(reset.recent, []);

  assert.throws(() => applyRecipe(state, { action: 'nope' }), /unknown recipe/);
  assert.throws(() => applyRecipe(state, null), /action string/);
  assert.throws(
    () => runRecipe(state, [{ action: 'listFonts', fonts: FONTS }]),
    /not a state recipe/,
  );
});
