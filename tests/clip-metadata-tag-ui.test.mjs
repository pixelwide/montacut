import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS, normalizeTitle, normalizeTag, normalizeTags, normalizeMemo,
  normalizeRating, normalizeFavorite, normalizeClip, normalizeClips,
  applyBulkEdit, applyInverse, getTagUsage, suggestTags,
  serializeClips, deserializeClips,
} from '../src/modules/clip-metadata-tag-ui.mjs';

const baseClips = () => [
  {
    id: 'a', title: '  Beach   day ', tags: ['Travel', '#SUN', 'sun', '  '],
    memo: '  note  ', rating: 2, favorite: false,
  },
  { id: 'b', title: 'Sunset', tags: ['travel', 'sunset'], rating: 5, favorite: true },
  { id: 'c', title: 'Clip C', tags: ['food'] },
];

test('normalization trims, dedupes, lowercases and fills defaults', () => {
  assert.equal(normalizeTitle('  a   b '), 'a b');
  assert.equal(normalizeTag(' #Tag  Name '), 'tag name');
  assert.deepEqual(normalizeTags(['A', 'a', '', ' B ']), ['a', 'b']);
  assert.equal(normalizeMemo(' hi\nthere '), 'hi\nthere');
  assert.equal(normalizeRating(0), 0);
  assert.equal(normalizeRating(5), 5);
  assert.equal(normalizeFavorite(true), true);
  assert.deepEqual(normalizeClip({ id: ' x ' }), {
    id: 'x', title: '', tags: [], memo: '', rating: 0, favorite: false,
  });
  const a = normalizeClip(baseClips()[0]);
  assert.equal(a.title, 'Beach day');
  assert.deepEqual(a.tags, ['travel', 'sun']);
  assert.equal(a.memo, 'note');
  assert.equal(normalizeTitle('x'.repeat(LIMITS.title)).length, LIMITS.title);
  assert.equal(normalizeTag('x'.repeat(LIMITS.tag)).length, LIMITS.tag);
  assert.equal(normalizeMemo('x'.repeat(LIMITS.memo)).length, LIMITS.memo);
});

test('normalization rejects wrong types, NaN, invalid ratings and over-limit input', () => {
  assert.throws(() => normalizeTitle(5), TypeError);
  assert.throws(() => normalizeTag(3), TypeError);
  assert.throws(() => normalizeTags('x'), TypeError);
  assert.throws(() => normalizeMemo(null), TypeError);
  assert.throws(() => normalizeRating(NaN), TypeError);
  assert.throws(() => normalizeRating('3'), TypeError);
  assert.throws(() => normalizeRating(6), RangeError);
  assert.throws(() => normalizeRating(1.5), RangeError);
  assert.throws(() => normalizeFavorite(1), TypeError);
  assert.throws(() => normalizeTitle('x'.repeat(LIMITS.title + 1)), RangeError);
  assert.throws(() => normalizeTag('x'.repeat(LIMITS.tag + 1)), RangeError);
  assert.throws(() => normalizeMemo('x'.repeat(LIMITS.memo + 1)), RangeError);
  const tooMany = Array.from({ length: LIMITS.tags + 1 }, (_, i) => `t${i}`);
  assert.throws(() => normalizeTags(tooMany), RangeError);
  assert.throws(() => normalizeClip({}), TypeError);
  assert.throws(() => normalizeClip({ id: '   ' }), TypeError);
  assert.throws(() => normalizeClips([{ id: 'a' }, { id: 'a' }]), RangeError);
  assert.throws(() => normalizeClips('nope'), TypeError);
});

test('bulk tag add/remove/replace with diff and inverse undo', () => {
  const original = baseClips();
  const added = applyBulkEdit(original, ['a', 'a', 'missing'], {
    type: 'addTags', tags: ['NEW', 'travel', ' '],
  });
  assert.deepEqual(added.missing, ['missing']);
  assert.deepEqual(added.clips[0].tags, ['travel', 'sun', 'new']);
  assert.deepEqual(added.clips[1].tags, ['travel', 'sunset']);
  assert.equal(added.diff.length, 1);
  assert.equal(added.diff[0].clipId, 'a');
  assert.deepEqual(added.diff[0].changedFields, ['tags']);
  assert.deepEqual(added.diff[0].before.tags, ['travel', 'sun']);
  assert.deepEqual(added.diff[0].after.tags, ['travel', 'sun', 'new']);
  const undone = applyInverse(added.clips, added.inverse);
  assert.deepEqual(undone.clips, normalizeClips(original));
  assert.deepEqual(undone.missing, []);
  const removed = applyBulkEdit(original, ['a'], { type: 'removeTags', tags: ['SUN', 'travel'] });
  assert.deepEqual(removed.clips[0].tags, []);
  const replaced = applyBulkEdit(original, ['b'], { type: 'replaceTags', tags: ['X', 'x', 'Y'] });
  assert.deepEqual(replaced.clips[1].tags, ['x', 'y']);
  assert.equal(replaced.clips[0].tags.length, 2);
});

test('bulk rating, favorite and title affixes compute accurate diffs', () => {
  const original = baseClips();
  const rated = applyBulkEdit(original, ['a', 'b'], { type: 'setRating', rating: 4 });
  assert.deepEqual(rated.clips.map((c) => c.rating), [4, 4, 0]);
  assert.deepEqual(rated.diff.map((d) => d.clipId), ['a', 'b']);
  assert.deepEqual(rated.diff[0].changedFields, ['rating']);
  const fav = applyBulkEdit(original, ['a', 'b'], { type: 'setFavorite', favorite: true });
  assert.deepEqual(fav.clips.map((c) => c.favorite), [true, true, false]);
  assert.deepEqual(fav.diff.map((d) => d.clipId), ['a']);
  const affixed = applyBulkEdit(original, ['a', 'c'], {
    type: 'titleAffix', prefix: '[T] ', suffix: ' !',
  });
  assert.equal(affixed.clips[0].title, '[T] Beach day !');
  assert.equal(affixed.clips[2].title, '[T] Clip C !');
  assert.equal(affixed.clips[1].title, 'Sunset');
  assert.deepEqual(affixed.diff.map((d) => d.changedFields), [['title'], ['title']]);
  const noop = applyBulkEdit(original, ['a'], { type: 'setRating', rating: 2 });
  assert.deepEqual(noop.diff, []);
  assert.deepEqual(noop.inverse, { type: 'restore', entries: [] });
});

test('edge cases: empty selection, missing ids, limits, invalid ops', () => {
  const original = baseClips();
  const empty = applyBulkEdit(original, [], { type: 'setRating', rating: 3 });
  assert.deepEqual(empty.diff, []);
  assert.deepEqual(empty.missing, []);
  assert.deepEqual(empty.clips, normalizeClips(original));
  assert.deepEqual(applyInverse(empty.clips, empty.inverse).clips, normalizeClips(original));
  const missingUndo = applyInverse(empty.clips, {
    type: 'restore', entries: [{ clipId: 'gone', metadata: { title: 'x' } }],
  });
  assert.deepEqual(missingUndo.missing, ['gone']);
  const full = { id: 'f', tags: Array.from({ length: LIMITS.tags }, (_, i) => `t${i}`) };
  assert.throws(
    () => applyBulkEdit([full], ['f'], { type: 'addTags', tags: ['extra'] }), RangeError,
  );
  assert.throws(
    () => applyBulkEdit(original, ['a'], { type: 'titleAffix', prefix: 'x'.repeat(119) }),
    RangeError,
  );
  assert.throws(() => applyBulkEdit(original, ['a'], { type: 'nope' }), TypeError);
  assert.throws(
    () => applyBulkEdit(original, ['a'], { type: 'setRating', rating: NaN }), TypeError,
  );
  assert.throws(
    () => applyBulkEdit(original, 'a', { type: 'setRating', rating: 1 }), TypeError,
  );
  assert.throws(
    () => applyBulkEdit(original, [''], { type: 'setRating', rating: 1 }), TypeError,
  );
  assert.throws(() => applyBulkEdit('x', [], { type: 'setRating', rating: 1 }), TypeError);
  assert.throws(() => applyInverse(original, { type: 'bad' }), TypeError);
  assert.throws(
    () => applyInverse(original, { type: 'restore', entries: [{ clipId: 'a' }] }), TypeError,
  );
});

test('tag usage counts and autocomplete prioritize prefix matches', () => {
  const clips = [
    { id: '1', tags: ['sun', 'sunset', 'beach'] },
    { id: '2', tags: ['sun', 'sunny', 'beach'] },
    { id: '3', tags: ['sun', 'sand'] },
  ];
  assert.deepEqual(getTagUsage(clips), [
    { tag: 'sun', count: 3 }, { tag: 'beach', count: 2 }, { tag: 'sand', count: 1 },
    { tag: 'sunny', count: 1 }, { tag: 'sunset', count: 1 },
  ]);
  assert.deepEqual(suggestTags(clips, 'su'), ['sun', 'sunny', 'sunset']);
  assert.deepEqual(suggestTags(clips, ' #SUN '), ['sun', 'sunny', 'sunset']);
  assert.deepEqual(suggestTags(clips, 'ea'), ['beach']);
  assert.deepEqual(suggestTags(clips, 's', { limit: 2 }), ['sun', 'sand']);
  assert.deepEqual(suggestTags(clips, 'su', { limit: 0 }), []);
  assert.deepEqual(suggestTags(clips), ['sun', 'beach', 'sand', 'sunny', 'sunset']);
  const mixed = [{ id: '1', tags: ['stage', 'tag'] }, { id: '2', tags: ['stage'] }];
  assert.deepEqual(suggestTags(mixed, 'ta'), ['tag', 'stage']);
  assert.throws(() => suggestTags(clips, 5), TypeError);
  assert.throws(() => suggestTags(clips, 's', { limit: -1 }), RangeError);
});

test('serialization roundtrip and validation', () => {
  const original = baseClips();
  const json = serializeClips(original);
  assert.equal(typeof json, 'string');
  const restored = deserializeClips(json);
  assert.deepEqual(restored, normalizeClips(original));
  assert.deepEqual(deserializeClips(serializeClips(restored)), restored);
  assert.throws(() => deserializeClips('{'), TypeError);
  assert.throws(() => deserializeClips('{"version":2,"clips":[]}'), TypeError);
  assert.throws(() => deserializeClips('{"version":1,"clips":{}}'), TypeError);
  assert.throws(() => deserializeClips(null), TypeError);
  assert.throws(() => serializeClips([{ id: 'x', rating: NaN }]), TypeError);
});
