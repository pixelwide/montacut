import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  BUILTIN_EFFECT_DEFINITIONS,
  createEffectRegistry,
  effectDefinitionToLayers,
} from '../src/modules/effect-registry.mjs';
import {
  effectStackCssFilter,
  effectStackVideoFilters,
  mergeStacks,
  normalizeEffectLayer,
  normalizeEffectStack,
} from '../src/modules/effect-stack.mjs';
import { createMvBeatPunchLayer, planMvBeatPunch } from '../src/modules/mv-beat-punch.mjs';
import { lockLut } from '../src/modules/lut-cube.mjs';

test('builtin registry definitions share the effect-stack layer contract used by UI, API, MCP, and recipes', async () => {
  const registry = await createEffectRegistry();
  for (const definition of BUILTIN_EFFECT_DEFINITIONS) {
    const instance = registry.apply(definition.id, {}, { instanceId: `fx-test-${definition.id.split('.').at(-1)}`, seed: 7 });
    const layers = effectDefinitionToLayers(instance);
    assert.equal(layers.length, definition.operations.length);
    for (const layer of layers) {
      // Rust EffectLayerInput / API / MCP accept only these top-level keys.
      const keys = Object.keys(layer).sort();
      assert.ok(keys.every((key) => ['bypass', 'enabled', 'id', 'kind', 'params', 'type'].includes(key)));
      for (const key of ['enabled', 'id', 'kind', 'params', 'type']) assert.ok(keys.includes(key));
      const normalized = normalizeEffectLayer(layer);
      const directParams = { ...layer.params };
      delete directParams.__fx01;
      const direct = normalizeEffectLayer({ ...layer, params: directParams });
      assert.deepEqual(effectStackVideoFilters([normalized]), effectStackVideoFilters([direct]));
      assert.deepEqual(effectStackCssFilter([normalized]), effectStackCssFilter([direct]));
      assert.ok(effectStackVideoFilters([normalized]).length > 0, `${definition.id} must render through an existing primitive`);
      const roundtrip = JSON.parse(JSON.stringify(normalizeEffectStack([normalized])));
      assert.deepEqual(roundtrip[0].params.__fx01, layer.params.__fx01);
      assert.deepEqual(effectStackVideoFilters(roundtrip), effectStackVideoFilters([normalized]));
    }
  }
});

test('registry commands preserve MV01 beat punch and legacy/FX02 LUT layers when merged or copied', async () => {
  const registry = await createEffectRegistry();
  const plan = planMvBeatPunch({
    beats: [{ beat_id: 'b1', frame: 5, is_downbeat: true, energy: 1 }],
    fps: 30,
    clipStartFrame: 0,
    clipEndFrame: 90,
    intensity: 0.55,
    frequency: 0.5,
  });
  const mvLayer = createMvBeatPunchLayer(plan, { id: 'mv-beat-punch-c1' });
  const legacyLut = { id: 'fx-lut-legacy', kind: 'video', type: 'lut', enabled: true, bypass: false, params: { file: 'look.cube' } };
  const warmCube = await readFile(new URL('../luts/fx02-warm-film-17.cube', import.meta.url), 'utf8');
  const lockedParams = lockLut({ content: warmCube, file: 'warm.cube', strength: 0.5, mode: 'color' });
  const lockedLut = {
    id: 'fx-lut-locked', kind: 'video', type: 'lut', enabled: true, bypass: false,
    params: lockedParams,
  };
  const existing = normalizeEffectStack([mvLayer, legacyLut, lockedLut]);
  const applied = registry.command({
    type: 'effects.apply', clipId: 'c1', effectId: 'montacut.primitive.grain',
    parameters: { strength: 0.5 }, seed: 11, instanceId: 'fx-grain-c1', currentStack: existing,
  });
  const merged = normalizeEffectStack(applied.command.SetClipEffects.effects);
  assert.deepEqual(merged.map((layer) => layer.type), ['mvBeatPunch', 'lut', 'lut', 'grain']);
  assert.deepEqual(merged[0], normalizeEffectLayer(mvLayer));
  assert.deepEqual(merged[1].params, legacyLut.params);
  assert.deepEqual(merged[2].params, lockedLut.params);
  const filters = effectStackVideoFilters(merged);
  assert.ok(filters.some((filter) => filter.startsWith("zoompan=z='")));
  assert.ok(filters.includes('lut3d=file=look.cube'));
  assert.ok(filters.some((filter) => new RegExp(`^lut3d=file=${lockedParams.hash}-s[0-9a-f]{16}\\.cube:interp=trilinear$`).test(filter)));
  assert.ok(filters.some((filter) => filter.startsWith('geq=r=') && filter.includes('+11*0.017')));
  const projectRoundtrip = JSON.parse(JSON.stringify({ timeline: { clips: [{ clip_id: 'c1', effects: merged }] } }));
  assert.deepEqual(projectRoundtrip.timeline.clips[0].effects[2].params, lockedParams);
  assert.deepEqual(effectStackVideoFilters(projectRoundtrip.timeline.clips[0].effects), filters);

  const copiedExisting = mergeStacks([{ id: 'fx-other', kind: 'video', type: 'color', params: { brightness: 0 } }], existing, 'append');
  assert.deepEqual(copiedExisting.slice(1).map((layer) => layer.type), existing.map((layer) => layer.type));
  assert.deepEqual(copiedExisting.slice(1).map((layer) => layer.params), existing.map((layer) => layer.params));
  assert.deepEqual(effectStackVideoFilters(copiedExisting.slice(1)), effectStackVideoFilters(existing));

  const pasted = mergeStacks(existing, applied.command.SetClipEffects.effects.slice(-1), 'append');
  assert.equal(pasted.length, 4);
  assert.notEqual(pasted[3].params.__fx01.instanceId, 'fx-grain-c1');
  assert.deepEqual(pasted.slice(0, 3), existing);

  const removed = registry.command({
    type: 'effects.remove', clipId: 'c1', instanceId: 'fx-grain-c1', currentStack: merged,
  });
  assert.deepEqual(normalizeEffectStack(removed.command.SetClipEffects.effects), existing);
});

test('copied declarative effect avoids id collisions and updates only its own instance layers', async () => {
  const sample = JSON.parse(await readFile(new URL('../src/effects/local/creator-soft-film.effect.json', import.meta.url), 'utf8'));
  const registry = await createEffectRegistry([sample]);
  const sourceInstance = registry.apply(sample.id, {}, { instanceId: 'fx-source', seed: 5 });
  const source = effectDefinitionToLayers(sourceInstance);
  const existing = normalizeEffectStack([{ id: 'fx-source-copy-2', kind: 'video', type: 'color', params: { brightness: 0.2 } }]);
  const pasted = mergeStacks(existing, source, 'append');
  assert.equal(new Set(pasted.map((layer) => layer.id)).size, pasted.length);
  assert.deepEqual(pasted[0], existing[0]);
  const copied = pasted.slice(1);
  const pastedInstanceId = copied[0].params.__fx01.instanceId;
  assert.ok(copied.every((layer) => layer.params.__fx01.instanceId === pastedInstanceId));
  const current = registry.apply(sample.id, {}, { instanceId: pastedInstanceId, seed: 5 });
  const updated = registry.command({
    type: 'effects.update', clipId: 'c1', parameters: { intensity: 0.7 }, currentStack: pasted,
  }, current);
  const effects = updated.command.SetClipEffects.effects;
  assert.deepEqual(effects[0], existing[0]);
  assert.deepEqual(effects.map((layer) => layer.id), pasted.map((layer) => layer.id));
  assert.equal(effects[1].params.strength, 0.7);
  assert.equal(effects[2].params.strength, 0.42);

  const legacyCopiedId = [...pasted];
  legacyCopiedId[2] = { ...legacyCopiedId[2], id: legacyCopiedId[2].id + '-legacy' };
  const updatedLegacyIds = registry.command({
    type: 'effects.update', clipId: 'c1', parameters: { intensity: 0.2 }, currentStack: legacyCopiedId,
  }, current).command.SetClipEffects.effects;
  assert.deepEqual(updatedLegacyIds[0], existing[0]);
  assert.equal(updatedLegacyIds[2].id, legacyCopiedId[2].id);
  assert.equal(updatedLegacyIds[1].params.strength, 0.2);
  assert.equal(updatedLegacyIds[2].params.strength, 0.12);
});

test('legacy project layers keep their exact serialized shape without registry metadata', () => {
  const legacy = { id: 'fx-old', kind: 'video', type: 'color', enabled: true, bypass: false, params: { brightness: 0.2, contrast: 0.1 } };
  const normalized = normalizeEffectLayer(legacy);
  assert.deepEqual(Object.keys(normalized).sort(), ['bypass', 'enabled', 'id', 'kind', 'params', 'type']);
  assert.deepEqual(normalized, legacy);
  assert.deepEqual(mergeStacks([legacy], [], 'append'), [legacy]);
  const replaced = mergeStacks([], [legacy], 'replace');
  assert.equal(replaced.length, 1);
  assert.notEqual(replaced[0].id, legacy.id);
  assert.deepEqual({ ...replaced[0], id: legacy.id }, legacy);
});
