// Pure, DOM-free clip speed + pitch-keep model (MontaCut UI prep).
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 8;
export const PITCH_KEEP = Object.freeze({ PRESERVE: true, FOLLOW: false });
export const SPEED_BANDS = Object.freeze([
  { id: 'slow', min: MIN_SPEED, max: 1, maxExclusive: true },
  { id: 'normal', min: 1, max: 1, maxExclusive: false },
  { id: 'fast', min: 1, max: MAX_SPEED, minExclusive: true }]);
export class SpeedError extends Error {
  constructor(code, message) { super(message); this.name = 'SpeedError'; this.code = code; }
}
const fail = (code, message) => { throw new SpeedError(code, message); };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const snapshot = (c) => ({ speed: c.speed, pitchKeep: c.pitchKeep });
const parseJson = (input, code, message) => {
  if (typeof input !== 'string') return input;
  try { return JSON.parse(input); } catch { fail(code, message); }
};
export function assertSpeed(speed) {
  if (typeof speed !== 'number' || !Number.isFinite(speed)) fail('INVALID_SPEED', `speed must be a finite number, got ${speed}`);
  if (speed < MIN_SPEED || speed > MAX_SPEED) fail('SPEED_OUT_OF_RANGE', `speed ${speed} outside ${MIN_SPEED}..${MAX_SPEED}`);
  return speed;
}
const assertPitchKeep = (v) => (typeof v === 'boolean' ? v : fail('INVALID_PITCH_KEEP', `pitchKeep must be boolean, got ${v}`));
export const speedBand = (speed) => {
  assertSpeed(speed);
  return speed < 1 ? 'slow' : speed > 1 ? 'fast' : 'normal';
};
export const bandRange = (id) => {
  const band = SPEED_BANDS.find((b) => b.id === id);
  if (!band) fail('INVALID_SCOPE', `unknown speed band: ${id}`);
  return { ...band };
};
export const recommendedPitchKeep = (speed) => speedBand(speed) !== 'normal';
function validateClips(clips) {
  if (!Array.isArray(clips)) fail('INVALID_CLIPS', 'clips must be an array');
  const seen = new Set();
  return clips.map((c, i) => {
    if (!isObj(c)) fail('INVALID_CLIP', `clip[${i}] must be an object`);
    if (typeof c.id !== 'string' || !c.id) fail('INVALID_CLIP_ID', `clip[${i}].id`);
    if (seen.has(c.id)) fail('DUPLICATE_CLIP_ID', `duplicate clip id: ${c.id}`);
    seen.add(c.id);
    if (c.speed !== undefined) assertSpeed(c.speed);
    if (c.pitchKeep !== undefined) assertPitchKeep(c.pitchKeep);
    if (c.locked !== undefined && typeof c.locked !== 'boolean') fail('INVALID_LOCKED', `clip[${i}].locked`);
    return { ...c, speed: c.speed ?? 1, pitchKeep: c.pitchKeep ?? PITCH_KEEP.FOLLOW, locked: c.locked ?? false };
  });
}
function assertState(state) {
  if (!isObj(state) || !Array.isArray(state.clips) || !Array.isArray(state.history)) fail('INVALID_STATE', 'state must come from createState/deserializeState');
  if (state.version !== 1) fail('UNSUPPORTED_VERSION', `version ${state.version}`);
  validateClips(state.clips); return state;
}
export const createState = (clips) => ({ version: 1, clips: validateClips(clips), history: [] });
function selectTargets(clips, scope) {
  if (scope === undefined || scope === null) return clips;
  if (!isObj(scope)) fail('INVALID_SCOPE', 'scope must be an object');
  const hasRange = scope.minSpeed !== undefined || scope.maxSpeed !== undefined;
  const modes = [scope.clipIds !== undefined, scope.band !== undefined, hasRange].filter(Boolean).length;
  if (modes !== 1) fail('INVALID_SCOPE', 'scope needs exactly one of clipIds, band, minSpeed/maxSpeed');
  if (scope.clipIds !== undefined) {
    const list = scope.clipIds;
    if (!Array.isArray(list) || !list.length || list.some((id) => typeof id !== 'string' || !id)) fail('INVALID_SCOPE', 'scope.clipIds must be a non-empty array of ids');
    const missing = list.find((id) => !clips.some((c) => c.id === id));
    if (missing !== undefined) fail('UNKNOWN_CLIP', `unknown clip: ${missing}`);
    const wanted = new Set(list);
    return clips.filter((c) => wanted.has(c.id));
  }
  if (scope.band !== undefined) {
    if (!SPEED_BANDS.some((b) => b.id === scope.band)) fail('INVALID_SCOPE', `unknown speed band: ${scope.band}`);
    return clips.filter((c) => speedBand(c.speed) === scope.band);
  }
  const min = scope.minSpeed ?? MIN_SPEED, max = scope.maxSpeed ?? MAX_SPEED;
  assertSpeed(min); assertSpeed(max);
  if (min > max) fail('INVALID_SCOPE', `minSpeed ${min} > maxSpeed ${max}`);
  return clips.filter((c) => c.speed >= min && c.speed <= max);
}
function applyChanges(state, changes, skipped = []) {
  if (!changes.length && !skipped.length) return state;
  const byId = new Map(changes.map((c) => [c.id, c.after]));
  const clips = state.clips.map((c) => (byId.has(c.id) ? { ...c, ...byId.get(c.id) } : { ...c }));
  return { version: 1, clips, history: [...state.history, { changes, skipped }] };
}
export function setClipSpeed(state, clipId, change) {
  assertState(state); if (!isObj(change)) fail('INVALID_CHANGE', 'change must be an object');
  const speed = assertSpeed(change.speed);
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip) fail('UNKNOWN_CLIP', `unknown clip: ${clipId}`);
  if (clip.locked) fail('LOCKED_CLIP', `clip ${clipId} is locked`);
  const pitchKeep = change.pitchKeep === undefined ? clip.pitchKeep : assertPitchKeep(change.pitchKeep);
  const before = snapshot(clip), after = { speed, pitchKeep };
  if (before.speed === speed && before.pitchKeep === pitchKeep) return state;
  return applyChanges(state, [{ id: clipId, before, after }]);
}
export function setPitchKeep(state, clipId, pitchKeep) {
  assertState(state); assertPitchKeep(pitchKeep);
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip) fail('UNKNOWN_CLIP', `unknown clip: ${clipId}`);
  return setClipSpeed(state, clipId, { speed: clip.speed, pitchKeep });
}
export function applyBatch(state, op) {
  assertState(state);
  if (!isObj(op)) fail('INVALID_BATCH', 'batch must be an object');
  const speed = assertSpeed(op.speed);
  const pitchKeep = op.pitchKeep === undefined ? undefined : assertPitchKeep(op.pitchKeep);
  const changes = [], skipped = [];
  selectTargets(state.clips, op.scope).forEach((clip) => {
    if (clip.locked) { skipped.push({ id: clip.id, reason: 'locked' }); return; }
    const before = snapshot(clip), after = { speed, pitchKeep: pitchKeep ?? clip.pitchKeep };
    if (before.speed === after.speed && before.pitchKeep === after.pitchKeep) return;
    changes.push({ id: clip.id, before, after });
  });
  return applyChanges(state, changes, skipped);
}
export const getUndoDiff = (state) => { const h = assertState(state).history; return h.length ? h[h.length - 1] : null; };
export const canUndo = (state) => assertState(state).history.length > 0;
export function undo(state) {
  const { clips: current, history } = assertState(state);
  if (!history.length) fail('NO_UNDO', 'nothing to undo');
  const entry = history[history.length - 1];
  const byId = new Map(entry.changes.map((c) => [c.id, c.before]));
  const clips = current.map((c) => (byId.has(c.id) ? { ...c, ...byId.get(c.id) } : { ...c }));
  return { version: 1, clips, history: history.slice(0, -1) };
}
export function serializeSetting(setting) {
  if (!isObj(setting)) fail('INVALID_SETTING', 'setting must be an object');
  return JSON.stringify({ speed: assertSpeed(setting.speed), pitchKeep: assertPitchKeep(setting.pitchKeep) });
}
export function parseSetting(input) {
  const data = parseJson(input, 'INVALID_JSON', 'cannot parse setting JSON');
  if (!isObj(data)) fail('INVALID_SETTING', 'setting must be an object');
  const extra = Object.keys(data).filter((k) => k !== 'speed' && k !== 'pitchKeep');
  if (extra.length) fail('INVALID_SETTING', `unexpected keys: ${extra.join(',')}`);
  return { speed: assertSpeed(data.speed), pitchKeep: assertPitchKeep(data.pitchKeep) };
}
export const serializeState = (state) => (assertState(state), JSON.stringify(state));
export function deserializeState(input) {
  const data = parseJson(input, 'INVALID_JSON', 'cannot parse state JSON');
  if (!isObj(data)) fail('INVALID_STATE', 'state payload must be an object');
  if (data.version !== 1) fail('UNSUPPORTED_VERSION', `version ${data.version}`);
  const clips = validateClips(data.clips);
  if (!Array.isArray(data.history)) fail('INVALID_STATE', 'history must be an array');
  const ids = new Set(clips.map((c) => c.id));
  const bad = (w) => fail('INVALID_STATE', w);
  const snap = (s, w) => {
    if (!isObj(s)) bad(w);
    try { return { speed: assertSpeed(s.speed), pitchKeep: assertPitchKeep(s.pitchKeep) }; } catch { return bad(w); }
  };
  const history = data.history.map((e, i) => {
    if (!isObj(e) || !Array.isArray(e.changes) || !Array.isArray(e.skipped)) bad(`history[${i}]`);
    return {
      changes: e.changes.map((ch, j) => {
        const w = `history[${i}].changes[${j}]`;
        if (!isObj(ch) || !ids.has(ch.id)) bad(w);
        return { id: ch.id, before: snap(ch.before, `${w}.before`), after: snap(ch.after, `${w}.after`) };
      }),
      skipped: e.skipped.map((s, j) => {
        if (!isObj(s) || typeof s.id !== 'string' || s.reason !== 'locked') bad(`history[${i}].skipped[${j}]`);
        return { id: s.id, reason: s.reason };
      }),
    };
  });
  return { version: 1, clips, history };
}
export const RECIPES = Object.freeze({
  setSpeed: (clipId, speed, pitchKeep) => ({ op: 'setSpeed', clipId, speed, pitchKeep }),
  setPitchKeep: (clipId, pitchKeep) => ({ op: 'setPitchKeep', clipId, pitchKeep }),
  applyBatch: (speed, pitchKeep, scope) => ({ op: 'applyBatch', speed, pitchKeep, scope }),
  undo: () => ({ op: 'undo' }),
});
export function applyRecipe(state, recipe) {
  if (!isObj(recipe)) fail('INVALID_RECIPE', 'recipe must be an object');
  const { op } = recipe;
  if (op === 'setSpeed') return setClipSpeed(state, recipe.clipId, { speed: recipe.speed, pitchKeep: recipe.pitchKeep });
  if (op === 'setPitchKeep') return setPitchKeep(state, recipe.clipId, recipe.pitchKeep);
  if (op === 'applyBatch') return applyBatch(state, { speed: recipe.speed, pitchKeep: recipe.pitchKeep, scope: recipe.scope });
  if (op === 'undo') return undo(state);
  return fail('UNKNOWN_RECIPE', `unknown op: ${op}`);
}
export const applyRecipes = (state, recipes) => (Array.isArray(recipes) ? recipes.reduce(applyRecipe, state) : fail('INVALID_RECIPE', 'recipes must be an array'));
