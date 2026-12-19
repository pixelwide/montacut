import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OPERATIONS, parseTimecode, formatTimecode, createNote, updateNote, deleteNote,
  filterNotes, sortNotes, serializeNotes, deserializeNotes, applyOperation,
} from '../src/modules/monta-project-notes-panel-ui-prep.mjs';

test('timecode parsing and formatting', () => {
  assert.equal(parseTimecode('00:01:02.500'), 62500);
  assert.equal(parseTimecode('01:02'), 62000);
  assert.equal(parseTimecode(1500), 1500);
  assert.equal(formatTimecode(62500), '00:01:02.500');
  assert.equal(formatTimecode(parseTimecode('1:02:03.4')), '01:02:03.400');
  for (const bad of ['', 'abc', '1:60', '01:60:00', '00:00:00.1234', -1, 1.5, null]) {
    assert.throws(() => parseTimecode(bad), /timecode|invalid/);
  }
  assert.throws(() => formatTimecode(-1), RangeError);
});

test('createNote validates anchor and fields', () => {
  const n = createNote({ id: 'a', text: '  cut here  ', start: '00:00:01', end: '00:00:02.500', createdAt: 10 });
  assert.equal(n.text, 'cut here');
  assert.equal(n.start, 1000);
  assert.equal(n.end, 2500);
  assert.equal(n.resolved, false);
  assert.ok(Object.isFrozen(n));
  assert.throws(() => createNote({ id: 'a', text: 'x', start: '00:00:02', end: '00:00:02' }), /greater than start/);
  assert.throws(() => createNote({ id: 'a', text: 'x', start: '00:00:03', end: '00:00:01' }), /greater than start/);
  assert.throws(() => createNote({ id: '', text: 'x', start: 0, end: 1 }), /id/);
  assert.throws(() => createNote({ id: 'a', text: '   ', start: 0, end: 1 }), /empty/);
  assert.throws(() => createNote({ id: 'a', text: 'x', start: 0, end: 1, resolved: 'yes' }), /boolean/);
  assert.throws(() => createNote(null), TypeError);
});

test('updateNote patches text, anchor, resolved and rejects bad input', () => {
  const n = createNote({ id: 'a', text: 'first', start: 100, end: 200, createdAt: 1 });
  const u = updateNote(n, { text: ' second ', start: 50, end: 300, resolved: true });
  assert.deepEqual({ ...u }, { id: 'a', text: 'second', start: 50, end: 300, resolved: true, createdAt: 1 });
  assert.throws(() => updateNote(n, { end: 100 }), /greater than start/);
  assert.throws(() => updateNote(n, { id: 'b' }), /unknown patch field/);
  assert.throws(() => updateNote(n, { text: '' }), /empty/);
  assert.throws(() => updateNote({ ...n, extra: 1 }, {}), /shape/);
});

test('deleteNote removes existing and rejects unknown', () => {
  const notes = [createNote({ id: 'a', text: 'one', start: 0, end: 10 }), createNote({ id: 'b', text: 'two', start: 10, end: 20 })];
  const left = deleteNote(notes, 'a');
  assert.deepEqual(left.map((n) => n.id), ['b']);
  assert.equal(notes.length, 2);
  assert.throws(() => deleteNote(notes, 'zzz'), /unknown note id/);
  assert.throws(() => deleteNote('nope', 'a'), TypeError);
});

test('filter by status and query, sorted chronologically', () => {
  const notes = [
    createNote({ id: 'c', text: 'Intro music', start: 500, end: 900, resolved: true, createdAt: 3 }),
    createNote({ id: 'a', text: 'Fix cut', start: 100, end: 300, resolved: false, createdAt: 1 }),
    createNote({ id: 'b', text: 'cut second', start: 100, end: 200, resolved: true, createdAt: 2 }),
  ];
  assert.deepEqual(sortNotes(notes).map((n) => n.id), ['b', 'a', 'c']);
  assert.deepEqual(filterNotes(notes, { status: 'resolved' }).map((n) => n.id), ['c', 'b']);
  assert.deepEqual(filterNotes(notes, { status: 'unresolved' }).map((n) => n.id), ['a']);
  assert.deepEqual(sortNotes(filterNotes(notes, { query: 'CUT' })).map((n) => n.id), ['b', 'a']);
  assert.deepEqual(filterNotes(notes, { query: 'zzz' }), []);
  assert.throws(() => filterNotes(notes, { status: 'open' }), /invalid status/);
  assert.throws(() => filterNotes(notes, { query: 5 }), TypeError);
});

test('serialization round-trip and invalid payload rejection', () => {
  const notes = [
    createNote({ id: 'a', text: 'one', start: 0, end: 100, resolved: true, createdAt: 5 }),
    createNote({ id: 'b', text: 'two', start: '00:01:00', end: '00:02:00', createdAt: 6 }),
  ];
  const json = serializeNotes(notes);
  const back = deserializeNotes(json);
  assert.deepEqual(back, notes);
  assert.equal(serializeNotes(back), json);
  assert.throws(() => deserializeNotes('{bad'), /malformed/);
  assert.throws(() => deserializeNotes('{"version":2,"notes":[]}'), /unsupported/);
  assert.throws(() => deserializeNotes('{"version":1,"notes":{}}'), /unsupported/);
  assert.throws(() => deserializeNotes(JSON.stringify({ version: 1, notes: [{ id: 'a', text: 'x', start: 5, end: 1 }] })), /greater than start/);
  assert.throws(() => serializeNotes([notes[0], { ...notes[0] }]), /duplicate note id/);
  assert.throws(() => deserializeNotes(42), TypeError);
});

test('applyOperation drives UI, AI API and recipe flows identically', () => {
  assert.ok(OPERATIONS.includes('add') && OPERATIONS.includes('filter'));
  let state = [];
  state = applyOperation(state, { op: 'add', note: { id: 'n1', text: 'fix audio pop', start: '00:00:10', end: '00:00:12', createdAt: 1 } }).notes;
  state = applyOperation(state, { op: 'add', note: { id: 'n2', text: 'trim intro', start: 0, end: 1000, createdAt: 2 } }).notes;
  assert.throws(() => applyOperation(state, { op: 'add', note: { id: 'n1', text: 'dup', start: 0, end: 1 } }), /duplicate/);
  state = applyOperation(state, { op: 'resolve', id: 'n1', resolved: true }).notes;
  const open = applyOperation(state, { op: 'filter', status: 'unresolved' });
  assert.deepEqual(open.result.map((n) => n.id), ['n2']);
  const json = applyOperation(state, { op: 'serialize' }).result;
  const loaded = applyOperation([], { op: 'deserialize', json });
  assert.deepEqual(sortNotes(loaded.notes).map((n) => n.id), ['n2', 'n1']);
  state = applyOperation(loaded.notes, { op: 'update', id: 'n2', patch: { text: 'trim intro harder' } }).notes;
  assert.equal(state.find((n) => n.id === 'n2').text, 'trim intro harder');
  state = applyOperation(state, { op: 'delete', id: 'n1' }).notes;
  assert.deepEqual(state.map((n) => n.id), ['n2']);
  assert.throws(() => applyOperation(state, { op: 'bogus' }), /unknown operation/);
  assert.throws(() => applyOperation(state, null), TypeError);
});
