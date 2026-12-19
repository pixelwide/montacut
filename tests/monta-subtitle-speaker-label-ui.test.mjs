import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATE_VERSION, MAX_NAME_LENGTH, PALETTE, createState, registerSpeaker, removeSpeaker,
  setLabelsVisible, setSpeakerLabelVisible, renameSpeaker, bulkRenameSpeakers, setSpeakerColor,
  suggestColor, getSpeaker, getSpeakerLabel, serializeState, deserializeState,
} from '../src/modules/monta-subtitle-speaker-label-ui.mjs';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function base() {
  return createState({
    speakers: [
      { id: 'spk-1', name: 'Alice', color: '#111111' },
      { id: 'spk-2', name: 'Bob', color: '#222222' },
    ],
  });
}

test('createState: defaults, normalization, and invalid input rejection', () => {
  const empty = createState();
  assert.equal(empty.version, STATE_VERSION);
  assert.equal(empty.labelsVisible, true);
  assert.deepEqual([...empty.palette], [...PALETTE]);
  assert.deepEqual(empty.speakers, []);
  const state = createState({ speakers: [{ id: 'spk-1', name: '  Alice  ', color: '#ABCDEF' }] });
  assert.deepEqual(state.speakers[0], { id: 'spk-1', name: 'Alice', color: '#abcdef', labelVisible: true });
  const bad = [
    () => createState(null),
    () => createState({ labelsVisible: 'yes' }),
    () => createState({ palette: [] }),
    () => createState({ palette: ['#111111', '#111111'] }),
    () => createState({ palette: ['red'] }),
    () => createState({ speakers: 'x' }),
    () => createState({ speakers: [null] }),
    () => createState({ speakers: [{ id: 'bad id', name: 'A', color: '#111111' }] }),
    () => createState({ speakers: [{ id: 'a', name: '   ', color: '#111111' }] }),
    () => createState({ speakers: [{ id: 'a', name: 'x'.repeat(MAX_NAME_LENGTH + 1), color: '#111111' }] }),
    () => createState({ speakers: [{ id: 'a', name: 'A', color: '#fff' }] }),
    () => createState({ speakers: [{ id: 'a', name: 'A', color: '#111111' }, { id: 'a', name: 'B', color: '#222222' }] }),
    () => createState({ speakers: [{ id: 'a', name: 'A', color: '#111111' }, { id: 'b', name: 'a', color: '#222222' }] }),
    () => createState({ speakers: [{ id: 'a', name: 'A', color: '#111111' }, { id: 'b', name: 'B', color: '#111111' }] }),
  ];
  for (const fn of bad) assert.throws(fn);
});

test('registerSpeaker: palette assignment, conflict avoidance, validation', () => {
  const initial = deepFreeze(createState());
  const a = registerSpeaker(initial, { id: 'spk-1', name: ' Alice ' });
  assert.equal(a.speakers[0].color, PALETTE[0]);
  assert.equal(a.speakers[0].name, 'Alice');
  assert.equal(initial.speakers.length, 0);
  const b = registerSpeaker(deepFreeze(a), { id: 'spk-2', name: 'Bob', color: PALETTE[0].toUpperCase() });
  assert.equal(b.speakers.length, 2);
  assert.equal(b.speakers[1].color, PALETTE[1]);
  assert.notEqual(b.speakers[1].color, b.speakers[0].color);
  const c = registerSpeaker(deepFreeze(b), { id: 'spk-3', name: 'Carol', color: '#ABCDEF' });
  assert.equal(c.speakers[2].color, '#abcdef');
  assert.throws(() => registerSpeaker(c, { id: 'spk-1', name: 'Dup' }));
  assert.throws(() => registerSpeaker(c, { id: 'spk-4', name: 'alice' }));
  assert.throws(() => registerSpeaker(c, { id: '', name: 'X' }));
  assert.throws(() => registerSpeaker(c, { id: 'spk-4', name: '' }));
  assert.throws(() => registerSpeaker(c, { id: 'spk-4', name: 'X', color: 'blue' }));
  assert.throws(() => registerSpeaker(c, null));
});

test('suggestColor: skips used colors and stays deterministic when palette is exhausted', () => {
  const state = createState({
    palette: ['#111111', '#222222'],
    speakers: [{ id: 'a', name: 'A', color: '#111111' }, { id: 'b', name: 'B', color: '#222222' }],
  });
  const generated = suggestColor(state);
  assert.match(generated, /^#[0-9a-f]{6}$/);
  assert.ok(generated !== '#111111' && generated !== '#222222');
  assert.equal(suggestColor(state), generated);
  assert.equal(suggestColor(state, 'a'), '#111111');
  assert.equal(suggestColor(createState()), PALETTE[0]);
});

test('label visibility: global toggle, per-speaker toggle, label lookup', () => {
  const state = base();
  assert.deepEqual(getSpeakerLabel(state, 'spk-1'), { id: 'spk-1', text: 'Alice', color: '#111111' });
  const hiddenBob = setSpeakerLabelVisible(state, 'spk-2', false);
  assert.equal(getSpeakerLabel(hiddenBob, 'spk-2'), null);
  assert.equal(getSpeakerLabel(hiddenBob, 'spk-1').text, 'Alice');
  assert.equal(state.speakers[1].labelVisible, true);
  const globalOff = setLabelsVisible(hiddenBob, false);
  assert.equal(getSpeakerLabel(globalOff, 'spk-1'), null);
  const globalOn = setLabelsVisible(globalOff, true);
  assert.equal(getSpeakerLabel(globalOn, 'spk-2'), null);
  assert.equal(getSpeakerLabel(globalOn, 'spk-1').text, 'Alice');
  assert.throws(() => setLabelsVisible(state, 1));
  assert.throws(() => setSpeakerLabelVisible(state, 'spk-2', 'no'));
  assert.throws(() => setSpeakerLabelVisible(state, 'missing', true));
  assert.throws(() => getSpeakerLabel(state, 'missing'));
  assert.equal(getSpeaker(state, 'missing'), null);
  assert.equal(getSpeaker(state, 'spk-1').name, 'Alice');
});

test('removeSpeaker: removes one speaker and rejects unknown ids', () => {
  const state = deepFreeze(base());
  const next = removeSpeaker(state, 'spk-1');
  assert.deepEqual(next.speakers.map((s) => s.id), ['spk-2']);
  assert.equal(state.speakers.length, 2);
  assert.throws(() => removeSpeaker(state, 'missing'));
  assert.throws(() => removeSpeaker(state, 'bad id'));
});

test('renameSpeaker: validation, duplicates, immutability', () => {
  const state = deepFreeze(base());
  const next = renameSpeaker(state, 'spk-1', '  Alicia  ');
  assert.equal(next.speakers[0].name, 'Alicia');
  assert.equal(state.speakers[0].name, 'Alice');
  assert.throws(() => renameSpeaker(state, 'spk-1', 'bob'));
  assert.throws(() => renameSpeaker(state, 'spk-1', '   '));
  assert.throws(() => renameSpeaker(state, 'missing', 'Zed'));
  assert.equal(renameSpeaker(state, 'spk-1', 'Alice'), state);
});

test('bulkRenameSpeakers: array/object forms, swaps, atomic validation', () => {
  const state = deepFreeze(base());
  const swapped = bulkRenameSpeakers(state, { 'spk-1': 'Bob', 'spk-2': 'Alice' });
  assert.deepEqual(swapped.speakers.map((s) => s.name), ['Bob', 'Alice']);
  const arrayForm = bulkRenameSpeakers(state, [
    { id: 'spk-1', name: 'Narrator' }, { id: 'spk-2', name: 'Guest' },
  ]);
  assert.deepEqual(arrayForm.speakers.map((s) => s.name), ['Narrator', 'Guest']);
  assert.equal(bulkRenameSpeakers(state, []), state);
  assert.equal(state.speakers[0].name, 'Alice');
  assert.throws(() => bulkRenameSpeakers(state, { 'spk-1': 'Bob' }));
  assert.throws(() => bulkRenameSpeakers(state, { 'spk-1': 'Same', 'spk-2': 'same' }));
  assert.throws(() => bulkRenameSpeakers(state, { missing: 'X' }));
  assert.throws(() => bulkRenameSpeakers(state, [{ id: 'spk-1', name: 'A' }, { id: 'spk-1', name: 'B' }]));
  assert.throws(() => bulkRenameSpeakers(state, { 'spk-1': '' }));
  assert.throws(() => bulkRenameSpeakers(state, 'nope'));
  assert.throws(() => bulkRenameSpeakers(state, [null]));
});

test('setSpeakerColor: assigns, swaps on conflict, rejects invalid input', () => {
  const state = deepFreeze(base());
  const recolored = setSpeakerColor(state, 'spk-1', '#ABCDEF');
  assert.equal(recolored.speakers[0].color, '#abcdef');
  assert.equal(state.speakers[0].color, '#111111');
  const swapped = setSpeakerColor(state, 'spk-1', '#222222');
  assert.equal(swapped.speakers[0].color, '#222222');
  assert.equal(swapped.speakers[1].color, '#111111');
  assert.equal(new Set(swapped.speakers.map((s) => s.color)).size, 2);
  assert.equal(setSpeakerColor(state, 'spk-1', '#111111'), state);
  assert.throws(() => setSpeakerColor(state, 'spk-1', '#12345'));
  assert.throws(() => setSpeakerColor(state, 'missing', '#333333'));
  assert.throws(() => setSpeakerColor(state, 'bad id', '#333333'));
});

test('serialization: round-trip and invalid payload rejection', () => {
  const state = createState({
    labelsVisible: false,
    palette: ['#111111', '#222222'],
    speakers: [
      { id: 'spk-1', name: 'Alice', color: '#111111', labelVisible: false },
      { id: 'spk-2', name: 'Bob', color: '#222222' },
    ],
  });
  const json = serializeState(state);
  const parsed = JSON.parse(json);
  assert.equal(parsed.version, STATE_VERSION);
  assert.deepEqual(deserializeState(json), state);
  assert.throws(() => deserializeState('not json'));
  assert.throws(() => deserializeState(42));
  assert.throws(() => deserializeState('[]'));
  assert.throws(() => deserializeState(JSON.stringify({ ...parsed, version: 99 })));
  assert.throws(() => deserializeState(JSON.stringify({ ...parsed, speakers: [{ id: 'a', name: 'A', color: 'red' }] })));
  assert.throws(() => deserializeState(JSON.stringify({ ...parsed, speakers: parsed.speakers.concat(parsed.speakers[0]) })));
  assert.throws(() => serializeState({ ...state, speakers: [{ id: 'a', name: 'A', color: '#111111' }, { id: 'b', name: 'B', color: '#111111' }] }));
});
