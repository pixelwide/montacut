import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import {
  createEffectRegistry, effectDefinitionToLayers, validateEffectDefinition,
} from '../src/modules/effect-registry.mjs';
import { registerEffectPack, validateEffectPackManifest } from '../src/modules/effect-pack.mjs';
import { effectStackCssFilter, effectStackVideoFilters, normalizeEffectStack } from '../src/modules/effect-stack.mjs';

const presetsDir = new URL('../src/effects/presets/', import.meta.url);
async function loadPresets() {
  const files = (await readdir(presetsDir)).filter((f) => f.endsWith('.effect.json')).sort();
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(new URL(f, presetsDir), 'utf8'))));
}

test('built-in free presets validate with localized name, description, category, tier', async () => {
  const presets = await loadPresets();
  assert.equal(presets.length, 10);
  for (const preset of presets) {
    assert.deepEqual(validateEffectDefinition(preset), [], preset.id);
    assert.equal(preset.tier, 'free', preset.id);
    assert.ok(preset.category, preset.id);
    for (const locale of ['ko', 'en', 'ja']) {
      assert.ok(preset.name[locale].trim(), preset.id + ' name ' + locale);
      assert.ok(preset.description[locale].trim(), preset.id + ' description ' + locale);
    }
    assert.ok(preset.parameters.intensity, preset.id + ' intensity');
  }
  const bad = structuredClone(presets[0]);
  bad.tier = 'premium';
  assert.ok(validateEffectDefinition(bad).some((e) => e.code === 'INVALID_TIER'));
  bad.tier = 'free'; bad.description = { ko: '설명' };
  assert.ok(validateEffectDefinition(bad).some((e) => e.code === 'INVALID_LABELS'));
});

test('presets apply, scale by intensity, stay neutral at zero, and remove as one group', async () => {
  const presets = await loadPresets();
  const registry = await createEffectRegistry(presets);
  const listed = registry.list({ locale: 'en', kind: 'video' }).filter((x) => x.id.startsWith('montacut.preset.'));
  assert.equal(listed.length, 10);
  assert.ok(listed.every((x) => x.description && x.tier === 'free' && x.category));

  for (const preset of presets) {
    const applied = registry.command({
      type: 'effects.apply', clipId: 'clip-1', effectId: preset.id,
      instanceId: 'fx-preset', currentStack: [],
    });
    const layers = applied.command.SetClipEffects.effects;
    assert.equal(layers.length, preset.operations.length, preset.id);
    assert.ok(effectStackVideoFilters(layers).length > 0, preset.id + ' default filters');
    assert.ok(effectStackCssFilter(layers).length > 0, preset.id + ' preview css');

    // Intensity 0 must be neutral: no grain/glow/vignette/style filters and
    // identity color/lift-gamma-gain/blur/sharpen parameters.
    const zero = effectDefinitionToLayers(registry.apply(preset.id, { intensity: 0 }, { instanceId: 'fx-zero' }));
    for (const layer of zero) {
      const p = layer.params;
      if (layer.type === 'color') assert.deepEqual([p.brightness, p.contrast, p.saturation, p.temperature, p.tint], [0, 0, 0, 0, 0], preset.id);
      if (layer.type === 'liftGammaGain') {
        assert.deepEqual([p.liftR, p.liftG, p.liftB], [0, 0, 0], preset.id);
        assert.deepEqual([p.gammaR, p.gammaG, p.gammaB, p.gainR, p.gainG, p.gainB], [1, 1, 1, 1, 1, 1], preset.id);
      }
      if (['grain', 'glow', 'halation', 'style'].includes(layer.type)) assert.equal(p.strength, 0, preset.id + ' ' + layer.type);
      if (layer.type === 'vignette') assert.equal(p.amount, 0, preset.id);
      if (layer.type === 'blur') assert.equal(p.radius, 0, preset.id);
      if (layer.type === 'sharpen') assert.equal(p.amount, 0, preset.id);
    }
    const zeroFilters = effectStackVideoFilters(zero).join(',');
    assert.ok(!/geq|noise=|blend|hue=s=|vignette/.test(zeroFilters), preset.id + ' zero filters: ' + zeroFilters);

    // Update intensity through the same command path, then remove the group.
    const updated = registry.command({
      type: 'effects.update', clipId: 'clip-1', effectId: preset.id,
      parameters: { intensity: 0.5 }, currentStack: layers,
    }, applied.instance);
    assert.equal(updated.instance.parameters.intensity, 0.5, preset.id);
    assert.equal(updated.command.SetClipEffects.effects.length, layers.length, preset.id);
    const removed = registry.command({
      type: 'effects.remove', clipId: 'clip-1', instanceId: 'fx-preset',
      currentStack: updated.command.SetClipEffects.effects,
    });
    assert.deepEqual(removed.command.SetClipEffects.effects, [], preset.id);

    // Save/resume: layers survive a JSON round-trip and normalization.
    const resumed = normalizeEffectStack(JSON.parse(JSON.stringify(layers)));
    assert.deepEqual(resumed.map((l) => l.type), layers.map((l) => l.type), preset.id);
    assert.equal(resumed[0].params.__fx01.effectId, preset.id);
    assert.deepEqual(effectStackVideoFilters(resumed), effectStackVideoFilters(layers), preset.id);
  }
});

test('P98 quality recovery keeps fine grain and restrained looks without adding operations', async () => {
  const presets = Object.fromEntries((await loadPresets()).map((preset) => [preset.id.split('.').at(-1), preset]));
  const operation = (id, op) => presets[id].operations.find((entry) => entry.op === op)?.params;
  for (const id of ['wedding-soft', 'vintage-8mm', 'old-tv', 'cinematic-teal-orange', 'mv-punch']) {
    assert.equal(presets[id].version, '1.0.1', id);
  }
  assert.equal(presets['neon-glow'].version, '1.0.2'); // P98 re-judge retune
  assert.ok(!presets['wedding-soft'].operations.some((entry) => entry.op === 'blur'));
  assert.ok(!presets['vintage-8mm'].operations.some((entry) => entry.op === 'blur'));
  assert.equal(operation('vintage-8mm', 'grain').size, 0.25); // engine maps this to round(size * 4) = 1 px cells
  assert.equal(operation('vintage-8mm', 'grain').strength.scale, 0.22);
  assert.equal(operation('vintage-8mm', 'grain').chroma, 0.15);
  assert.equal(operation('old-tv', 'blur').radius.scale, 0.4);
  assert.equal(operation('old-tv', 'grain').strength.scale, 0.18);
  assert.equal(operation('old-tv', 'grain').chroma, 0.4);
  assert.equal(operation('old-tv', 'color').saturation.scale, -0.15);
  assert.equal(operation('neon-glow', 'color').saturation.scale, 0);
  assert.equal(operation('neon-glow', 'style').strength.scale, 0.2);
  assert.equal(operation('neon-glow', 'glow').threshold, 0.6);
  assert.equal(operation('neon-glow', 'glow').strength.scale, 1.1);
  assert.equal(operation('neon-glow', 'halation').strength.scale, 0.45);
  assert.equal(operation('neon-glow', 'halation').threshold, 0.8); // keep pink bloom off skin
  assert.equal(operation('mv-punch', 'sharpen').amount.scale, 0.8);
  assert.deepEqual(
    (await loadPresets()).filter((preset) => ['natural-film', 'mono-classic', 'shorts-pop', 'documentary'].includes(preset.id.split('.').at(-1))).map((preset) => [preset.id, preset.version]),
    ['documentary', 'mono-classic', 'natural-film', 'shorts-pop'].map((id) => [`montacut.preset.${id}`, '1.0.0']),
  );
});

test('paid pack seat denies without a license verifier and registers when approved', async () => {
  const definition = {
    schemaVersion: 1, id: 'example.preset.paid-look', version: '1.0.0', kind: 'video',
    name: { ko: '유료 룩', en: 'Paid Look', ja: '有料ルック' },
    description: { ko: '설명', en: 'Description', ja: '説明' },
    category: 'cinematic', tier: 'paid',
    parameters: { intensity: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.8, label: { ko: '강도', en: 'Intensity', ja: '強度' } } },
    operations: [{ op: 'color', params: { saturation: { param: 'intensity', scale: 0.3 } } }],
  };
  const manifest = {
    packId: 'example.pack.looks', version: '1.0.0', tier: 'paid',
    name: { ko: '룩 팩', en: 'Looks Pack', ja: 'ルックパック' },
    effects: [definition.id],
  };
  assert.deepEqual(validateEffectPackManifest(manifest), []);
  assert.ok(validateEffectPackManifest({ ...manifest, tier: 'premium' }).some((e) => e.code === 'INVALID_TIER'));

  const deniedRegistry = await createEffectRegistry([]);
  const denied = await registerEffectPack(deniedRegistry, manifest, [definition]);
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'LICENSE_REQUIRED');
  assert.ok(!deniedRegistry.list().some((x) => x.id === definition.id));

  const approvedRegistry = await createEffectRegistry([], {
    verifyLicense: async ({ pack }) => pack?.packId === manifest.packId,
  });
  const approved = await registerEffectPack(approvedRegistry, manifest, [definition]);
  assert.equal(approved.ok, true);
  assert.deepEqual(approved.registered, [definition.id]);
  assert.equal(approvedRegistry.describe(definition.id).tier, 'paid');

  // Direct registration of a paid definition is denied at the registry boundary.
  await assert.rejects(
    deniedRegistry.register(definition, { source: 'local' }),
    (error) => error.code === 'LICENSE_REQUIRED',
  );
  assert.ok(!deniedRegistry.list().some((x) => x.id === definition.id));
  await assert.rejects(
    deniedRegistry.register(definition, { source: 'local', licensed: true }),
    (error) => error.code === 'LICENSE_REQUIRED',
  );
  // Even on a verifier-configured registry, a paid definition outside an
  // approved pack context is denied.
  await assert.rejects(
    approvedRegistry.register({ ...definition, id: 'example.preset.other-paid' }, { source: 'local' }),
    (error) => error.code === 'LICENSE_REQUIRED',
  );

  // Re-registering an installed pack fails preflight without partial state.
  const again = await registerEffectPack(approvedRegistry, manifest, [definition]);
  assert.equal(again.ok, false);
  assert.equal(again.code, 'DUPLICATE_ID');
  assert.equal(approvedRegistry.list().filter((x) => x.id === definition.id).length, 1);

  const mismatch = await registerEffectPack(await createEffectRegistry([]), { ...manifest, tier: 'free' }, [definition]);
  assert.equal(mismatch.code, 'TIER_MISMATCH');
});
