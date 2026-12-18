// monta clip blend mode pure module (DOM-free; UI, AI API, recipe)
export const SCHEMA_VERSION = 1;

export const BLEND_MODES = Object.freeze([
  'normal', 'multiply', 'screen', 'overlay', 'lighten', 'darken',
]);

export const BLEND_MODE_INFO = Object.freeze({
  normal: Object.freeze({ id: 'normal', label: '일반', previewLabel: '일반 · 원본 그대로', css: 'normal' }),
  multiply: Object.freeze({ id: 'multiply', label: '곱하기', previewLabel: '곱하기 · 어두운 색 합성', css: 'multiply' }),
  screen: Object.freeze({ id: 'screen', label: '스크린', previewLabel: '스크린 · 밝은 색 합성', css: 'screen' }),
  overlay: Object.freeze({ id: 'overlay', label: '오버레이', previewLabel: '오버레이 · 대비 강조', css: 'overlay' }),
  lighten: Object.freeze({ id: 'lighten', label: '밝게', previewLabel: '밝게 · 밝은 쪽 유지', css: 'lighten' }),
  darken: Object.freeze({ id: 'darken', label: '어둡게', previewLabel: '어둡게 · 어두운 쪽 유지', css: 'darken' }),
});

export const DEFAULT_BLEND_MODE = 'normal';

// Platform-dependent shortcut hints kept in one replaceable boundary (mac is the dev baseline).
export const PLATFORM_SHORTCUTS = Object.freeze({
  mac: Object.freeze({ next: 'Option+B', prev: 'Option+Shift+B' }),
  other: Object.freeze({ next: 'Alt+B', prev: 'Alt+Shift+B' }),
});

export function getCycleShortcut(step = 1, platform = 'mac') {
  const table = platform === 'mac' ? PLATFORM_SHORTCUTS.mac : PLATFORM_SHORTCUTS.other;
  return step < 0 ? table.prev : table.next;
}

export const AI_SCHEMA = Object.freeze({
  modes: BLEND_MODES,
  actions: Object.freeze({
    'blendMode.setTrack': Object.freeze({ mode: BLEND_MODES }),
    'blendMode.setClip': Object.freeze({ clipId: 'string', mode: Object.freeze([...BLEND_MODES, null]) }),
    'blendMode.cycleTrack': Object.freeze({ step: 'integer' }),
    'blendMode.cycleClip': Object.freeze({ clipId: 'string', step: 'integer' }),
  }),
});

export const isBlendMode = (value) => typeof value === 'string' && BLEND_MODES.includes(value);

/** Strict mode validation. Returns { ok, errors }. */
export function validateBlendMode(value) {
  if (isBlendMode(value)) return { ok: true, errors: [] };
  return { ok: false, errors: [`blendMode must be one of ${BLEND_MODES.join(', ')}: ${String(value)}`] };
}

/** Normalize arbitrary input to a known mode, falling back to `fallback` (itself validated). */
export function normalizeBlendMode(value, fallback = DEFAULT_BLEND_MODE) {
  if (isBlendMode(value)) return value;
  return isBlendMode(fallback) ? fallback : DEFAULT_BLEND_MODE;
}

export function getBlendModeInfo(mode) {
  if (!isBlendMode(mode)) throw new Error(`unknown blend mode: ${String(mode)}`);
  return BLEND_MODE_INFO[mode];
}

/** Cycle mode by integer step with wrap-around (shortcut / UI arrows / AI recipe). */
export function cycleBlendMode(mode, step = 1) {
  if (!isBlendMode(mode)) throw new Error(`unknown blend mode: ${String(mode)}`);
  if (!Number.isInteger(step)) throw new Error(`step must be an integer: ${String(step)}`);
  const index = BLEND_MODES.indexOf(mode);
  const len = BLEND_MODES.length;
  return BLEND_MODES[(((index + step) % len) + len) % len];
}

export const nextBlendMode = (mode) => cycleBlendMode(mode, 1);
export const prevBlendMode = (mode) => cycleBlendMode(mode, -1);

const emptyState = () => ({ track: { blendMode: DEFAULT_BLEND_MODE }, clips: {} });

function assertState(state) {
  if (!state || typeof state !== 'object') throw new Error('state must be an object');
  if (!state.track || typeof state.track !== 'object') throw new Error('state.track must be an object');
  if (!isBlendMode(state.track.blendMode)) throw new Error(`invalid track blendMode: ${String(state.track.blendMode)}`);
  if (!state.clips || typeof state.clips !== 'object' || Array.isArray(state.clips)) {
    throw new Error('state.clips must be an object');
  }
  for (const [clipId, mode] of Object.entries(state.clips)) {
    if (!clipId) throw new Error('clipId must be a non-empty string');
    if (!isBlendMode(mode)) throw new Error(`invalid clip blendMode for ${clipId}: ${String(mode)}`);
  }
}

export function createBlendState() {
  return emptyState();
}

/** Track default (inherited by clips without an override). */
export function setTrackBlendMode(state, mode) {
  assertState(state);
  if (!isBlendMode(mode)) throw new Error(`unknown blend mode: ${String(mode)}`);
  return { track: { blendMode: mode }, clips: { ...state.clips } };
}

/** Clip override; mode=null clears the override so the clip inherits the track default. */
export function setClipBlendMode(state, clipId, mode) {
  assertState(state);
  if (typeof clipId !== 'string' || clipId === '') throw new Error('clipId must be a non-empty string');
  if (mode !== null && !isBlendMode(mode)) throw new Error(`unknown blend mode: ${String(mode)}`);
  const clips = { ...state.clips };
  if (mode === null) delete clips[clipId];
  else clips[clipId] = mode;
  return { track: { blendMode: state.track.blendMode }, clips };
}

/** Resolve effective mode for a clip: clip override > track default > normal. */
export function resolveClipBlendMode(state, clipId) {
  assertState(state);
  if (typeof clipId !== 'string' || clipId === '') throw new Error('clipId must be a non-empty string');
  if (Object.prototype.hasOwnProperty.call(state.clips, clipId)) {
    return { mode: state.clips[clipId], source: 'clip' };
  }
  return { mode: state.track.blendMode, source: 'track' };
}

export function serializeBlendState(state) {
  assertState(state);
  const clips = Object.fromEntries(Object.entries(state.clips).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({ version: SCHEMA_VERSION, track: { blendMode: state.track.blendMode }, clips });
}

export function deserializeBlendState(text) {
  if (typeof text !== 'string') throw new Error('serialized state must be a string');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('invalid JSON');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('state must be an object');
  if (raw.version !== SCHEMA_VERSION) throw new Error(`unsupported version: ${String(raw.version)}`);
  assertState(raw);
  return { track: { blendMode: raw.track.blendMode }, clips: { ...raw.clips } };
}

/** Apply an AI/recipe action to the state (same operations as the UI). */
export function applyBlendAction(state, action) {
  assertState(state);
  if (!action || typeof action !== 'object') throw new Error('action must be an object');
  const { type, clipId, mode, step } = action;
  switch (type) {
    case 'blendMode.setTrack':
      return setTrackBlendMode(state, mode);
    case 'blendMode.setClip':
      return setClipBlendMode(state, clipId, mode);
    case 'blendMode.cycleTrack':
      return setTrackBlendMode(state, cycleBlendMode(state.track.blendMode, step ?? 1));
    case 'blendMode.cycleClip': {
      if (typeof clipId !== 'string' || clipId === '') throw new Error('clipId must be a non-empty string');
      const current = resolveClipBlendMode(state, clipId).mode;
      return setClipBlendMode(state, clipId, cycleBlendMode(current, step ?? 1));
    }
    default:
      throw new Error(`unknown blend action: ${String(type)}`);
  }
}
