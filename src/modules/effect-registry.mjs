// @ts-nocheck
/** Data-only definitions compiled to existing effect-stack primitives. */
import { normalizeCurvePoints, normalizeHexColor, FX03_PRIMITIVE_SCHEMAS } from './fx03-primitives.mjs';
import { FX04_PRIMITIVE_SCHEMAS } from './fx04-primitives.mjs';
export const EFFECT_DEFINITION_SCHEMA_VERSION = 1;
const OPS = new Set(['color', 'grain', 'style', 'lut', 'vignette', 'blur', 'sharpen', 'liftGammaGain', 'curves', 'halation', 'glow', 'scanlines', 'rgbShift', 'colorBleed', 'brightnessFlicker', 'jitter', 'pixelate']);
const TYPES = new Set(['number', 'integer', 'boolean', 'enum', 'points', 'color']);
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = (v) => structuredClone(v);
const canonical = (v) => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']'
  : !object(v) ? JSON.stringify(v)
    : '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
const err = (code, path, message) => ({ code, path, message });
const labelsOk = (v) => object(v) && ['ko', 'en', 'ja'].every((k) => typeof v[k] === 'string' && v[k].trim());
const labelFor = (labels, locale) => labels?.[locale] || labels?.ko || labels?.en || '';

export class EffectRegistryError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'EffectRegistryError'; this.code = code; this.details = details; }
}

export function validateEffectDefinition(d) {
  const e = [];
  if (!object(d)) return [err('INVALID_DEFINITION', '$', 'Definition must be an object')];
  if (d.schemaVersion !== 1) e.push(err('UNSUPPORTED_SCHEMA', 'schemaVersion', 'Only schema v1 is supported'));
  if (typeof d.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,127}$/.test(d.id)) e.push(err('INVALID_ID', 'id', 'Use a lowercase namespaced id'));
  if (typeof d.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(d.version)) e.push(err('INVALID_VERSION', 'version', 'Use major.minor.patch'));
  if (!['video', 'audio'].includes(d.kind)) e.push(err('INVALID_KIND', 'kind', 'Kind must be video or audio'));
  if (d.kind === 'audio') e.push(err('UNSUPPORTED_KIND', 'kind', 'Audio declarative operations are not in the first slice'));
  if (!labelsOk(d.name)) e.push(err('INVALID_LABELS', 'name', 'Name requires ko, en, and ja'));
  if (d.description !== undefined && !labelsOk(d.description)) e.push(err('INVALID_LABELS', 'description', 'Description requires ko, en, and ja'));
  if (d.category !== undefined && (typeof d.category !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(d.category))) e.push(err('INVALID_CATEGORY', 'category', 'Category must be a lowercase slug'));
  if (d.tier !== undefined && !['free', 'paid'].includes(d.tier)) e.push(err('INVALID_TIER', 'tier', 'Tier must be free or paid'));
  if (!object(d.parameters)) e.push(err('INVALID_PARAMETERS', 'parameters', 'Parameters must be an object'));
  for (const [id, p] of Object.entries(object(d.parameters) ? d.parameters : {})) {
    const path = 'parameters.' + id;
    if (!/^[a-z][a-zA-Z0-9_]*$/.test(id) || !object(p) || !TYPES.has(p.type)) { e.push(err('INVALID_PARAMETER', path, 'Parameter id or type is invalid')); continue; }
    if (!labelsOk(p.label)) e.push(err('INVALID_LABELS', path + '.label', 'Label requires ko, en, and ja'));
    if (p.type === 'number' || p.type === 'integer') {
      if (!Number.isFinite(p.min) || !Number.isFinite(p.max) || p.min > p.max || (p.type === 'integer' && (!Number.isInteger(p.min) || !Number.isInteger(p.max)))) e.push(err('INVALID_RANGE', path, 'Range is invalid'));
      if (p.step !== undefined && (!Number.isFinite(p.step) || p.step <= 0)) e.push(err('INVALID_STEP', path + '.step', 'Step must be positive'));
    }
    if (p.type === 'points') {
      const lo = p.min ?? 0;
      const hi = p.max ?? 1;
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) e.push(err('INVALID_RANGE', path, 'Range is invalid'));
    }
    if (p.type === 'color' && typeof p.default === 'string' && !/^#[0-9a-fA-F]{6}$/.test(p.default)) e.push(err('INVALID_DEFAULT', path + '.default', 'Color must be #rrggbb'));
    if (p.type === 'enum' && (!Array.isArray(p.values) || p.values.length === 0 || !Array.isArray(p.options) || p.options.length !== p.values.length || p.options.some((o) => !p.values.includes(o?.value) || !labelsOk(o?.label)))) e.push(err('INVALID_OPTIONS', path, 'Enum options need values and localized labels'));
    const validPoints = (v, spec) => {
      const lo = spec.min ?? 0; const hi = spec.max ?? 1;
      if (!Array.isArray(v) || v.length < 1) return false;
      let prev = -Infinity;
      for (const pt of v) {
        const pair = Array.isArray(pt) ? pt : [pt?.x, pt?.y];
        if (!Array.isArray(pair) || pair.length < 2) return false;
        const x = Number(pair[0]); const y = Number(pair[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < lo || x > hi || y < lo || y > hi || x <= prev) return false;
        prev = x;
      }
      return true;
    };
    const valid = p.type === 'number' ? Number.isFinite(p.default) && p.default >= p.min && p.default <= p.max
      : p.type === 'integer' ? Number.isInteger(p.default) && p.default >= p.min && p.default <= p.max
        : p.type === 'boolean' ? typeof p.default === 'boolean'
          : p.type === 'points' ? validPoints(p.default, p)
            : p.type === 'color' ? typeof p.default === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.default)
              : Array.isArray(p.values) && p.values.includes(p.default);
    if (!valid) e.push(err('INVALID_DEFAULT', path + '.default', 'Default must match the parameter constraints'));
  }
  if (!Array.isArray(d.operations) || d.operations.length < 1 || d.operations.length > 32) e.push(err('INVALID_OPERATIONS', 'operations', 'Use 1 to 32 operations'));
  for (const [i, op] of (Array.isArray(d.operations) ? d.operations : []).entries()) {
    if (!object(op) || !OPS.has(op.op)) e.push(err('UNSUPPORTED_OPERATION', 'operations.' + i + '.op', 'Operation is not allowlisted'));
    if (!object(op?.params)) e.push(err('INVALID_OPERATION', 'operations.' + i + '.params', 'Operation params must be an object'));
    for (const [key, value] of Object.entries(object(op?.params) ? op.params : {})) {
      if (op?.op === 'lut' && ['file', 'path', 'lut'].includes(key)) e.push(err('UNSAFE_ASSET_REFERENCE', 'operations.' + i + '.params.' + key, 'LUT files require a trusted asset-id contract'));
      if (object(value) && Object.hasOwn(value, 'param')) {
        if (!Object.hasOwn(d.parameters || {}, value.param)) e.push(err('UNKNOWN_PARAMETER', 'operations.' + i + '.' + key, 'Unknown parameter: ' + value.param));
        if (Object.keys(value).some((k) => !['param', 'scale', 'offset'].includes(k)) || (value.scale !== undefined && !Number.isFinite(value.scale)) || (value.offset !== undefined && !Number.isFinite(value.offset))) e.push(err('INVALID_BINDING', 'operations.' + i + '.' + key, 'Only finite scale and offset bindings are allowed'));
      } else if (object(value) || typeof value === 'function' || (typeof value === 'string' && (/[/\\]/.test(value) || value.includes('..')))) e.push(err('INVALID_VALUE', 'operations.' + i + '.' + key, 'Nested objects, paths, and executable values are forbidden'));
    }
  }
  return e;
}

async function sha256(definition) {
  if (!globalThis.crypto?.subtle) throw new EffectRegistryError('HASH_UNAVAILABLE', 'SHA-256 is required');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(definition)));
  return 'sha256:' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function normalizeParams(definition, values = {}) {
  if (!object(values)) throw new EffectRegistryError('INVALID_PARAMETERS', 'Parameters must be an object');
  const errors = [];
  for (const key of Object.keys(values)) if (!Object.hasOwn(definition.parameters, key)) errors.push(err('UNKNOWN_PARAMETER', key, 'Unknown parameter: ' + key));
  const result = {};
  for (const [key, p] of Object.entries(definition.parameters)) {
    const v = values[key] === undefined ? p.default : values[key]; result[key] = v;
    if (p.type === 'number' && (!Number.isFinite(v) || v < p.min || v > p.max)) errors.push(err(Number.isFinite(v) ? 'OUT_OF_RANGE' : 'INVALID_TYPE', key, 'Expected number from ' + p.min + ' to ' + p.max));
    else if (p.type === 'integer' && (!Number.isInteger(v) || v < p.min || v > p.max)) errors.push(err(Number.isFinite(v) ? 'OUT_OF_RANGE' : 'INVALID_TYPE', key, 'Expected integer from ' + p.min + ' to ' + p.max));
    else if (p.type === 'boolean' && typeof v !== 'boolean') errors.push(err('INVALID_TYPE', key, 'Expected boolean'));
    else if (p.type === 'enum' && !p.values.includes(v)) errors.push(err('INVALID_OPTION', key, 'Value is not allowed'));
    else if (p.type === 'points') {
      const lo = p.min ?? 0; const hi = p.max ?? 1;
      const normalized = normalizeCurvePoints(v, p.default);
      const ok = Array.isArray(v) && v.length >= 1 && normalized.length === v.length && normalized.every(([x, y]) => x >= lo && x <= hi && y >= lo && y <= hi);
      if (!ok) errors.push(err('INVALID_TYPE', key, 'Expected ordered curve control points'));
      else result[key] = normalized;
    } else if (p.type === 'color') {
      if (typeof v !== 'string' || !/^#?[0-9a-fA-F]{6}$/.test(v.trim())) errors.push(err('INVALID_TYPE', key, 'Expected #rrggbb color'));
      else result[key] = normalizeHexColor(v);
    }
  }
  if (errors.length) throw new EffectRegistryError('INVALID_PARAMETERS', 'Invalid effect parameters', { errors });
  return result;
}

const resolve = (v, params) => object(v) && Object.hasOwn(v, 'param')
  ? (typeof params[v.param] === 'number' ? params[v.param] * (v.scale ?? 1) + (v.offset ?? 0) : params[v.param]) : v;

export function createEffectInstance(registered, parameters = {}, { instanceId, seed = 0 } = {}) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new EffectRegistryError('INVALID_SEED', 'Seed must be unsigned 32-bit');
  const id = instanceId ?? 'fx-' + registered.definition.id.replace(/[^a-z0-9_-]/g, '-') + '-' + seed;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new EffectRegistryError('INVALID_INSTANCE_ID', 'Invalid instance id');
  const normalized = normalizeParams(registered.definition, parameters);
  const providedParameters = object(parameters) ? Object.keys(parameters).filter((key) => parameters[key] !== undefined) : [];
  return { instanceId: id, effectId: registered.definition.id, version: registered.definition.version, definitionHash: registered.definitionHash, seed, parameters: normalized, providedParameters };
}

export function effectDefinitionToLayers(instance) {
  if (!object(instance?.definition) || !Array.isArray(instance.definition.operations)) throw new EffectRegistryError('INVALID_INSTANCE', 'Instance must include its definition');
  const params = normalizeParams(instance.definition, instance.parameters);
  const legacyInstance = !Array.isArray(instance.providedParameters);
  const providedList = legacyInstance ? Object.keys(instance.parameters ?? {}) : [...instance.providedParameters];
  const provided = new Set(providedList);
  return instance.definition.operations.map((op, i) => {
    const values = Object.fromEntries(Object.entries(op.params).map(([k, v]) => [k, resolve(v, params)]));
    const seededOp = op.op === 'grain' || op.op === 'brightnessFlicker' || op.op === 'jitter';
    if (seededOp && Object.hasOwn(values, 'seed')) {
      const binding = op.params?.seed;
      const paramId = object(binding) && Object.hasOwn(binding, 'param') ? binding.param : null;
      let explicit = paramId ? provided.has(paramId) : true;
      if (legacyInstance && paramId === 'seed' && Number(params.seed) === 0 && Number(instance.seed) !== 0) explicit = false;
      if (!explicit) {
        const metaSeed = Math.round(Number(instance.seed));
        const fallbackSeed = op.op === 'grain'
          ? FX03_PRIMITIVE_SCHEMAS.grain.params.seed.default
          : FX04_PRIMITIVE_SCHEMAS[op.op].params.seed.default;
        values.seed = Number.isFinite(metaSeed) && metaSeed !== 0
          ? (metaSeed >>> 0)
          : fallbackSeed;
      }
      if (paramId) params[paramId] = values.seed;
    }
    const enabled = values.enabled !== false;
    delete values.enabled;
    return {
      id: instance.instanceId + '-' + (i + 1), kind: instance.definition.kind, type: op.op, enabled,
      params: { ...values, __fx01: { effectId: instance.definition.id, version: instance.definition.version, definitionHash: instance.definitionHash, seed: instance.seed, instanceId: instance.instanceId, parameters: copy(params), providedParameters: copy(providedList) } },
    };
  });
}

export class EffectRegistry {
  #definitions = new Map();
  #verifyLicense;
  /**
   * The license verifier is configured once by the application that owns
   * the registry; per-call options cannot grant paid registration.
   * Without a verifier, paid definitions are always denied.
   */
  constructor({ verifyLicense } = {}) {
    this.#verifyLicense = typeof verifyLicense === 'function' ? verifyLicense : null;
  }
  get hasLicenseVerifier() { return this.#verifyLicense !== null; }
  async register(definition, options = {}) {
    const { source = 'builtin' } = options;
    const errors = validateEffectDefinition(definition);
    if (errors.length) throw new EffectRegistryError('INVALID_DEFINITION', 'Definition failed validation', { errors });
    // Paid definitions require approval from the registry owner's
    // configured verifier; callers cannot self-grant at registration time.
    if (definition.tier === 'paid') {
      let approved = false;
      try {
        approved = this.#verifyLicense !== null
          && Boolean(await this.#verifyLicense({ definition, pack: options.pack ?? null, source }));
      } catch { approved = false; }
      if (!approved) {
        throw new EffectRegistryError('LICENSE_REQUIRED', 'Paid effect definitions require license verification');
      }
    }
    if (this.#definitions.has(definition.id)) throw new EffectRegistryError('DUPLICATE_ID', 'Effect is already registered');
    const registered = { definition: copy(definition), source, definitionHash: await sha256(definition) };
    this.#definitions.set(definition.id, registered); return copy(registered);
  }
  #get(id) { const found = this.#definitions.get(id); if (!found) throw new EffectRegistryError('NOT_FOUND', 'Effect is not registered: ' + id); return found; }
  unregister(id) { return this.#definitions.delete(id); }
  /** @param {{ locale?: string, kind?: string }} options */
  list({ locale = 'ko', kind } = {}) { return [...this.#definitions.values()].filter((x) => !kind || x.definition.kind === kind).map((x) => ({ id: x.definition.id, version: x.definition.version, kind: x.definition.kind, name: labelFor(x.definition.name, locale), description: x.definition.description ? labelFor(x.definition.description, locale) : '', category: x.definition.category ?? '', tier: x.definition.tier ?? 'free', source: x.source, definitionHash: x.definitionHash })); }
  describe(id, locale = 'ko') {
    const r = this.#get(id); const d = r.definition;
    return { id: d.id, version: d.version, kind: d.kind, name: labelFor(d.name, locale), description: d.description ? labelFor(d.description, locale) : '', category: d.category ?? '', tier: d.tier ?? 'free', source: r.source, definitionHash: r.definitionHash,
      parameters: Object.fromEntries(Object.entries(d.parameters).map(([k, p]) => [k, { ...copy(p), label: labelFor(p.label, locale), ...(p.options ? { options: p.options.map((o) => ({ value: o.value, label: labelFor(o.label, locale) })) } : {}) }])), operations: copy(d.operations) };
  }
  validate(id, parameters) { try { return { ok: true, parameters: normalizeParams(this.#get(id).definition, parameters), errors: [] }; } catch (e) { return { ok: false, errors: e.details.errors || [{ code: e.code, message: e.message }] }; } }
  apply(id, parameters, options) { const r = this.#get(id); const instance = createEffectInstance(r, parameters, options); instance.definition = copy(r.definition); return instance; }
  command(input, currentInstance) {
    if (!object(input) || typeof input.type !== 'string') throw new EffectRegistryError('INVALID_COMMAND', 'Command type is required');
    if (input.type === 'effects.list') return { result: this.list(input) };
    if (input.type === 'effects.describe') return { result: this.describe(input.effectId, input.locale) };
    if (input.type === 'effects.validate') return { result: this.validate(input.effectId, input.parameters) };
    if (input.type === 'effects.apply') {
      const instance = this.apply(input.effectId, input.parameters, { instanceId: input.instanceId, seed: input.seed ?? 0 });
      const effects = [...(input.currentStack || []), ...effectDefinitionToLayers(instance)];
      return { instance, command: { SetClipEffects: { clip_id: input.clipId, effects } } };
    }
    if (input.type === 'effects.update') {
      const base = currentInstance || input.currentInstance;
      if (!base || (input.effectId && input.effectId !== base.effectId)) throw new EffectRegistryError('NOT_FOUND', 'Matching effect instance required');
      if (!Array.isArray(input.currentStack)) throw new EffectRegistryError('INVALID_STACK', 'Current stack is required for an atomic update');
      const inputParams = object(input.parameters) ? input.parameters : {};
      const merged = { ...base.parameters, ...inputParams };
      const legacySeedSentinel = !Array.isArray(base.providedParameters)
        && ['montacut.primitive.grain', 'montacut.primitive.brightness-flicker', 'montacut.primitive.jitter'].includes(base.effectId)
        && Number(base.parameters?.seed) === 0 && Number(base.seed) !== 0;
      const baseProvided = Array.isArray(base.providedParameters) ? base.providedParameters : Object.keys(base.parameters ?? {});
      const rawParams = {};
      for (const key of baseProvided) {
        if (legacySeedSentinel && key === 'seed') continue;
        if (Object.hasOwn(merged, key)) rawParams[key] = merged[key];
      }
      for (const key of Object.keys(inputParams)) {
        if (Object.hasOwn(merged, key)) rawParams[key] = merged[key];
      }
      const next = this.apply(base.effectId, rawParams, { instanceId: base.instanceId, seed: base.seed });
      const before = effectDefinitionToLayers(base), after = effectDefinitionToLayers(next);
      if (before.length !== after.length) throw new EffectRegistryError('INCOMPATIBLE_UPDATE', 'Operation count changed');
      const effects = [];
      let replaced = 0;
      for (const layer of input.currentStack) {
        if (layer.params?.__fx01?.instanceId === base.instanceId) {
          if (replaced >= after.length) throw new EffectRegistryError('INCOMPATIBLE_UPDATE', 'Effect instance has extra layers');
          effects.push({ ...after[replaced], id: layer.id });
          replaced += 1;
        } else effects.push(layer);
      }
      if (replaced === 0) throw new EffectRegistryError('NOT_FOUND', 'Effect instance is missing from the current stack');
      if (replaced !== after.length) throw new EffectRegistryError('INCOMPATIBLE_UPDATE', 'Effect instance has missing layers');
      return { instance: next, command: { SetClipEffects: { clip_id: input.clipId, effects } } };
    }
    if (input.type === 'effects.remove') {
      if (typeof input.instanceId !== 'string') throw new EffectRegistryError('INVALID_INSTANCE_ID', 'Instance id is required');
      if (!Array.isArray(input.currentStack)) throw new EffectRegistryError('INVALID_STACK', 'Current stack is required for an atomic remove');
      const effects = input.currentStack.filter((layer) => layer.params?.__fx01?.instanceId !== input.instanceId);
      return { command: { SetClipEffects: { clip_id: input.clipId, effects } } };
    }
    throw new EffectRegistryError('UNKNOWN_COMMAND', 'Unknown effect command: ' + input.type);
  }
}

const registryParametersFromSchema = (schema) => Object.fromEntries(
  Object.entries(schema.params).map(([key, spec]) => [key, {
    type: spec.type,
    ...(spec.min !== undefined ? { min: spec.min } : {}),
    ...(spec.max !== undefined ? { max: spec.max } : {}),
    ...(spec.step !== undefined ? { step: spec.step } : {}),
    ...(spec.values !== undefined ? { values: [...spec.values] } : {}),
    ...(spec.options !== undefined ? { options: spec.options.map((o) => ({ value: o.value, label: { ...o.label } })) } : {}),
    default: spec.type === 'points' ? spec.default.map((p) => [...p]) : spec.default,
    label: { ...spec.label },
  }]),
);
const fx03RegistryParameters = (type) => registryParametersFromSchema(FX03_PRIMITIVE_SCHEMAS[type]);
const fx04RegistryParameters = (type) => registryParametersFromSchema(FX04_PRIMITIVE_SCHEMAS[type]);

export const BUILTIN_EFFECT_DEFINITIONS = Object.freeze([
  {
    schemaVersion: 1, id: 'montacut.primitive.grain', version: '1.0.0', kind: 'video',
    name: { ko: '그레인', en: 'Grain', ja: '粒子' },
    parameters: fx03RegistryParameters('grain'),
    operations: [{ op: 'grain', params: {
      strength: { param: 'strength' }, size: { param: 'size' }, roughness: { param: 'roughness' },
      luma: { param: 'luma' }, chroma: { param: 'chroma' }, seed: { param: 'seed' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.lift-gamma-gain', version: '1.0.0', kind: 'video',
    name: { ko: '리프트·감마·게인', en: 'Lift / Gamma / Gain', ja: 'リフト・ガンマ・ゲイン' },
    parameters: fx03RegistryParameters('liftGammaGain'),
    operations: [{ op: 'liftGammaGain', params: {
      liftR: { param: 'liftR' }, liftG: { param: 'liftG' }, liftB: { param: 'liftB' },
      gammaR: { param: 'gammaR' }, gammaG: { param: 'gammaG' }, gammaB: { param: 'gammaB' },
      gainR: { param: 'gainR' }, gainG: { param: 'gainG' }, gainB: { param: 'gainB' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.curves', version: '1.0.0', kind: 'video',
    name: { ko: '커브', en: 'Curves', ja: 'カーブ' },
    parameters: fx03RegistryParameters('curves'),
    operations: [{ op: 'curves', params: {
      master: { param: 'master' }, red: { param: 'red' }, green: { param: 'green' }, blue: { param: 'blue' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.halation', version: '1.0.0', kind: 'video',
    name: { ko: '할레이션', en: 'Halation', ja: 'ハレーション' },
    parameters: fx03RegistryParameters('halation'),
    operations: [{ op: 'halation', params: {
      threshold: { param: 'threshold' }, radius: { param: 'radius' }, strength: { param: 'strength' }, color: { param: 'color' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.glow', version: '1.0.0', kind: 'video',
    name: { ko: '글로우', en: 'Glow', ja: 'グロー' },
    parameters: fx03RegistryParameters('glow'),
    operations: [{ op: 'glow', params: {
      threshold: { param: 'threshold' }, radius: { param: 'radius' }, strength: { param: 'strength' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.scanlines', version: '1.0.0', kind: 'video',
    name: { ko: '스캔라인', en: 'Scanlines', ja: '走査線' },
    parameters: fx04RegistryParameters('scanlines'),
    operations: [{ op: 'scanlines', params: {
      spacing: { param: 'spacing' }, darkness: { param: 'darkness' }, softness: { param: 'softness' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.rgb-shift', version: '1.0.0', kind: 'video',
    name: { ko: 'RGB 시프트', en: 'RGB Shift', ja: 'RGB シフト' },
    parameters: fx04RegistryParameters('rgbShift'),
    operations: [{ op: 'rgbShift', params: {
      redX: { param: 'redX' }, redY: { param: 'redY' }, greenX: { param: 'greenX' },
      greenY: { param: 'greenY' }, blueX: { param: 'blueX' }, blueY: { param: 'blueY' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.color-bleed', version: '1.0.0', kind: 'video',
    name: { ko: '색번짐', en: 'Color Bleed', ja: '色にじみ' },
    parameters: fx04RegistryParameters('colorBleed'),
    operations: [{ op: 'colorBleed', params: {
      blur: { param: 'blur' }, delay: { param: 'delay' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.brightness-flicker', version: '1.0.0', kind: 'video',
    name: { ko: '밝기 흔들림', en: 'Brightness Flicker', ja: '明るさの揺れ' },
    parameters: fx04RegistryParameters('brightnessFlicker'),
    operations: [{ op: 'brightnessFlicker', params: {
      amount: { param: 'amount' }, frequency: { param: 'frequency' },
      waveform: { param: 'waveform' }, seed: { param: 'seed' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.jitter', version: '1.0.0', kind: 'video',
    name: { ko: '지터', en: 'Jitter', ja: 'ジッター' },
    parameters: fx04RegistryParameters('jitter'),
    operations: [{ op: 'jitter', params: {
      amplitudeX: { param: 'amplitudeX' }, amplitudeY: { param: 'amplitudeY' },
      frequency: { param: 'frequency' }, seed: { param: 'seed' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.pixelate', version: '1.0.0', kind: 'video',
    name: { ko: '픽셀화', en: 'Pixelate', ja: 'ピクセル化' },
    parameters: fx04RegistryParameters('pixelate'),
    operations: [{ op: 'pixelate', params: { blockSize: { param: 'blockSize' } } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.film-style', version: '1.0.0', kind: 'video',
    name: { ko: '필름 스타일', en: 'Film Style', ja: 'フィルムスタイル' },
    parameters: { strength: { type: 'number', min: 0, max: 1, step: 0.01, default: 0.4, label: { ko: '강도', en: 'Strength', ja: '強度' } } },
    operations: [{ op: 'style', params: { style: '필름', strength: { param: 'strength' } } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.color', version: '1.0.0', kind: 'video',
    name: { ko: '색 보정', en: 'Color Grade', ja: 'カラー補正' },
    parameters: { amount: { type: 'number', min: -1, max: 1, step: 0.01, default: 0.1, label: { ko: '밝기', en: 'Brightness', ja: '明るさ' } } },
    operations: [{ op: 'color', params: { brightness: { param: 'amount' }, contrast: 0, saturation: 0, temperature: 0, tint: 0 } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.vignette', version: '1.0.0', kind: 'video',
    name: { ko: '비네트', en: 'Vignette', ja: 'ビネット' },
    parameters: fx03RegistryParameters('vignette'),
    operations: [{ op: 'vignette', params: {
      amount: { param: 'amount' }, midpoint: { param: 'midpoint' }, roundness: { param: 'roundness' }, feather: { param: 'feather' },
    } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.blur', version: '1.0.0', kind: 'video',
    name: { ko: '블러', en: 'Blur', ja: 'ぼかし' },
    parameters: { radius: { type: 'number', min: 0, max: 100, step: 0.1, default: 5, label: { ko: '반경', en: 'Radius', ja: '半径' } } },
    operations: [{ op: 'blur', params: { radius: { param: 'radius' } } }],
  },
  {
    schemaVersion: 1, id: 'montacut.primitive.sharpen', version: '1.0.0', kind: 'video',
    name: { ko: '샤픈', en: 'Sharpen', ja: 'シャープ' },
    parameters: { amount: { type: 'number', min: 0, max: 5, step: 0.01, default: 0.4, label: { ko: '강도', en: 'Amount', ja: '強度' } } },
    operations: [{ op: 'sharpen', params: { amount: { param: 'amount' } } }],
  },
]);

export async function createEffectRegistry(localDefinitions = [], options = {}) {
  const registry = new EffectRegistry(options);
  for (const definition of BUILTIN_EFFECT_DEFINITIONS) await registry.register(definition, { source: 'builtin' });
  for (const definition of localDefinitions) await registry.register(definition, { source: 'local' });
  return registry;
}
