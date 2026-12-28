// @ts-nocheck
/**
 * Effect preset pack structure (free built-ins + paid pack seat).
 *
 * This module only defines the local pack manifest shape and the license
 * gate seat. It does not implement payment, store, or license issuance:
 * a paid pack's definitions are registered only when the registry owner's
 * configured license verifier approves them; without one, paid packs are
 * denied. Paid preset
 * definitions themselves are not part of the public repository; they are
 * installed locally as a pack folder (pack.json + presets/*.effect.json).
 * See docs/EFFECT-PRESET-PACKS.md.
 */
import { validateEffectDefinition } from './effect-registry.mjs';

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const labelsOk = (v) => object(v) && ['ko', 'en', 'ja'].every((k) => typeof v[k] === 'string' && v[k].trim());

export function validateEffectPackManifest(manifest) {
  const errors = [];
  if (!object(manifest)) return [{ code: 'INVALID_MANIFEST', path: '$', message: 'Manifest must be an object' }];
  if (typeof manifest.packId !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,127}$/.test(manifest.packId)) {
    errors.push({ code: 'INVALID_PACK_ID', path: 'packId', message: 'Use a lowercase namespaced pack id' });
  }
  if (typeof manifest.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    errors.push({ code: 'INVALID_VERSION', path: 'version', message: 'Use major.minor.patch' });
  }
  if (!['free', 'paid'].includes(manifest.tier)) {
    errors.push({ code: 'INVALID_TIER', path: 'tier', message: 'Tier must be free or paid' });
  }
  if (!labelsOk(manifest.name)) {
    errors.push({ code: 'INVALID_LABELS', path: 'name', message: 'Name requires ko, en, and ja' });
  }
  if (!Array.isArray(manifest.effects) || manifest.effects.length === 0
    || manifest.effects.some((id) => typeof id !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,127}$/.test(id))) {
    errors.push({ code: 'INVALID_EFFECTS', path: 'effects', message: 'Effects must list namespaced effect ids' });
  } else if (new Set(manifest.effects).size !== manifest.effects.length) {
    errors.push({ code: 'DUPLICATE_EFFECT', path: 'effects', message: 'Effect ids must be unique' });
  }
  return errors;
}

/**
 * Register a pack's definitions into an EffectRegistry.
 * Free packs register directly. Paid packs require the registry owner's
 * configured license verifier to approve each definition in pack context;
 * a registry without a verifier denies paid packs and nothing is
 * registered. Definitions must match the manifest effect list and tier.
 */
export async function registerEffectPack(registry, manifest, definitions) {
  const errors = validateEffectPackManifest(manifest);
  if (errors.length) return { ok: false, code: 'INVALID_MANIFEST', errors, registered: [] };
  if (!Array.isArray(definitions)) return { ok: false, code: 'INVALID_DEFINITIONS', errors: [], registered: [] };
  const byId = new Map(definitions.map((d) => [d?.id, d]));
  for (const id of manifest.effects) {
    const definition = byId.get(id);
    if (!definition) return { ok: false, code: 'MISSING_DEFINITION', errors: [{ code: 'MISSING_DEFINITION', path: id, message: 'Definition not supplied' }], registered: [] };
    if ((definition.tier ?? 'free') !== manifest.tier) {
      return { ok: false, code: 'TIER_MISMATCH', errors: [{ code: 'TIER_MISMATCH', path: id, message: 'Definition tier does not match pack tier' }], registered: [] };
    }
    const definitionErrors = validateEffectDefinition(definition);
    if (definitionErrors.length) return { ok: false, code: 'INVALID_DEFINITION', errors: definitionErrors, registered: [] };
  }
  if (manifest.tier === 'paid' && !registry.hasLicenseVerifier) {
    return { ok: false, code: 'LICENSE_REQUIRED', errors: [], registered: [] };
  }
  const existing = new Set(registry.list().map((x) => x.id));
  const duplicate = manifest.effects.find((id) => existing.has(id));
  if (duplicate) {
    return { ok: false, code: 'DUPLICATE_ID', errors: [{ code: 'DUPLICATE_ID', path: duplicate, message: 'Effect is already registered' }], registered: [] };
  }
  const registered = [];
  try {
    for (const id of manifest.effects) {
      const options = { source: 'pack:' + manifest.packId, pack: manifest };
      registered.push((await registry.register(byId.get(id), options)).definition.id);
    }
  } catch (error) {
    for (const id of registered) registry.unregister(id);
    return { ok: false, code: error.code || 'REGISTER_FAILED', errors: [{ code: error.code || 'REGISTER_FAILED', path: manifest.packId, message: error.message }], registered: [] };
  }
  return { ok: true, code: 'REGISTERED', errors: [], registered };
}
