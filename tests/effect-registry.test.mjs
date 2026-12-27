import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  EffectRegistry,
  EFFECT_DEFINITION_SCHEMA_VERSION,
  createEffectInstance,
  effectDefinitionToLayers,
  createEffectRegistry,
  validateEffectDefinition,
} from '../src/modules/effect-registry.mjs';
import { effectStackVideoFilters, mergeStacks, normalizeEffectStack } from '../src/modules/effect-stack.mjs';

const definition = {
  schemaVersion: 1,
  id: 'maker.soft-film',
  version: '1.0.0',
  kind: 'video',
  name: { ko: '부드러운 필름', en: 'Soft Film', ja: 'ソフトフィルム' },
  parameters: {
    intensity: {
      type: 'number', min: 0, max: 1, step: 0.01, default: 0.4,
      label: { ko: '강도', en: 'Intensity', ja: '強度' },
    },
    tint: {
      type: 'enum', values: ['warm', 'neutral'], default: 'warm',
      label: { ko: '색조', en: 'Tint', ja: '色調' },
      options: [
        { value: 'warm', label: { ko: '따뜻함', en: 'Warm', ja: '暖色' } },
        { value: 'neutral', label: { ko: '중립', en: 'Neutral', ja: '中立' } },
      ],
    },
    enabled: { type: 'boolean', default: true, label: { ko: '그레인', en: 'Grain', ja: '粒子' } },
  },
  operations: [
    { op: 'grain', params: { strength: { param: 'intensity' }, enabled: { param: 'enabled' } } },
    { op: 'style', params: { style: '필름', strength: { param: 'intensity', scale: 0.5 } } },
  ],
};

test('effect definitions validate schema, localized labels, and supported operations', () => {
  assert.equal(EFFECT_DEFINITION_SCHEMA_VERSION, 1);
  assert.deepEqual(validateEffectDefinition(definition), []);
  assert.ok(validateEffectDefinition({ ...definition, id: '../escape' }).some((e) => e.code === 'INVALID_ID'));
  assert.ok(validateEffectDefinition({ ...definition, operations: [{ op: 'shell', command: 'x' }] }).some((e) => e.code === 'UNSUPPORTED_OPERATION'));
  assert.ok(validateEffectDefinition({ ...definition, operations: [{ op: 'lut', params: { file: '/tmp/secret.cube' } }] }).some((e) => e.code === 'INVALID_VALUE'));
  assert.ok(validateEffectDefinition({ ...definition, parameters: { x: { type: 'number', min: 0, max: 1, default: 9, label: { ko: 'X' } } } }).some((e) => e.code === 'INVALID_DEFAULT'));
});

test('registry lists, describes, validates, and rejects duplicate definitions deterministically', async () => {
  const registry = new EffectRegistry();
  const registered = await registry.register(definition, { source: 'local' });
  assert.equal(registered.definitionHash, 'sha256:' + registered.definitionHash.slice(7));
  assert.match(registered.definitionHash, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(registry.list({ locale: 'ja' }).map((item) => item.name), ['ソフトフィルム']);
  assert.equal(registry.describe(definition.id, 'en').parameters.intensity.label, 'Intensity');
  assert.deepEqual(registry.validate(definition.id, { intensity: 4, tint: 'blue' }).errors.map((e) => e.code), ['OUT_OF_RANGE', 'INVALID_OPTION']);
  await assert.rejects(registry.register(definition), (error) => error.code === 'DUPLICATE_ID');
  const other = new EffectRegistry();
  assert.equal((await other.register(structuredClone(definition))).definitionHash, registered.definitionHash);
});

test('declarative instance compiles to existing ordered primitives with fixed seed and definition lock', async () => {
  const registry = new EffectRegistry();
  const registered = await registry.register(definition, { source: 'local' });
  const instance = registry.apply(definition.id, { intensity: 0.8, tint: 'warm', enabled: false }, { instanceId: 'fx-01', seed: 31415 });
  const instanceBase = { ...instance }; delete instanceBase.definition;
  assert.deepEqual(instanceBase, createEffectInstance(registered, { intensity: 0.8, tint: 'warm', enabled: false }, { instanceId: 'fx-01', seed: 31415 }));
  const layers = effectDefinitionToLayers(instance);
  assert.deepEqual(layers.map((layer) => layer.type), ['grain', 'style']);
  assert.equal(layers[0].params.strength, 0.8);
  assert.equal(layers[0].enabled, false);
  assert.equal(layers[1].params.strength, 0.4);
  assert.ok(layers.every((layer) => layer.params.__fx01.effectId === definition.id && layer.params.__fx01.definitionHash === registered.definitionHash && layer.params.__fx01.seed === 31415));
});

test('JSON-only creator sample registers and renders through existing video primitives', async () => {
  const sample = JSON.parse(await readFile(new URL('../src/effects/local/creator-soft-film.effect.json', import.meta.url), 'utf8'));
  const registry = await createEffectRegistry([sample]);
  const info = registry.describe(sample.id);
  assert.equal(info.name, '제작자 샘플 · 은은한 필름');
  assert.equal(info.parameters.look.type, 'enum');
  assert.equal(info.parameters.grainEnabled.type, 'boolean');
  const instance = registry.apply(sample.id, { intensity: 0.5, look: '필름', grainEnabled: true }, { instanceId: 'sample-1', seed: 23 });
  const layers = normalizeEffectStack(effectDefinitionToLayers(instance));
  const filters = effectStackVideoFilters(layers);
  assert.deepEqual(layers.map((layer) => layer.type), ['style', 'grain']);
  assert.ok(filters.some((filter) => filter.includes('noise=alls=9')));
  assert.ok(filters.some((filter) => filter.includes('noise=alls=18')));
  assert.ok(layers.every((layer) => layer.params.__fx01.definitionHash === instance.definitionHash && layer.params.__fx01.seed === 23));
  const disabled = effectDefinitionToLayers(registry.apply(sample.id, { intensity: 0.5, grainEnabled: false }, { instanceId: 'sample-2', seed: 23 }));
  assert.equal(disabled[1].enabled, false);
});

test('registry command facade shares the same validated edit operations for AI and UI callers', async () => {
  const registry = new EffectRegistry();
  await registry.register(definition, { source: 'local' });
  const added = registry.command({ type: 'effects.apply', clipId: 'c1', effectId: definition.id, parameters: { intensity: 0.5 }, seed: 11 });
  assert.equal(added.command.SetClipEffects.clip_id, 'c1');
  assert.equal(added.command.SetClipEffects.effects.length, 2);
  const updated = registry.command({ type: 'effects.update', clipId: 'c1', instanceId: added.instance.instanceId, parameters: { intensity: 0.25 }, currentStack: added.command.SetClipEffects.effects }, added.instance);
  assert.equal(updated.instance.parameters.intensity, 0.25);
  assert.equal(updated.command.SetClipEffects.effects[0].params.strength, 0.25);
  assert.equal(updated.command.SetClipEffects.effects[0].params.__fx01.parameters.intensity, 0.25);
  assert.equal(registry.command({ type: 'effects.remove', clipId: 'c1', effectId: definition.id, instanceId: added.instance.instanceId, currentStack: effectDefinitionToLayers(added.instance) }).command.SetClipEffects.effects.length, 0);
  assert.throws(() => registry.command({ type: 'effects.apply', clipId: 'c1', effectId: definition.id, parameters: { intensity: 2 } }), (error) => error.code === 'INVALID_PARAMETERS');
});

test('pasted declarative effect gets a fresh instance lock and can be updated or removed as one unit', async () => {
  const registry = new EffectRegistry();
  await registry.register(definition);
  const instance = registry.apply(definition.id, { intensity: 0.3 }, { instanceId: 'fx-source', seed: 8 });
  const source = effectDefinitionToLayers(instance);
  const pasted = mergeStacks(source, source);
  const copied = pasted.slice(source.length);
  const pastedInstance = copied[0].params.__fx01.instanceId;
  assert.notEqual(pastedInstance, instance.instanceId);
  assert.ok(copied.every((layer) => layer.params.__fx01.instanceId === pastedInstance));
  const updated = registry.command({ type: 'effects.update', clipId: 'c1', parameters: { intensity: 0.6 }, currentStack: copied }, registry.apply(definition.id, { intensity: 0.3 }, { instanceId: pastedInstance, seed: 8 }));
  assert.deepEqual(updated.command.SetClipEffects.effects.map((layer) => layer.id), copied.map((layer) => layer.id));
  assert.equal(updated.command.SetClipEffects.effects[0].params.__fx01.parameters.intensity, 0.6);
  const removed = registry.command({ type: 'effects.remove', clipId: 'c1', effectId: definition.id, instanceId: pastedInstance, currentStack: copied });
  assert.equal(removed.command.SetClipEffects.effects.length, 0);
});
