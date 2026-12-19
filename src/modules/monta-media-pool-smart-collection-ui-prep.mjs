// Pure, DOM-free media-pool smart collection rules (UI, AI API, recipe).
// Platform-independent: no fs/path/process/DOM usage.
export const RULE_VERSION = 1;
export const MEDIA_TYPES = Object.freeze(['video', 'audio', 'image']);
export const MATCH_MODES = Object.freeze(['and', 'or']);
export const RANGE_FIELDS = Object.freeze(['duration', 'width', 'height']);
export const CONDITION_FIELDS = Object.freeze(['type', 'used', ...RANGE_FIELDS, 'tag']);
export const RECIPE_OPS = Object.freeze(['evaluateRule', 'evaluateCollections']);
export class SmartCollectionError extends Error {
  constructor(code, message) { super(message); this.name = 'SmartCollectionError'; this.code = code; }
}
const fail = (code, message) => { throw new SmartCollectionError(code, message); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const assertObj = (v, code, label) => { if (!isObj(v)) fail(code, `${label} must be an object`); };
const hasUnknownKeys = (obj, allowed) => Object.keys(obj).some((k) => !allowed.includes(k));
export function normalizeTag(value) {
  if (typeof value !== 'string') fail('INVALID_TAG', 'tag must be a string');
  const tag = value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!tag) fail('EMPTY_TAG', 'tag must not be empty');
  return tag;
}
function normalizeRange(cond) {
  if (hasUnknownKeys(cond, ['field', 'min', 'max'])) fail('INVALID_CONDITION', `${cond.field} condition has unknown keys`);
  const out = { field: cond.field };
  for (const bound of ['min', 'max']) {
    const v = cond[bound];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      fail('INVALID_CONDITION', `${cond.field}.${bound} must be a non-negative finite number`);
    }
    out[bound] = v;
  }
  if (out.min === undefined && out.max === undefined) fail('INVALID_CONDITION', `${cond.field} condition needs min or max`);
  if (out.min !== undefined && out.max !== undefined && out.min > out.max) {
    fail('INVALID_CONDITION', `${cond.field} min must be <= max`);
  }
  return out;
}
export function normalizeCondition(cond) {
  assertObj(cond, 'INVALID_CONDITION', 'condition');
  const { field } = cond;
  if (!CONDITION_FIELDS.includes(field)) fail('INVALID_CONDITION', `unknown condition field: ${field}`);
  if (RANGE_FIELDS.includes(field)) return normalizeRange(cond);
  if (hasUnknownKeys(cond, ['field', 'value'])) fail('INVALID_CONDITION', `${field} condition takes only field/value`);
  if (field === 'type') {
    if (!MEDIA_TYPES.includes(cond.value)) fail('INVALID_CONDITION', `invalid media type: ${cond.value}`);
    return { field, value: cond.value };
  }
  if (field === 'used') {
    if (typeof cond.value !== 'boolean') fail('INVALID_CONDITION', 'used value must be a boolean');
    return { field, value: cond.value };
  }
  return { field, value: normalizeTag(cond.value) };
}
export function normalizeRule(rule) {
  assertObj(rule, 'INVALID_RULE', 'rule');
  if (hasUnknownKeys(rule, ['version', 'match', 'conditions'])) fail('INVALID_RULE', 'rule has unknown keys');
  if (rule.version !== undefined && rule.version !== RULE_VERSION) {
    fail('UNSUPPORTED_VERSION', `unsupported rule version: ${rule.version}`);
  }
  const match = rule.match === undefined ? 'and' : rule.match;
  if (!MATCH_MODES.includes(match)) fail('INVALID_RULE', `invalid match mode: ${match}`);
  if (!Array.isArray(rule.conditions)) fail('INVALID_RULE', 'conditions must be an array');
  if (rule.conditions.length === 0) fail('EMPTY_RULE', 'rule must contain at least one condition');
  return { version: RULE_VERSION, match, conditions: rule.conditions.map(normalizeCondition) };
}
function assertNumber(v, label) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) fail('INVALID_ASSET', `${label} must be a non-negative finite number`);
}
export function normalizeAsset(asset) {
  assertObj(asset, 'INVALID_ASSET', 'asset');
  if (typeof asset.id !== 'string' || !asset.id.trim()) fail('INVALID_ASSET', 'asset id must be a non-empty string');
  const out = { id: asset.id.trim() };
  if (asset.type !== undefined && asset.type !== null) {
    if (!MEDIA_TYPES.includes(asset.type)) fail('INVALID_ASSET', `invalid asset type: ${asset.type}`);
    out.type = asset.type;
  }
  if (asset.used !== undefined && asset.used !== null) {
    if (typeof asset.used !== 'boolean') fail('INVALID_ASSET', 'used must be a boolean');
    out.used = asset.used;
  }
  for (const field of RANGE_FIELDS) {
    const v = asset[field];
    if (v === undefined || v === null) continue;
    assertNumber(v, field);
    out[field] = v;
  }
  if (asset.tags !== undefined && asset.tags !== null) {
    if (!Array.isArray(asset.tags)) fail('INVALID_ASSET', 'tags must be an array');
    out.tags = [...new Set(asset.tags.map(normalizeTag))].sort();
  }
  return out;
}
function matchNorm(asset, cond) {
  if (cond.field === 'type') return asset.type !== undefined && asset.type === cond.value;
  if (cond.field === 'used') return asset.used !== undefined && asset.used === cond.value;
  if (cond.field === 'tag') return (asset.tags || []).includes(cond.value);
  const v = asset[cond.field];
  if (v === undefined) return false;
  if (cond.min !== undefined && v < cond.min) return false;
  if (cond.max !== undefined && v > cond.max) return false;
  return true;
}
const evalNorm = (asset, rule) => (rule.match === 'and'
  ? rule.conditions.every((c) => matchNorm(asset, c))
  : rule.conditions.some((c) => matchNorm(asset, c)));
export function matchesCondition(asset, condition) {
  return matchNorm(normalizeAsset(asset), normalizeCondition(condition));
}
export function evaluateAsset(asset, rule) {
  return evalNorm(normalizeAsset(asset), normalizeRule(rule));
}
export function normalizePool(assets) {
  if (!Array.isArray(assets)) fail('INVALID_POOL', 'assets must be an array');
  const seen = new Set();
  const out = [];
  for (const raw of assets) {
    const asset = normalizeAsset(raw);
    if (seen.has(asset.id)) fail('DUPLICATE_ID', `duplicate asset id: ${asset.id}`);
    seen.add(asset.id);
    out.push(asset);
  }
  return out;
}
export function evaluateRule(assets, rule) {
  const pool = normalizePool(assets);
  const normalized = normalizeRule(rule);
  return pool.filter((asset) => evalNorm(asset, normalized));
}
export function normalizeCollection(collection) {
  assertObj(collection, 'INVALID_COLLECTION', 'collection');
  if (typeof collection.id !== 'string' || !collection.id.trim()) {
    fail('INVALID_COLLECTION', 'collection id must be a non-empty string');
  }
  const id = collection.id.trim();
  let name = id;
  if (collection.name !== undefined) {
    if (typeof collection.name !== 'string' || !collection.name.trim()) {
      fail('INVALID_COLLECTION', 'collection name must be a non-empty string');
    }
    name = collection.name.trim();
  }
  return { id, name, rule: normalizeRule(collection.rule) };
}
export function evaluateCollections(assets, collections) {
  const pool = normalizePool(assets);
  if (!Array.isArray(collections)) fail('INVALID_COLLECTION', 'collections must be an array');
  const seen = new Set();
  const out = [];
  for (const raw of collections) {
    const col = normalizeCollection(raw);
    if (seen.has(col.id)) fail('DUPLICATE_COLLECTION', `duplicate collection id: ${col.id}`);
    seen.add(col.id);
    const assetIds = pool.filter((asset) => evalNorm(asset, col.rule)).map((asset) => asset.id);
    out.push({ id: col.id, name: col.name, assetIds });
  }
  return out;
}
export function serializeRule(rule) { return JSON.stringify(normalizeRule(rule)); }
export function deserializeRule(json) {
  if (typeof json !== 'string') fail('INVALID_JSON', 'rule JSON must be a string');
  let parsed;
  try { parsed = JSON.parse(json); } catch { fail('INVALID_JSON', 'invalid rule JSON'); }
  return normalizeRule(parsed);
}
export function runCollectionRecipe(assets, recipe) {
  assertObj(recipe, 'INVALID_RECIPE', 'recipe');
  if (recipe.op === 'evaluateRule') {
    return { op: 'evaluateRule', matches: evaluateRule(assets, recipe.rule).map((a) => a.id) };
  }
  if (recipe.op === 'evaluateCollections') {
    return { op: 'evaluateCollections', collections: evaluateCollections(assets, recipe.collections) };
  }
  return fail('INVALID_RECIPE', `unknown recipe op: ${recipe.op}`);
}
