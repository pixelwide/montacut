// MontaCut preview frame capture-save: pure, DOM-free planning module.
// No DOM, no I/O, no platform APIs. All returned state/plan objects are frozen.
// Platform-dependent defaults (path separator, output dir, encoder id, shortcut)
// live only in the PLATFORM ADAPTER section near the bottom of this file.

export const PREVIEW_FRAME_CAPTURE_SAVE_VERSION = 1;
export const CAPTURE_STATE_KIND = "preview-frame-capture-save-state";
export const CAPTURE_PLAN_KIND = "preview-frame-capture-save-plan";

export const CAPTURE_FORMATS = Object.freeze({
  PNG: "png",
  JPG: "jpg",
});
export const SUPPORTED_CAPTURE_FORMATS = Object.freeze(["png", "jpg"]);

export const CAPTURE_QUALITY_MIN = 1;
export const CAPTURE_QUALITY_MAX = 100;
export const DEFAULT_CAPTURE_FORMAT = "png";
export const DEFAULT_CAPTURE_QUALITY = 90;

export const CAPTURE_SCALE_MODES = Object.freeze({
  FULL: "full",
  HALF: "half",
  QUARTER: "quarter",
});
export const CAPTURE_SCALE_FACTORS = Object.freeze({
  full: 1,
  half: 0.5,
  quarter: 0.25,
});
export const CAPTURE_SCALE_MIN = 0.25;
export const CAPTURE_SCALE_MAX = 2;

export const CAPTURE_ORIENTATIONS = Object.freeze(["landscape", "portrait", "square"]);
export const CAPTURE_ORIENTATION_LABELS = Object.freeze({
  landscape: "가로",
  portrait: "세로",
  square: "정사각",
});

export const CAPTURE_CONFLICT_POLICIES = Object.freeze(["sequence", "overwrite"]);
export const DEFAULT_CONFLICT_POLICY = "sequence";

export const DEFAULT_OVERLAY_TOGGLES = Object.freeze({
  guides: false,
  safeArea: false,
});

export const DEFAULT_CAPTURE_FPS = 30;
export const DEFAULT_CAPTURE_CANVAS = Object.freeze({ width: 1920, height: 1080 });

const FORMAT_META = Object.freeze({
  png: Object.freeze({
    format: "png",
    extension: ".png",
    mimeType: "image/png",
    label: "PNG",
    lossy: false,
    qualityApplicable: false,
  }),
  jpg: Object.freeze({
    format: "jpg",
    extension: ".jpg",
    mimeType: "image/jpeg",
    label: "JPG",
    lossy: true,
    qualityApplicable: true,
  }),
});

const STATE_KEYS = Object.freeze([
  "kind",
  "version",
  "projectName",
  "fps",
  "frame",
  "timecode",
  "format",
  "quality",
  "canvas",
  "canvasWidth",
  "canvasHeight",
  "scale",
  "scaleMode",
  "maxEdge",
  "includeGuides",
  "includeSafeArea",
  "overlays",
  "outputDir",
  "existingFileNames",
  "onConflict",
]);

const COMMAND_KEYS = Object.freeze({
  setProjectName: Object.freeze(["type", "projectName"]),
  setFormat: Object.freeze(["type", "format", "quality"]),
  setQuality: Object.freeze(["type", "quality"]),
  setFrame: Object.freeze(["type", "frame"]),
  setTimecode: Object.freeze(["type", "timecode"]),
  setFps: Object.freeze(["type", "fps"]),
  setCanvasSize: Object.freeze(["type", "width", "height", "canvas"]),
  setScale: Object.freeze(["type", "scale"]),
  setMaxEdge: Object.freeze(["type", "maxEdge"]),
  setIncludeGuides: Object.freeze(["type", "enabled"]),
  setIncludeSafeArea: Object.freeze(["type", "enabled"]),
  setOutputDir: Object.freeze(["type", "outputDir"]),
  setExistingFileNames: Object.freeze(["type", "existingFileNames"]),
  setOnConflict: Object.freeze(["type", "onConflict"]),
});

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function requirePlainObject(value, label) {
  if (!isPlainObject(value)) throw new TypeError(`${label} must be a plain object`);
  return value;
}

function requireString(value, label) {
  if (typeof value !== "string") throw new TypeError(`${label} must be a string`);
  return value;
}

function requireNonEmptyString(value, label) {
  requireString(value, label);
  const trimmed = value.trim();
  if (!trimmed) throw new RangeError(`${label} must not be empty`);
  return trimmed;
}

function requireFiniteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  return value;
}

function requireBoolean(value, label) {
  if (typeof value !== "boolean") throw new TypeError(`${label} must be a boolean`);
  return value;
}

function requirePositiveInteger(value, label) {
  requireFiniteNumber(value, label);
  if (!Number.isInteger(value)) throw new RangeError(`${label} must be an integer`);
  if (value <= 0) throw new RangeError(`${label} must be positive`);
  return value;
}

function requireNonNegativeSafeInteger(value, label) {
  requireFiniteNumber(value, label);
  if (!Number.isInteger(value)) throw new RangeError(`${label} must be an integer`);
  if (value < 0) throw new RangeError(`${label} must not be negative`);
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} must be a safe integer`);
  return value;
}

function checkAllowedKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) throw new RangeError(`${label}.${key}: unknown key`);
  }
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

function round6(value) {
  return Number(value.toFixed(6));
}

// --- Format / quality -------------------------------------------------------

export function normalizeCaptureFormat(format) {
  if (format === undefined || format === null) return DEFAULT_CAPTURE_FORMAT;
  requireString(format, "format");
  const normalized = format.trim().toLowerCase().replace(/^\./, "");
  if (normalized === "jpeg") return CAPTURE_FORMATS.JPG;
  if (normalized === CAPTURE_FORMATS.PNG || normalized === CAPTURE_FORMATS.JPG) {
    return normalized;
  }
  throw new RangeError(`unsupported capture format: ${format}`);
}

export function getCaptureFormatMeta(format) {
  const normalized = normalizeCaptureFormat(format);
  return FORMAT_META[normalized];
}

export function validateCaptureQuality(format, quality) {
  const normalized = normalizeCaptureFormat(format);
  if (quality === undefined || quality === null) {
    return normalized === CAPTURE_FORMATS.JPG ? DEFAULT_CAPTURE_QUALITY : null;
  }
  requireFiniteNumber(quality, "quality");
  if (!Number.isInteger(quality)) throw new RangeError("quality must be an integer");
  if (quality < CAPTURE_QUALITY_MIN || quality > CAPTURE_QUALITY_MAX) {
    throw new RangeError(
      `quality must be in [${CAPTURE_QUALITY_MIN}, ${CAPTURE_QUALITY_MAX}]`,
    );
  }
  // PNG is lossless: quality is accepted for validation but not stored/applied.
  return normalized === CAPTURE_FORMATS.JPG ? quality : null;
}

export function resolveCaptureFormatOptions({ format, quality } = {}) {
  const input = requirePlainObject({ format, quality }, "formatOptions");
  const normalizedFormat = normalizeCaptureFormat(input.format);
  const meta = FORMAT_META[normalizedFormat];
  const normalizedQuality = validateCaptureQuality(normalizedFormat, input.quality);
  return deepFreeze({
    ...meta,
    quality: normalizedQuality,
    qualityApplied: meta.qualityApplicable ? normalizedQuality : null,
  });
}

// --- Project name / timecode ------------------------------------------------

export function validateCaptureProjectName(projectName) {
  requireString(projectName, "projectName");
  const trimmed = projectName.trim();
  if (!trimmed) throw new RangeError("projectName must not be empty");

  const safe = trimmed
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-")
    .replace(/\s+/g, "_")
    .replace(/-+/g, "-")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");

  if (!safe) throw new RangeError("projectName has no usable filename characters");
  return safe;
}

export function validateCaptureFps(fps) {
  requireFiniteNumber(fps, "fps");
  if (!Number.isInteger(fps)) throw new RangeError("fps must be an integer");
  if (fps < 1 || fps > 240) throw new RangeError("fps must be in [1, 240]");
  return fps;
}

export function formatCaptureTimecode(frame, fps, separator = ":") {
  const safeFps = validateCaptureFps(fps);
  const safeFrame = requireNonNegativeSafeInteger(frame, "frame");
  requireNonEmptyString(separator, "separator");

  const framesPerHour = safeFps * 3600;
  const framesPerMinute = safeFps * 60;
  const hours = Math.floor(safeFrame / framesPerHour);
  const minutes = Math.floor((safeFrame % framesPerHour) / framesPerMinute);
  const seconds = Math.floor((safeFrame % framesPerMinute) / safeFps);
  const frames = safeFrame % safeFps;
  const pad2 = (n) => String(n).padStart(2, "0");
  return [String(hours).padStart(2, "0"), pad2(minutes), pad2(seconds), pad2(frames)].join(
    separator,
  );
}

export function parseCaptureTimecode(timecode, fps) {
  const safeFps = validateCaptureFps(fps);
  requireString(timecode, "timecode");
  const trimmed = timecode.trim();
  const match = /^(\d{2,})([-:])(\d{2})\2(\d{2})\2(\d{2})$/.exec(trimmed);
  if (!match) throw new RangeError(`invalid timecode: ${timecode}`);
  const hours = Number(match[1]);
  const minutes = Number(match[3]);
  const seconds = Number(match[4]);
  const frames = Number(match[5]);
  if (minutes >= 60) throw new RangeError("timecode minutes must be < 60");
  if (seconds >= 60) throw new RangeError("timecode seconds must be < 60");
  if (frames >= safeFps) throw new RangeError(`timecode frames must be < fps (${safeFps})`);
  const frame = ((hours * 60 + minutes) * 60 + seconds) * safeFps + frames;
  if (!Number.isSafeInteger(frame)) throw new RangeError("timecode overflows safe integer range");
  return frame;
}

export function resolveCapturePosition({ frame, timecode, fps } = {}) {
  const input = requirePlainObject({ frame, timecode, fps }, "position");
  const safeFps = input.fps === undefined || input.fps === null
    ? DEFAULT_CAPTURE_FPS
    : validateCaptureFps(input.fps);

  let frameFromInput = null;
  if (input.frame !== undefined && input.frame !== null) {
    frameFromInput = requireNonNegativeSafeInteger(input.frame, "frame");
  }
  let frameFromTimecode = null;
  if (input.timecode !== undefined && input.timecode !== null) {
    frameFromTimecode = parseCaptureTimecode(input.timecode, safeFps);
  }
  if (frameFromInput !== null && frameFromTimecode !== null && frameFromInput !== frameFromTimecode) {
    throw new RangeError("frame and timecode refer to different positions");
  }
  const resolvedFrame = frameFromInput ?? frameFromTimecode ?? 0;

  return deepFreeze({
    frame: resolvedFrame,
    fps: safeFps,
    timecode: formatCaptureTimecode(resolvedFrame, safeFps, ":"),
    fileNameTimecode: formatCaptureTimecode(resolvedFrame, safeFps, "-"),
  });
}

// --- Existing files / overwrite --------------------------------------------

function normalizeExistingFileNames(existingFileNames) {
  if (existingFileNames === undefined || existingFileNames === null) return [];
  let items;
  if (Array.isArray(existingFileNames)) items = existingFileNames;
  else if (existingFileNames instanceof Set) items = [...existingFileNames];
  else throw new TypeError("existingFileNames must be an array of strings");
  return items.map((item, index) => {
    requireString(item, `existingFileNames[${index}]`);
    if (!item.trim()) throw new RangeError(`existingFileNames[${index}] must not be empty`);
    return item;
  });
}

function normalizeForCompare(fileName) {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  return base.normalize("NFC").toLowerCase();
}

function findExistingMatch(candidateFileName, existingFileNames) {
  const target = normalizeForCompare(candidateFileName);
  for (const existing of existingFileNames) {
    if (normalizeForCompare(existing) === target) return existing;
  }
  return null;
}

export function resolveOverwriteConfirmation({ fileName, existingFileNames } = {}) {
  const input = requirePlainObject({ fileName, existingFileNames }, "overwrite");
  requireNonEmptyString(input.fileName, "fileName");
  const existing = normalizeExistingFileNames(input.existingFileNames);
  const matchedFileName = findExistingMatch(input.fileName, existing);
  return deepFreeze({
    fileName: input.fileName,
    exists: matchedFileName !== null,
    matchedFileName,
    requiresConfirmation: matchedFileName !== null,
  });
}

// --- File name --------------------------------------------------------------

export function createCaptureFileName(input) {
  const options = requirePlainObject(input, "captureFileNameInput");
  const projectName = validateCaptureProjectName(options.projectName);
  const fps = options.fps === undefined || options.fps === null
    ? DEFAULT_CAPTURE_FPS
    : validateCaptureFps(options.fps);
  const format = normalizeCaptureFormat(options.format);
  const meta = FORMAT_META[format];
  const quality = validateCaptureQuality(format, options.quality);
  const position = resolveCapturePosition({
    frame: options.frame,
    timecode: options.timecode,
    fps,
  });
  const existing = normalizeExistingFileNames(options.existingFileNames);
  const conflictPolicy = options.conflictPolicy === undefined || options.conflictPolicy === null
    ? DEFAULT_CONFLICT_POLICY
    : validateConflictPolicy(options.conflictPolicy);

  const baseName = `${projectName}_${position.fileNameTimecode}`;
  const baseFileName = `${baseName}${meta.extension}`;
  const baseMatch = findExistingMatch(baseFileName, existing);

  let sequence = 1;
  let fileName = baseFileName;
  if (conflictPolicy === CAPTURE_CONFLICT_POLICIES[1] /* overwrite */) {
    fileName = baseFileName;
  } else {
    while (findExistingMatch(fileName, existing) !== null) {
      sequence += 1;
      fileName = `${baseName}_${sequence}${meta.extension}`;
    }
  }

  const overwriteRequired =
    conflictPolicy === CAPTURE_CONFLICT_POLICIES[1] && baseMatch !== null;

  return deepFreeze({
    fileName,
    baseName,
    sequence,
    format,
    quality,
    extension: meta.extension,
    mimeType: meta.mimeType,
    label: meta.label,
    lossy: meta.lossy,
    conflictPolicy,
    collided: baseMatch !== null,
    matchedFileName: baseMatch,
    overwriteRequired,
    position,
  });
}

function validateConflictPolicy(policy) {
  requireString(policy, "conflictPolicy");
  const normalized = policy.trim().toLowerCase();
  if (!CAPTURE_CONFLICT_POLICIES.includes(normalized)) {
    throw new RangeError(`unsupported conflict policy: ${policy}`);
  }
  return normalized;
}

// --- Output size ------------------------------------------------------------

function resolveCanvasDimensions(input) {
  let width;
  let height;
  if (input.canvas !== undefined && input.canvas !== null) {
    const canvas = requirePlainObject(input.canvas, "canvas");
    checkAllowedKeys(canvas, ["width", "height"], "canvas");
    width = canvas.width;
    height = canvas.height;
  } else if (input.canvasWidth !== undefined || input.canvasHeight !== undefined) {
    width = input.canvasWidth;
    height = input.canvasHeight;
  } else if (input.width !== undefined || input.height !== undefined) {
    width = input.width;
    height = input.height;
  } else {
    width = DEFAULT_CAPTURE_CANVAS.width;
    height = DEFAULT_CAPTURE_CANVAS.height;
  }
  return {
    width: requirePositiveInteger(width, "canvas width"),
    height: requirePositiveInteger(height, "canvas height"),
  };
}

function resolveOrientation(width, height) {
  if (width > height) return "landscape";
  if (width < height) return "portrait";
  return "square";
}

export function normalizeCaptureScale(scale) {
  if (scale === undefined || scale === null) {
    return { value: 1, mode: CAPTURE_SCALE_MODES.FULL };
  }
  if (typeof scale === "string") {
    const key = scale.trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(CAPTURE_SCALE_FACTORS, key)) {
      throw new RangeError(`unsupported scale mode: ${scale}`);
    }
    return { value: CAPTURE_SCALE_FACTORS[key], mode: key };
  }
  requireFiniteNumber(scale, "scale");
  if (scale < CAPTURE_SCALE_MIN || scale > CAPTURE_SCALE_MAX) {
    throw new RangeError(
      `scale must be in [${CAPTURE_SCALE_MIN}, ${CAPTURE_SCALE_MAX}]`,
    );
  }
  const matched = Object.entries(CAPTURE_SCALE_FACTORS).find(([, factor]) => factor === scale);
  return { value: scale, mode: matched ? matched[0] : "custom" };
}

function resolveMaxEdge(maxEdge) {
  if (maxEdge === undefined || maxEdge === null) return null;
  return requirePositiveInteger(maxEdge, "maxEdge");
}

export function resolveOutputSize(input = {}) {
  const options = requirePlainObject(input, "outputSizeInput");
  const { width, height } = resolveCanvasDimensions(options);
  const orientation = resolveOrientation(width, height);

  if (options.orientation !== undefined && options.orientation !== null) {
    requireString(options.orientation, "orientation");
    if (!CAPTURE_ORIENTATIONS.includes(options.orientation)) {
      throw new RangeError(`unsupported orientation: ${options.orientation}`);
    }
    if (options.orientation !== orientation) {
      throw new RangeError(
        `orientation mismatch: canvas is ${orientation}, got ${options.orientation}`,
      );
    }
  }

  const scaleInput = options.scale !== undefined ? options.scale : options.scaleMode;
  const requested = normalizeCaptureScale(scaleInput);
  const maxEdge = resolveMaxEdge(options.maxEdge);
  const longEdge = Math.max(width, height);

  let effectiveScale = requested.value;
  let cappedByMaxEdge = false;
  if (maxEdge !== null && longEdge * effectiveScale > maxEdge) {
    effectiveScale = maxEdge / longEdge;
    cappedByMaxEdge = true;
  }

  let outWidth;
  let outHeight;
  if (cappedByMaxEdge) {
    if (width >= height) {
      outWidth = maxEdge;
      outHeight = Math.max(1, Math.round((maxEdge * height) / width));
    } else {
      outHeight = maxEdge;
      outWidth = Math.max(1, Math.round((maxEdge * width) / height));
    }
  } else {
    outWidth = Math.max(1, Math.round(width * effectiveScale));
    outHeight = Math.max(1, Math.round(height * effectiveScale));
  }

  const divisor = gcd(width, height);
  const aspectWidth = width / divisor;
  const aspectHeight = height / divisor;

  return deepFreeze({
    canvas: { width, height },
    width: outWidth,
    height: outHeight,
    orientation,
    orientationLabel: CAPTURE_ORIENTATION_LABELS[orientation],
    aspect: {
      width: aspectWidth,
      height: aspectHeight,
      ratio: `${aspectWidth}:${aspectHeight}`,
      decimal: round6(width / height),
    },
    scale: {
      requested: requested.value,
      effective: round6(effectiveScale),
      mode: requested.mode,
    },
    maxEdge: {
      limit: maxEdge,
      applied: cappedByMaxEdge,
    },
    pixelCount: outWidth * outHeight,
  });
}

// --- Overlay toggles --------------------------------------------------------

export function resolveOverlayDecision(input = {}) {
  const options = requirePlainObject(input, "overlayInput");
  const guides = options.includeGuides ?? options.guides ?? DEFAULT_OVERLAY_TOGGLES.guides;
  const safeArea =
    options.includeSafeArea ?? options.safeArea ?? DEFAULT_OVERLAY_TOGGLES.safeArea;
  requireBoolean(guides, "includeGuides");
  requireBoolean(safeArea, "includeSafeArea");

  const layers = [];
  if (guides) layers.push("guides");
  if (safeArea) layers.push("safeArea");
  const enabled = layers.length > 0;

  return deepFreeze({
    includeGuides: guides,
    includeSafeArea: safeArea,
    enabled,
    layers,
    captureMode: enabled ? "composited-with-overlay" : "clean-frame",
    summary: enabled
      ? `가이드 ${guides ? "켜짐" : "꺼짐"} · 안전영역 ${safeArea ? "켜짐" : "꺼짐"}`
      : "오버레이 없음",
  });
}

// --- State ------------------------------------------------------------------

export function createCaptureSaveState(input = {}) {
  const options = requirePlainObject(input, "captureStateInput");
  checkAllowedKeys(options, STATE_KEYS, "state");

  if (options.kind !== undefined && options.kind !== CAPTURE_STATE_KIND) {
    throw new RangeError(`state.kind must be ${CAPTURE_STATE_KIND}`);
  }
  if (options.version !== undefined && options.version !== PREVIEW_FRAME_CAPTURE_SAVE_VERSION) {
    throw new RangeError(
      `state.version must be ${PREVIEW_FRAME_CAPTURE_SAVE_VERSION}`,
    );
  }

  const projectName = options.projectName === undefined
    ? "무제 프로젝트"
    : requireNonEmptyString(options.projectName, "projectName");
  const fps = options.fps === undefined || options.fps === null
    ? DEFAULT_CAPTURE_FPS
    : validateCaptureFps(options.fps);
  const position = resolveCapturePosition({
    frame: options.frame,
    timecode: options.timecode,
    fps,
  });

  const format = normalizeCaptureFormat(options.format);
  const quality = validateCaptureQuality(format, options.quality);

  const canvasInput = options.canvas !== undefined && options.canvas !== null
    ? options.canvas
    : { width: options.canvasWidth, height: options.canvasHeight };
  const canvasSize = resolveCanvasDimensions(canvasInput);

  const scaleInput = options.scale !== undefined ? options.scale : options.scaleMode;
  const scale = normalizeCaptureScale(scaleInput).value;
  const maxEdge = resolveMaxEdge(options.maxEdge);

  let overlayInput = {};
  if (options.overlays !== undefined && options.overlays !== null) {
    const overlays = requirePlainObject(options.overlays, "overlays");
    checkAllowedKeys(overlays, ["guides", "safeArea"], "overlays");
    overlayInput = {
      includeGuides: overlays.guides,
      includeSafeArea: overlays.safeArea,
    };
  }
  const overlay = resolveOverlayDecision({
    includeGuides:
      options.includeGuides !== undefined ? options.includeGuides : overlayInput.includeGuides,
    includeSafeArea:
      options.includeSafeArea !== undefined
        ? options.includeSafeArea
        : overlayInput.includeSafeArea,
  });

  const outputDir = options.outputDir === undefined
    ? getCapturePlatformAdapter("mac").defaultOutputDir
    : requireNonEmptyString(options.outputDir, "outputDir");
  const existingFileNames = normalizeExistingFileNames(options.existingFileNames);
  const onConflict = options.onConflict === undefined || options.onConflict === null
    ? DEFAULT_CONFLICT_POLICY
    : validateConflictPolicy(options.onConflict);

  return deepFreeze({
    kind: CAPTURE_STATE_KIND,
    version: PREVIEW_FRAME_CAPTURE_SAVE_VERSION,
    projectName,
    fps,
    frame: position.frame,
    format,
    quality,
    canvas: { width: canvasSize.width, height: canvasSize.height },
    scale,
    maxEdge,
    includeGuides: overlay.includeGuides,
    includeSafeArea: overlay.includeSafeArea,
    outputDir,
    existingFileNames: [...existingFileNames],
    onConflict,
  });
}

export function getCaptureSavePlan(state, options = {}) {
  const optionsObj = requirePlainObject(options, "planOptions");
  const platform = optionsObj.platform === undefined ? "mac" : optionsObj.platform;
  const normalized = createCaptureSaveState(state);
  const adapter = getCapturePlatformAdapter(platform);

  const position = resolveCapturePosition({
    frame: normalized.frame,
    fps: normalized.fps,
  });
  const file = createCaptureFileName({
    projectName: normalized.projectName,
    fps: normalized.fps,
    frame: normalized.frame,
    format: normalized.format,
    quality: normalized.quality,
    existingFileNames: normalized.existingFileNames,
    conflictPolicy: normalized.onConflict,
  });
  const size = resolveOutputSize({
    canvas: normalized.canvas,
    scale: normalized.scale,
    maxEdge: normalized.maxEdge,
  });
  const overlay = resolveOverlayDecision({
    includeGuides: normalized.includeGuides,
    includeSafeArea: normalized.includeSafeArea,
  });
  const meta = FORMAT_META[normalized.format];
  const encoderId = adapter.encoder[normalized.format];

  return deepFreeze({
    kind: CAPTURE_PLAN_KIND,
    version: PREVIEW_FRAME_CAPTURE_SAVE_VERSION,
    fileName: file.fileName,
    outputDir: normalized.outputDir,
    outputPath: joinCapturePath(normalized.outputDir, file.fileName, platform),
    format: normalized.format,
    quality: normalized.quality,
    extension: meta.extension,
    mimeType: meta.mimeType,
    label: meta.label,
    lossy: meta.lossy,
    position: {
      frame: position.frame,
      fps: position.fps,
      timecode: position.timecode,
      fileNameTimecode: position.fileNameTimecode,
    },
    size,
    overlay,
    overwrite: {
      policy: normalized.onConflict,
      collision: file.collided,
      matchedFileName: file.matchedFileName,
      requiresConfirmation: file.overwriteRequired,
      fileName: file.fileName,
    },
    encoder: {
      id: encoderId,
      format: normalized.format,
      quality: normalized.quality,
    },
    platform: {
      id: adapter.id,
      label: adapter.label,
      separator: adapter.pathSeparator,
      shortcut: adapter.shortcuts.captureFrame,
    },
    state: normalized,
  });
}

export function createCaptureSavePlan(input = {}) {
  return getCaptureSavePlan(createCaptureSaveState(input));
}

export function getCaptureSaveView(state) {
  const normalized = createCaptureSaveState(state);
  const plan = getCaptureSavePlan(normalized);
  return deepFreeze({
    icon: "camera",
    iconButton: {
      icon: "camera",
      label: "현재 프레임 저장",
      tooltip: "현재 프레임을 이미지로 저장",
    },
    fileName: plan.fileName,
    timecodeLabel: plan.position.timecode,
    formatLabel: plan.label,
    qualityLabel: plan.format === CAPTURE_FORMATS.JPG ? `JPG ${plan.quality}` : "PNG",
    sizeLabel: `${plan.size.width}×${plan.size.height}`,
    orientationLabel: plan.size.orientationLabel,
    formatOptions: [...SUPPORTED_CAPTURE_FORMATS],
    toggles: {
      guides: {
        icon: "guides",
        label: "가이드",
        enabled: normalized.includeGuides,
      },
      safeArea: {
        icon: "safe-area",
        label: "안전영역",
        enabled: normalized.includeSafeArea,
      },
    },
    overwrite: plan.overwrite,
    saveButton: {
      icon: "save",
      label: "저장",
      requiresOverwriteConfirm: plan.overwrite.requiresConfirmation,
    },
  });
}

// --- Commands / recipes (AI API) -------------------------------------------

function stateToInput(state) {
  const normalized = createCaptureSaveState(state);
  return {
    kind: normalized.kind,
    version: normalized.version,
    projectName: normalized.projectName,
    fps: normalized.fps,
    frame: normalized.frame,
    format: normalized.format,
    quality: normalized.quality,
    canvas: { width: normalized.canvas.width, height: normalized.canvas.height },
    scale: normalized.scale,
    maxEdge: normalized.maxEdge,
    includeGuides: normalized.includeGuides,
    includeSafeArea: normalized.includeSafeArea,
    outputDir: normalized.outputDir,
    existingFileNames: [...normalized.existingFileNames],
    onConflict: normalized.onConflict,
  };
}

export function executeCaptureSaveCommand(state, command) {
  const current = stateToInput(state);
  const cmd = requirePlainObject(command, "command");
  requireString(cmd.type, "command.type");
  const allowedKeys = COMMAND_KEYS[cmd.type];
  if (!allowedKeys) throw new RangeError(`unknown capture command: ${cmd.type}`);
  checkAllowedKeys(cmd, allowedKeys, `command(${cmd.type})`);

  const next = { ...current };
  switch (cmd.type) {
    case "setProjectName":
      if (cmd.projectName === undefined || cmd.projectName === null) {
        throw new TypeError("command.projectName is required");
      }
      next.projectName = cmd.projectName;
      break;
    case "setFormat":
      if (cmd.format === undefined || cmd.format === null) {
        throw new TypeError("command.format is required");
      }
      next.format = cmd.format;
      if (cmd.quality !== undefined) next.quality = cmd.quality;
      break;
    case "setQuality":
      if (cmd.quality === undefined || cmd.quality === null) {
        throw new TypeError("command.quality is required");
      }
      next.quality = cmd.quality;
      break;
    case "setFrame":
      if (cmd.frame === undefined || cmd.frame === null) {
        throw new TypeError("command.frame is required");
      }
      next.frame = cmd.frame;
      break;
    case "setTimecode":
      if (cmd.timecode === undefined || cmd.timecode === null) {
        throw new TypeError("command.timecode is required");
      }
      next.frame = undefined;
      next.timecode = cmd.timecode;
      break;
    case "setFps":
      if (cmd.fps === undefined || cmd.fps === null) {
        throw new TypeError("command.fps is required");
      }
      next.fps = cmd.fps;
      break;
    case "setCanvasSize":
      if (cmd.canvas !== undefined && cmd.canvas !== null) {
        next.canvas = cmd.canvas;
      } else {
        if (cmd.width === undefined || cmd.height === undefined) {
          throw new TypeError("command.width and command.height are required");
        }
        next.canvas = { width: cmd.width, height: cmd.height };
      }
      break;
    case "setScale":
      if (cmd.scale === undefined || cmd.scale === null) {
        throw new TypeError("command.scale is required");
      }
      next.scale = cmd.scale;
      break;
    case "setMaxEdge":
      if (cmd.maxEdge === undefined) {
        throw new TypeError("command.maxEdge is required (use null to clear)");
      }
      next.maxEdge = cmd.maxEdge;
      break;
    case "setIncludeGuides":
      requireBoolean(cmd.enabled, "command.enabled");
      next.includeGuides = cmd.enabled;
      break;
    case "setIncludeSafeArea":
      requireBoolean(cmd.enabled, "command.enabled");
      next.includeSafeArea = cmd.enabled;
      break;
    case "setOutputDir":
      if (cmd.outputDir === undefined || cmd.outputDir === null) {
        throw new TypeError("command.outputDir is required");
      }
      next.outputDir = cmd.outputDir;
      break;
    case "setExistingFileNames":
      if (cmd.existingFileNames === undefined) {
        throw new TypeError("command.existingFileNames is required");
      }
      next.existingFileNames = cmd.existingFileNames;
      break;
    case "setOnConflict":
      if (cmd.onConflict === undefined || cmd.onConflict === null) {
        throw new TypeError("command.onConflict is required");
      }
      next.onConflict = cmd.onConflict;
      break;
    default:
      throw new RangeError(`unknown capture command: ${cmd.type}`);
  }
  return createCaptureSaveState(next);
}

export function runCaptureSaveRecipe(input, recipeOrJson) {
  const state = createCaptureSaveState(input);
  let recipe = recipeOrJson;
  if (typeof recipe === "string") {
    try {
      recipe = JSON.parse(recipe);
    } catch (error) {
      throw new RangeError(`invalid capture recipe JSON: ${error.message}`);
    }
  }
  const obj = requirePlainObject(recipe, "recipe");
  checkAllowedKeys(obj, ["version", "steps"], "recipe");
  if (obj.version !== PREVIEW_FRAME_CAPTURE_SAVE_VERSION) {
    throw new RangeError(
      `recipe.version must be ${PREVIEW_FRAME_CAPTURE_SAVE_VERSION}`,
    );
  }
  if (!Array.isArray(obj.steps)) throw new TypeError("recipe.steps must be an array");

  let current = state;
  for (let index = 0; index < obj.steps.length; index += 1) {
    const step = obj.steps[index];
    if (!isPlainObject(step)) {
      throw new TypeError(`recipe.steps[${index}] must be an object`);
    }
    try {
      current = executeCaptureSaveCommand(current, step);
    } catch (error) {
      error.message = `recipe.steps[${index}]: ${error.message}`;
      throw error;
    }
  }
  return getCaptureSavePlan(current);
}

// --- Serialization ----------------------------------------------------------

export function serializeCaptureSaveState(state) {
  const normalized = createCaptureSaveState(state);
  return JSON.stringify(normalized);
}

export function deserializeCaptureSaveState(jsonOrObject) {
  let value = jsonOrObject;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch (error) {
      throw new RangeError(`invalid capture state JSON: ${error.message}`);
    }
  }
  const obj = requirePlainObject(value, "captureState");
  return createCaptureSaveState(obj);
}

// --- PLATFORM ADAPTER -------------------------------------------------------
// Platform-dependent defaults are isolated here. Development baseline is mac;
// Windows/Linux adapters are intentionally not implemented yet.

const MAC_PLATFORM_ADAPTER = Object.freeze({
  id: "mac",
  label: "macOS",
  macOnly: true,
  pathSeparator: "/",
  defaultOutputDir: "~/Movies/MontaCut/Captures",
  encoder: Object.freeze({
    png: "imageio-png",
    jpg: "imageio-jpeg",
  }),
  shortcuts: Object.freeze({
    captureFrame: "Cmd+Shift+C",
  }),
});

export const CAPTURE_PLATFORM_ADAPTERS = Object.freeze({
  mac: MAC_PLATFORM_ADAPTER,
});

export const MAC_ONLY_CAPTURE_FEATURES = Object.freeze([
  "defaultOutputDir: ~/Movies/MontaCut/Captures",
  "shortcut captureFrame: Cmd+Shift+C",
  "encoder ids: imageio-png, imageio-jpeg",
  "pathSeparator: /",
]);

export function getCapturePlatformAdapter(platform = "mac") {
  requireString(platform, "platform");
  const adapter = CAPTURE_PLATFORM_ADAPTERS[platform];
  if (!adapter) throw new RangeError(`unsupported platform: ${platform}`);
  return adapter;
}

export function listMacOnlyCaptureFeatures() {
  return MAC_ONLY_CAPTURE_FEATURES;
}

export function joinCapturePath(outputDir, fileName, platform = "mac") {
  const adapter = getCapturePlatformAdapter(platform);
  const dir = requireNonEmptyString(outputDir, "outputDir");
  const file = requireNonEmptyString(fileName, "fileName");
  if (/[\\/]/.test(file)) throw new RangeError("fileName must not contain path separators");
  const sep = adapter.pathSeparator;
  const trimmedDir = dir.replace(/[\\/]+$/, "");
  return trimmedDir ? `${trimmedDir}${sep}${file}` : `${sep}${file}`;
}
