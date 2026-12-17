// Pure, DOM-free subtitle style preset state for MontaCut.
// Subtitle: { id, speakerId, style, overrides? }; effective style = { ...style, ...overrides }.

export const SCHEMA_VERSION = 1;
export const POSITIONS = Object.freeze([
  'top-left', 'top-center', 'top-right',
  'middle-left', 'middle-center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
]);
export const STYLE_FIELDS = Object.freeze([
  'fontFamily', 'fontSize', 'textColor', 'backgroundColor', 'outlineColor', 'outlineWidth', 'position',
]);
export const FONT_SIZE_RANGE = Object.freeze({ min: 8, max: 200 });
export const OUTLINE_WIDTH_RANGE = Object.freeze({ min: 0, max: 20 });

const HEX = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

function slugify(name) {
  if (typeof name !== 'string') return 'preset';
  const s = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s ? s.slice(0, 50) : 'preset';
}

function normalizeStyle(s) {
  return {
    fontFamily: s.fontFamily.trim(), fontSize: s.fontSize, textColor: s.textColor.toLowerCase(),
    backgroundColor: s.backgroundColor.toLowerCase(), outlineColor: s.outlineColor.toLowerCase(),
    outlineWidth: s.outlineWidth, position: s.position,
  };
}

export function validateStyle(style) {
  const errors = [];
  const bad = (field, code) => errors.push({ field, code });
  if (!isObj(style)) return [{ field: 'style', code: 'invalid_type' }];
  if (typeof style.fontFamily !== 'string' || !style.fontFamily.trim() || style.fontFamily.trim().length > 100) bad('style.fontFamily', 'invalid_font_family');
  if (!isNum(style.fontSize) || style.fontSize < FONT_SIZE_RANGE.min || style.fontSize > FONT_SIZE_RANGE.max) {
    bad('style.fontSize', 'out_of_range');
  }
  for (const f of ['textColor', 'backgroundColor', 'outlineColor']) {
    if (typeof style[f] !== 'string' || !HEX.test(style[f])) bad(`style.${f}`, 'invalid_color');
  }
  if (!isNum(style.outlineWidth) || style.outlineWidth < OUTLINE_WIDTH_RANGE.min || style.outlineWidth > OUTLINE_WIDTH_RANGE.max) bad('style.outlineWidth', 'out_of_range');
  if (!POSITIONS.includes(style.position)) bad('style.position', 'invalid_position');
  return errors;
}

export function validatePreset(preset) {
  const errors = [];
  if (!isObj(preset)) return [{ field: 'preset', code: 'invalid_type' }];
  if (typeof preset.id !== 'string' || !ID_RE.test(preset.id)) errors.push({ field: 'id', code: 'invalid_id' });
  if (typeof preset.name !== 'string' || !preset.name.trim() || preset.name.trim().length > 60) errors.push({ field: 'name', code: 'invalid_name' });
  errors.push(...validateStyle(preset.style));
  return errors;
}

export const DEFAULT_PRESETS = Object.freeze([
  { id: 'default', name: '기본', style: { fontFamily: 'Noto Sans KR', fontSize: 32, textColor: '#ffffff', backgroundColor: '#000000cc', outlineColor: '#000000', outlineWidth: 2, position: 'bottom-center' } },
  { id: 'highlight', name: '강조', style: { fontFamily: 'Noto Sans KR', fontSize: 40, textColor: '#ffe14d', backgroundColor: '#000000d9', outlineColor: '#000000', outlineWidth: 3, position: 'bottom-center' } },
  { id: 'minimal', name: '심플', style: { fontFamily: 'Noto Sans KR', fontSize: 28, textColor: '#ffffff', backgroundColor: '#00000000', outlineColor: '#000000', outlineWidth: 1, position: 'bottom-center' } },
].map((p) => Object.freeze({ ...p, style: Object.freeze({ ...p.style }) })));

export function createDefaultPresets() {
  return clone(DEFAULT_PRESETS);
}

export function createPreset({ id, name, style } = {}) {
  const candidate = { id: id ?? `preset-${slugify(name)}`, name: typeof name === 'string' ? name.trim() : name, style };
  const errors = validatePreset(candidate);
  if (errors.length) return { ok: false, errors };
  return { ok: true, preset: { id: candidate.id, name: candidate.name, style: normalizeStyle(candidate.style) } };
}

function nameTaken(presets, name, exceptId) {
  const key = name.trim().toLowerCase();
  return presets.some((p) => p.id !== exceptId && p.name.trim().toLowerCase() === key);
}

function uniqueName(presets, base) {
  const trimmed = base.trim().slice(0, 60);
  if (!nameTaken(presets, trimmed)) return trimmed;
  for (let n = 2; ; n += 1) {
    const suffix = ` (${n})`;
    const candidate = `${trimmed.slice(0, 60 - suffix.length)}${suffix}`;
    if (!nameTaken(presets, candidate)) return candidate;
  }
}

function uniqueId(presets, base) {
  const ids = new Set(presets.map((p) => p.id));
  const trimmed = base.slice(0, 64);
  if (!ids.has(trimmed)) return trimmed;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${trimmed.slice(0, 64 - suffix.length)}${suffix}`;
    if (!ids.has(candidate)) return candidate;
  }
}

export function clonePreset(presets, id, newName) {
  const source = presets.find((p) => p.id === id);
  if (!source) return { ok: false, errors: [{ field: 'id', code: 'preset_not_found' }] };
  const baseName = newName === undefined ? `${source.name} 복사` : newName;
  if (typeof baseName !== 'string' || !baseName.trim()) return { ok: false, errors: [{ field: 'name', code: 'invalid_name' }] };
  const preset = { id: uniqueId(presets, `${source.id}-copy`), name: uniqueName(presets, baseName), style: clone(source.style) };
  return { ok: true, preset, presets: [...presets, preset] };
}

export function renamePreset(presets, id, newName) {
  const index = presets.findIndex((p) => p.id === id);
  if (index === -1) return { ok: false, errors: [{ field: 'id', code: 'preset_not_found' }] };
  if (typeof newName !== 'string' || !newName.trim() || newName.trim().length > 60) return { ok: false, errors: [{ field: 'name', code: 'invalid_name' }] };
  const name = newName.trim();
  if (nameTaken(presets, name, id)) return { ok: false, errors: [{ field: 'name', code: 'duplicate_name' }] };
  const next = presets.map((p, i) => (i === index ? { ...p, name } : p));
  return { ok: true, presets: next, preset: next[index] };
}

function resolveTargets(subtitles, scope) {
  if (!isObj(scope)) return null;
  if (scope.type === 'all') return subtitles;
  if (scope.type === 'selected') {
    if (!Array.isArray(scope.subtitleIds)) return null;
    const ids = new Set(scope.subtitleIds);
    return subtitles.filter((s) => ids.has(s.id));
  }
  if (scope.type === 'speaker') {
    const raw = scope.speakerIds ?? (typeof scope.speakerId === 'string' ? [scope.speakerId] : null);
    if (!Array.isArray(raw)) return null;
    const ids = new Set(raw);
    return subtitles.filter((s) => ids.has(s.speakerId));
  }
  return null;
}

export function planPresetApply(state, request = {}) {
  const presets = Array.isArray(state?.presets) ? state.presets : [];
  const preset = presets.find((p) => p.id === request.presetId);
  if (!preset) return { ok: false, errors: [{ field: 'presetId', code: 'preset_not_found' }] };
  const presetErrors = validatePreset(preset);
  if (presetErrors.length) {
    return { ok: false, errors: presetErrors.map((e) => ({ ...e, field: `preset.${e.field}`, code: 'invalid_preset' })) };
  }
  const subtitles = Array.isArray(state?.subtitles) ? state.subtitles : [];
  const targets = resolveTargets(subtitles, request.scope);
  if (!targets) return { ok: false, errors: [{ field: 'scope', code: 'invalid_scope' }] };

  const preserveOverrides = request.preserveOverrides !== false;
  const changes = [];
  const entries = [];
  for (const sub of targets) {
    const beforeOverrides = isObj(sub.overrides) ? sub.overrides : {};
    const before = { ...sub.style, ...beforeOverrides };
    const afterOverrides = preserveOverrides ? { ...beforeOverrides } : {};
    const after = { ...preset.style, ...afterOverrides };
    const changedFields = STYLE_FIELDS.filter((f) => before[f] !== after[f]);
    const overridesCleared = !preserveOverrides && Object.keys(beforeOverrides).length > 0;
    if (!changedFields.length && !overridesCleared) continue;
    changes.push({ subtitleId: sub.id, changedFields, before, after });
    entries.push({ subtitleId: sub.id, style: clone(sub.style), overrides: isObj(sub.overrides) ? clone(sub.overrides) : undefined });
  }
  return {
    ok: true,
    plan: {
      presetId: preset.id, scope: clone(request.scope), preserveOverrides,
      matchedCount: targets.length, changes, inverse: { entries },
    },
  };
}

export function applyPreset(state, request = {}) {
  const planned = planPresetApply(state, request);
  if (!planned.ok) return planned;
  const { plan } = planned;
  const preset = state.presets.find((p) => p.id === plan.presetId);
  const affected = new Set(plan.inverse.entries.map((e) => e.subtitleId));
  const subtitles = state.subtitles.map((sub) => {
    if (!affected.has(sub.id)) return sub;
    return {
      ...sub,
      style: clone(preset.style),
      overrides: plan.preserveOverrides ? clone(isObj(sub.overrides) ? sub.overrides : {}) : {},
    };
  });
  return { ok: true, state: { ...state, subtitles }, plan };
}

export function revertPresetApply(state, inverse) {
  if (!isObj(inverse) || !Array.isArray(inverse.entries)) {
    return { ok: false, errors: [{ field: 'inverse', code: 'invalid_inverse' }] };
  }
  const subtitles = Array.isArray(state?.subtitles) ? state.subtitles : [];
  const byId = new Map(inverse.entries.map((e) => [e.subtitleId, e]));
  const missing = inverse.entries.filter((e) => !subtitles.some((s) => s.id === e.subtitleId));
  if (missing.length) {
    return { ok: false, errors: missing.map((e) => ({ field: 'inverse.entries', code: 'subtitle_not_found', subtitleId: e.subtitleId })) };
  }
  const next = subtitles.map((sub) => {
    const entry = byId.get(sub.id);
    if (!entry) return sub;
    const restored = { ...sub, style: clone(entry.style) };
    if (isObj(entry.overrides)) restored.overrides = clone(entry.overrides);
    else delete restored.overrides;
    return restored;
  });
  return { ok: true, state: { ...state, subtitles: next }, restoredCount: inverse.entries.length };
}

export function serializePresets(presets) {
  return JSON.stringify({
    version: SCHEMA_VERSION,
    presets: presets.map((p) => ({ id: p.id, name: p.name, style: clone(p.style) })),
  });
}

export function deserializePresets(raw) {
  let data;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { ok: false, errors: [{ field: 'json', code: 'invalid_json' }] };
  }
  if (!isObj(data) || data.version !== SCHEMA_VERSION || !Array.isArray(data.presets)) {
    return { ok: false, errors: [{ field: 'root', code: 'invalid_format' }] };
  }
  const errors = [];
  const presets = [];
  const ids = new Set();
  const names = new Set();
  data.presets.forEach((preset, index) => {
    const errs = validatePreset(preset);
    if (errs.length) {
      errors.push(...errs.map((e) => ({ ...e, index })));
      return;
    }
    const key = preset.name.trim().toLowerCase();
    if (ids.has(preset.id)) errors.push({ index, field: 'id', code: 'duplicate_id' });
    else if (names.has(key)) errors.push({ index, field: 'name', code: 'duplicate_name' });
    ids.add(preset.id);
    names.add(key);
    presets.push({ id: preset.id, name: preset.name.trim(), style: normalizeStyle(preset.style) });
  });
  if (errors.length) return { ok: false, errors };
  return { ok: true, presets };
}
