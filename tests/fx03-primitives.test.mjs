import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  FX03_LAYER_TYPES,
  FX03_PRIMITIVE_SCHEMAS,
  FX03_DEFAULT_CURVE,
  fx03Schema,
  fx03Label,
  fx03ParamLabel,
  normalizeFx03Params,
  normalizeCurvePoints,
  normalizeHexColor,
  normalizeFx03Param,
  fx03DefaultParams,
  formatCurveCoord,
} from '../src/modules/fx03-primitives.mjs';
import {
  EFFECT_TEMPLATES,
  VIDEO_EFFECT_TYPES,
  createEffectLayer,
  effectStackVideoFilters,
  normalizeEffectStack,
  removeEffectLayer,
  setEffectLayerEnabled,
} from '../src/modules/effect-stack.mjs';
import { BUILTIN_EFFECT_DEFINITIONS, createEffectRegistry, effectDefinitionToLayers } from '../src/modules/effect-registry.mjs';

test('FX03 P0-A schemas define ranges, defaults, and ko/en/ja labels for every primitive', () => {
  assert.deepEqual([...FX03_LAYER_TYPES].sort(), ['curves', 'glow', 'grain', 'halation', 'liftGammaGain', 'vignette']);
  for (const type of FX03_LAYER_TYPES) {
    const schema = fx03Schema(type);
    assert.ok(schema, `missing schema ${type}`);
    for (const locale of ['ko', 'en', 'ja']) {
      assert.ok(fx03Label(type, locale).trim().length > 0, `${type} label ${locale}`);
    }
    for (const [key, spec] of Object.entries(schema.params)) {
      for (const locale of ['ko', 'en', 'ja']) {
        assert.ok(fx03ParamLabel(type, key, locale).trim().length > 0, `${type}.${key} ${locale}`);
      }
      if (spec.type === 'number' || spec.type === 'integer') {
        assert.ok(Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.min < spec.max, `${type}.${key} range`);
        assert.ok(spec.default >= spec.min && spec.default <= spec.max, `${type}.${key} default`);
        assert.ok(Number.isFinite(spec.step) && spec.step > 0, `${type}.${key} step`);
      }
      if (spec.type === 'points') {
        assert.ok(Array.isArray(spec.default) && spec.default.length >= 2);
      }
      if (spec.type === 'color') assert.match(spec.default, /^#[0-9a-f]{6}$/);
    }
    assert.ok(VIDEO_EFFECT_TYPES.includes(type), `${type} must be selectable in the video effect stack`);
    assert.equal(EFFECT_TEMPLATES[type].kind, 'video');
  }
  assert.ok(VIDEO_EFFECT_TYPES.includes('grain'));
});

test('FX03 parameter normalization clamps ranges, points, color, and seed deterministically', () => {
  const grain = normalizeFx03Params('grain', { strength: 9, size: -1, roughness: 0.4, luma: 2, chroma: -2, seed: 4294967297 });
  assert.equal(grain.strength, 1);
  assert.equal(grain.size, 0);
  assert.equal(grain.roughness, 0.4);
  assert.equal(grain.luma, 1);
  assert.equal(grain.chroma, 0);
  assert.equal(grain.seed, 4294967295);
  const points = normalizeCurvePoints('1/1 0/0 0.5/0.7 0.5/0.8');
  assert.deepEqual(points, [[0, 0], [0.5, 0.8], [1, 1]]);
  assert.equal(normalizeHexColor('#FF5A2E'), '#ff5a2e');
  assert.equal(normalizeHexColor('bad', '#ff5a2e'), '#ff5a2e');
  const vig = normalizeFx03Params('vignette', { amount: 5, midpoint: -1, roundness: 4, feather: 2 });
  assert.deepEqual({ amount: vig.amount, midpoint: vig.midpoint, roundness: vig.roundness, feather: vig.feather }, { amount: 1.5, midpoint: 0, roundness: 1, feather: 1 });
});

test('FX03 layers stay non-destructive, roundtrip JSON, and disable/remove to original output', () => {
  let stack = [];
  const layers = [
    createEffectLayer({ type: 'grain', params: { strength: 0.4, size: 0.6, roughness: 0.3, luma: 0.8, chroma: 0.25, seed: 77 } }),
    createEffectLayer({ type: 'liftGammaGain', params: { liftR: 0.1, gammaG: 1.2, gainB: 0.9 } }),
    createEffectLayer({ type: 'curves', params: { master: [[0, 0], [0.5, 0.6], [1, 1]] } }),
    createEffectLayer({ type: 'halation', params: { threshold: 0.6, radius: 8, strength: 0.5, color: '#ff5a2e' } }),
    createEffectLayer({ type: 'glow', params: { threshold: 0.5, radius: 10, strength: 0.4 } }),
    createEffectLayer({ type: 'vignette', params: { amount: 0.7, midpoint: 0.4, roundness: 0.3, feather: 0.6 } }),
  ];
  for (const layer of layers) stack = [...stack, layer];
  const before = structuredClone(stack);
  const filters = effectStackVideoFilters(stack);
  assert.equal(filters.length, 6);
  assert.deepEqual(effectStackVideoFilters(structuredClone(stack)), filters);
  const roundtrip = JSON.parse(JSON.stringify(stack));
  assert.deepEqual(effectStackVideoFilters(roundtrip), filters);
  assert.equal(stack[0].params.seed, 77, 'seed is stored in layer params');
  assert.equal(roundtrip[0].params.seed, 77, 'seed survives JSON roundtrip');
  for (let i = 0; i < stack.length; i += 1) {
    const disabled = effectStackVideoFilters(setEffectLayerEnabled(stack, stack[i].id, false));
    assert.equal(disabled.length, filters.length - 1, `${stack[i].type} disable removes its filter`);
  }
  assert.deepEqual(removeEffectLayer(stack, stack[0].id).map((l) => l.type), layers.slice(1).map((l) => l.type));
  assert.deepEqual(stack, before, 'operations never mutate the input stack');
  assert.deepEqual(normalizeEffectStack(stack), stack);
});

test('FX03 grain filter reflects size, roughness, luma/chroma separation, and fixed seed', () => {
  const base = createEffectLayer({ type: 'grain', params: { strength: 0.5, size: 0.2, roughness: 0.2, luma: 1, chroma: 0, seed: 11 } });
  const f = effectStackVideoFilters([base])[0];
  assert.match(f, /^geq=r=/);
  assert.ok(f.includes('+11*0.017'));
  assert.ok(!f.includes('floor(X/'), 'small grain size stays per-pixel, not mosaic cells');
  assert.ok(f.includes('1+0.200000*(abs'));
  const same = effectStackVideoFilters([createEffectLayer({ type: 'grain', params: { strength: 0.5, size: 0.2, roughness: 0.2, luma: 1, chroma: 0, seed: 11 } })])[0];
  assert.equal(f, same, 'same seed produces the same filter expression');
  const differentSeed = effectStackVideoFilters([createEffectLayer({ type: 'grain', params: { strength: 0.5, size: 0.2, roughness: 0.2, luma: 1, chroma: 0, seed: 12 } })])[0];
  assert.notEqual(f, differentSeed);
  const differentSize = effectStackVideoFilters([createEffectLayer({ type: 'grain', params: { strength: 0.5, size: 0.9, roughness: 0.2, luma: 1, chroma: 0, seed: 11 } })])[0];
  assert.notEqual(f, differentSize);
  assert.ok(differentSize.includes('floor(X/4)'));
  const chroma = effectStackVideoFilters([createEffectLayer({ type: 'grain', params: { strength: 0.5, size: 0.2, roughness: 0.2, luma: 0, chroma: 0.6, seed: 11 } })])[0];
  assert.notEqual(f, chroma);
  assert.ok(!chroma.includes('st(0,'), 'luma off drops the luma term');
  const roughness = effectStackVideoFilters([createEffectLayer({ type: 'grain', params: { strength: 0.5, size: 0.2, roughness: 0.9, luma: 1, chroma: 0, seed: 11 } })])[0];
  assert.notEqual(f, roughness);
  // Legacy strength-only layers keep the original noise filter path.
  assert.deepEqual(effectStackVideoFilters([{ id: 'fx-legacy-grain', kind: 'video', type: 'grain', enabled: true, params: { strength: 0.5 } }]), ['noise=alls=30:allf=t']);
});

test('FX03 lift/gamma/gain and curves filters carry control values deterministically', () => {
  const lgg = createEffectLayer({ type: 'liftGammaGain', params: { liftR: 0.12, liftG: 0.03, liftB: -0.05, gammaR: 1.2, gammaG: 1, gammaB: 0.9, gainR: 1.1, gainG: 1, gainB: 0.95 } });
  const f = effectStackVideoFilters([lgg])[0];
  assert.equal(f, 'colorbalance=rs=0.120:gs=0.030:bs=-0.050:rm=0.200:gm=0.000:bm=-0.100:rh=0.100:gh=0.000:bh=-0.050');
  const arr = effectStackVideoFilters([createEffectLayer({ type: 'liftGammaGain', params: { lift: [0.1, 0, -0.1], gamma: [1, 1.5, 1], gain: [1, 1, 1.2] } })])[0];
  assert.ok(arr.includes('rs=0.100') && arr.includes('bs=-0.100') && arr.includes('gm=0.500') && arr.includes('bh=0.200'));

  const curves = createEffectLayer({ type: 'curves', params: {
    master: [[0, 0], [0.25, 0.18], [0.75, 0.82], [1, 1]],
    red: [[0, 0], [0.5, 0.55], [1, 1]],
    green: [[0, 0], [1, 1]],
    blue: [[0, 0], [0.5, 0.45], [1, 1]],
  } });
  const cf = effectStackVideoFilters([curves])[0];
  assert.ok(cf.startsWith("curves=master='0/0 0.25/0.18 0.75/0.82 1/1'"));
  assert.ok(cf.includes("red='0/0 0.5/0.55 1/1'"));
  assert.ok(cf.endsWith(':interp=pchip'));
  assert.equal(cf, effectStackVideoFilters([createEffectLayer({ type: 'curves', params: curves.params })])[0]);
});

test('FX03 halation/glow use bright-pass blur screen composition and vignette supports extended controls', () => {
  const hal = effectStackVideoFilters([createEffectLayer({ type: 'halation', params: { threshold: 0.6, radius: 6, strength: 0.5, color: '#ff5a2e' } })])[0];
  assert.ok(hal.startsWith('format=gbrp,split=2[fx3_a][fx3_b];'));
  assert.ok(hal.includes('lutrgb='));
  assert.ok(hal.includes('gblur=sigma=6.000000'));
  assert.ok(hal.includes('blend=all_mode=screen:all_opacity=0.500000'));
  assert.ok(hal.includes('*90.000000') && hal.includes('*46.000000'), 'halation tint color applied');
  const glow = effectStackVideoFilters([createEffectLayer({ type: 'glow', params: { threshold: 0.5, radius: 8, strength: 0.4 } })])[0];
  assert.ok(glow.includes('gblur=sigma=8.000000') && glow.includes('all_opacity=0.400000'));
  assert.notEqual(hal, glow);

  const legacyVig = effectStackVideoFilters([{ id: 'fx-legacy-vig', kind: 'video', type: 'vignette', enabled: true, params: { angle: 0.5 } }])[0];
  assert.equal(legacyVig, 'vignette=angle=0.500');
  const vig = effectStackVideoFilters([createEffectLayer({ type: 'vignette', params: { amount: 0.7, midpoint: 0.4, roundness: 0.3, feather: 0.6 } })])[0];
  assert.match(vig, /^geq=r=/);
  assert.ok(vig.includes('0.385000') && vig.includes('0.360000'));
  const round = effectStackVideoFilters([createEffectLayer({ type: 'vignette', params: { amount: 0.7, midpoint: 0.4, roundness: -0.6, feather: 0.6 } })])[0];
  assert.notEqual(vig, round);
  const feather = effectStackVideoFilters([createEffectLayer({ type: 'vignette', params: { amount: 0.7, midpoint: 0.4, roundness: 0.3, feather: 0.1 } })])[0];
  assert.notEqual(vig, feather);
});

test('FX03 builtin registry definitions expose localized schemas and persist seeds', async () => {
  const registry = await createEffectRegistry();
  const ids = [
    'montacut.primitive.grain',
    'montacut.primitive.lift-gamma-gain',
    'montacut.primitive.curves',
    'montacut.primitive.halation',
    'montacut.primitive.glow',
    'montacut.primitive.vignette',
  ];
  for (const id of ids) {
    for (const locale of ['ko', 'en', 'ja']) {
      const info = registry.describe(id, locale);
      assert.ok(info.name.trim().length > 0);
      for (const param of Object.values(info.parameters)) assert.ok(param.label.trim().length > 0);
    }
    const instance = registry.apply(id, {}, { instanceId: `fx-${id.split('.').at(-1)}`, seed: 21 });
    const layers = effectDefinitionToLayers(instance);
    assert.ok(effectStackVideoFilters(layers).length > 0, `${id} renders`);
  }
  const grain = registry.apply('montacut.primitive.grain', { strength: 0.5 }, { instanceId: 'fx-grain-seed', seed: 33 });
  const layers = effectDefinitionToLayers(grain);
  assert.equal(layers[0].params.seed, 33);
  assert.ok(effectStackVideoFilters(layers)[0].includes('+33*0.017'));
  const curves = registry.apply('montacut.primitive.curves', {
    master: [[0, 0], [0.4, 0.5], [1, 1]],
  }, { instanceId: 'fx-curves', seed: 1 });
  assert.deepEqual(effectDefinitionToLayers(curves)[0].params.master, [[0, 0], [0.4, 0.5], [1, 1]]);
  assert.equal(registry.validate('montacut.primitive.halation', { color: 'red' }).ok, false);
});

test('FX03 defaults are identical across schema, templates, registry, and recipe/API paths', async () => {
  const schemaGrainSeed = FX03_PRIMITIVE_SCHEMAS.grain.params.seed.default;
  const schemaVigAmount = FX03_PRIMITIVE_SCHEMAS.vignette.params.amount.default;
  assert.equal(schemaGrainSeed, 1, 'canonical grain seed default');
  assert.equal(schemaVigAmount, 0.5, 'canonical vignette amount default');
  assert.equal(normalizeFx03Params('grain', {}).seed, schemaGrainSeed);
  assert.equal(normalizeFx03Params('vignette', {}).amount, schemaVigAmount);

  const registryIds = {
    grain: 'montacut.primitive.grain',
    liftGammaGain: 'montacut.primitive.lift-gamma-gain',
    curves: 'montacut.primitive.curves',
    halation: 'montacut.primitive.halation',
    glow: 'montacut.primitive.glow',
    vignette: 'montacut.primitive.vignette',
  };
  const registry = await createEffectRegistry();
  for (const type of FX03_LAYER_TYPES) {
    const defaults = fx03DefaultParams(type);
    assert.deepEqual(EFFECT_TEMPLATES[type].params, defaults, `${type} template defaults`);
    const definition = BUILTIN_EFFECT_DEFINITIONS.find((d) => d.id === registryIds[type]);
    assert.ok(definition, `${type} builtin definition`);
    for (const [key, spec] of Object.entries(FX03_PRIMITIVE_SCHEMAS[type].params)) {
      assert.deepEqual(definition.parameters[key].default, spec.default, `${type}.${key} registry default`);
    }
  }

  const directGrain = createEffectLayer({ type: 'grain', params: {} });
  const directVig = createEffectLayer({ type: 'vignette', params: {} });
  const regGrain = effectDefinitionToLayers(registry.apply('montacut.primitive.grain', {}, { instanceId: 'fx-grain-default' }))[0];
  const regVig = effectDefinitionToLayers(registry.apply('montacut.primitive.vignette', {}, { instanceId: 'fx-vig-default' }))[0];
  const uiGrainCommand = registry.command({ type: 'effects.apply', clipId: 'c1', effectId: 'montacut.primitive.grain', instanceId: 'fx-ui-grain', currentStack: [] });
  const uiGrain = uiGrainCommand.command.SetClipEffects.effects[0];
  assert.equal(directGrain.params.seed, schemaGrainSeed);
  assert.equal(regGrain.params.seed, schemaGrainSeed);
  assert.equal(uiGrain.params.seed, schemaGrainSeed);
  assert.equal(directVig.params.amount, schemaVigAmount);
  assert.equal(regVig.params.amount, schemaVigAmount);

  const recipeGrain = { id: 'fx-recipe-grain', kind: 'video', type: 'grain', enabled: true, params: { strength: 0.2, size: 0.35, roughness: 0.5, luma: 1, chroma: 0 } };
  const recipeVig = { id: 'fx-recipe-vig', kind: 'video', type: 'vignette', enabled: true, params: { midpoint: 0.5, roundness: 0, feather: 0.5 } };
  assert.deepEqual(effectStackVideoFilters([recipeGrain]), effectStackVideoFilters([directGrain]));
  assert.deepEqual(effectStackVideoFilters([recipeVig]), effectStackVideoFilters([directVig]));
  assert.deepEqual(effectStackVideoFilters([regGrain]), effectStackVideoFilters([directGrain]));
  assert.deepEqual(effectStackVideoFilters([regVig]), effectStackVideoFilters([directVig]));
  assert.deepEqual(effectStackVideoFilters([uiGrain]), effectStackVideoFilters([directGrain]));
});

test('FX03 grain seed priority keeps explicit values and FX01 instance seeds distinct', async () => {
  const registry = await createEffectRegistry();
  const grainBase = { strength: 0.5, size: 0.2, roughness: 0.2, luma: 1, chroma: 0 };
  const seedOf = (filter) => /\+(\d+)\*0\.017/.exec(filter)?.[1];
  const directDefault = createEffectLayer({ type: 'grain', params: grainBase });
  assert.equal(directDefault.params.seed, 1);
  assert.equal(seedOf(effectStackVideoFilters([directDefault])[0]), '1');

  const directZero = createEffectLayer({ type: 'grain', params: { ...grainBase, seed: 0 } });
  assert.equal(directZero.params.seed, 0);
  assert.equal(seedOf(effectStackVideoFilters([directZero])[0]), '0');

  const regExplicitZero = effectDefinitionToLayers(registry.apply('montacut.primitive.grain', { ...grainBase, seed: 0 }, { instanceId: 'fx-zero', seed: 33 }))[0];
  assert.equal(regExplicitZero.params.seed, 0);
  assert.equal(seedOf(effectStackVideoFilters([regExplicitZero])[0]), '0');

  const regExplicitOne = effectDefinitionToLayers(registry.apply('montacut.primitive.grain', { ...grainBase, seed: 1 }, { instanceId: 'fx-one', seed: 33 }))[0];
  assert.equal(regExplicitOne.params.seed, 1);
  assert.equal(seedOf(effectStackVideoFilters([regExplicitOne])[0]), '1');

  const regMetaSeed = effectDefinitionToLayers(registry.apply('montacut.primitive.grain', grainBase, { instanceId: 'fx-meta', seed: 33 }))[0];
  assert.equal(regMetaSeed.params.seed, 33);
  assert.equal(seedOf(effectStackVideoFilters([regMetaSeed])[0]), '33');

  const recipeExplicitZero = { id: 'fx-recipe-zero', kind: 'video', type: 'grain', enabled: true, params: { ...grainBase, seed: 0, __fx01: { seed: 33 } } };
  const recipeExplicitOne = { id: 'fx-recipe-one', kind: 'video', type: 'grain', enabled: true, params: { ...grainBase, seed: 1, __fx01: { seed: 33 } } };
  const recipeMeta = { id: 'fx-recipe-meta', kind: 'video', type: 'grain', enabled: true, params: { ...grainBase, __fx01: { seed: 33 } } };
  const recipeMetaZero = { id: 'fx-recipe-meta-zero', kind: 'video', type: 'grain', enabled: true, params: { ...grainBase, __fx01: { seed: 0 } } };
  assert.equal(seedOf(effectStackVideoFilters([recipeExplicitZero])[0]), '0');
  assert.equal(seedOf(effectStackVideoFilters([recipeExplicitOne])[0]), '1');
  assert.equal(seedOf(effectStackVideoFilters([recipeMeta])[0]), '33');
  assert.equal(seedOf(effectStackVideoFilters([recipeMetaZero])[0]), '1');

  const applied = registry.command({ type: 'effects.apply', clipId: 'c1', effectId: 'montacut.primitive.grain', parameters: grainBase, seed: 44, instanceId: 'fx-update-meta', currentStack: [] });
  const appliedLayer = applied.command.SetClipEffects.effects[0];
  assert.equal(seedOf(effectStackVideoFilters([appliedLayer])[0]), '44');
  const updated = registry.command({ type: 'effects.update', clipId: 'c1', parameters: { strength: 0.4 }, currentStack: applied.command.SetClipEffects.effects }, applied.instance);
  assert.equal(seedOf(effectStackVideoFilters([updated.command.SetClipEffects.effects[0]])[0]), '44');

  const appliedZero = registry.command({ type: 'effects.apply', clipId: 'c1', effectId: 'montacut.primitive.grain', parameters: { ...grainBase, seed: 0 }, seed: 44, instanceId: 'fx-update-zero', currentStack: [] });
  const updatedZero = registry.command({ type: 'effects.update', clipId: 'c1', parameters: { strength: 0.4 }, currentStack: appliedZero.command.SetClipEffects.effects }, appliedZero.instance);
  assert.equal(seedOf(effectStackVideoFilters([updatedZero.command.SetClipEffects.effects[0]])[0]), '0');
});

test('FX03 vignette amount defaults to 0.5 and preserves explicit 0.45 across paths', async () => {
  const registry = await createEffectRegistry();
  const hasAmountFactor = (filter, factor) => filter.includes(`(1-${factor}*`);
  const directDefault = createEffectLayer({ type: 'vignette', params: {} });
  const direct45 = createEffectLayer({ type: 'vignette', params: { amount: 0.45 } });
  assert.equal(directDefault.params.amount, 0.5);
  assert.ok(hasAmountFactor(effectStackVideoFilters([directDefault])[0], '0.275000'));
  assert.ok(hasAmountFactor(effectStackVideoFilters([direct45])[0], '0.247500'));

  const regDefault = effectDefinitionToLayers(registry.apply('montacut.primitive.vignette', {}, { instanceId: 'fx-vig-default-2' }))[0];
  const reg45 = effectDefinitionToLayers(registry.apply('montacut.primitive.vignette', { amount: 0.45 }, { instanceId: 'fx-vig-45' }))[0];
  assert.equal(regDefault.params.amount, 0.5);
  assert.equal(reg45.params.amount, 0.45);
  assert.deepEqual(effectStackVideoFilters([regDefault]), effectStackVideoFilters([directDefault]));
  assert.ok(hasAmountFactor(effectStackVideoFilters([reg45])[0], '0.247500'));

  const recipeDefault = { id: 'fx-vig-recipe-default', kind: 'video', type: 'vignette', enabled: true, params: { midpoint: 0.5, roundness: 0, feather: 0.5 } };
  const recipe45 = { id: 'fx-vig-recipe-45', kind: 'video', type: 'vignette', enabled: true, params: { amount: 0.45, midpoint: 0.5, roundness: 0, feather: 0.5 } };
  assert.deepEqual(effectStackVideoFilters([recipeDefault]), effectStackVideoFilters([directDefault]));
  assert.ok(hasAmountFactor(effectStackVideoFilters([recipe45])[0], '0.247500'));
});

test('FX03 micro curve points preserve precision across UI text, JSON, and filter roundtrips', () => {
  const micro = [[0, 0], [0.333333333333, 0.123456789012], [1, 1]];
  const layer = createEffectLayer({ type: 'curves', params: { master: micro } });
  const roundtrip = JSON.parse(JSON.stringify(layer));
  assert.deepEqual(roundtrip.params.master, micro);

  const uiText = micro.map(([x, y]) => `${formatCurveCoord(x)}/${formatCurveCoord(y)}`).join(' ');
  assert.equal(uiText, '0/0 0.333333333333/0.123456789012 1/1');
  assert.deepEqual(normalizeCurvePoints(uiText, FX03_DEFAULT_CURVE), micro);
  assert.equal(formatCurveCoord(1e-7), '0.0000001');
  assert.equal(normalizeFx03Param('curves', 'master', uiText)[1][0], micro[1][0]);

  const filter = effectStackVideoFilters([roundtrip])[0];
  assert.ok(filter.includes("master='0/0 0.333333333333/0.123456789012 1/1'"));
  const serialized = /master='([^']+)'/.exec(filter)?.[1];
  assert.ok(serialized);
  const reparsed = normalizeCurvePoints(serialized, FX03_DEFAULT_CURVE);
  assert.deepEqual(reparsed, micro);
  const edited = createEffectLayer({ type: 'curves', params: { ...roundtrip.params, master: reparsed } });
  assert.equal(effectStackVideoFilters([edited])[0], filter);
});

test('FX03 editor panel is schema-driven with ko/en/ja labels and stable test ids', async () => {
  const source = await readFile(new URL('../src/components/editor/EffectsPanel.svelte', import.meta.url), 'utf8');
  assert.ok(source.includes('fx03Schema'));
  assert.ok(source.includes('fx03-param-${layer.id}-${row.id}'));
  assert.ok(source.includes("row.schema.type === 'points'"));
  assert.ok(source.includes("row.schema.type === 'color'"));
  assert.ok(source.includes('formatCurveCoord'));
  assert.ok(!source.includes('.toFixed(3)'));
});

test('FX03 grain missing strength uses schema default unless a preset is explicit', () => {
  const raw = (params) => ({ id: 'fx-grain-raw', kind: 'video', type: 'grain', enabled: true, params });
  // No preset and no strength: schema default 0.2 (noise amplitude 12),
  // matching the Rust render and desktop preview paths.
  assert.deepEqual(effectStackVideoFilters([raw({})]), ['noise=alls=12:allf=t']);
  const extended = effectStackVideoFilters([raw({ size: 0.35 })])[0];
  assert.ok(extended.includes('12.000000*'), extended);
  // Explicit preset without strength keeps preset behavior (off stays off).
  assert.deepEqual(effectStackVideoFilters([raw({ preset: 'off' })]), []);
  assert.deepEqual(effectStackVideoFilters([raw({ preset: 'subtle' })]), ['noise=alls=11:allf=t']);
  assert.deepEqual(effectStackVideoFilters([raw({ preset: 'editorial' })]), ['noise=alls=20:allf=t']);
});
