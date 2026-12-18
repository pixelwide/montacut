import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, BLEND_MODES, BLEND_MODE_INFO, DEFAULT_BLEND_MODE, AI_SCHEMA,
  PLATFORM_SHORTCUTS, isBlendMode, validateBlendMode, normalizeBlendMode, getBlendModeInfo,
  cycleBlendMode, nextBlendMode, prevBlendMode, getCycleShortcut,
  createBlendState, setTrackBlendMode, setClipBlendMode, resolveClipBlendMode,
  serializeBlendState, deserializeBlendState, applyBlendAction,
} from '../src/modules/monta-clip-blend-mode-ui-prep.mjs';

test('mode list and labels match spec', () => {
  assert.deepEqual([...BLEND_MODES], ['normal', 'multiply', 'screen', 'overlay', 'lighten', 'darken']);
  assert.deepEqual(BLEND_MODES.map((m) => BLEND_MODE_INFO[m].label), ['일반', '곱하기', '스크린', '오버레이', '밝게', '어둡게']);
  for (const mode of BLEND_MODES) {
    const info = getBlendModeInfo(mode);
    assert.equal(info.id, mode);
    assert.ok(info.previewLabel.startsWith(info.label));
    assert.equal(info.css, mode);
  }
  assert.equal(DEFAULT_BLEND_MODE, 'normal');
  assert.equal(AI_SCHEMA.modes, BLEND_MODES);
});

test('validation accepts known modes and rejects bad input', () => {
  for (const mode of BLEND_MODES) {
    assert.equal(isBlendMode(mode), true);
    assert.deepEqual(validateBlendMode(mode), { ok: true, errors: [] });
  }
  for (const bad of ['', 'NORMAL', 'add', null, undefined, 1, {}]) {
    assert.equal(isBlendMode(bad), false);
    const r = validateBlendMode(bad);
    assert.equal(r.ok, false); assert.equal(r.errors.length, 1);
  }
  assert.throws(() => getBlendModeInfo('add'), /unknown blend mode/);
});

test('normalize falls back safely', () => {
  assert.equal(normalizeBlendMode('screen'), 'screen'); assert.equal(normalizeBlendMode('add'), 'normal');
  assert.equal(normalizeBlendMode(null, 'multiply'), 'multiply');
  assert.equal(normalizeBlendMode('add', 'bogus'), 'normal');
});

test('cycle wraps forward, backward and by arbitrary integer steps', () => {
  assert.equal(nextBlendMode('normal'), 'multiply');
  assert.equal(nextBlendMode('darken'), 'normal');
  assert.equal(prevBlendMode('normal'), 'darken');
  assert.equal(prevBlendMode('multiply'), 'normal');
  assert.equal(cycleBlendMode('normal', 0), 'normal');
  assert.equal(cycleBlendMode('normal', 6), 'normal');
  assert.equal(cycleBlendMode('normal', 7), 'multiply');
  assert.equal(cycleBlendMode('normal', -7), 'darken');
  let mode = 'normal';
  for (let i = 0; i < BLEND_MODES.length; i++) mode = nextBlendMode(mode);
  assert.equal(mode, 'normal');
  assert.throws(() => cycleBlendMode('add', 1), /unknown blend mode/);
  assert.throws(() => cycleBlendMode('normal', 1.5), /integer/);
  assert.throws(() => cycleBlendMode('normal', '1'), /integer/);
});

test('shortcut hints live behind platform boundary', () => {
  assert.equal(getCycleShortcut(1, 'mac'), PLATFORM_SHORTCUTS.mac.next);
  assert.equal(getCycleShortcut(-1, 'mac'), PLATFORM_SHORTCUTS.mac.prev);
  assert.equal(getCycleShortcut(1, 'other'), PLATFORM_SHORTCUTS.other.next);
  assert.notEqual(PLATFORM_SHORTCUTS.mac.next, PLATFORM_SHORTCUTS.other.next);
});

test('track default inherited, clip override wins, clearing restores inheritance', () => {
  let s = createBlendState();
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'normal', source: 'track' });
  s = setTrackBlendMode(s, 'multiply');
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'multiply', source: 'track' });
  assert.deepEqual(resolveClipBlendMode(s, 'c2'), { mode: 'multiply', source: 'track' });
  s = setClipBlendMode(s, 'c1', 'screen');
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'screen', source: 'clip' });
  assert.deepEqual(resolveClipBlendMode(s, 'c2'), { mode: 'multiply', source: 'track' });
  const before = s;
  s = setClipBlendMode(s, 'c1', null);
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'multiply', source: 'track' });
  assert.equal(before.clips.c1, 'screen', 'state updates are immutable');
  s = setClipBlendMode(s, 'c1', 'overlay');
  s = setTrackBlendMode(s, 'lighten');
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'overlay', source: 'clip' });
  assert.deepEqual(resolveClipBlendMode(s, 'c2'), { mode: 'lighten', source: 'track' });
});

test('state mutation helpers reject invalid inputs', () => {
  const s = createBlendState();
  assert.throws(() => setTrackBlendMode(s, 'add'), /unknown blend mode/);
  assert.throws(() => setClipBlendMode(s, '', 'screen'), /clipId/);
  assert.throws(() => setClipBlendMode(s, 'c1', 'add'), /unknown blend mode/);
  assert.throws(() => resolveClipBlendMode(s, ''), /clipId/);
  assert.throws(() => resolveClipBlendMode(null, 'c1'), /state must be an object/);
  assert.throws(() => setClipBlendMode({ track: { blendMode: 'bogus' }, clips: {} }, 'c1', 'screen'), /invalid track/);
});

test('serialize round-trips deterministically', () => {
  let s = createBlendState();
  s = setTrackBlendMode(s, 'darken');
  s = setClipBlendMode(s, 'b', 'lighten');
  s = setClipBlendMode(s, 'a', 'overlay');
  const text = serializeBlendState(s);
  const parsed = JSON.parse(text);
  assert.equal(parsed.version, SCHEMA_VERSION);
  assert.deepEqual(Object.keys(parsed.clips), ['a', 'b']);
  assert.deepEqual(deserializeBlendState(text), s);
  assert.equal(serializeBlendState(deserializeBlendState(text)), text);
  assert.deepEqual(deserializeBlendState(serializeBlendState(createBlendState())), createBlendState());
});

test('deserialize rejects malformed or invalid payloads', () => {
  const base = { version: 1, track: { blendMode: 'normal' }, clips: {} };
  const bad = [null, 42, '{not json', '[]', 'null',
    JSON.stringify({ ...base, version: 2 }), JSON.stringify({ ...base, track: { blendMode: 'add' } }),
    JSON.stringify({ ...base, clips: [] }), JSON.stringify({ ...base, clips: { c1: 'add' } }),
    JSON.stringify({ ...base, clips: { '': 'screen' } }), JSON.stringify({ version: 1, clips: {} })];
  for (const input of bad) assert.throws(() => deserializeBlendState(input), /./, `should reject ${String(input)}`);
});

test('AI/recipe actions perform the same operations', () => {
  let s = createBlendState();
  s = applyBlendAction(s, { type: 'blendMode.setTrack', mode: 'multiply' });
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'multiply', source: 'track' });
  s = applyBlendAction(s, { type: 'blendMode.setClip', clipId: 'c1', mode: 'overlay' });
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'overlay', source: 'clip' });
  s = applyBlendAction(s, { type: 'blendMode.cycleClip', clipId: 'c1', step: 1 });
  assert.equal(resolveClipBlendMode(s, 'c1').mode, 'lighten');
  s = applyBlendAction(s, { type: 'blendMode.cycleClip', clipId: 'c1', step: -1 });
  assert.equal(resolveClipBlendMode(s, 'c1').mode, 'overlay');
  s = applyBlendAction(s, { type: 'blendMode.setClip', clipId: 'c1', mode: null });
  assert.deepEqual(resolveClipBlendMode(s, 'c1'), { mode: 'multiply', source: 'track' });
  s = applyBlendAction(s, { type: 'blendMode.cycleTrack', step: 1 });
  assert.equal(s.track.blendMode, 'screen');
  s = applyBlendAction(s, { type: 'blendMode.cycleTrack' });
  assert.equal(s.track.blendMode, 'overlay');
  assert.throws(() => applyBlendAction(s, { type: 'blendMode.nope' }), /unknown blend action/);
  assert.throws(() => applyBlendAction(s, null), /action must be an object/);
  assert.throws(() => applyBlendAction(s, { type: 'blendMode.setClip', clipId: '', mode: 'normal' }), /clipId/);
  assert.throws(() => applyBlendAction(s, { type: 'blendMode.setTrack', mode: 'add' }), /unknown blend mode/);
});
