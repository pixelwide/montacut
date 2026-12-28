import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  FX04_LAYER_TYPES,
  FX04_PRIMITIVE_SCHEMAS,
  FX04_TEMPORAL_PHASE_IDS,
  FX04_WAVEFORMS,
  fx04Schema,
  fx04Label,
  fx04ParamLabel,
  fx04DefaultParams,
  normalizeFx04Param,
  normalizeFx04Params,
  fx04SeededPhase,
  fx04TemporalValue,
  fx04TemporalValueExpr,
} from '../src/modules/fx04-primitives.mjs';
import {
  EFFECT_TEMPLATES,
  VIDEO_EFFECT_TYPES,
  createEffectLayer,
  effectStackVideoFilters,
  normalizeEffectStack,
  removeEffectLayer,
  setEffectLayerEnabled,
} from '../src/modules/effect-stack.mjs';
import {
  BUILTIN_EFFECT_DEFINITIONS,
  createEffectRegistry,
  effectDefinitionToLayers,
} from '../src/modules/effect-registry.mjs';

const REGISTRY_IDS = {
  scanlines: 'montacut.primitive.scanlines',
  rgbShift: 'montacut.primitive.rgb-shift',
  colorBleed: 'montacut.primitive.color-bleed',
  brightnessFlicker: 'montacut.primitive.brightness-flicker',
  jitter: 'montacut.primitive.jitter',
  pixelate: 'montacut.primitive.pixelate',
};

test('FX04 P0-B schemas define ranges, defaults, and ko/en/ja labels for every primitive', () => {
  assert.deepEqual([...FX04_LAYER_TYPES].sort(), [
    'brightnessFlicker', 'colorBleed', 'jitter', 'pixelate', 'rgbShift', 'scanlines',
  ]);
  for (const type of FX04_LAYER_TYPES) {
    const schema = fx04Schema(type);
    assert.ok(schema, `missing schema ${type}`);
    for (const locale of ['ko', 'en', 'ja']) {
      assert.ok(fx04Label(type, locale).trim().length > 0, `${type} label ${locale}`);
    }
    for (const [key, spec] of Object.entries(schema.params)) {
      for (const locale of ['ko', 'en', 'ja']) {
        assert.ok(fx04ParamLabel(type, key, locale).trim().length > 0, `${type}.${key} ${locale}`);
      }
      if (spec.type === 'number' || spec.type === 'integer') {
        assert.ok(Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.min < spec.max, `${type}.${key} range`);
        assert.ok(spec.default >= spec.min && spec.default <= spec.max, `${type}.${key} default`);
        assert.ok(Number.isFinite(spec.step) && spec.step > 0, `${type}.${key} step`);
        if (spec.type === 'integer') {
          assert.ok(Number.isInteger(spec.min) && Number.isInteger(spec.max) && Number.isInteger(spec.default), `${type}.${key} integer`);
        }
      }
      if (spec.type === 'enum') {
        assert.ok(Array.isArray(spec.values) && spec.values.includes(spec.default), `${type}.${key} enum default`);
        assert.equal(spec.options.length, spec.values.length, `${type}.${key} enum options`);
        for (const option of spec.options) {
          for (const locale of ['ko', 'en', 'ja']) assert.ok(option.label[locale].trim(), `${type}.${key}.${option.value} ${locale}`);
        }
      }
    }
    assert.ok(VIDEO_EFFECT_TYPES.includes(type), `${type} must be selectable in the video effect stack`);
    assert.equal(EFFECT_TEMPLATES[type].kind, 'video');
  }
  assert.deepEqual(FX04_WAVEFORMS, ['sine', 'square', 'random']);
});

test('FX04 parameter normalization clamps ranges, enums, and seeds deterministically', () => {
  const scan = normalizeFx04Params('scanlines', { spacing: 99, darkness: -2, softness: 3 });
  assert.deepEqual(scan, { spacing: 16, darkness: 0, softness: 1 });
  const rgb = normalizeFx04Params('rgbShift', { redX: 999, redY: -999, greenX: 1.6, greenY: -1.6, blueX: '3', blueY: 'bad' });
  assert.deepEqual(rgb, { redX: 50, redY: -50, greenX: 2, greenY: -2, blueX: 3, blueY: 0 });
  const bleed = normalizeFx04Params('colorBleed', { blur: 99, delay: -99 });
  assert.deepEqual(bleed, { blur: 12, delay: -24 });
  const flicker = normalizeFx04Params('brightnessFlicker', { amount: 4, frequency: 0, waveform: 'wobble', seed: 4294967297 });
  assert.deepEqual(flicker, { amount: 1, frequency: 0.1, waveform: 'sine', seed: 4294967295 });
  const jitter = normalizeFx04Params('jitter', { amplitudeX: -1, amplitudeY: 999, frequency: 99, seed: -5 });
  assert.deepEqual(jitter, { amplitudeX: 0, amplitudeY: 50, frequency: 30, seed: 0 });
  const pixelate = normalizeFx04Params('pixelate', { blockSize: 999 });
  assert.equal(pixelate.blockSize, 64);
  assert.equal(normalizeFx04Param('brightnessFlicker', 'waveform', 'square'), 'square');
  assert.equal(normalizeFx04Param('brightnessFlicker', 'waveform', 'bad'), 'sine');
});

test('FX04 layers stay non-destructive, roundtrip JSON, and disable/remove to original output', () => {
  let stack = [];
  const layers = [
    createEffectLayer({ type: 'scanlines', params: { spacing: 6, darkness: 0.4, softness: 0.3 } }),
    createEffectLayer({ type: 'rgbShift', params: { redX: 3, redY: 1, greenX: 0, greenY: 0, blueX: -3, blueY: -1 } }),
    createEffectLayer({ type: 'colorBleed', params: { blur: 5, delay: 3 } }),
    createEffectLayer({ type: 'brightnessFlicker', params: { amount: 0.2, frequency: 5, waveform: 'square', seed: 77 } }),
    createEffectLayer({ type: 'jitter', params: { amplitudeX: 6, amplitudeY: 4, frequency: 3, seed: 88 } }),
    createEffectLayer({ type: 'pixelate', params: { blockSize: 10 } }),
  ];
  for (const layer of layers) stack = [...stack, layer];
  const before = structuredClone(stack);
  const filters = effectStackVideoFilters(stack, { fps: 30 });
  assert.equal(filters.length, 6);
  assert.deepEqual(effectStackVideoFilters(structuredClone(stack), { fps: 30 }), filters);
  const roundtrip = JSON.parse(JSON.stringify(stack));
  assert.deepEqual(effectStackVideoFilters(roundtrip, { fps: 30 }), filters);
  assert.equal(stack[3].params.seed, 77, 'seed stored in layer params');
  assert.equal(roundtrip[3].params.seed, 77, 'seed survives JSON roundtrip');
  for (let i = 0; i < stack.length; i += 1) {
    const disabled = effectStackVideoFilters(setEffectLayerEnabled(stack, stack[i].id, false), { fps: 30 });
    assert.equal(disabled.length, filters.length - 1, `${stack[i].type} disable removes its filter`);
  }
  assert.deepEqual(removeEffectLayer(stack, stack[0].id).map((l) => l.type), layers.slice(1).map((l) => l.type));
  assert.deepEqual(stack, before, 'operations never mutate the input stack');
  assert.deepEqual(normalizeEffectStack(stack), stack);
});

test('FX04 spatial filters carry scanline, RGB shift, color bleed, and pixelate controls deterministically', () => {
  const scan = effectStackVideoFilters([createEffectLayer({ type: 'scanlines', params: { spacing: 4, darkness: 0.35, softness: 0.25 } })])[0];
  assert.match(scan, /^geq=r='clip\(r\(X,Y\)\*\(1-0\.350000\*clip\(1-min\(mod\(Y,4\),4-mod\(Y,4\)\)\/0\.875000,0,1\)\)/);
  assert.notEqual(scan, effectStackVideoFilters([createEffectLayer({ type: 'scanlines', params: { spacing: 5, darkness: 0.35, softness: 0.25 } })])[0]);
  assert.notEqual(scan, effectStackVideoFilters([createEffectLayer({ type: 'scanlines', params: { spacing: 4, darkness: 0.6, softness: 0.25 } })])[0]);
  assert.notEqual(scan, effectStackVideoFilters([createEffectLayer({ type: 'scanlines', params: { spacing: 4, darkness: 0.35, softness: 0.8 } })])[0]);
  assert.deepEqual(effectStackVideoFilters([createEffectLayer({ type: 'scanlines', params: { darkness: 0 } })]), []);

  const shift = effectStackVideoFilters([createEffectLayer({ type: 'rgbShift', params: { redX: 3, redY: 1, greenX: 0, greenY: 0, blueX: -3, blueY: -1 } })])[0];
  assert.equal(shift, 'rgbashift=rh=3:rv=1:gh=0:gv=0:bh=-3:bv=-1:edge=smear');
  assert.deepEqual(effectStackVideoFilters([createEffectLayer({ type: 'rgbShift', params: { redX: 0, redY: 0, greenX: 0, greenY: 0, blueX: 0, blueY: 0 } })]), []);

  const bleed = effectStackVideoFilters([createEffectLayer({ type: 'colorBleed', params: { blur: 2, delay: 1 } })])[0];
  assert.match(bleed, /^geq=r='/);
  assert.ok(bleed.includes('0.2126*r(X,Y)+0.7152*g(X,Y)+0.0722*b(X,Y)'));
  assert.ok(bleed.includes('/9,0,255)'));
  assert.notEqual(bleed, effectStackVideoFilters([createEffectLayer({ type: 'colorBleed', params: { blur: 3, delay: 1 } })])[0]);
  assert.notEqual(bleed, effectStackVideoFilters([createEffectLayer({ type: 'colorBleed', params: { blur: 2, delay: -1 } })])[0]);
  assert.deepEqual(effectStackVideoFilters([createEffectLayer({ type: 'colorBleed', params: { blur: 0, delay: 0 } })]), []);

  const pixel = effectStackVideoFilters([createEffectLayer({ type: 'pixelate', params: { blockSize: 8 } })])[0];
  assert.equal(pixel, 'pixelize=w=8:h=8:mode=avg');
  assert.deepEqual(effectStackVideoFilters([createEffectLayer({ type: 'pixelate', params: { blockSize: 1 } })]), []);
});

test('FX04 temporal filters share a seeded frame expression and stay reproducible', () => {
  const flicker = (params, context = { fps: 30 }) => effectStackVideoFilters([createEffectLayer({ type: 'brightnessFlicker', params })], context)[0];
  const jitter = (params, context = { fps: 30 }) => effectStackVideoFilters([createEffectLayer({ type: 'jitter', params })], context)[0];

  const f1 = flicker({ amount: 0.2, frequency: 4, waveform: 'sine', seed: 11 });
  assert.match(f1, /^geq=r='clip\(r\(X,Y\)\*\(1\+0\.200000\*\(0\.6\*sin\(\(2\*PI\*4\.000000\*N\/30\.000000\)/);
  assert.equal(f1, flicker({ amount: 0.2, frequency: 4, waveform: 'sine', seed: 11 }));
  assert.notEqual(f1, flicker({ amount: 0.2, frequency: 4, waveform: 'sine', seed: 12 }));
  assert.notEqual(f1, flicker({ amount: 0.2, frequency: 4, waveform: 'square', seed: 11 }));
  assert.notEqual(f1, flicker({ amount: 0.2, frequency: 4, waveform: 'random', seed: 11 }));
  assert.notEqual(f1, flicker({ amount: 0.2, frequency: 4, waveform: 'sine', seed: 11 }, { fps: 24 }));
  assert.deepEqual(effectStackVideoFilters([createEffectLayer({ type: 'brightnessFlicker', params: { amount: 0 } })]), []);
  const square = flicker({ amount: 0.2, frequency: 4, waveform: 'square', seed: 11 });
  assert.ok(square.includes('if(gte(sin(') && square.includes(',1,-1)'));
  const random = flicker({ amount: 0.2, frequency: 4, waveform: 'random', seed: 11 });
  assert.ok(random.includes('floor(N*4.000000/30.000000)') && random.includes('43758.5453'));

  const j1 = jitter({ amplitudeX: 4, amplitudeY: 3, frequency: 4, seed: 11 });
  assert.ok(j1.includes('floor(4.000000*(') && j1.includes('clip(X-(') && j1.includes('clip(Y-('));
  assert.equal(j1, jitter({ amplitudeX: 4, amplitudeY: 3, frequency: 4, seed: 11 }));
  assert.notEqual(j1, jitter({ amplitudeX: 4, amplitudeY: 3, frequency: 4, seed: 12 }));
  assert.notEqual(j1, jitter({ amplitudeX: 5, amplitudeY: 3, frequency: 4, seed: 11 }));
  assert.notEqual(j1, jitter({ amplitudeX: 4, amplitudeY: 3, frequency: 4, seed: 11 }, { fps: 24 }));
  assert.ok(j1.includes('N'));
  assert.deepEqual(effectStackVideoFilters([createEffectLayer({ type: 'jitter', params: { amplitudeX: 0, amplitudeY: 0 } })]), []);

  const v0 = fx04TemporalValue(11, FX04_TEMPORAL_PHASE_IDS.brightnessFlicker, 0, 4, 30, 'sine');
  assert.equal(v0, fx04TemporalValue(11, FX04_TEMPORAL_PHASE_IDS.brightnessFlicker, 0, 4, 30, 'sine'));
  assert.notEqual(v0, fx04TemporalValue(12, FX04_TEMPORAL_PHASE_IDS.brightnessFlicker, 0, 4, 30, 'sine'));
  assert.notEqual(v0, fx04TemporalValue(11, FX04_TEMPORAL_PHASE_IDS.brightnessFlicker, 1, 4, 30, 'sine'));
  assert.ok(Math.abs(fx04TemporalValue(11, 1, 3, 4, 30, 'square')) === 1);
  assert.notEqual(
    fx04TemporalValue(11, 1, 0, 4, 30, 'random'),
    fx04TemporalValue(11, 1, 8, 4, 30, 'random'),
  );
  assert.equal(fx04SeededPhase(11, 2), fx04SeededPhase(11, 2));
  assert.ok(fx04TemporalValueExpr(11, 1, 4, 30, 'sine').includes('N'));
});

test('FX04 builtin registry definitions expose localized schemas and preserve seeded temporal layers', async () => {
  const registry = await createEffectRegistry();
  for (const type of FX04_LAYER_TYPES) {
    const id = REGISTRY_IDS[type];
    for (const locale of ['ko', 'en', 'ja']) {
      const info = registry.describe(id, locale);
      assert.ok(info.name.trim().length > 0);
      for (const param of Object.values(info.parameters)) assert.ok(param.label.trim().length > 0);
    }
    const instance = registry.apply(id, {}, { instanceId: `fx-${type}`, seed: 21 });
    const layers = effectDefinitionToLayers(instance);
    assert.ok(effectStackVideoFilters(layers, { fps: 30 }).length > 0, `${id} renders`);
  }
  const flickerDefault = effectDefinitionToLayers(registry.apply('montacut.primitive.brightness-flicker', { amount: 0.3 }, { instanceId: 'fx-flicker-seed', seed: 33 }))[0];
  assert.equal(flickerDefault.params.seed, 33);
  const flickerMetaFilter = effectStackVideoFilters([flickerDefault], { fps: 30 })[0];
  assert.notEqual(flickerMetaFilter, effectStackVideoFilters([createEffectLayer({ type: 'brightnessFlicker', params: { amount: 0.3, frequency: 4, waveform: 'sine', seed: 34 } })], { fps: 30 })[0]);
  assert.equal(flickerMetaFilter, effectStackVideoFilters([createEffectLayer({ type: 'brightnessFlicker', params: { amount: 0.3, frequency: 4, waveform: 'sine', seed: 33 } })], { fps: 30 })[0]);

  const explicitZero = effectDefinitionToLayers(registry.apply('montacut.primitive.jitter', { amplitudeX: 4, amplitudeY: 3, frequency: 4, seed: 0 }, { instanceId: 'fx-jitter-zero', seed: 33 }))[0];
  assert.equal(explicitZero.params.seed, 0);
  assert.equal(
    effectStackVideoFilters([explicitZero], { fps: 30 })[0],
    effectStackVideoFilters([createEffectLayer({ type: 'jitter', params: { amplitudeX: 4, amplitudeY: 3, frequency: 4, seed: 0 } })], { fps: 30 })[0],
  );

  const applied = registry.command({
    type: 'effects.apply', clipId: 'c1', effectId: 'montacut.primitive.brightness-flicker',
    parameters: { amount: 0.25 }, seed: 44, instanceId: 'fx-flicker-update', currentStack: [],
  });
  const appliedLayer = applied.command.SetClipEffects.effects[0];
  assert.equal(appliedLayer.params.seed, 44);
  const updated = registry.command({
    type: 'effects.update', clipId: 'c1', parameters: { amount: 0.4 }, currentStack: applied.command.SetClipEffects.effects,
  }, applied.instance);
  assert.equal(updated.command.SetClipEffects.effects[0].params.seed, 44);

  const appliedZero = registry.command({
    type: 'effects.apply', clipId: 'c1', effectId: 'montacut.primitive.jitter',
    parameters: { amplitudeX: 4, amplitudeY: 3, frequency: 4, seed: 0 }, seed: 44, instanceId: 'fx-jitter-update-zero', currentStack: [],
  });
  const updatedZero = registry.command({
    type: 'effects.update', clipId: 'c1', parameters: { amplitudeX: 5 }, currentStack: appliedZero.command.SetClipEffects.effects,
  }, appliedZero.instance);
  assert.equal(updatedZero.command.SetClipEffects.effects[0].params.seed, 0);

  assert.equal(registry.validate('montacut.primitive.brightness-flicker', { waveform: 'bad' }).ok, false);
  assert.equal(registry.validate('montacut.primitive.rgb-shift', { redX: 51 }).ok, false);
  assert.equal(registry.validate('montacut.primitive.pixelate', { blockSize: 8 }).ok, true);
});

test('FX04 defaults are identical across schema, templates, registry, and recipe/API paths', async () => {
  const registry = await createEffectRegistry();
  for (const type of FX04_LAYER_TYPES) {
    const defaults = fx04DefaultParams(type);
    assert.deepEqual(EFFECT_TEMPLATES[type].params, defaults, `${type} template defaults`);
    const definition = BUILTIN_EFFECT_DEFINITIONS.find((d) => d.id === REGISTRY_IDS[type]);
    assert.ok(definition, `${type} builtin definition`);
    for (const [key, spec] of Object.entries(FX04_PRIMITIVE_SCHEMAS[type].params)) {
      assert.deepEqual(definition.parameters[key].default, spec.default, `${type}.${key} registry default`);
    }
    const direct = createEffectLayer({ type, params: {} });
    const reg = effectDefinitionToLayers(registry.apply(REGISTRY_IDS[type], {}, { instanceId: `fx-default-${type}` }))[0];
    const recipe = { id: `fx-recipe-${type}`, kind: 'video', type, enabled: true, params: defaults };
    assert.deepEqual(effectStackVideoFilters([direct], { fps: 30 }), effectStackVideoFilters([reg], { fps: 30 }), `${type} direct/registry defaults`);
    assert.deepEqual(effectStackVideoFilters([recipe], { fps: 30 }), effectStackVideoFilters([direct], { fps: 30 }), `${type} recipe defaults`);
  }
});

test('FX04 editor panel is schema-driven for P0-B primitives and localized enum options', async () => {
  const source = await readFile(new URL('../src/components/editor/EffectsPanel.svelte', import.meta.url), 'utf8');
  assert.ok(source.includes('fx04Schema'));
  assert.ok(source.includes('normalizeFx04Param'));
  assert.ok(source.includes('primitiveSchema'));
  assert.ok(source.includes("spec.type === 'enum'"));
  assert.ok(source.includes('row.schema.type === \'enum\''));
});
