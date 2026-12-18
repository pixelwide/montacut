// Pure (DOM-free) module: apply text style presets to text clips while
// preserving per-clip locked / individually modified properties.
// Includes diff/undo support and validated JSON round-trip for AI/recipe ops.
export const STYLE_PROPS = Object.freeze(['fontFamily', 'fontSize', 'color', 'align', 'shadow']);
export const OP_TYPE = 'apply-text-style-preset';
const ALIGNMENTS = new Set(['left', 'center', 'right']);
const COLOR_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const fail = (msg) => { throw new TypeError(`monta-style-preset: ${msg}`); };
const assertValue = (prop, v) => {
  if (prop === 'fontFamily') { if (!isStr(v)) fail('fontFamily must be a non-empty string'); return v; }
  if (prop === 'fontSize') { if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) fail('fontSize must be a positive number'); return v; }
  if (prop === 'color') { if (typeof v !== 'string' || !COLOR_RE.test(v)) fail('color must be #RRGGBB or #RRGGBBAA'); return v; }
  if (prop === 'align') { if (!ALIGNMENTS.has(v)) fail('align must be left, center or right'); return v; }
  if (prop === 'shadow') { if (typeof v !== 'string') fail('shadow must be a string'); return v; }
  fail(`unknown style prop: ${String(prop)}`);
};
const assertProps = (arr, label, { allowEmpty = true } = {}) => {
  if (!Array.isArray(arr)) fail(`${label} must be an array`);
  if (!allowEmpty && arr.length === 0) fail(`${label} must not be empty`);
  const seen = new Set();
  for (const p of arr) {
    if (!STYLE_PROPS.includes(p)) fail(`${label} has unknown prop: ${String(p)}`);
    if (seen.has(p)) fail(`${label} has duplicate prop: ${p}`);
    seen.add(p);
  }
  return [...arr];
};
const normalizeStyle = (style, label, { requireNonEmpty = false } = {}) => {
  if (!isObj(style)) fail(`${label} must be an object`);
  const out = {};
  for (const key of Object.keys(style)) {
    if (!STYLE_PROPS.includes(key)) fail(`${label} has unknown prop: ${key}`);
    out[key] = assertValue(key, style[key]);
  }
  if (requireNonEmpty && Object.keys(out).length === 0) fail(`${label} must set at least one prop`);
  return out;
};
export const normalizePreset = (preset) => {
  if (!isObj(preset)) fail('preset must be an object');
  for (const k of Object.keys(preset)) if (!['id', 'name', 'style'].includes(k)) fail(`preset has unknown key: ${k}`);
  if (preset.id !== undefined && !isStr(preset.id)) fail('preset.id must be a non-empty string');
  if (preset.name !== undefined && !isStr(preset.name)) fail('preset.name must be a non-empty string');
  return {
    ...(preset.id !== undefined && { id: preset.id }),
    ...(preset.name !== undefined && { name: preset.name }),
    style: normalizeStyle(preset.style, 'preset.style', { requireNonEmpty: true }),
  };
};
const normalizeClip = (clip, index) => {
  if (!isObj(clip)) fail(`clips[${index}] must be an object`);
  for (const k of Object.keys(clip)) if (!['id', 'style', 'locked', 'modified'].includes(k)) fail(`clips[${index}] has unknown key: ${k}`);
  if (!isStr(clip.id)) fail(`clips[${index}].id must be a non-empty string`);
  return {
    id: clip.id,
    style: clip.style === undefined ? {} : normalizeStyle(clip.style, `clips[${index}].style`),
    locked: clip.locked === undefined ? [] : assertProps(clip.locked, `clips[${index}].locked`),
    modified: clip.modified === undefined ? [] : assertProps(clip.modified, `clips[${index}].modified`),
  };
};
const normalizeClips = (clips) => {
  if (!Array.isArray(clips)) fail('clips must be an array');
  const out = clips.map(normalizeClip);
  const ids = new Set();
  for (const c of out) {
    if (ids.has(c.id)) fail(`duplicate clip id: ${c.id}`);
    ids.add(c.id);
  }
  return out;
};
export const normalizeOp = (op) => {
  if (!isObj(op)) fail('op must be an object');
  for (const k of Object.keys(op)) if (!['type', 'preset', 'clipIds', 'props', 'force'].includes(k)) fail(`op has unknown key: ${k}`);
  if (op.type !== OP_TYPE) fail(`op.type must be ${OP_TYPE}`);
  const out = { type: OP_TYPE, preset: normalizePreset(op.preset) };
  if (op.clipIds !== undefined) {
    if (!Array.isArray(op.clipIds) || op.clipIds.length === 0) fail('op.clipIds must be a non-empty array');
    const seen = new Set();
    for (const id of op.clipIds) {
      if (!isStr(id)) fail('op.clipIds entries must be non-empty strings');
      if (seen.has(id)) fail(`op.clipIds has duplicate id: ${id}`);
      seen.add(id);
    }
    out.clipIds = [...op.clipIds];
  }
  if (op.props !== undefined) out.props = assertProps(op.props, 'op.props', { allowEmpty: false });
  if (op.force !== undefined) {
    if (typeof op.force !== 'boolean') fail('op.force must be a boolean');
    if (op.force) out.force = true;
  }
  return out;
};
export const createOp = normalizeOp;
export const applyPreset = (clips, opInput) => {
  const op = normalizeOp(opInput);
  const src = normalizeClips(clips);
  const known = new Set(src.map((c) => c.id));
  if (op.clipIds) for (const id of op.clipIds) if (!known.has(id)) fail(`op.clipIds references unknown clip: ${id}`);
  const selected = op.clipIds ? new Set(op.clipIds) : null;
  const requested = op.props ?? STYLE_PROPS;
  const presetStyle = op.preset.style;
  const diff = [];
  const skipped = [];
  const next = src.map((clip) => {
    if (selected && !selected.has(clip.id)) return clip;
    const style = { ...clip.style };
    let changed = false;
    for (const prop of STYLE_PROPS) {
      if (!requested.includes(prop)) continue;
      if (!(prop in presetStyle)) { skipped.push({ clipId: clip.id, prop, reason: 'not-in-preset' }); continue; }
      if (clip.locked.includes(prop)) { skipped.push({ clipId: clip.id, prop, reason: 'locked' }); continue; }
      if (clip.modified.includes(prop) && !op.force) { skipped.push({ clipId: clip.id, prop, reason: 'modified' }); continue; }
      const before = clip.style[prop];
      const after = presetStyle[prop];
      if (before === after) continue;
      style[prop] = after;
      changed = true;
      diff.push({ clipId: clip.id, prop, before: before === undefined ? null : before, after });
    }
    return changed ? { ...clip, style } : clip;
  });
  return { clips: next, diff, skipped };
};
const assertDiffValue = (prop, v, label) => (v === null ? null : v === undefined ? fail(`${label} is required`) : assertValue(prop, v));
export const normalizeDiff = (diff) => {
  if (!Array.isArray(diff)) fail('diff must be an array');
  return diff.map((d, i) => {
    if (!isObj(d)) fail(`diff[${i}] must be an object`);
    for (const k of Object.keys(d)) if (!['clipId', 'prop', 'before', 'after'].includes(k)) fail(`diff[${i}] has unknown key: ${k}`);
    if (!isStr(d.clipId)) fail(`diff[${i}].clipId must be a non-empty string`);
    if (!STYLE_PROPS.includes(d.prop)) fail(`diff[${i}].prop has unknown prop: ${String(d.prop)}`);
    for (const k of ['before', 'after']) if (!Object.prototype.hasOwnProperty.call(d, k)) fail(`diff[${i}] must have ${k}`);
    return {
      clipId: d.clipId,
      prop: d.prop,
      before: assertDiffValue(d.prop, d.before, `diff[${i}].before`),
      after: assertDiffValue(d.prop, d.after, `diff[${i}].after`),
    };
  });
};
export const invertDiff = (diffInput) =>
  normalizeDiff(diffInput).reverse().map(({ clipId, prop, before, after }) => ({ clipId, prop, before: after, after: before }));
export const applyDiff = (clips, diffInput) => {
  const src = normalizeClips(clips);
  const diff = normalizeDiff(diffInput);
  const byId = new Map(src.map((c) => [c.id, c]));
  const changes = new Map();
  for (const d of diff) {
    if (!byId.has(d.clipId)) fail(`diff references unknown clip: ${d.clipId}`);
    const key = `${d.clipId}\u0000${d.prop}`;
    if (changes.has(key)) fail(`diff has duplicate entry: ${d.clipId}.${d.prop}`);
    changes.set(key, d);
  }
  return src.map((clip) => {
    const style = { ...clip.style };
    let changed = false;
    for (const prop of STYLE_PROPS) {
      const d = changes.get(`${clip.id}\u0000${prop}`);
      if (!d) continue;
      if (d.after === null) {
        if (prop in style) { delete style[prop]; changed = true; }
      } else if (style[prop] !== d.after) {
        style[prop] = d.after;
        changed = true;
      }
    }
    return changed ? { ...clip, style } : clip;
  });
};
const parseJson = (text, label) => {
  if (typeof text !== 'string') fail(`${label} must be a string`);
  try { return JSON.parse(text); } catch { fail(`${label} is not valid JSON`); }
};
export const serializeOp = (op) => JSON.stringify(normalizeOp(op));
export const parseOp = (text) => normalizeOp(parseJson(text, 'serialized op'));
export const serializeDiff = (diff) => JSON.stringify(normalizeDiff(diff));
export const parseDiff = (text) => normalizeDiff(parseJson(text, 'serialized diff'));
