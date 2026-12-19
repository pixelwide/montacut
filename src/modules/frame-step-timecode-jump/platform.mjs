// Platform boundary for the frame-step / timecode-jump module.
// Development baseline is macOS. All shortcut / path / encoder assumptions live
// here so Windows/Linux can be added later by swapping a profile, not by editing
// the pure state model. Windows/Linux builds and tests are intentionally not run yet.

import { FRAME_STEP_ERROR_CODES as CODE, FrameStepTimecodeError } from './errors.mjs';

export const PLATFORM_DEV_BASELINE = 'macos';

export const MAC_ONLY_FEATURES = Object.freeze([
  'Command-key (⌘) shortcut label rendering',
  'POSIX path separator "/" in any host-supplied paths',
  'macOS default: Arrow = ±1 frame, Shift+Arrow = ±10 frames',
  'macOS encoder selection is owned by the host, not this pure module',
]);

const MAC_BINDINGS = Object.freeze({
  frameBack: Object.freeze({ key: 'ArrowLeft', shift: false, direction: 'left', step: 1, label: '←' }),
  frameForward: Object.freeze({ key: 'ArrowRight', shift: false, direction: 'right', step: 1, label: '→' }),
  step10Back: Object.freeze({ key: 'ArrowLeft', shift: true, direction: 'left', step: 10, label: '⇧←' }),
  step10Forward: Object.freeze({ key: 'ArrowRight', shift: true, direction: 'right', step: 10, label: '⇧→' }),
});

const FALLBACK_BINDINGS = Object.freeze({
  frameBack: Object.freeze({ key: 'ArrowLeft', shift: false, direction: 'left', step: 1, label: 'Left' }),
  frameForward: Object.freeze({ key: 'ArrowRight', shift: false, direction: 'right', step: 1, label: 'Right' }),
  step10Back: Object.freeze({ key: 'ArrowLeft', shift: true, direction: 'left', step: 10, label: 'Shift+Left' }),
  step10Forward: Object.freeze({ key: 'ArrowRight', shift: true, direction: 'right', step: 10, label: 'Shift+Right' }),
});

export const PLATFORM_PROFILES = Object.freeze({
  macos: Object.freeze({
    id: 'macos',
    label: 'macOS',
    devBaseline: true,
    pathSeparator: '/',
    encoderOwner: 'host',
    bindings: MAC_BINDINGS,
    macOnly: true,
  }),
  fallback: Object.freeze({
    id: 'fallback',
    label: 'Non-macOS fallback (not built/tested yet)',
    devBaseline: false,
    pathSeparator: '/',
    encoderOwner: 'host',
    bindings: FALLBACK_BINDINGS,
    macOnly: false,
  }),
});

export const PLATFORM_BOUNDARY = Object.freeze({
  devBaseline: PLATFORM_DEV_BASELINE,
  path: Object.freeze({ separator: '/' }),
  encoder: Object.freeze({ owner: 'host', note: 'this module has no encoder dependency' }),
  shortcuts: Object.freeze({ owner: 'platform.mjs', replaceable: true }),
  macOnly: MAC_ONLY_FEATURES,
});

export function getPlatformProfile(platform = PLATFORM_DEV_BASELINE) {
  if (typeof platform === 'string') {
    const profile = PLATFORM_PROFILES[platform];
    if (!profile) {
      throw new FrameStepTimecodeError(
        CODE.INVALID_PLATFORM,
        `unknown platform profile: ${platform}`,
      );
    }
    return profile;
  }
  if (platform && typeof platform === 'object' && platform.bindings) return platform;
  throw new FrameStepTimecodeError(
    CODE.INVALID_PLATFORM,
    `platform must be a profile name or object with bindings, got ${String(platform)}`,
  );
}

export function listMacOnlyFeatures() {
  return [...MAC_ONLY_FEATURES];
}

function bindingsFromOptions(options) {
  if (!options) return PLATFORM_PROFILES.macos.bindings;
  if (options.bindings !== undefined) {
    if (!options.bindings || typeof options.bindings !== 'object') {
      throw new FrameStepTimecodeError(
        CODE.INVALID_BINDINGS,
        'bindings must be an object of { key, shift, direction, step } entries',
      );
    }
    return options.bindings;
  }
  if (options.profile !== undefined) {
    return getPlatformProfile(options.profile).bindings;
  }
  return PLATFORM_PROFILES.macos.bindings;
}

/**
 * Resolve a keyboard event to a frame-step action.
 * Meta/Ctrl/Alt are ignored so host shortcuts keep priority; Shift selects the 10-frame binding.
 */
export function resolveArrowAction(key, options = {}) {
  const { shiftKey = false, metaKey = false, altKey = false, ctrlKey = false } = options ?? {};
  if (typeof key !== 'string') return null;
  if (metaKey || altKey || ctrlKey) return null;
  const bindings = bindingsFromOptions(options);
  for (const binding of Object.values(bindings)) {
    if (!binding || typeof binding !== 'object') continue;
    if (binding.key !== key) continue;
    if (Boolean(binding.shift) !== Boolean(shiftKey)) continue;
    if (binding.direction !== 'left' && binding.direction !== 'right') continue;
    if (!Number.isSafeInteger(binding.step) || binding.step <= 0) continue;
    return Object.freeze({
      direction: binding.direction,
      step: binding.step,
      label: typeof binding.label === 'string' ? binding.label : '',
    });
  }
  return null;
}

/** Build a resolver bound to a swappable platform profile or custom key bindings. */
export function createKeyBindingResolver(options = {}) {
  const bindings = bindingsFromOptions(options);
  return function resolve(key, eventModifiers = {}) {
    return resolveArrowAction(key, { ...eventModifiers, bindings });
  };
}
