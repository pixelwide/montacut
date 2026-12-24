/**
 * MontaCut output format / aspect ratio / resolution settings module.
 *
 * Pure, DOM-independent state + helpers so the export settings UI and
 * API/AI callers share exactly the same rules.
 */

export const SETTINGS_VERSION = 1;

export const MIN_DIMENSION = 128;
export const MAX_DIMENSION = 16384;
export const MIN_BITRATE_KBPS = 1;
export const MAX_BITRATE_KBPS = 1_000_000;
export const MAX_DURATION_SEC = 86_400;

export const FPS_OPTIONS = Object.freeze([24, 25, 30, 50, 60, 120]);

export const CODEC_ORDER = Object.freeze(['h264', 'hevc', 'vp9', 'av1', 'prores']);
export const CONTAINER_ORDER = Object.freeze(['mp4', 'mov', 'webm', 'mkv']);

/** Containers each codec can be muxed into, in preference order. */
export const CODEC_CONTAINERS = Object.freeze({
  h264: Object.freeze(['mp4', 'mov', 'mkv']),
  hevc: Object.freeze(['mp4', 'mov', 'mkv']),
  vp9: Object.freeze(['webm', 'mkv', 'mp4']),
  av1: Object.freeze(['mp4', 'webm', 'mkv']),
  prores: Object.freeze(['mov']),
});

export const CODEC_MAX_FPS = Object.freeze({
  h264: 60,
  hevc: 60,
  vp9: 60,
  av1: 120,
  prores: 60,
});

export const CONTAINER_MAX_FPS = Object.freeze({
  mp4: 120,
  mov: 120,
  webm: 60,
  mkv: 120,
});

export const PRESETS = Object.freeze({
  'youtube-main': Object.freeze({
    id: 'youtube-main',
    label: '유튜브 본편 (16:9)',
    width: 1920,
    height: 1080,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 12_000,
  }),
  'youtube-shorts': Object.freeze({
    id: 'youtube-shorts',
    label: '쇼츠 (9:16)',
    width: 1080,
    height: 1920,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 10_000,
  }),
  square: Object.freeze({
    id: 'square',
    label: '정사각 (1:1)',
    width: 1080,
    height: 1080,
    fps: 30,
    codec: 'h264',
    container: 'mp4',
    bitrateKbps: 8_000,
  }),
  'archive-master': Object.freeze({
    id: 'archive-master',
    label: '보관용 마스터 (16:9)',
    width: 3840,
    height: 2160,
    fps: 60,
    codec: 'prores',
    container: 'mov',
    bitrateKbps: 220_000,
  }),
});

export const DEFAULT_PRESET_ID = 'youtube-main';
export const DEFAULT_DURATION_SEC = 60;

// ---------------------------------------------------------------------------
// Small numeric / clone helpers
// ---------------------------------------------------------------------------

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function roundToEven(value) {
  return Math.round(value / 2) * 2;
}

function clampDimension(value) {
  const rounded = roundToEven(value);
  if (rounded < MIN_DIMENSION) return MIN_DIMENSION;
  if (rounded > MAX_DIMENSION) return MAX_DIMENSION;
  return rounded;
}

function clampNumber(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function cloneSettings(settings) {
  return {
    width: settings.width,
    height: settings.height,
    aspectRatioLocked: settings.aspectRatioLocked,
    fps: settings.fps,
    codec: settings.codec,
    container: settings.container,
    bitrateKbps: settings.bitrateKbps,
    durationSec: settings.durationSec,
  };
}

function settingsEqual(a, b) {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.aspectRatioLocked === b.aspectRatioLocked &&
    a.fps === b.fps &&
    a.codec === b.codec &&
    a.container === b.container &&
    a.bitrateKbps === b.bitrateKbps &&
    a.durationSec === b.durationSec
  );
}

export function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/** Normalized aspect ratio string derived from the current dimensions. */
export function getAspectRatio(settings) {
  const divisor = gcd(settings.width, settings.height);
  return `${settings.width / divisor}:${settings.height / divisor}`;
}

// ---------------------------------------------------------------------------
// Compatibility (fps / codec / container)
// ---------------------------------------------------------------------------

function nearestFps(value) {
  if (!isFiniteNumber(value)) return 30;
  let best = FPS_OPTIONS[0];
  let bestDiff = Infinity;
  for (const option of FPS_OPTIONS) {
    const diff = Math.abs(option - value);
    if (diff < bestDiff || (diff === bestDiff && option < best)) {
      best = option;
      bestDiff = diff;
    }
  }
  return best;
}

function codecsForContainer(container) {
  return CODEC_ORDER.filter((codec) => CODEC_CONTAINERS[codec].includes(container));
}

function maxFpsFor(codec, container) {
  return Math.min(CODEC_MAX_FPS[codec] ?? 30, CONTAINER_MAX_FPS[container] ?? 60);
}

function fpsWithinLimit(fps, limit) {
  let best = null;
  for (const option of FPS_OPTIONS) {
    if (option <= limit && (best === null || option > best)) best = option;
  }
  return best ?? FPS_OPTIONS[0];
}

/**
 * Validate a fps/codec/container combination without mutating anything.
 * Returns { valid, issues: [{ code, message }] }.
 */
export function validateCompatibility({ fps, codec, container } = {}) {
  const issues = [];

  const codecKnown = Object.hasOwn(CODEC_CONTAINERS, codec);
  const containerKnown = Object.hasOwn(CONTAINER_MAX_FPS, container);

  if (!codecKnown) {
    issues.push({ code: 'UNKNOWN_CODEC', message: `Unknown codec: ${String(codec)}` });
  }
  if (!containerKnown) {
    issues.push({ code: 'UNKNOWN_CONTAINER', message: `Unknown container: ${String(container)}` });
  }
  if (!FPS_OPTIONS.includes(fps)) {
    issues.push({ code: 'UNSUPPORTED_FPS', message: `Unsupported fps: ${String(fps)}` });
  }

  if (codecKnown && containerKnown) {
    if (!CODEC_CONTAINERS[codec].includes(container)) {
      issues.push({
        code: 'CODEC_CONTAINER_MISMATCH',
        message: `${codec} cannot be stored in ${container}`,
      });
    } else if (FPS_OPTIONS.includes(fps)) {
      const limit = maxFpsFor(codec, container);
      if (fps > limit) {
        issues.push({
          code: 'FPS_EXCEEDS_LIMIT',
          message: `${codec}/${container} supports at most ${limit} fps (got ${fps})`,
        });
      }
    }
  }

  return { valid: issues.length === 0, issues };
}

/**
 * Deterministically fix an fps/codec/container combination.
 *
 * options.prefer:
 *   'codec'     -> keep the codec and pick its preferred container (default)
 *   'container' -> keep the container and pick the first supported codec
 *
 * Returns { fps, codec, container, changed, changes: string[] }.
 */
export function resolveCompatibility({ fps, codec, container } = {}, { prefer = 'codec' } = {}) {
  const changes = [];
  let nextFps = fps;
  let nextCodec = codec;
  let nextContainer = container;

  if (!FPS_OPTIONS.includes(nextFps)) {
    const snapped = nearestFps(nextFps);
    changes.push(`fps ${String(nextFps)} -> ${snapped}`);
    nextFps = snapped;
  }

  if (!Object.hasOwn(CODEC_CONTAINERS, nextCodec)) {
    changes.push(`codec ${String(nextCodec)} -> h264`);
    nextCodec = 'h264';
  }

  if (!Object.hasOwn(CONTAINER_MAX_FPS, nextContainer)) {
    changes.push(`container ${String(nextContainer)} -> ${CODEC_CONTAINERS[nextCodec][0]}`);
    nextContainer = CODEC_CONTAINERS[nextCodec][0];
  }

  if (!CODEC_CONTAINERS[nextCodec].includes(nextContainer)) {
    if (prefer === 'container') {
      const replacement = codecsForContainer(nextContainer)[0];
      changes.push(`codec ${nextCodec} -> ${replacement} (keep ${nextContainer})`);
      nextCodec = replacement;
    } else {
      const replacement = CODEC_CONTAINERS[nextCodec][0];
      changes.push(`container ${nextContainer} -> ${replacement} (keep ${nextCodec})`);
      nextContainer = replacement;
    }
  }

  const limit = maxFpsFor(nextCodec, nextContainer);
  if (nextFps > limit) {
    const replacement = fpsWithinLimit(nextFps, limit);
    changes.push(`fps ${nextFps} -> ${replacement} (limit ${limit})`);
    nextFps = replacement;
  }

  return {
    fps: nextFps,
    codec: nextCodec,
    container: nextContainer,
    changed: changes.length > 0,
    changes,
  };
}

// ---------------------------------------------------------------------------
// Settings normalization / presets
// ---------------------------------------------------------------------------

function defaultSettings(presetId = DEFAULT_PRESET_ID, durationSec = DEFAULT_DURATION_SEC) {
  const preset = PRESETS[presetId] ?? PRESETS[DEFAULT_PRESET_ID];
  return {
    width: preset.width,
    height: preset.height,
    aspectRatioLocked: true,
    fps: preset.fps,
    codec: preset.codec,
    container: preset.container,
    bitrateKbps: preset.bitrateKbps,
    durationSec,
  };
}

function sanitizeDimension(value, fallback) {
  if (!isFiniteNumber(value)) return clampDimension(fallback);
  return clampDimension(value);
}

/**
 * Coerce arbitrary input into a valid settings object. Never throws.
 */
export function normalizeSettings(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const base = defaultSettings();

  const width = sanitizeDimension(source.width, base.width);
  const height = sanitizeDimension(source.height, base.height);

  const aspectRatioLocked =
    typeof source.aspectRatioLocked === 'boolean' ? source.aspectRatioLocked : true;

  const rawFps = FPS_OPTIONS.includes(source.fps) ? source.fps : nearestFps(source.fps);
  const rawCodec = Object.hasOwn(CODEC_CONTAINERS, source.codec) ? source.codec : 'h264';
  const rawContainer = Object.hasOwn(CONTAINER_MAX_FPS, source.container)
    ? source.container
    : CODEC_CONTAINERS[rawCodec][0];

  const compat = resolveCompatibility({
    fps: rawFps,
    codec: rawCodec,
    container: rawContainer,
  });

  const bitrateKbps = isFiniteNumber(source.bitrateKbps)
    ? clampNumber(Math.round(source.bitrateKbps), MIN_BITRATE_KBPS, MAX_BITRATE_KBPS)
    : base.bitrateKbps;

  const durationSec = isFiniteNumber(source.durationSec)
    ? clampNumber(source.durationSec, 0, MAX_DURATION_SEC)
    : DEFAULT_DURATION_SEC;

  return {
    width,
    height,
    aspectRatioLocked,
    fps: compat.fps,
    codec: compat.codec,
    container: compat.container,
    bitrateKbps,
    durationSec,
  };
}

/** Return the matching preset id, or 'custom' when any output field deviates. */
export function resolvePresetId(settings) {
  if (!settings || typeof settings !== 'object') return 'custom';
  for (const preset of Object.values(PRESETS)) {
    if (
      settings.width === preset.width &&
      settings.height === preset.height &&
      settings.fps === preset.fps &&
      settings.codec === preset.codec &&
      settings.container === preset.container &&
      settings.bitrateKbps === preset.bitrateKbps
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

export function listPresets() {
  return Object.values(PRESETS).map((preset) => ({ ...preset }));
}

/**
 * Build settings from a preset id. Keeps the caller's duration if provided.
 */
export function createSettingsFromPreset(
  presetId,
  { durationSec = DEFAULT_DURATION_SEC, aspectRatioLocked = true } = {},
) {
  const preset = PRESETS[presetId];
  if (!preset) throw new RangeError(`Unknown preset: ${String(presetId)}`);
  return normalizeSettings({
    ...preset,
    aspectRatioLocked,
    durationSec,
  });
}

// ---------------------------------------------------------------------------
// Dimension / patch updates (pure)
// ---------------------------------------------------------------------------

function resizeFromWidth(settings, rawWidth) {
  const ratio = settings.width / settings.height;
  let width = clampDimension(rawWidth);
  let height = clampDimension(width / ratio);

  if (height === MIN_DIMENSION || height === MAX_DIMENSION) {
    width = clampDimension(height * ratio);
    height = clampDimension(width / ratio);
  }
  return { width, height };
}

function resizeFromHeight(settings, rawHeight) {
  const ratio = settings.width / settings.height;
  let height = clampDimension(rawHeight);
  let width = clampDimension(height * ratio);

  if (width === MIN_DIMENSION || width === MAX_DIMENSION) {
    height = clampDimension(width / ratio);
    width = clampDimension(height * ratio);
  }
  return { width, height };
}

/**
 * Apply a partial update to settings and return a new normalized settings object.
 * Supports width/height/aspectRatioLocked/fps/codec/container/bitrateKbps/durationSec.
 */
export function applySettingsPatch(currentInput, patch = {}) {
  const current = normalizeSettings(currentInput);
  if (!patch || typeof patch !== 'object') return current;

  const next = cloneSettings(current);

  if (Object.hasOwn(patch, 'aspectRatioLocked')) {
    next.aspectRatioLocked = Boolean(patch.aspectRatioLocked);
  }

  const hasWidth = Object.hasOwn(patch, 'width') && isFiniteNumber(patch.width);
  const hasHeight = Object.hasOwn(patch, 'height') && isFiniteNumber(patch.height);

  if (hasWidth && hasHeight) {
    next.width = clampDimension(patch.width);
    next.height = clampDimension(patch.height);
  } else if (hasWidth) {
    if (next.aspectRatioLocked) {
      const resized = resizeFromWidth(current, patch.width);
      next.width = resized.width;
      next.height = resized.height;
    } else {
      next.width = clampDimension(patch.width);
    }
  } else if (hasHeight) {
    if (next.aspectRatioLocked) {
      const resized = resizeFromHeight(current, patch.height);
      next.width = resized.width;
      next.height = resized.height;
    } else {
      next.height = clampDimension(patch.height);
    }
  }

  let prefer = 'codec';
  if (Object.hasOwn(patch, 'container') && !Object.hasOwn(patch, 'codec')) {
    prefer = 'container';
  }

  if (Object.hasOwn(patch, 'fps') && isFiniteNumber(patch.fps)) {
    next.fps = patch.fps;
  }
  if (Object.hasOwn(patch, 'codec') && typeof patch.codec === 'string') {
    next.codec = patch.codec;
  }
  if (Object.hasOwn(patch, 'container') && typeof patch.container === 'string') {
    next.container = patch.container;
  }

  const compat = resolveCompatibility(
    { fps: next.fps, codec: next.codec, container: next.container },
    { prefer },
  );
  next.fps = compat.fps;
  next.codec = compat.codec;
  next.container = compat.container;

  if (Object.hasOwn(patch, 'bitrateKbps') && isFiniteNumber(patch.bitrateKbps)) {
    next.bitrateKbps = clampNumber(
      Math.round(patch.bitrateKbps),
      MIN_BITRATE_KBPS,
      MAX_BITRATE_KBPS,
    );
  }
  if (Object.hasOwn(patch, 'durationSec') && isFiniteNumber(patch.durationSec)) {
    next.durationSec = clampNumber(patch.durationSec, 0, MAX_DURATION_SEC);
  }

  return normalizeSettings(next);
}

// ---------------------------------------------------------------------------
// File size estimation
// ---------------------------------------------------------------------------

/** Estimated file size in bytes from bitrate (kbps) and duration (seconds). */
export function estimateFileSizeBytes(settings) {
  const normalized = normalizeSettings(settings);
  return Math.round((normalized.bitrateKbps * 1000 * normalized.durationSec) / 8);
}

export function formatFileSize(bytes) {
  if (!isFiniteNumber(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let index = 0;
  while (value >= 1000 && index < units.length - 1) {
    value /= 1000;
    index += 1;
  }
  return index === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[index]}`;
}

export function estimateFileSize(settings) {
  const normalized = normalizeSettings(settings);
  const bytes = estimateFileSizeBytes(normalized);
  return {
    bytes,
    megabytes: Number((bytes / 1_000_000).toFixed(2)),
    formatted: formatFileSize(bytes),
    bitrateKbps: normalized.bitrateKbps,
    durationSec: normalized.durationSec,
  };
}

// ---------------------------------------------------------------------------
// Serialization / deserialization
// ---------------------------------------------------------------------------

export function serializeSettings(settings) {
  const normalized = normalizeSettings(settings);
  return JSON.stringify({
    version: SETTINGS_VERSION,
    ...normalized,
  });
}

/**
 * Parse serialized settings (string or object) and report warnings.
 * Returns { ok, version, settings, warnings }.
 */
export function parseSettings(input) {
  const warnings = [];
  let raw = input;
  let version = null;

  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      warnings.push('INVALID_JSON');
      raw = null;
    }
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push('NOT_AN_OBJECT');
    return {
      ok: false,
      version: null,
      settings: defaultSettings(),
      warnings,
    };
  }

  if (isFiniteNumber(raw.version) && Number.isInteger(raw.version)) {
    version = raw.version;
    if (version < 1) warnings.push('INVALID_VERSION');
    else if (version > SETTINGS_VERSION) warnings.push('UNSUPPORTED_VERSION');
  } else {
    warnings.push('MISSING_VERSION');
  }

  const base = defaultSettings();

  let width = base.width;
  if (isFiniteNumber(raw.width)) width = clampDimension(raw.width);
  else if (Object.hasOwn(raw, 'width')) warnings.push('INVALID_WIDTH');
  else warnings.push('MISSING_WIDTH');

  let height = base.height;
  if (isFiniteNumber(raw.height)) height = clampDimension(raw.height);
  else if (Object.hasOwn(raw, 'height')) warnings.push('INVALID_HEIGHT');
  else warnings.push('MISSING_HEIGHT');

  let aspectRatioLocked = true;
  if (typeof raw.aspectRatioLocked === 'boolean') aspectRatioLocked = raw.aspectRatioLocked;
  else if (Object.hasOwn(raw, 'aspectRatioLocked')) warnings.push('INVALID_ASPECT_LOCK');

  let fps = base.fps;
  if (FPS_OPTIONS.includes(raw.fps)) fps = raw.fps;
  else if (isFiniteNumber(raw.fps)) {
    fps = nearestFps(raw.fps);
    warnings.push('INVALID_FPS');
  } else if (Object.hasOwn(raw, 'fps')) warnings.push('INVALID_FPS');
  else warnings.push('MISSING_FPS');

  let codec = 'h264';
  if (Object.hasOwn(CODEC_CONTAINERS, raw.codec)) codec = raw.codec;
  else if (Object.hasOwn(raw, 'codec')) warnings.push('INVALID_CODEC');
  else warnings.push('MISSING_CODEC');

  let container = CODEC_CONTAINERS[codec][0];
  if (Object.hasOwn(CONTAINER_MAX_FPS, raw.container)) container = raw.container;
  else if (Object.hasOwn(raw, 'container')) warnings.push('INVALID_CONTAINER');
  else warnings.push('MISSING_CONTAINER');

  let bitrateKbps = base.bitrateKbps;
  if (isFiniteNumber(raw.bitrateKbps) && raw.bitrateKbps > 0) {
    bitrateKbps = clampNumber(Math.round(raw.bitrateKbps), MIN_BITRATE_KBPS, MAX_BITRATE_KBPS);
  } else if (Object.hasOwn(raw, 'bitrateKbps')) warnings.push('INVALID_BITRATE');
  else warnings.push('MISSING_BITRATE');

  let durationSec = DEFAULT_DURATION_SEC;
  if (isFiniteNumber(raw.durationSec) && raw.durationSec >= 0) {
    durationSec = clampNumber(raw.durationSec, 0, MAX_DURATION_SEC);
  } else if (Object.hasOwn(raw, 'durationSec')) warnings.push('INVALID_DURATION');
  else warnings.push('MISSING_DURATION');

  const compat = resolveCompatibility({ fps, codec, container });
  if (compat.changed) {
    warnings.push('COMPATIBILITY_ADJUSTED');
    fps = compat.fps;
    codec = compat.codec;
    container = compat.container;
  }

  const settings = normalizeSettings({
    width,
    height,
    aspectRatioLocked,
    fps,
    codec,
    container,
    bitrateKbps,
    durationSec,
  });

  return {
    ok: warnings.length === 0,
    version,
    settings,
    warnings,
  };
}

/** Deserialize serialized settings into a valid settings object. Never throws. */
export function deserializeSettings(input) {
  return parseSettings(input).settings;
}

// ---------------------------------------------------------------------------
// Store with undo/redo + dirty tracking
// ---------------------------------------------------------------------------

export function createOutputFormatStore(initial, { historyLimit = 50 } = {}) {
  const limit = Number.isFinite(historyLimit) ? Math.max(0, Math.floor(historyLimit)) : 50;

  let settings;
  if (typeof initial === 'string' && PRESETS[initial]) {
    settings = createSettingsFromPreset(initial);
  } else if (initial === undefined || initial === null) {
    settings = defaultSettings();
  } else if (typeof initial === 'string') {
    settings = deserializeSettings(initial);
  } else {
    settings = normalizeSettings(initial);
  }

  let baseline = cloneSettings(settings);
  let past = [];
  let future = [];

  function commit(nextSettings) {
    const normalized = normalizeSettings(nextSettings);
    if (settingsEqual(normalized, settings)) return false;
    if (limit > 0) {
      past.push(cloneSettings(settings));
      if (past.length > limit) past.shift();
    }
    future = [];
    settings = normalized;
    return true;
  }

  const store = {
    getSettings() {
      return cloneSettings(settings);
    },

    getSnapshot() {
      return {
        settings: cloneSettings(settings),
        presetId: resolvePresetId(settings),
        aspectRatio: getAspectRatio(settings),
        dirty: !settingsEqual(settings, baseline),
        canUndo: past.length > 0,
        canRedo: future.length > 0,
        undoCount: past.length,
        redoCount: future.length,
        historyLimit: limit,
        estimatedFileSize: estimateFileSize(settings),
      };
    },

    getOptions() {
      return {
        version: SETTINGS_VERSION,
        presets: listPresets(),
        fps: [...FPS_OPTIONS],
        codecs: CODEC_ORDER.map((codec) => ({
          id: codec,
          containers: [...CODEC_CONTAINERS[codec]],
          maxFps: CODEC_MAX_FPS[codec],
        })),
        containers: CONTAINER_ORDER.map((container) => ({
          id: container,
          maxFps: CONTAINER_MAX_FPS[container],
        })),
        limits: {
          minDimension: MIN_DIMENSION,
          maxDimension: MAX_DIMENSION,
          minBitrateKbps: MIN_BITRATE_KBPS,
          maxBitrateKbps: MAX_BITRATE_KBPS,
          maxDurationSec: MAX_DURATION_SEC,
        },
      };
    },

    set(patch) {
      const next = applySettingsPatch(settings, patch);
      return commit(next);
    },

    setWidth(width) {
      return store.set({ width });
    },

    setHeight(height) {
      return store.set({ height });
    },

    setAspectRatioLocked(locked) {
      return store.set({ aspectRatioLocked: Boolean(locked) });
    },

    setFps(fps) {
      return store.set({ fps });
    },

    setCodec(codec) {
      return store.set({ codec });
    },

    setContainer(container) {
      return store.set({ container });
    },

    setBitrateKbps(bitrateKbps) {
      return store.set({ bitrateKbps });
    },

    setDurationSec(durationSec) {
      return store.set({ durationSec });
    },

    selectPreset(presetId) {
      const preset = PRESETS[presetId];
      if (!preset) throw new RangeError(`Unknown preset: ${String(presetId)}`);
      const next = normalizeSettings({
        ...preset,
        aspectRatioLocked: settings.aspectRatioLocked,
        durationSec: settings.durationSec,
      });
      return commit(next);
    },

    undo() {
      if (past.length === 0) return false;
      future.push(cloneSettings(settings));
      settings = past.pop();
      return true;
    },

    redo() {
      if (future.length === 0) return false;
      past.push(cloneSettings(settings));
      if (past.length > limit) past.shift();
      settings = future.pop();
      return true;
    },

    markSaved() {
      baseline = cloneSettings(settings);
      return cloneSettings(baseline);
    },

    revertToSaved() {
      return commit(baseline);
    },

    serialize() {
      return serializeSettings(settings);
    },

    loadSerialized(input) {
      const parsed = parseSettings(input);
      commit(parsed.settings);
      return parsed;
    },
  };

  return store;
}
