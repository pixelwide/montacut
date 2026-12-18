// MontaCut project template save/apply rules: pure, DOM-free, JSON-serializable.
// Media assets, absolute paths, and project notes are excluded by allowlist extraction.
// Platform-dependent path checks live ONLY in PLATFORMS (replaceable boundary).
export const TEMPLATE_VERSION = 1;
export const TRACK_KINDS = Object.freeze(['video', 'overlay', 'audio', 'subtitle']);
export const FPS_VALUES = Object.freeze([24, 25, 30, 60]);
export const DEFAULTS = Object.freeze({
  canvas: Object.freeze({ width: 1080, height: 1920, fps: 30, aspectRatio: '9:16', colorSpace: 'bt709' }),
  tracks: Object.freeze([Object.freeze({ id: 'v1', kind: 'video', role: 'main', locked: true, status: 'ready' }),
    Object.freeze({ id: 'a1', kind: 'audio', role: 'voice', locked: false, status: 'ready' }),
    Object.freeze({ id: 't1', kind: 'subtitle', role: 'main-subtitle', locked: false, status: 'ready' })]),
  textStyle: Object.freeze({ fontId: 'default-sans', fontSizePx: 44, color: '#ffffff', outlineColor: '#000000', maxLines: 2, maxCps: 17, position: 'bottom-center' }),
  export: Object.freeze({ presetId: 'youtube-shorts-vertical', format: 'mp4', codec: 'h264', bitrateKbps: 12000 }),
});
const absPosix = (p) => p.startsWith('/');
const absWin = (p) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
export const PLATFORMS = Object.freeze({
  darwin: Object.freeze({ id: 'darwin', status: 'primary: tested mac baseline', isAbsolutePath: absPosix }),
  linux: Object.freeze({ id: 'linux', status: 'untested: mac-first policy', isAbsolutePath: absPosix }),
  win32: Object.freeze({ id: 'win32', status: 'untested: mac-first policy', isAbsolutePath: absWin })});
export const MAC_ONLY = Object.freeze(['darwin is the only tested platform',
  'absolute-path detection uses PLATFORMS[platform].isAbsolutePath; win32/linux behavior is untested']);
const CANVAS_KEYS = ['width', 'height', 'fps', 'aspectRatio', 'colorSpace'];
const TRACK_KEYS = ['id', 'kind', 'role', 'locked', 'status'];
const TEXT_KEYS = ['fontId', 'fontSizePx', 'color', 'outlineColor', 'maxLines', 'maxCps', 'position'];
const EXPORT_KEYS = ['presetId', 'format', 'codec', 'bitrateKbps'];
const fail = (message) => { throw new TypeError(`invalid input: ${message}`); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const resolvePlatform = (platform = 'darwin') => { const a = PLATFORMS[platform]; if (!a) fail(`unknown platform: ${String(platform)}`); return a; };
function text(value, label, adapter) {
  if (typeof value !== 'string' || !value.trim()) fail(`${label} must be a non-empty string`);
  const v = value.trim();
  if (adapter.isAbsolutePath(v)) fail(`${label} must not be an absolute path`); return v;
}
const integer = (v, l, min, max = Number.MAX_SAFE_INTEGER) => { if (!Number.isInteger(v) || v < min || v > max) fail(`${l} must be an integer in ${min}..${max}`); return v; };
const number = (v, l, min, max = Number.MAX_SAFE_INTEGER) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) fail(`${l} must be a number in ${min}..${max}`); return v; };
const section = (input, key) => { const v = input[key] === undefined ? {} : input[key]; if (!isObj(v)) fail(`${key} must be an object`); return v; };
function pick(obj, keys) {
  if (obj === undefined) return undefined;
  if (!isObj(obj)) fail('project section must be an object');
  const out = {}; for (const key of keys) if (obj[key] !== undefined) out[key] = obj[key];
  return out;
}
/** Normalize a template: missing fields fall back to DEFAULTS, unknown fields (media/notes/paths) are dropped. */
export function normalizeTemplate(input, options = {}) {
  if (!isObj(input)) fail('template must be an object');
  if (!isObj(options)) fail('options must be an object');
  const adapter = resolvePlatform(options.platform);
  const warnings = [];
  let version = input.version;
  if (version === undefined || version === null) { version = TEMPLATE_VERSION; warnings.push('missing-version'); }
  else if (!Number.isInteger(version) || version < 0) fail('version must be a non-negative integer');
  if (version !== TEMPLATE_VERSION) warnings.push(`version-mismatch:${version}->${TEMPLATE_VERSION}`);
  const name = text(input.name, 'name', adapter);
  const c = section(input, 'canvas');
  const canvas = Object.freeze({
    width: integer(c.width ?? DEFAULTS.canvas.width, 'canvas.width', 16), height: integer(c.height ?? DEFAULTS.canvas.height, 'canvas.height', 16),
    fps: c.fps ?? DEFAULTS.canvas.fps, aspectRatio: text(c.aspectRatio ?? DEFAULTS.canvas.aspectRatio, 'canvas.aspectRatio', adapter),
    colorSpace: text(c.colorSpace ?? DEFAULTS.canvas.colorSpace, 'canvas.colorSpace', adapter) });
  if (canvas.width % 2 !== 0 || canvas.height % 2 !== 0) fail('canvas width/height must be even');
  if (!FPS_VALUES.includes(canvas.fps)) fail(`canvas.fps must be one of: ${FPS_VALUES.join(', ')}`);
  const ts = section(input, 'textStyle');
  const textStyle = Object.freeze({
    fontId: text(ts.fontId ?? DEFAULTS.textStyle.fontId, 'textStyle.fontId', adapter),
    fontSizePx: integer(ts.fontSizePx ?? DEFAULTS.textStyle.fontSizePx, 'textStyle.fontSizePx', 8, 400),
    color: text(ts.color ?? DEFAULTS.textStyle.color, 'textStyle.color', adapter), outlineColor: text(ts.outlineColor ?? DEFAULTS.textStyle.outlineColor, 'textStyle.outlineColor', adapter),
    maxLines: integer(ts.maxLines ?? DEFAULTS.textStyle.maxLines, 'textStyle.maxLines', 1, 3),
    maxCps: number(ts.maxCps ?? DEFAULTS.textStyle.maxCps, 'textStyle.maxCps', 1, 60), position: text(ts.position ?? DEFAULTS.textStyle.position, 'textStyle.position', adapter) });
  const ex = section(input, 'export');
  const exportSettings = Object.freeze({
    presetId: text(ex.presetId ?? DEFAULTS.export.presetId, 'export.presetId', adapter), format: text(ex.format ?? DEFAULTS.export.format, 'export.format', adapter),
    codec: text(ex.codec ?? DEFAULTS.export.codec, 'export.codec', adapter), bitrateKbps: integer(ex.bitrateKbps ?? DEFAULTS.export.bitrateKbps, 'export.bitrateKbps', 100) });
  const rawTracks = input.tracks === undefined ? DEFAULTS.tracks : input.tracks;
  if (!Array.isArray(rawTracks) || rawTracks.length === 0) fail('tracks must be a non-empty array');
  const seen = new Set();
  const tracks = Object.freeze(rawTracks.map((tr, i) => {
    if (!isObj(tr)) fail(`tracks[${i}] must be an object`);
    const id = text(tr.id, `tracks[${i}].id`, adapter);
    if (seen.has(id)) fail(`duplicate track id: ${id}`);
    seen.add(id);
    const kind = tr.kind ?? 'video';
    if (!TRACK_KINDS.includes(kind)) fail(`tracks[${i}].kind must be one of: ${TRACK_KINDS.join(', ')}`);
    const locked = tr.locked ?? false;
    if (typeof locked !== 'boolean') fail(`tracks[${i}].locked must be a boolean`);
    const status = tr.status ?? 'ready';
    if (!['ready', 'prep', 'manual'].includes(status)) fail(`tracks[${i}].status is invalid`);
    return Object.freeze({ id, kind, role: text(tr.role ?? 'main', `tracks[${i}].role`, adapter), locked, status }); }));
  return Object.freeze({ version: TEMPLATE_VERSION, name, canvas, tracks, textStyle,
    export: exportSettings, warnings: Object.freeze(warnings) });
}
/** Extract only canvas, tracks, text style, and export settings. Media, absolute paths, notes are force-excluded. */
export function extractTemplate(project, options = {}) {
  if (!isObj(project)) fail('project must be an object');
  if (!isObj(options)) fail('options must be an object');
  const name = options.name ?? project.name;
  if (typeof name !== 'string' || !name.trim()) fail('template name is required');
  let tracks;
  if (project.tracks !== undefined) {
    if (!Array.isArray(project.tracks)) fail('project.tracks must be an array');
    tracks = project.tracks.map((tr) => pick(tr, TRACK_KEYS));
  }
  return normalizeTemplate({ version: TEMPLATE_VERSION, name, canvas: pick(project.canvas, CANVAS_KEYS), tracks,
    textStyle: pick(project.textStyle, TEXT_KEYS), export: pick(project.export, EXPORT_KEYS) }, options);
}
/** Apply template to a project without mutating it. Template settings overwrite; project-only data is preserved. */
export function applyTemplate(project, template, options = {}) {
  if (!isObj(project)) fail('project must be an object');
  const t = normalizeTemplate(template, options);
  const prevTracks = Array.isArray(project.tracks) ? project.tracks.filter(isObj) : [];
  const byId = new Map(prevTracks.map((tr) => [tr.id, tr]));
  const tracks = Object.freeze(t.tracks.map((tr) => {
    const prev = byId.get(tr.id);
    const extra = prev ? Object.fromEntries(Object.entries(prev).filter(([k]) => !TRACK_KEYS.includes(k))) : {};
    return Object.freeze({ ...extra, ...tr });
  }));
  const merge = (base, next) => Object.freeze({ ...(isObj(base) ? base : {}), ...next });
  return Object.freeze({ ...project, canvas: merge(project.canvas, t.canvas), tracks,
    textStyle: merge(project.textStyle, t.textStyle), export: merge(project.export, t.export),
    template: Object.freeze({ name: t.name, version: t.version }), warnings: t.warnings });
}
/** Resolve duplicate template names: "Name" -> "Name (2)" -> "Name (3)". */
export function uniqueName(base, existing = []) {
  if (typeof base !== 'string' || !base.trim()) fail('name must be a non-empty string');
  if (!Array.isArray(existing)) fail('existing names must be an array');
  const taken = new Set(existing.map((n, i) => {
    if (typeof n !== 'string' || !n.trim()) fail(`existing[${i}] must be a non-empty string`); return n.trim().toLowerCase(); }));
  const stem = base.trim();
  if (!taken.has(stem.toLowerCase())) return stem;
  let i = 2;
  while (taken.has(`${stem} (${i})`.toLowerCase())) i += 1;
  return `${stem} (${i})`;
}
/** Save template into a list, auto-renaming on duplicate name. Inputs are not mutated. */
export function saveTemplate(templates, template, options = {}) {
  if (!Array.isArray(templates)) fail('templates must be an array');
  const t = normalizeTemplate(template, options);
  const adapter = resolvePlatform(options.platform);
  const names = templates.map((x, i) => {
    if (!isObj(x)) fail(`templates[${i}] must be an object`); return text(x.name, `templates[${i}].name`, adapter); });
  const saved = Object.freeze({ ...t, name: uniqueName(t.name, names) });
  return Object.freeze({ template: saved, templates: Object.freeze([...templates, saved]) });
}
export function serializeTemplate(template, options = {}) {
  const t = normalizeTemplate(template, options);
  return JSON.stringify({ version: t.version, name: t.name, canvas: t.canvas, tracks: t.tracks,
    textStyle: t.textStyle, export: t.export, warnings: t.warnings });
}
export function deserializeTemplate(json, options = {}) {
  if (typeof json !== 'string') fail('template JSON must be a string');
  let data;
  try { data = JSON.parse(json); } catch { fail('malformed template JSON'); }
  return normalizeTemplate(data, options);
}
/** JSON-in/JSON-out operations shared by UI, AI API, and recipes. */
export const OPERATIONS = Object.freeze({
  extract: (p) => extractTemplate(p.project, p.options ?? {}),
  normalize: (p) => normalizeTemplate(p.template, p.options ?? {}),
  apply: (p) => applyTemplate(p.project, p.template, p.options ?? {}),
  'unique-name': (p) => uniqueName(p.name, p.existing ?? []),
  save: (p) => saveTemplate(p.templates, p.template, p.options ?? {}),
  serialize: (p) => serializeTemplate(p.template, p.options ?? {}),
  deserialize: (p) => deserializeTemplate(p.json, p.options ?? {}),
});
export function runOperation(op, payload = {}) {
  if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op)) fail(`unknown operation: ${String(op)}`);
  if (!isObj(payload)) fail('payload must be an object');
  return OPERATIONS[op](payload);
}
export function runInstruction(json) {
  if (typeof json !== 'string') fail('instruction must be a JSON string');
  let instruction;
  try { instruction = JSON.parse(json); } catch { fail('malformed instruction JSON'); }
  if (!isObj(instruction)) fail('instruction must be an object with op and payload');
  return runOperation(instruction.op, instruction.payload ?? {});
}
