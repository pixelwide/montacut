// Platform boundary for the preview playback speed module.
// Development baseline is macOS. All shortcut / path / encoder assumptions live
// here so Windows/Linux can be added later by swapping a profile, not by editing
// the pure state model. Windows/Linux builds and tests are intentionally not run yet.

import { PREVIEW_SPEED_ERROR_CODES as CODE, PreviewSpeedError } from './errors.mjs';

export const PLATFORM_DEV_BASELINE = 'macos';

export const MAC_ONLY_FEATURES = Object.freeze([
  'macOS default speed shortcuts: "-" slower, "=" faster, "0" reset to 1x',
  'Modifier priority: ⌘/Ctrl/Alt events defer to existing host shortcuts (e.g. ⌘=/⌘- timeline zoom)',
  'POSIX path separator "/" in any host-supplied project paths',
  'macOS encoder selection is owned by the host, not this pure module',
]);

const MAC_SPEED_BINDINGS = Object.freeze({
  speedDown: Object.freeze({ action: 'speedDown', code: 'Minus', key: '-', shift: false, label: '-' }),
  speedUp: Object.freeze({ action: 'speedUp', code: 'Equal', key: '=', shift: false, label: '=' }),
  speedReset: Object.freeze({ action: 'speedReset', code: 'Digit0', key: '0', shift: false, label: '0' }),
});

const FALLBACK_SPEED_BINDINGS = Object.freeze({
  speedDown: Object.freeze({ action: 'speedDown', code: 'Minus', key: '-', shift: false, label: 'Minus' }),
  speedUp: Object.freeze({ action: 'speedUp', code: 'Equal', key: '=', shift: false, label: 'Equal' }),
  speedReset: Object.freeze({ action: 'speedReset', code: 'Digit0', key: '0', shift: false, label: '0' }),
});

export const PLATFORM_PROFILES = Object.freeze({
  macos: Object.freeze({
    id: 'macos',
    label: 'macOS',
    devBaseline: true,
    pathSeparator: '/',
    encoderOwner: 'host',
    bindings: MAC_SPEED_BINDINGS,
    macOnly: true,
  }),
  generic: Object.freeze({
    id: 'generic',
    label: 'Generic (future Windows/Linux)',
    devBaseline: false,
    pathSeparator: '/',
    encoderOwner: 'host',
    bindings: FALLBACK_SPEED_BINDINGS,
    macOnly: false,
  }),
});

export const PLATFORM_BOUNDARY = Object.freeze({
  devBaseline: PLATFORM_DEV_BASELINE,
  shortcutSwapPoint: 'PLATFORM_PROFILES.<id>.bindings',
  pathSwapPoint: 'PLATFORM_PROFILES.<id>.pathSeparator',
  encoderSwapPoint: 'PLATFORM_PROFILES.<id>.encoderOwner',
  note: 'Replace the platform profile to change shortcuts/paths/encoders; the preview speed state model stays unchanged.',
});

export function getPlatformProfile(platformId = PLATFORM_DEV_BASELINE) {
  if (typeof platformId !== 'string' || !Object.prototype.hasOwnProperty.call(PLATFORM_PROFILES, platformId)) {
    throw new PreviewSpeedError(
      CODE.INVALID_PLATFORM,
      `unknown platform profile: ${String(platformId)}`,
    );
  }
  return PLATFORM_PROFILES[platformId];
}

export function listMacOnlyFeatures() {
  return [...MAC_ONLY_FEATURES];
}

function validateKeyEvent(event) {
  if (!event || typeof event !== 'object') {
    throw new PreviewSpeedError(CODE.INVALID_KEY_EVENT, 'key event must be an object');
  }
  return event;
}

export function resolveSpeedShortcut(event, options = {}) {
  const ev = validateKeyEvent(event);
  const profile = getPlatformProfile(options.platform ?? PLATFORM_DEV_BASELINE);
  const meta = Boolean(ev.metaKey);
  const ctrl = Boolean(ev.ctrlKey);
  const alt = Boolean(ev.altKey);
  if (meta || ctrl || alt) {
    return Object.freeze({ action: null, binding: null, profile });
  }
  const shift = Boolean(ev.shiftKey);
  for (const binding of Object.values(profile.bindings)) {
    const codeMatches = typeof ev.code === 'string' && ev.code === binding.code;
    const keyMatches = typeof ev.key === 'string' && ev.key === binding.key;
    if ((codeMatches || keyMatches) && shift === binding.shift) {
      return Object.freeze({ action: binding.action, binding, profile });
    }
  }
  return Object.freeze({ action: null, binding: null, profile });
}

export function createSpeedKeyResolver(platformId = PLATFORM_DEV_BASELINE) {
  const profile = getPlatformProfile(platformId);
  return function resolve(event) {
    return resolveSpeedShortcut(event, { platform: profile.id });
  };
}
