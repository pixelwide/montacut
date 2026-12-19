// preview-fullscreen-theater.mjs
// Pure, DOM-free state model for MontaCut preview normal / theater / fullscreen modes.
// - Mode transitions are immutable and idempotent (duplicate enter/exit are safe).
// - Fullscreen exit (including Escape) restores the previous non-fullscreen mode.
// - Playback (playing/playhead/speed) and display options (safeArea/subtitles/overlayInfo)
//   are preserved across mode changes; switching modes never stops playback.
// - Controls auto-hide is decided from elapsed idle ms only; the host owns the real timer.
// - Letterbox math is defensive against NaN / 0 / negative / non-finite resolutions.
// - All exports are prefixed with PREVIEW_FULLSCREEN_ / previewFullscreen-ish names
//   to stay collision-free when merged into the host src/modules barrel.

export const PREVIEW_FULLSCREEN_SCHEMA_VERSION = 1;
export const PREVIEW_FULLSCREEN_STATE_VERSION = PREVIEW_FULLSCREEN_SCHEMA_VERSION;

export const PREVIEW_FULLSCREEN_MODES = Object.freeze(['normal', 'theater', 'fullscreen']);
export const PREVIEW_FULLSCREEN_DEFAULT_MODE = 'normal';
export const PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS = 2500;
export const PREVIEW_FULLSCREEN_DEFAULT_RESOLUTION = Object.freeze({ width: 1920, height: 1080 });

export const PREVIEW_FULLSCREEN_DEFAULT_PLAYBACK = Object.freeze({
  playing: false,
  playhead: 0,
  speed: 1,
});

export const PREVIEW_FULLSCREEN_DEFAULT_DISPLAY = Object.freeze({
  safeArea: false,
  subtitles: false,
  overlayInfo: false,
});

export const PREVIEW_FULLSCREEN_DEFAULT_CONTROLS = Object.freeze({
  visible: true,
  idleMs: 0,
  autoHideMs: PREVIEW_FULLSCREEN_DEFAULT_AUTOHIDE_MS,
});

export const PREVIEW_FULLSCREEN_ICON_NAMES = Object.freeze({
  theaterEnter: 'theater',
  theaterExit: 'theater-active',
  fullscreenEnter: 'fullscreen',
  fullscreenExit: 'fullscreen-exit',
});

export const PREVIEW_FULLSCREEN_ACTION_TYPES = Object.freeze([
  'setMode',
  'enterFullscreen',
  'exitFullscreen',
  'toggleFullscreen',
  'enterTheater',
  'exitTheater',
  'toggleTheater',
  'escape',
  'pointerActivity',
  'tickControls',
  'setAutoHideMs',
  'setDisplay',
  'setDisplayOption',
  'toggleDisplayOption',
  'setPlayback',
  'setPlaying',
  'seek',
  'setSpeed',
  'reset',
]);

export const PREVIEW_FULLSCREEN_ERROR_CODES = Object.freeze({
  INVALID_STATE: 'INVALID_STATE',
  INVALID_MODE: 'INVALID_MODE',
  INVALID_PLAYBACK: 'INVALID_PLAYBACK',
  INVALID_DISPLAY: 'INVALID_DISPLAY',
  INVALID_DISPLAY_OPTION: 'INVALID_DISPLAY_OPTION',
  INVALID_CONTROLS: 'INVALID_CONTROLS',
  INVALID_RESOLUTION: 'INVALID_RESOLUTION',
  INVALID_ACTION: 'INVALID_ACTION',
  INVALID_RECIPE: 'INVALID_RECIPE',
  INVALID_PLATFORM: 'INVALID_PLATFORM',
});

export class PreviewFullscreenError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'PreviewFullscreenError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function isPreviewFullscreenError(value) {
  return value instanceof PreviewFullscreenError;
}

// ---------------------------------------------------------------------------
// Platform boundary (development baseline: macOS)
// Path / encoder / shortcut assumptions live here so future Windows/Linux support
// only needs a new profile, not edits to the pure state model.
// ---------------------------------------------------------------------------

export const PREVIEW_FULLSCREEN_PLATFORM_BASELINE = 'macos';

export const PREVIEW_FULLSCREEN_MAC_ONLY_FEATURES = Object.freeze([
  'macOS default exit-fullscreen key: Escape (event.key "Escape", legacy alias "Esc")',
  'Host owns native fullscreen (BrowserWindow.setFullScreen / DOM requestFullscreen); module is DOM-free',
  'Host owns the controls auto-hide timer (setTimeout); module only decides visible/hidden from elapsed ms',
  'Theater panel collapse widths are host layout values; macOS baseline only lists them here',
  'macOS encoder selection stays owned by the host; preview mode never touches render output',
]);

const MAC_ESCAPE_KEY = Object.freeze({ key: 'Escape', code: 'Escape', aliases: Object.freeze(['Esc']) });
const GENERIC_ESCAPE_KEY = Object.freeze({ key: 'Escape', code: 'Escape', aliases: Object.freeze(['Esc']) });

export const PREVIEW_FULLSCREEN_PLATFORM_PROFILES = Object.freeze({
  macos: Object.freeze({
    id: 'macos',
    label: 'macOS',
    devBaseline: true,
    macOnly: true,
    pathSeparator: '/',
    fullscreenApiOwner: 'host',
    autoHideTimerOwner: 'host',
    escapeKey: MAC_ESCAPE_KEY,
  }),
  generic: Object.freeze({
    id: 'generic',
    label: 'Generic (future Windows/Linux)',
    devBaseline: false,
    macOnly: false,
    pathSeparator: '/',
    fullscreenApiOwner: 'host',
    autoHideTimerOwner: 'host',
    escapeKey: GENERIC_ESCAPE_KEY,
  }),
});

export const PREVIEW_FULLSCREEN_PLATFORM_BOUNDARY = Object.freeze({
  baseline: PREVIEW_FULLSCREEN_PLATFORM_BASELINE,
  domFree: true,
  hostOwnsFullscreenApi: true,
  hostOwnsAutoHideTimer: true,
  hostOwnsTheaterLayout: true,
  macOnlyFeatures: PREVIEW_FULLSCREEN_MAC_ONLY_FEATURES,
});

export function getPreviewFullscreenPlatformProfile(platform = PREVIEW_FULLSCREEN_PLATFORM_BASELINE) {
  if (platform === 'macos' || platform === 'darwin' || platform === 'mac') {
    return PREVIEW_FULLSCREEN_PLATFORM_PROFILES.macos;
  }
  if (platform === 'generic' || platform === 'windows' || platform === 'win32' || platform === 'linux') {
    return PREVIEW_FULLSCREEN_PLATFORM_PROFILES.generic;
  }
  throw new PreviewFullscreenError(
    PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLATFORM,
    `unknown platform: ${String(platform)}`,
  );
}

export function isPreviewFullscreenEscapeEvent(event, platform = PREVIEW_FULLSCREEN_PLATFORM_BASELINE) {
  const profile = getPreviewFullscreenPlatformProfile(platform);
  if (!event || typeof event !== 'object') return false;
  const { key, code } = event;
  if (key === profile.escapeKey.key || code === profile.escapeKey.code) return true;
  return profile.escapeKey.aliases.includes(key);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const MODE_ALIASES = Object.freeze({
  normal: 'normal',
  default: 'normal',
  standard: 'normal',
  일반: 'normal',
  theater: 'theater',
  theatre: 'theater',
  'theater-mode': 'theater',
  'theatre-mode': 'theater',
  시어터: 'theater',
  극장: 'theater',
  fullscreen: 'fullscreen',
  'full-screen': 'fullscreen',
  'full screen': 'fullscreen',
  전체화면: 'fullscreen',
  full: 'fullscreen',
});

const DISPLAY_OPTION_KEYS = Object.freeze(['safeArea', 'subtitles', 'overlayInfo']);

const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function lookupMode(value) {
  if (typeof value !== 'string') return undefined;
  return MODE_ALIASES[value.trim().toLowerCase()];
}

export function isPreviewFullscreenMode(value) {
  return lookupMode(value) !== undefined;
}

export function normalizePreviewFullscreenMode(value) {
  const mode = lookupMode(value);
  if (!mode) {
    throw new PreviewFullscreenError(
      PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_MODE,
      `mode must be normal|theater|fullscreen, got ${String(value)}`,
    );
  }
  return mode;
}

function fail(code, message, details) {
  throw new PreviewFullscreenError(code, message, details);
}

function assertPlainObject(value, name, code = PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_STATE) {
  if (!isPlainObject(value)) fail(code, `${name} must be a plain object`);
  return value;
}

function normalizePlayback(input, base = PREVIEW_FULLSCREEN_DEFAULT_PLAYBACK) {
  if (input === undefined) return { ...base };
  assertPlainObject(input, 'playback', PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLAYBACK);
  const playing = input.playing === undefined ? base.playing : input.playing;
  const playhead = input.playhead === undefined ? base.playhead : input.playhead;
  const speed = input.speed === undefined ? base.speed : input.speed;
  if (typeof playing !== 'boolean') {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLAYBACK, 'playback.playing must be a boolean');
  }
  if (typeof playhead !== 'number' || !Number.isFinite(playhead) || playhead < 0) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLAYBACK, 'playback.playhead must be a finite number >= 0');
  }
  if (typeof speed !== 'number' || !Number.isFinite(speed) || !(speed > 0)) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLAYBACK, 'playback.speed must be a finite number > 0');
  }
  return { playing, playhead, speed };
}

function normalizeDisplay(input, base = PREVIEW_FULLSCREEN_DEFAULT_DISPLAY) {
  if (input === undefined) return { ...base };
  assertPlainObject(input, 'display', PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY);
  const out = {};
  for (const key of DISPLAY_OPTION_KEYS) {
    const value = input[key] === undefined ? base[key] : input[key];
    if (typeof value !== 'boolean') {
      fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY, `display.${key} must be a boolean`);
    }
    out[key] = value;
  }
  return out;
}

function normalizeControls(input, mode, base = PREVIEW_FULLSCREEN_DEFAULT_CONTROLS) {
  if (input === undefined) {
    if (mode === 'fullscreen') return { ...base };
    return { visible: true, idleMs: 0, autoHideMs: base.autoHideMs };
  }
  assertPlainObject(input, 'controls', PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS);
  const autoHideMs = input.autoHideMs === undefined ? base.autoHideMs : input.autoHideMs;
  if (typeof autoHideMs !== 'number' || !Number.isFinite(autoHideMs) || autoHideMs < 0) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS, 'controls.autoHideMs must be a finite number >= 0');
  }
  if (mode !== 'fullscreen') {
    return { visible: true, idleMs: 0, autoHideMs };
  }
  let idleMs = input.idleMs === undefined ? base.idleMs : input.idleMs;
  if (typeof idleMs !== 'number' || !Number.isFinite(idleMs) || idleMs < 0) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS, 'controls.idleMs must be a finite number >= 0');
  }
  const visibleInput = input.visible === undefined ? base.visible : input.visible;
  if (typeof visibleInput !== 'boolean') {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS, 'controls.visible must be a boolean');
  }
  idleMs = Math.min(idleMs, autoHideMs);
  let visible = visibleInput;
  if (idleMs >= autoHideMs) visible = false;
  if (!visible) idleMs = autoHideMs;
  return { visible, idleMs, autoHideMs };
}

function buildState({ mode, restoreMode, playback, display, controls }) {
  return deepFreeze({
    version: PREVIEW_FULLSCREEN_STATE_VERSION,
    mode,
    restoreMode,
    playback,
    display,
    controls,
  });
}

export function createPreviewFullscreenState(overrides = {}) {
  if (overrides === null || overrides === undefined) overrides = {};
  assertPlainObject(overrides, 'overrides');
  const mode = overrides.mode === undefined
    ? PREVIEW_FULLSCREEN_DEFAULT_MODE
    : normalizePreviewFullscreenMode(overrides.mode);

  let restoreMode;
  if (mode === 'fullscreen') {
    const raw = overrides.restoreMode === undefined
      ? PREVIEW_FULLSCREEN_DEFAULT_MODE
      : normalizePreviewFullscreenMode(overrides.restoreMode);
    restoreMode = raw === 'fullscreen' ? PREVIEW_FULLSCREEN_DEFAULT_MODE : raw;
  } else {
    restoreMode = mode;
  }

  const playback = normalizePlayback(overrides.playback);
  const display = normalizeDisplay(overrides.display);
  const controls = normalizeControls(overrides.controls, mode);
  return buildState({ mode, restoreMode, playback, display, controls });
}

export function assertPreviewFullscreenState(state) {
  assertPlainObject(state, 'state');
  const mode = normalizePreviewFullscreenMode(state.mode);
  const restoreRaw = state.restoreMode === undefined ? mode : state.restoreMode;
  const restoreMode = normalizePreviewFullscreenMode(restoreRaw);
  if (restoreMode === 'fullscreen') {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_STATE, 'restoreMode must be normal or theater');
  }
  normalizePlayback(state.playback);
  normalizeDisplay(state.display);
  assertPlainObject(state.controls, 'controls', PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS);
  const { visible, idleMs, autoHideMs } = state.controls;
  if (typeof visible !== 'boolean') {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS, 'controls.visible must be a boolean');
  }
  if (typeof idleMs !== 'number' || !Number.isFinite(idleMs) || idleMs < 0) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS, 'controls.idleMs must be a finite number >= 0');
  }
  if (typeof autoHideMs !== 'number' || !Number.isFinite(autoHideMs) || autoHideMs < 0) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS, 'controls.autoHideMs must be a finite number >= 0');
  }
  return state;
}

// Validate + normalize a state (returns a fresh deep-frozen copy).
export function validatePreviewFullscreenState(state) {
  assertPreviewFullscreenState(state);
  return createPreviewFullscreenState(state);
}

// ---------------------------------------------------------------------------
// Mode transitions (pure, immutable, duplicate-safe)
// ---------------------------------------------------------------------------

function cloneWith(state, patch) {
  return buildState({
    mode: patch.mode === undefined ? state.mode : patch.mode,
    restoreMode: patch.restoreMode === undefined ? state.restoreMode : patch.restoreMode,
    playback: patch.playback === undefined ? { ...state.playback } : patch.playback,
    display: patch.display === undefined ? { ...state.display } : patch.display,
    controls: patch.controls === undefined ? { ...state.controls } : patch.controls,
  });
}

export function setPreviewFullscreenMode(state, mode) {
  const s = assertPreviewFullscreenState(state);
  const target = normalizePreviewFullscreenMode(mode);
  if (target === s.mode) return s;

  const restoreMode = target === 'fullscreen' ? s.mode : target;
  const controls = {
    visible: true,
    idleMs: 0,
    autoHideMs: s.controls.autoHideMs,
  };
  return cloneWith(s, {
    mode: target,
    restoreMode,
    playback: { ...s.playback },
    display: { ...s.display },
    controls,
  });
}

export function enterPreviewFullscreen(state) {
  const s = assertPreviewFullscreenState(state);
  if (s.mode === 'fullscreen') return s;
  return setPreviewFullscreenMode(s, 'fullscreen');
}

export function exitPreviewFullscreen(state) {
  const s = assertPreviewFullscreenState(state);
  if (s.mode !== 'fullscreen') return s;
  const target = s.restoreMode === 'theater' ? 'theater' : 'normal';
  return setPreviewFullscreenMode(s, target);
}

export function togglePreviewFullscreen(state) {
  const s = assertPreviewFullscreenState(state);
  return s.mode === 'fullscreen' ? exitPreviewFullscreen(s) : enterPreviewFullscreen(s);
}

export function enterPreviewTheater(state) {
  const s = assertPreviewFullscreenState(state);
  if (s.mode === 'theater') return s;
  return setPreviewFullscreenMode(s, 'theater');
}

export function exitPreviewTheater(state) {
  const s = assertPreviewFullscreenState(state);
  if (s.mode !== 'theater') return s;
  return setPreviewFullscreenMode(s, 'normal');
}

// Single icon toggle for the normal <-> theater flow (primary icon-only control).
// From fullscreen it drops straight into theater.
export function togglePreviewFullscreenTheater(state) {
  const s = assertPreviewFullscreenState(state);
  if (s.mode === 'theater') return setPreviewFullscreenMode(s, 'normal');
  return setPreviewFullscreenMode(s, 'theater');
}

export function handlePreviewFullscreenEscape(state) {
  const s = assertPreviewFullscreenState(state);
  if (s.mode !== 'fullscreen') return s;
  return exitPreviewFullscreen(s);
}

export function applyPreviewFullscreenKey(state, event, platform = PREVIEW_FULLSCREEN_PLATFORM_BASELINE) {
  const s = assertPreviewFullscreenState(state);
  if (isPreviewFullscreenEscapeEvent(event, platform)) return handlePreviewFullscreenEscape(s);
  return s;
}

// ---------------------------------------------------------------------------
// Playback & display option updates (preserved across all mode transitions)
// ---------------------------------------------------------------------------

export function setPreviewFullscreenPlayback(state, patch) {
  const s = assertPreviewFullscreenState(state);
  assertPlainObject(patch, 'playback patch', PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_PLAYBACK);
  const next = normalizePlayback({ ...s.playback, ...patch }, s.playback);
  if (
    next.playing === s.playback.playing &&
    next.playhead === s.playback.playhead &&
    next.speed === s.playback.speed
  ) {
    return s;
  }
  return cloneWith(s, { playback: next });
}

export function setPreviewFullscreenPlaying(state, playing) {
  return setPreviewFullscreenPlayback(state, { playing });
}

export function seekPreviewFullscreenPlayhead(state, playhead) {
  return setPreviewFullscreenPlayback(state, { playhead });
}

export function setPreviewFullscreenSpeed(state, speed) {
  return setPreviewFullscreenPlayback(state, { speed });
}

function assertDisplayOptionKey(option) {
  if (typeof option !== 'string' || !DISPLAY_OPTION_KEYS.includes(option)) {
    fail(
      PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY_OPTION,
      `display option must be one of ${DISPLAY_OPTION_KEYS.join(', ')}, got ${String(option)}`,
    );
  }
  return option;
}

export function setPreviewFullscreenDisplay(state, patch) {
  const s = assertPreviewFullscreenState(state);
  assertPlainObject(patch, 'display patch', PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY);
  const next = normalizeDisplay({ ...s.display, ...patch }, s.display);
  if (DISPLAY_OPTION_KEYS.every((key) => next[key] === s.display[key])) return s;
  return cloneWith(s, { display: next });
}

export function setPreviewFullscreenDisplayOption(state, option, value) {
  const s = assertPreviewFullscreenState(state);
  assertDisplayOptionKey(option);
  if (typeof value !== 'boolean') {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_DISPLAY_OPTION, 'display option value must be a boolean');
  }
  if (s.display[option] === value) return s;
  return cloneWith(s, { display: { ...s.display, [option]: value } });
}

export function togglePreviewFullscreenDisplayOption(state, option) {
  const s = assertPreviewFullscreenState(state);
  assertDisplayOptionKey(option);
  return cloneWith(s, { display: { ...s.display, [option]: !s.display[option] } });
}

// ---------------------------------------------------------------------------
// Controls auto-hide (decision only; the host owns the actual DOM timer)
// ---------------------------------------------------------------------------

export function notePreviewFullscreenPointerActivity(state) {
  const s = assertPreviewFullscreenState(state);
  if (s.controls.visible && s.controls.idleMs === 0) return s;
  return cloneWith(s, {
    controls: { visible: true, idleMs: 0, autoHideMs: s.controls.autoHideMs },
  });
}

export function tickPreviewFullscreenControls(state, deltaMs) {
  const s = assertPreviewFullscreenState(state);
  const delta = typeof deltaMs === 'number' && Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;

  if (s.mode !== 'fullscreen') {
    if (s.controls.visible && s.controls.idleMs === 0) return s;
    return cloneWith(s, {
      controls: { visible: true, idleMs: 0, autoHideMs: s.controls.autoHideMs },
    });
  }

  const { autoHideMs } = s.controls;
  const idleMs = Math.min(autoHideMs, s.controls.idleMs + delta);
  const visible = idleMs < autoHideMs;
  if (visible === s.controls.visible && idleMs === s.controls.idleMs) return s;
  return cloneWith(s, {
    controls: { visible, idleMs, autoHideMs },
  });
}

export function setPreviewFullscreenAutoHideMs(state, autoHideMs) {
  const s = assertPreviewFullscreenState(state);
  if (typeof autoHideMs !== 'number' || !Number.isFinite(autoHideMs) || autoHideMs < 0) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_CONTROLS, 'autoHideMs must be a finite number >= 0');
  }
  if (autoHideMs === s.controls.autoHideMs) return s;
  const idleMs = Math.min(s.controls.idleMs, autoHideMs);
  const visible = idleMs < autoHideMs;
  return cloneWith(s, {
    controls: { visible, idleMs: visible ? idleMs : autoHideMs, autoHideMs },
  });
}

export function getPreviewFullscreenControlsState(state) {
  const s = assertPreviewFullscreenState(state);
  const { autoHideMs, idleMs, visible } = s.controls;
  if (s.mode !== 'fullscreen') {
    return deepFreeze({
      visible: true,
      autoHideActive: false,
      idleMs: 0,
      autoHideMs,
      remainingMs: 0,
      shouldHideNow: false,
    });
  }
  const remainingMs = Math.max(0, autoHideMs - idleMs);
  const shouldHideNow = remainingMs === 0;
  const effectiveVisible = visible && !shouldHideNow;
  return deepFreeze({
    visible: effectiveVisible,
    autoHideActive: true,
    idleMs,
    autoHideMs,
    remainingMs,
    shouldHideNow,
  });
}

// Host timer handoff: null means "no timer needed" (non-fullscreen or already hidden).
export function getPreviewFullscreenAutoHideDelayMs(state) {
  const info = getPreviewFullscreenControlsState(state);
  if (!info.autoHideActive || !info.visible) return null;
  return info.remainingMs > 0 ? info.remainingMs : null;
}

// ---------------------------------------------------------------------------
// Icon-only toggle view model (no visible text buttons)
// ---------------------------------------------------------------------------

export function getPreviewFullscreenToggleModel(state) {
  const s = assertPreviewFullscreenState(state);
  const theaterActive = s.mode === 'theater';
  const fullscreenActive = s.mode === 'fullscreen';
  return deepFreeze({
    mode: s.mode,
    theater: {
      id: 'preview-theater-toggle',
      action: 'toggleTheater',
      iconOnly: true,
      icon: theaterActive
        ? PREVIEW_FULLSCREEN_ICON_NAMES.theaterExit
        : PREVIEW_FULLSCREEN_ICON_NAMES.theaterEnter,
      active: theaterActive,
      pressed: theaterActive,
      ariaLabel: theaterActive ? '시어터 모드 종료' : '시어터 모드',
    },
    fullscreen: {
      id: 'preview-fullscreen-toggle',
      action: 'toggleFullscreen',
      iconOnly: true,
      icon: fullscreenActive
        ? PREVIEW_FULLSCREEN_ICON_NAMES.fullscreenExit
        : PREVIEW_FULLSCREEN_ICON_NAMES.fullscreenEnter,
      active: fullscreenActive,
      pressed: fullscreenActive,
      ariaLabel: fullscreenActive ? '전체화면 종료' : '전체화면',
    },
  });
}

// ---------------------------------------------------------------------------
// Letterbox math (project resolution + screen resolution -> contain rect)
// ---------------------------------------------------------------------------

export function parsePreviewFullscreenResolution(input) {
  if (input === null || input === undefined) return null;
  let width;
  let height;
  if (Array.isArray(input)) {
    [width, height] = input;
  } else if (typeof input === 'object') {
    ({ width, height } = input);
  } else {
    return null;
  }
  if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0) return null;
  if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) return null;
  return Object.freeze({ width, height });
}

export function assertPreviewFullscreenResolution(input, name = 'resolution') {
  const resolution = parsePreviewFullscreenResolution(input);
  if (!resolution) {
    fail(
      PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_RESOLUTION,
      `${name} must have finite width and height > 0`,
    );
  }
  return resolution;
}

const cleanZero = (value) => (Math.abs(value) < 1e-9 ? 0 : value);

export function computePreviewFullscreenLetterbox(project, screen) {
  const projectRes = parsePreviewFullscreenResolution(project);
  const screenRes = parsePreviewFullscreenResolution(screen);
  const issues = [];
  if (!projectRes) issues.push('project');
  if (!screenRes) issues.push('screen');

  const p = projectRes ?? PREVIEW_FULLSCREEN_DEFAULT_RESOLUTION;
  const s = screenRes ?? PREVIEW_FULLSCREEN_DEFAULT_RESOLUTION;

  const projectAspect = p.width / p.height;
  const screenAspect = s.width / s.height;
  const scale = Math.min(s.width / p.width, s.height / p.height);
  const width = p.width * scale;
  const height = p.height * scale;
  const x = Math.max(0, (s.width - width) / 2);
  const y = Math.max(0, (s.height - height) / 2);
  const bars = {
    top: cleanZero(Math.max(0, y)),
    bottom: cleanZero(Math.max(0, s.height - height - y)),
    left: cleanZero(Math.max(0, x)),
    right: cleanZero(Math.max(0, s.width - width - x)),
  };

  const EPSILON = 1e-9;
  let fit = 'exact';
  if (screenAspect > projectAspect + EPSILON) fit = 'pillarbox';
  else if (screenAspect < projectAspect - EPSILON) fit = 'letterbox';

  return deepFreeze({
    valid: issues.length === 0,
    issues,
    project: { width: p.width, height: p.height },
    screen: { width: s.width, height: s.height },
    scale,
    width,
    height,
    x: cleanZero(x),
    y: cleanZero(y),
    bars,
    fit,
    projectAspect,
    screenAspect,
  });
}

// Combined view model for the host preview stage: mode + controls decision + letterbox.
export function getPreviewFullscreenStageLayout(state, { project, screen } = {}) {
  const s = assertPreviewFullscreenState(state);
  const letterbox = computePreviewFullscreenLetterbox(project, screen);
  const controls = getPreviewFullscreenControlsState(s);
  return deepFreeze({
    mode: s.mode,
    theater: s.mode === 'theater',
    fullscreen: s.mode === 'fullscreen',
    controlsVisible: controls.visible,
    autoHideActive: controls.autoHideActive,
    letterbox,
  });
}

// ---------------------------------------------------------------------------
// Serialization (save / resume friendly)
// ---------------------------------------------------------------------------

export function serializePreviewFullscreenState(state) {
  const s = assertPreviewFullscreenState(state);
  return JSON.stringify({
    version: PREVIEW_FULLSCREEN_SCHEMA_VERSION,
    mode: s.mode,
    restoreMode: s.restoreMode,
    playback: { ...s.playback },
    display: { ...s.display },
    controls: { ...s.controls },
  });
}

function safeField(value, validate, fallback) {
  try {
    return validate(value);
  } catch {
    return fallback;
  }
}

export function deserializePreviewFullscreenState(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch {
      data = null;
    }
  }
  if (!isPlainObject(data)) return createPreviewFullscreenState();

  const mode = safeField(
    data.mode,
    (v) => (v === undefined ? PREVIEW_FULLSCREEN_DEFAULT_MODE : normalizePreviewFullscreenMode(v)),
    PREVIEW_FULLSCREEN_DEFAULT_MODE,
  );
  const restoreMode = safeField(
    data.restoreMode,
    (v) => {
      if (v === undefined) return mode === 'fullscreen' ? 'normal' : mode;
      const normalized = normalizePreviewFullscreenMode(v);
      return normalized === 'fullscreen' ? 'normal' : normalized;
    },
    mode === 'fullscreen' ? 'normal' : mode,
  );
  const playback = safeField(
    data.playback,
    (v) => normalizePlayback(v === undefined ? {} : v),
    { ...PREVIEW_FULLSCREEN_DEFAULT_PLAYBACK },
  );
  const display = safeField(
    data.display,
    (v) => normalizeDisplay(v === undefined ? {} : v),
    { ...PREVIEW_FULLSCREEN_DEFAULT_DISPLAY },
  );
  const controls = safeField(
    data.controls,
    (v) => normalizeControls(v, mode),
    normalizeControls(undefined, mode),
  );
  return buildState({ mode, restoreMode, playback, display, controls });
}

// ---------------------------------------------------------------------------
// AI / recipe action dispatcher (pure state transitions over plain JSON actions)
// ---------------------------------------------------------------------------

const ACTION_ALIASES = Object.freeze({
  setmode: 'setMode',
  'set-mode': 'setMode',
  set_mode: 'setMode',
  enterfullscreen: 'enterFullscreen',
  'enter-fullscreen': 'enterFullscreen',
  'fullscreen.enter': 'enterFullscreen',
  'fullscreen:enter': 'enterFullscreen',
  exitfullscreen: 'exitFullscreen',
  'exit-fullscreen': 'exitFullscreen',
  'fullscreen.exit': 'exitFullscreen',
  'fullscreen:exit': 'exitFullscreen',
  togglefullscreen: 'toggleFullscreen',
  'toggle-fullscreen': 'toggleFullscreen',
  'fullscreen.toggle': 'toggleFullscreen',
  'fullscreen:toggle': 'toggleFullscreen',
  entertheater: 'enterTheater',
  'enter-theater': 'enterTheater',
  exittheater: 'exitTheater',
  'exit-theater': 'exitTheater',
  toggletheater: 'toggleTheater',
  'toggle-theater': 'toggleTheater',
  'theater.toggle': 'toggleTheater',
  'theater:toggle': 'toggleTheater',
  escape: 'escape',
  esc: 'escape',
  pointeractivity: 'pointerActivity',
  'pointer-activity': 'pointerActivity',
  'pointer.move': 'pointerActivity',
  'pointer_move': 'pointerActivity',
  pointermove: 'pointerActivity',
  tickcontrols: 'tickControls',
  'tick-controls': 'tickControls',
  controlsTick: 'tickControls',
  controls_tick: 'tickControls',
  setautohidems: 'setAutoHideMs',
  'set-auto-hide-ms': 'setAutoHideMs',
  setdisplay: 'setDisplay',
  'set-display': 'setDisplay',
  setdisplayoption: 'setDisplayOption',
  'set-display-option': 'setDisplayOption',
  toggledisplayoption: 'toggleDisplayOption',
  'toggle-display-option': 'toggleDisplayOption',
  setplayback: 'setPlayback',
  'set-playback': 'setPlayback',
  setplaying: 'setPlaying',
  'set-playing': 'setPlaying',
  seek: 'seek',
  setplayhead: 'seek',
  'set-playhead': 'seek',
  setspeed: 'setSpeed',
  'set-speed': 'setSpeed',
  reset: 'reset',
});

function normalizeActionType(type) {
  if (typeof type !== 'string' || type.trim() === '') {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_ACTION, `action type must be a non-empty string, got ${String(type)}`);
  }
  const trimmed = type.trim();
  if (PREVIEW_FULLSCREEN_ACTION_TYPES.includes(trimmed)) return trimmed;
  const alias = ACTION_ALIASES[trimmed.toLowerCase()];
  if (!alias) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_ACTION, `unknown action type: ${String(type)}`);
  }
  return alias;
}

export function applyPreviewFullscreenAction(state, action) {
  const s = assertPreviewFullscreenState(state);
  let type;
  let payload;
  if (typeof action === 'string') {
    type = action;
    payload = {};
  } else {
    assertPlainObject(action, 'action', PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_ACTION);
    type = action.type === undefined ? action.action : action.type;
    payload = action;
  }
  const normalized = normalizeActionType(type);

  switch (normalized) {
    case 'setMode':
      return setPreviewFullscreenMode(s, payload.mode);
    case 'enterFullscreen':
      return enterPreviewFullscreen(s);
    case 'exitFullscreen':
      return exitPreviewFullscreen(s);
    case 'toggleFullscreen':
      return togglePreviewFullscreen(s);
    case 'enterTheater':
      return enterPreviewTheater(s);
    case 'exitTheater':
      return exitPreviewTheater(s);
    case 'toggleTheater':
      return togglePreviewFullscreenTheater(s);
    case 'escape':
      return handlePreviewFullscreenEscape(s);
    case 'pointerActivity':
      return notePreviewFullscreenPointerActivity(s);
    case 'tickControls':
      return tickPreviewFullscreenControls(s, payload.deltaMs);
    case 'setAutoHideMs':
      return setPreviewFullscreenAutoHideMs(s, payload.autoHideMs === undefined ? payload.ms : payload.autoHideMs);
    case 'setDisplay':
      return setPreviewFullscreenDisplay(s, payload.display === undefined ? payload.patch : payload.display);
    case 'setDisplayOption':
      return setPreviewFullscreenDisplayOption(s, payload.option, payload.value);
    case 'toggleDisplayOption':
      return togglePreviewFullscreenDisplayOption(s, payload.option);
    case 'setPlayback':
      return setPreviewFullscreenPlayback(s, payload.playback === undefined ? payload.patch : payload.playback);
    case 'setPlaying':
      return setPreviewFullscreenPlaying(s, payload.playing);
    case 'seek':
      return seekPreviewFullscreenPlayhead(
        s,
        payload.playhead === undefined ? payload.position : payload.playhead,
      );
    case 'setSpeed':
      return setPreviewFullscreenSpeed(s, payload.speed);
    case 'reset':
      return createPreviewFullscreenState(payload.state === undefined ? {} : payload.state);
    default:
      fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_ACTION, `unhandled action type: ${String(type)}`);
  }
}

export function applyPreviewFullscreenActions(state, actions) {
  const s = assertPreviewFullscreenState(state);
  if (!Array.isArray(actions)) {
    fail(PREVIEW_FULLSCREEN_ERROR_CODES.INVALID_RECIPE, 'actions must be an array');
  }
  return actions.reduce((current, action) => applyPreviewFullscreenAction(current, action), s);
}
