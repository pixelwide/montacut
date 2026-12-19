import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS,
  DEFAULT_PRESET,
  isValidPreset,
  getPreset,
  resolvePreset,
  normalizeWords,
  buildHighlightState,
  serializeHighlight,
  deserializeHighlight,
} from '../src/modules/subtitle-karaoke-highlight-ui.mjs';

const sample = [
  { text: 'Hello', start: 0, end: 1 },
  { text: 'karaoke', start: 1, end: 2.5 },
  { text: 'world', start: 2.5, end: 4 },
];

test('normalizeWords: trims, drops empty, sorts, fixes negative/reversed', () => {
  const out = normalizeWords([
    { text: '  b  ', start: 2, end: 3 },
    { text: '   ', start: 0, end: 1 },
    { text: 'a', start: -1, end: -2 },
    { text: 'c', start: 5, end: 4 },
    { text: '', start: 0, end: 1 },
    null,
    { text: 'd', start: 'bad', end: 1 },
  ]);
  assert.deepEqual(out, [
    { text: 'a', start: 0, end: 0 },
    { text: 'b', start: 2, end: 3 },
    { text: 'c', start: 4, end: 5 },
  ]);
});

test('normalizeWords: resolves overlapping segments and missing end', () => {
  const out = normalizeWords([
    { text: 'one', start: 0, end: 5 },
    { text: 'two', start: 2, end: 3 },
    { text: 'three', start: 3 },
    { text: 'four', start: 3, end: 4 },
  ]);
  assert.deepEqual(out, [
    { text: 'one', start: 0, end: 2 },
    { text: 'two', start: 2, end: 3 },
    { text: 'three', start: 3, end: 3 },
    { text: 'four', start: 3, end: 4 },
  ]);
  assert.deepEqual(normalizeWords(null), []);
  assert.deepEqual(normalizeWords([]), []);
});

test('empty words: before phase, zero progress', () => {
  const s = buildHighlightState([], 1.5);
  assert.equal(s.phase, 'before');
  assert.equal(s.index, -1);
  assert.equal(s.progress, 0);
  assert.equal(s.sentenceProgress, 0);
  assert.deepEqual(s.words, []);
});

test('before first word and negative time', () => {
  const s = buildHighlightState(sample, -3);
  assert.equal(s.phase, 'before');
  assert.equal(s.index, -1);
  assert.equal(s.progress, 0);
  assert.equal(s.sentenceProgress, 0);
  assert.equal(s.words[0].state, 'next');
  assert.equal(s.words[1].state, 'future');
});

test('during a word: index, progress, styles', () => {
  const s = buildHighlightState(sample, 1.75);
  assert.equal(s.phase, 'active');
  assert.equal(s.index, 1);
  assert.equal(s.progress, 0.5);
  assert.equal(s.sentenceProgress, 1.75 / 4);
  assert.deepEqual(s.words.map((w) => w.state), ['past', 'current', 'next']);
  assert.deepEqual(s.words.map((w) => w.fill), [1, 0.5, 0]);
  assert.equal(s.words[1].color, PRESETS[DEFAULT_PRESET].highlightColor);
  assert.equal(s.words[0].color, PRESETS[DEFAULT_PRESET].baseColor);
});

test('boundaries: start, touching words, last end, after end', () => {
  assert.equal(buildHighlightState(sample, 0).index, 0);
  assert.equal(buildHighlightState(sample, 0).progress, 0);
  assert.equal(buildHighlightState(sample, 0).sentenceProgress, 0);

  const touch = buildHighlightState(sample, 1);
  assert.equal(touch.index, 1);
  assert.equal(touch.progress, 0);
  assert.deepEqual(touch.words.map((w) => w.state), ['past', 'current', 'next']);

  const lastEnd = buildHighlightState(sample, 4);
  assert.equal(lastEnd.phase, 'active');
  assert.equal(lastEnd.index, 2);
  assert.equal(lastEnd.progress, 1);
  assert.equal(lastEnd.sentenceProgress, 1);

  const after = buildHighlightState(sample, 9);
  assert.equal(after.phase, 'after');
  assert.equal(after.index, -1);
  assert.equal(after.progress, 0);
  assert.equal(after.sentenceProgress, 1);
  assert.deepEqual(after.words.map((w) => w.state), ['past', 'past', 'past']);
});

test('zero-length word and zero-length sentence span', () => {
  const zero = buildHighlightState([{ text: 'z', start: 2, end: 2 }], 2);
  assert.equal(zero.index, 0);
  assert.equal(zero.progress, 1);
  assert.equal(zero.sentenceProgress, 1);
  assert.equal(zero.words[0].state, 'current');

  assert.equal(buildHighlightState([{ text: 'z', start: 2, end: 2 }], 1).phase, 'before');
  assert.equal(buildHighlightState([{ text: 'z', start: 2, end: 2 }], 3).phase, 'after');
});

test('invalid/non-finite time falls back to 0', () => {
  const s = buildHighlightState(sample, Number.NaN);
  assert.equal(s.index, 0);
  assert.equal(s.progress, 0);
});

test('preset validation and fallback', () => {
  assert.equal(isValidPreset('glow'), true);
  assert.equal(isValidPreset('nope'), false);
  assert.equal(isValidPreset('toString'), false);
  assert.equal(getPreset('nope'), null);
  assert.equal(getPreset('pill').mode, 'fill');
  assert.equal(resolvePreset('underline').preset.name, 'underline');
  assert.equal(resolvePreset('bogus').preset.name, DEFAULT_PRESET);
  assert.equal(resolvePreset('bogus').fallback, true);

  const s = buildHighlightState(sample, 1.2, { preset: 'glow' });
  assert.equal(s.preset.name, 'glow');
  assert.equal(s.presetFallback, false);
  assert.equal(s.words[1].color, PRESETS.glow.highlightColor);

  const fb = buildHighlightState(sample, 1.2, { preset: 'bogus' });
  assert.equal(fb.preset.name, DEFAULT_PRESET);
  assert.equal(fb.presetFallback, true);
});

test('serialize/deserialize roundtrip and error handling', () => {
  const messy = [
    { text: ' b ', start: 2, end: 1.5 },
    { text: '', start: 0, end: 1 },
    { text: 'a', start: -1, end: 0.5 },
  ];
  const json = serializeHighlight({ words: messy, preset: 'glow' });
  assert.equal(typeof json, 'string');
  const back = deserializeHighlight(json);
  assert.equal(back.preset, 'glow');
  assert.deepEqual(back.words, normalizeWords(messy));
  const back2 = deserializeHighlight(serializeHighlight(back));
  assert.deepEqual(back2, back);

  const fb = deserializeHighlight(JSON.stringify({ v: 1, preset: 'bogus', words: sample }));
  assert.equal(fb.preset, DEFAULT_PRESET);

  assert.throws(() => deserializeHighlight('{not json'), SyntaxError);
  assert.throws(() => deserializeHighlight('[]'), TypeError);
  assert.throws(() => deserializeHighlight(42), TypeError);
});
