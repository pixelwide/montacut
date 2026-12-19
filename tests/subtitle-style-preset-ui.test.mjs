import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRESETS, SCHEMA_VERSION, applyPreset, clonePreset, createDefaultPresets, createPreset,
  deserializePresets, planPresetApply, renamePreset, revertPresetApply, serializePresets,
  validatePreset, validateStyle,
} from '../src/modules/subtitle-style-preset-ui.mjs';

const baseStyle = (over = {}) => ({
  fontFamily: 'Noto Sans KR', fontSize: 32, textColor: '#ffffff', backgroundColor: '#000000cc',
  outlineColor: '#000000', outlineWidth: 2, position: 'bottom-center', ...over,
});
const preset = (id, name, style = {}) => ({ id, name, style: baseStyle(style) });
const makeState = () => ({
  presets: [preset('p1', 'A', { textColor: '#ff0000' }), preset('p2', 'B', { fontSize: 48 })],
  subtitles: [
    { id: 's1', speakerId: 'sp1', style: baseStyle() },
    { id: 's2', speakerId: 'sp1', style: baseStyle(), overrides: { fontSize: 20 } },
    { id: 's3', speakerId: 'sp2', style: baseStyle() },
  ],
});
const hasCode = (res, code) => res.errors?.some((e) => e.code === code) === true;

test('default presets: valid, unique, freshly cloned', () => {
  const presets = createDefaultPresets();
  assert.equal(presets.length, DEFAULT_PRESETS.length);
  assert.equal(new Set(presets.map((p) => p.id)).size, presets.length);
  assert.equal(new Set(presets.map((p) => p.name.toLowerCase())).size, presets.length);
  for (const p of presets) assert.deepEqual(validatePreset(p), []);
  presets[0].style.fontSize = 99;
  assert.notEqual(DEFAULT_PRESETS[0].style.fontSize, 99);
});

test('validation: accepts valid input, normalizes colors, rejects bad fields', () => {
  const created = createPreset({ name: '내 프리셋', style: baseStyle({ textColor: '#AABBCC' }) });
  assert.equal(created.ok, true);
  assert.match(created.preset.id, /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
  assert.equal(created.preset.style.textColor, '#aabbcc');
  assert.equal(hasCode(createPreset({ name: '', style: baseStyle() }), 'invalid_name'), true);
  assert.equal(hasCode(createPreset({ id: 'bad id!', name: 'x', style: baseStyle() }), 'invalid_id'), true);
  const badStyle = baseStyle({ textColor: 'red', backgroundColor: '#fff', fontSize: 201, outlineWidth: 21, position: 'diagonal', fontFamily: ' ' });
  const errs = validateStyle(badStyle);
  for (const code of ['invalid_color', 'out_of_range', 'invalid_position', 'invalid_font_family']) {
    assert.equal(errs.some((e) => e.code === code), true, code);
  }
  assert.equal(validateStyle(baseStyle({ fontSize: '32' })).some((e) => e.code === 'out_of_range'), true);
  assert.equal(validateStyle(null)[0].code, 'invalid_type');
  assert.equal(validatePreset(null)[0].code, 'invalid_type');
});

test('clone and rename: unique names/ids, immutability, errors', () => {
  const { presets } = makeState();
  const c1 = clonePreset(presets, 'p1');
  assert.equal(c1.ok, true);
  assert.equal(c1.preset.name, 'A 복사');
  assert.equal(c1.preset.id, 'p1-copy');
  assert.equal(presets.length, 2);
  c1.preset.style.fontSize = 77;
  assert.equal(presets[0].style.fontSize, 32);
  const c2 = clonePreset(c1.presets, 'p1');
  assert.equal(c2.preset.id, 'p1-copy-2');
  assert.equal(c2.preset.name, 'A 복사 (2)');
  const named = clonePreset(presets, 'p2', 'A');
  assert.equal(named.preset.name, 'A (2)');
  assert.equal(hasCode(clonePreset(presets, 'missing'), 'preset_not_found'), true);
  assert.equal(hasCode(clonePreset(presets, 'p1', '  '), 'invalid_name'), true);

  const renamed = renamePreset(presets, 'p2', '새 이름');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.presets[1].name, '새 이름');
  assert.equal(presets[1].name, 'B');
  assert.equal(renamePreset(presets, 'p1', 'b').ok, false);
  assert.equal(hasCode(renamePreset(presets, 'p1', 'b'), 'duplicate_name'), true);
  assert.equal(renamePreset(presets, 'p1', 'a').ok, true);
  assert.equal(hasCode(renamePreset(presets, 'missing', 'x'), 'preset_not_found'), true);
  assert.equal(hasCode(renamePreset(presets, 'p1', ''), 'invalid_name'), true);
});

test('plan selected scope with diff and preserved overrides', () => {
  const st = makeState();
  const res = planPresetApply(st, { presetId: 'p1', scope: { type: 'selected', subtitleIds: ['s1', 's2'] } });
  assert.equal(res.ok, true);
  const { plan } = res;
  assert.equal(plan.matchedCount, 2);
  assert.equal(plan.preserveOverrides, true);
  assert.deepEqual(plan.changes.map((c) => c.subtitleId), ['s1', 's2']);
  assert.deepEqual(plan.changes[0].changedFields, ['textColor']);
  assert.equal(plan.changes[0].before.textColor, '#ffffff');
  assert.equal(plan.changes[0].after.textColor, '#ff0000');
  assert.deepEqual(plan.changes[1].changedFields, ['textColor']);
  assert.equal(plan.changes[1].after.textColor, '#ff0000');
  assert.equal(plan.changes[1].after.fontSize, 20);
  assert.equal(plan.inverse.entries.length, 2);
  assert.deepEqual(plan.inverse.entries[1].overrides, { fontSize: 20 });
});

test('preserveOverrides false clears overrides and reports fields', () => {
  const st = makeState();
  const res = applyPreset(st, { presetId: 'p2', scope: { type: 'selected', subtitleIds: ['s2'] }, preserveOverrides: false });
  assert.equal(res.ok, true);
  const sub = res.state.subtitles.find((s) => s.id === 's2');
  assert.deepEqual(sub.overrides, {});
  assert.equal(sub.style.fontSize, 48);
  assert.equal(sub.style.textColor, '#ffffff');
  assert.deepEqual(res.plan.changes[0].changedFields, ['fontSize']);
  assert.deepEqual(res.plan.changes[0].after, sub.style);
});

test('speaker and all scopes', () => {
  const st = makeState();
  const bySpeakers = planPresetApply(st, { presetId: 'p1', scope: { type: 'speaker', speakerIds: ['sp1'] } });
  assert.deepEqual(bySpeakers.plan.changes.map((c) => c.subtitleId), ['s1', 's2']);
  const bySpeaker = planPresetApply(st, { presetId: 'p1', scope: { type: 'speaker', speakerId: 'sp2' } });
  assert.deepEqual(bySpeaker.plan.changes.map((c) => c.subtitleId), ['s3']);
  const all = planPresetApply(st, { presetId: 'p1', scope: { type: 'all' } });
  assert.equal(all.plan.matchedCount, 3);
  assert.equal(all.plan.changes.length, 3);
});

test('boundaries: empty selection, missing preset, invalid scope/preset', () => {
  const st = makeState();
  for (const scope of [
    { type: 'selected', subtitleIds: [] },
    { type: 'selected', subtitleIds: ['nope'] },
    { type: 'speaker', speakerIds: [] },
  ]) {
    const res = planPresetApply(st, { presetId: 'p1', scope });
    assert.equal(res.ok, true);
    assert.equal(res.plan.matchedCount, 0);
    assert.deepEqual(res.plan.changes, []);
    assert.deepEqual(res.plan.inverse.entries, []);
  }
  assert.equal(hasCode(planPresetApply(st, { presetId: 'nope', scope: { type: 'all' } }), 'preset_not_found'), true);
  assert.equal(hasCode(planPresetApply(st, { presetId: 'p1', scope: { type: 'bogus' } }), 'invalid_scope'), true);
  assert.equal(hasCode(planPresetApply(st, { presetId: 'p1', scope: { type: 'selected' } }), 'invalid_scope'), true);
  assert.equal(hasCode(planPresetApply(st, { presetId: 'p1' }), 'invalid_scope'), true);
  const broken = { ...st, presets: [{ id: 'p1', name: 'A', style: baseStyle({ fontSize: 999 }) }] };
  assert.equal(hasCode(planPresetApply(broken, { presetId: 'p1', scope: { type: 'all' } }), 'invalid_preset'), true);
});

test('apply is immutable and revert restores styles and overrides', () => {
  const st = makeState();
  const snapshot = structuredClone(st);
  const res = applyPreset(st, { presetId: 'p1', scope: { type: 'all' } });
  assert.equal(res.ok, true);
  assert.deepEqual(st, snapshot);
  assert.notEqual(res.state, st);
  const s2 = res.state.subtitles.find((s) => s.id === 's2');
  assert.equal(s2.style.textColor, '#ff0000');
  assert.deepEqual(s2.overrides, { fontSize: 20 });
  const undone = revertPresetApply(res.state, res.plan.inverse);
  assert.equal(undone.ok, true);
  assert.deepEqual(undone.state, snapshot);
  assert.equal(undone.restoredCount, 3);
  assert.equal(hasCode(revertPresetApply(res.state, { entries: [{ subtitleId: 'gone', style: baseStyle(), overrides: {} }] }), 'subtitle_not_found'), true);
  assert.equal(hasCode(revertPresetApply(res.state, null), 'invalid_inverse'), true);
});

test('serialization roundtrip and rejection of bad payloads', () => {
  const presets = createDefaultPresets();
  const raw = serializePresets(presets);
  assert.equal(JSON.parse(raw).version, SCHEMA_VERSION);
  const back = deserializePresets(raw);
  assert.equal(back.ok, true);
  assert.deepEqual(back.presets, presets);
  assert.equal(hasCode(deserializePresets('{oops'), 'invalid_json'), true);
  assert.equal(hasCode(deserializePresets(JSON.stringify({ version: 99, presets: [] })), 'invalid_format'), true);
  const invalid = deserializePresets(JSON.stringify({ version: SCHEMA_VERSION, presets: [preset('p1', 'A', { fontSize: 1 })] }));
  assert.equal(hasCode(invalid, 'out_of_range'), true);
  const dupName = deserializePresets(JSON.stringify({ version: SCHEMA_VERSION, presets: [preset('p1', 'A'), preset('p2', ' a ')] }));
  assert.equal(hasCode(dupName, 'duplicate_name'), true);
  const dupId = deserializePresets(JSON.stringify({ version: SCHEMA_VERSION, presets: [preset('p1', 'A'), preset('p1', 'B')] }));
  assert.equal(hasCode(dupId, 'duplicate_id'), true);
});
