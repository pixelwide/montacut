import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  MAX_NOTE_LENGTH,
  createBookmarkState,
  addBookmark,
  removeBookmark,
  toggleBookmark,
  updateBookmark,
  renameBookmark,
  setBookmarkColor,
  setBookmarkNote,
  clearBookmarks,
  isBookmarked,
  getBookmark,
  listBookmarks,
  findNextBookmark,
  findPreviousBookmark,
  serializeBookmarks,
  deserializeBookmarks,
  executeBookmarkCommand,
  runBookmarkRecipe,
  getBookmarkUiModel,
} from '../src/modules/clip-bookmark.mjs';

test('creates an empty versioned bookmark state', () => {
  const state = createBookmarkState();
  assert.equal(state.version, SCHEMA_VERSION);
  assert.deepEqual(state.bookmarks, []);
});

test('adds a clip bookmark with defaults and keeps input immutable', () => {
  const clip = { id: 'c1', name: '인트로', startMs: 1000 };
  const state = addBookmark(createBookmarkState(), clip);
  assert.equal(clip.bookmark, undefined);
  assert.equal(state.bookmarks.length, 1);
  assert.deepEqual(state.bookmarks[0], {
    clipId: 'c1',
    label: '인트로',
    color: 'yellow',
    note: '',
    startMs: 1000,
  });
});

test('adds bookmark from plain id and applies options', () => {
  const state = addBookmark(createBookmarkState(), 'clip-9', {
    label: '훅 구간',
    color: 'blue',
    note: '  나중에 확인  ',
  });
  assert.equal(isBookmarked(state, 'clip-9'), true);
  assert.equal(getBookmark(state, 'clip-9').color, 'blue');
  assert.equal(getBookmark(state, 'clip-9').note, '나중에 확인');
});

test('rejects invalid clip ids and colors fall back to default', () => {
  assert.throws(() => addBookmark(createBookmarkState(), { id: '' }), TypeError);
  const state = addBookmark(createBookmarkState(), { id: 'c1' }, { color: 'neon' });
  assert.equal(state.bookmarks[0].color, 'yellow');
});

test('adding the same clip updates instead of duplicating', () => {
  let state = addBookmark(createBookmarkState(), { id: 'c1', name: 'A' }, { color: 'green' });
  state = addBookmark(state, { id: 'c1', name: 'B', startMs: 500 }, { note: '메모' });
  assert.equal(state.bookmarks.length, 1);
  assert.equal(state.bookmarks[0].label, 'B');
  assert.equal(state.bookmarks[0].color, 'green');
  assert.equal(state.bookmarks[0].note, '메모');
});

test('toggle adds then removes a bookmark', () => {
  const clip = { id: 'c2', name: 'B-roll', startMs: 200 };
  let state = toggleBookmark(createBookmarkState(), clip);
  assert.equal(isBookmarked(state, 'c2'), true);
  state = toggleBookmark(state, clip);
  assert.equal(isBookmarked(state, 'c2'), false);
  assert.equal(state.bookmarks.length, 0);
});

test('remove and clear return new states without mutating input', () => {
  const base = addBookmark(createBookmarkState(), { id: 'a' });
  const removed = removeBookmark(base, 'a');
  assert.equal(base.bookmarks.length, 1);
  assert.equal(removed.bookmarks.length, 0);
  const filled = addBookmark(addBookmark(createBookmarkState(), { id: 'x' }), { id: 'y' });
  assert.equal(clearBookmarks(filled).bookmarks.length, 0);
});

test('updates label, color, note and truncates long note', () => {
  let state = addBookmark(createBookmarkState(), { id: 'c1', name: 'Old' });
  state = renameBookmark(state, 'c1', 'New');
  state = setBookmarkColor(state, 'c1', 'pink');
  state = setBookmarkNote(state, 'c1', 'x'.repeat(MAX_NOTE_LENGTH + 50));
  assert.equal(getBookmark(state, 'c1').label, 'New');
  assert.equal(getBookmark(state, 'c1').color, 'pink');
  assert.equal(getBookmark(state, 'c1').note.length, MAX_NOTE_LENGTH);
});

test('unknown bookmark update throws RangeError', () => {
  assert.throws(() => updateBookmark(createBookmarkState(), 'missing', { color: 'red' }), RangeError);
});

test('sorts bookmarks by startMs and navigates next/previous', () => {
  let state = createBookmarkState();
  state = addBookmark(state, { id: 'late', startMs: 3000 });
  state = addBookmark(state, { id: 'early', startMs: 1000 });
  state = addBookmark(state, { id: 'mid', startMs: 2000 });
  assert.deepEqual(listBookmarks(state).map((b) => b.clipId), ['early', 'mid', 'late']);
  assert.equal(findNextBookmark(state, 1500).clipId, 'mid');
  assert.equal(findNextBookmark(state, 3000), null);
  assert.equal(findPreviousBookmark(state, 2500).clipId, 'mid');
  assert.equal(findPreviousBookmark(state, 500), null);
});

test('serializes and deserializes bookmarks round-trip', () => {
  let state = addBookmark(createBookmarkState(), { id: 'c1', name: 'A', startMs: 10 }, { color: 'red' });
  state = addBookmark(state, { id: 'c2', name: 'B', startMs: 20 }, { note: 'n' });
  const json = serializeBookmarks(state);
  const restored = deserializeBookmarks(json);
  assert.deepEqual(restored, state);
});

test('deserialize tolerates corrupt input and skips duplicates', () => {
  assert.deepEqual(deserializeBookmarks('{broken').bookmarks, []);
  const restored = deserializeBookmarks({
    version: 1,
    bookmarks: [
      { clipId: 'c1', color: 'bad', note: 'ok' },
      { clipId: 'c1', color: 'blue' },
      { id: '' },
      null,
    ],
  });
  assert.equal(restored.bookmarks.length, 1);
  assert.equal(restored.bookmarks[0].color, 'yellow');
});

test('executes bookmark commands and recipes', () => {
  const state = createBookmarkState();
  const next = executeBookmarkCommand(state, {
    type: 'add',
    clip: { id: 'c1', name: 'A', startMs: 100 },
    color: 'green',
  });
  assert.equal(isBookmarked(next, 'c1'), true);
  const recipe = runBookmarkRecipe(next, {
    version: 1,
    steps: [
      { type: 'setNote', clipId: 'c1', note: '확인' },
      { type: 'toggle', clip: { id: 'c2', startMs: 200 } },
    ],
  });
  assert.equal(getBookmark(recipe, 'c1').note, '확인');
  assert.equal(isBookmarked(recipe, 'c2'), true);
  assert.throws(() => executeBookmarkCommand(recipe, { type: 'nope' }), RangeError);
});

test('builds icon-centric UI model', () => {
  const state = addBookmark(createBookmarkState(), { id: 'c1', name: 'Hook' }, { color: 'purple' });
  const view = getBookmarkUiModel(state);
  assert.equal(view.count, 1);
  assert.deepEqual(view.bookmarkedIds, ['c1']);
  assert.equal(view.bookmarks[0].icon, 'bookmark.fill');
  assert.match(view.bookmarks[0].ariaLabel, /Hook/);
});
