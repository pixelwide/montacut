// MontaCut still frame export: pure, DOM-free planning module.
// No DOM, no I/O, no platform APIs. All returned state/plan objects are frozen.
// Platform-dependent defaults (path separator, output dir, encoder id, shortcut)
// live only in the PLATFORM ADAPTER section near the bottom of this file.

export const STILL_FRAME_EXPORT_VERSION = 1;

export const EXPORT_FORMATS = Object.freeze({
  PNG: "png",
  JPEG: "jpeg",
});
export const SUPPORTED_FORMATS = Object.freeze(["png", "jpeg"]);

export const RESOLUTION_MODES = Object.freeze({
  ORIGINAL: "original",
  TIMELINE: "timeline",
  HALF: "half",
});

export const COLOR_SPACES = Object.freeze({
  SRGB: "srgb",
  DISPLAY_P3: "display-p3",
  SOURCE: "source",
});
export const SUPPORTED_COLOR_SPACES = Object.freeze(["srgb", "display-p3", "source"]);

export const QUALITY_MIN = 1;
export const QUALITY_MAX = 100;
export const DEFAULT_JPEG_QUALITY = 90;
export const DEFAULT_BACKGROUND_COLOR = "#000000";
export const DEFAULT_STILL_DURATION_SECONDS = 5;

const FORMAT_META = Object.freeze({
  png: Object.freeze({ extension: ".png", label: "PNG", mimeType: "image/png" }),
  jpeg: Object.freeze({ extension: ".jpg", label: "JPEG", mimeType: "image/jpeg" }),
});

const RESOLUTION_LABELS = Object.freeze({
  original: "원본",
  timeline: "타임라인",
  half: "절반",
});

const COLOR_SPACE_LABELS = Object.freeze({
  srgb: "sRGB",
  "display-p3": "Display P3",
  source: "소스 색공간",
});

const STATE_KIND = "still-frame-export-state";
const PLAN_KIND = "still-frame-export-plan";

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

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

function requireNonNegativeInteger(value, label) {
  requireFiniteNumber(value, label);
  if (!Number.isInteger(value)) throw new RangeError(`${label} must be an integer`);
  if (value < 0) throw new RangeError(`${label} must not be negative`);
  return value;
}

function requirePositiveInteger(value, label) {
  requireFiniteNumber(value, label);
  if (!Number.isInteger(value)) throw new RangeError(`${label} must be an integer`);
  if (value <= 0) throw new RangeError(`${label} must be positive`);
  return value;
}

function requirePositiveNumber(value, label) {
  requireFiniteNumber(value, label);
  if (value <= 0) throw new RangeError(`${label} must be positive`);
  return value;
}

function optionalPositiveInteger(value, label) {
  if (value === undefined || value === null) return null;
  return requirePositiveInteger(value, label);
}

// --- Project name / filename safety ----------------------------------------

export function validateProjectName(projectName) {
  requireString(projectName, "projectName");
  const trimmed = projectName.trim();
  if (!trimmed) throw new RangeError("projectName must not be empty");

  const safeProjectName = trimmed
    .normalize("NFC")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-")
    .replace(/\s+/g, "_")
    .replace(/-+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "");

  if (!safeProjectName) {
    throw new RangeError("projectName has no usable filename characters");
  }
  return Object.freeze({ projectName: trimmed, safeProjectName });
}

function normalizeNameForCompare(name) {
  return name.normalize("NFC").toLowerCase();
}

function normalizeExistingNames(existingFileNames) {
  if (existingFileNames === undefined) return Object.freeze([]);
  if (!Array.isArray(existingFileNames)) {
    throw new TypeError("existingFileNames must be an array");
  }
  const out = [];
  for (let i = 0; i < existingFileNames.length; i += 1) {
    const raw = existingFileNames[i];
    if (typeof raw !== "string") {
      throw new TypeError(`existingFileNames[${i}] must be a string`);
    }
    const base = raw.split(/[\\/]/).pop() ?? "";
    const trimmed = base.trim();
    if (!trimmed) {
      throw new RangeError(`existingFileNames[${i}] must not be empty`);
    }
    out.push(trimmed);
  }
  return Object.freeze(out);
}

// --- FPS / format / quality ------------------------------------------------

export function validateFps(fps) {
  requireFiniteNumber(fps, "fps");
  if (!Number.isInteger(fps)) throw new RangeError("fps must be an integer");
  if (fps < 1 || fps > 240) throw new RangeError("fps must be between 1 and 240");
  return fps;
}

export function validateFormat(format) {
  requireString(format, "format");
  const normalized = format.trim().toLowerCase();
  if (normalized === "png") return EXPORT_FORMATS.PNG;
  if (normalized === "jpeg" || normalized === "jpg") return EXPORT_FORMATS.JPEG;
  throw new RangeError(`unknown format: ${format}`);
}

export function getFormatMeta(format) {
  const canonical = validateFormat(format);
  return FORMAT_META[canonical];
}

export function validateQuality(quality) {
  requireFiniteNumber(quality, "quality");
  if (!Number.isInteger(quality)) throw new RangeError("quality must be an integer");
  if (quality < QUALITY_MIN || quality > QUALITY_MAX) {
    throw new RangeError(`quality must be between ${QUALITY_MIN} and ${QUALITY_MAX}`);
  }
  return quality;
}

// --- Timecode / frame position ---------------------------------------------

const TIMECODE_RE = /^(\d{2,}):([0-5]\d):([0-5]\d):(\d{2,})$/;

export function parseTimecode(timecode, fps) {
  requireString(timecode, "timecode");
  const safeFps = validateFps(fps);
  const trimmed = timecode.trim();
  if (trimmed.startsWith("-")) throw new RangeError("timecode must not be negative");
  const match = TIMECODE_RE.exec(trimmed);
  if (!match) throw new RangeError("invalid timecode: expected HH:MM:SS:FF");

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const frames = Number(match[4]);
  if (frames >= safeFps) {
    throw new RangeError(`timecode frame field must be less than fps (${safeFps})`);
  }
  const total = (hours * 3600 + minutes * 60 + seconds) * safeFps + frames;
  if (!Number.isSafeInteger(total)) throw new RangeError("timecode is out of range");
  return total;
}

export function formatTimecode(frame, fps, options = {}) {
  const safeFrame = requireNonNegativeInteger(frame, "frame");
  const safeFps = validateFps(fps);
  if (!isPlainObject(options)) throw new TypeError("options must be an object");
  const separator = options.separator === undefined ? ":" : options.separator;
  if (typeof separator !== "string" || !/^[:.-]$/.test(separator)) {
    throw new RangeError("separator must be one of : . -");
  }
  const wholeSeconds = Math.floor(safeFrame / safeFps);
  const ff = safeFrame % safeFps;
  const ss = wholeSeconds % 60;
  const totalMinutes = Math.floor(wholeSeconds / 60);
  const mm = totalMinutes % 60;
  const hh = Math.floor(totalMinutes / 60);
  return [hh, mm, ss, ff].map((n) => String(n).padStart(2, "0")).join(separator);
}

export function resolveFramePosition(input) {
  if (!isPlainObject(input)) throw new TypeError("position input must be an object");
  const fps = validateFps(input.fps);
  const hasFrame = input.frame !== undefined;
  const hasTimecode = input.timecode !== undefined;
  if (!hasFrame && !hasTimecode) {
    throw new TypeError("frame or timecode is required");
  }

  let frame;
  if (hasFrame) {
    frame = requireNonNegativeInteger(input.frame, "frame");
  }
  if (hasTimecode) {
    const fromTimecode = parseTimecode(input.timecode, fps);
    if (hasFrame && fromTimecode !== frame) {
      throw new RangeError("frame and timecode disagree");
    }
    if (!hasFrame) frame = fromTimecode;
  }

  return Object.freeze({
    frame,
    fps,
    timecode: formatTimecode(frame, fps),
    fileTimecode: formatTimecode(frame, fps, { separator: "-" }),
  });
}

// --- Resolution ------------------------------------------------------------

export function validateResolutionMode(mode) {
  requireString(mode, "resolutionMode");
  const normalized = mode.trim().toLowerCase();
  if (!Object.values(RESOLUTION_MODES).includes(normalized)) {
    throw new RangeError(`unknown resolution mode: ${mode}`);
  }
  return normalized;
}

export function resolveResolution(input) {
  if (!isPlainObject(input)) throw new TypeError("resolution input must be an object");
  const mode = validateResolutionMode(
    input.mode === undefined ? RESOLUTION_MODES.ORIGINAL : input.mode,
  );
  const sourceWidth = optionalPositiveInteger(input.sourceWidth, "sourceWidth");
  const sourceHeight = optionalPositiveInteger(input.sourceHeight, "sourceHeight");
  const timelineWidth = optionalPositiveInteger(input.timelineWidth, "timelineWidth");
  const timelineHeight = optionalPositiveInteger(input.timelineHeight, "timelineHeight");

  let width;
  let height;
  if (mode === RESOLUTION_MODES.ORIGINAL) {
    if (sourceWidth === null || sourceHeight === null) {
      throw new TypeError("original resolution requires sourceWidth and sourceHeight");
    }
    width = sourceWidth;
    height = sourceHeight;
  } else if (mode === RESOLUTION_MODES.TIMELINE) {
    if (timelineWidth === null || timelineHeight === null) {
      throw new TypeError("timeline resolution requires timelineWidth and timelineHeight");
    }
    width = timelineWidth;
    height = timelineHeight;
  } else {
    if (sourceWidth === null || sourceHeight === null) {
      throw new TypeError("half resolution requires sourceWidth and sourceHeight");
    }
    width = Math.max(1, Math.floor(sourceWidth / 2));
    height = Math.max(1, Math.floor(sourceHeight / 2));
  }

  return Object.freeze({
    mode,
    width,
    height,
    label: RESOLUTION_LABELS[mode],
  });
}

// --- Color space / alpha guidance ------------------------------------------

export function validateColorSpace(colorSpace) {
  requireString(colorSpace, "colorSpace");
  const normalized = colorSpace.trim().toLowerCase();
  if (!SUPPORTED_COLOR_SPACES.includes(normalized)) {
    throw new RangeError(`unknown colorSpace: ${colorSpace}`);
  }
  return normalized;
}

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function normalizeHexColor(color) {
  requireString(color, "backgroundColor");
  const match = HEX_COLOR_RE.exec(color.trim());
  if (!match) throw new RangeError("backgroundColor must be a hex color like #000000");
  let hex = match[1].toLowerCase();
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  return `#${hex}`;
}

export function getColorAndAlphaGuidance(input) {
  if (!isPlainObject(input)) throw new TypeError("guidance input must be an object");
  const format = validateFormat(input.format === undefined ? EXPORT_FORMATS.PNG : input.format);
  const colorSpace = validateColorSpace(
    input.colorSpace === undefined ? COLOR_SPACES.SRGB : input.colorSpace,
  );
  const transparentBackground =
    input.transparentBackground === undefined
      ? true
      : requireBoolean(input.transparentBackground, "transparentBackground");
  const backgroundColor = normalizeHexColor(
    input.backgroundColor === undefined ? DEFAULT_BACKGROUND_COLOR : input.backgroundColor,
  );

  const supportsTransparency = format === EXPORT_FORMATS.PNG;
  const canPreserveTransparency = supportsTransparency && transparentBackground;
  const alphaMode = canPreserveTransparency ? "preserve" : "flatten";
  const effectiveBackgroundColor = alphaMode === "preserve" ? null : backgroundColor;

  const notes = [];
  if (colorSpace === COLOR_SPACES.SRGB) {
    notes.push("sRGB 색공간으로 저장합니다.");
  } else if (colorSpace === COLOR_SPACES.DISPLAY_P3) {
    notes.push("Display P3 색공간으로 저장합니다.");
    if (format === EXPORT_FORMATS.JPEG) {
      notes.push("JPEG는 색공간 프로파일 지원이 제한적이므로 sRGB를 권장합니다.");
    }
  } else {
    notes.push("프로젝트 소스 색공간을 따릅니다.");
  }

  if (format === EXPORT_FORMATS.JPEG) {
    notes.push("JPEG는 알파 채널이 없어 투명 배경을 유지할 수 없고 배경색으로 합성합니다.");
  } else if (canPreserveTransparency) {
    notes.push("PNG는 알파 채널을 유지해 투명 배경으로 저장할 수 있습니다.");
  } else {
    notes.push("PNG이지만 투명 배경을 끄고 배경색으로 합성합니다.");
  }

  return Object.freeze({
    format,
    colorSpace,
    colorSpaceLabel: COLOR_SPACE_LABELS[colorSpace],
    supportsTransparency,
    transparentBackground,
    canPreserveTransparency,
    alphaMode,
    backgroundColor: effectiveBackgroundColor,
    notes: Object.freeze(notes),
  });
}

// --- File name planning (duplicate-safe) -----------------------------------

export function createStillFileName(input) {
  if (!isPlainObject(input)) throw new TypeError("filename input must be an object");
  const { projectName, safeProjectName } = validateProjectName(input.projectName);
  const fps = validateFps(input.fps);
  const format = validateFormat(input.format === undefined ? EXPORT_FORMATS.PNG : input.format);
  const position = resolveFramePosition({
    frame: input.frame,
    timecode: input.timecode,
    fps,
  });
  const existingFileNames = normalizeExistingNames(input.existingFileNames);
  const existingSet = new Set(existingFileNames.map(normalizeNameForCompare));
  const meta = FORMAT_META[format];
  const baseName = `${safeProjectName}_${position.fileTimecode}`;

  let sequence = 1;
  let fileName = `${baseName}${meta.extension}`;
  while (existingSet.has(normalizeNameForCompare(fileName))) {
    sequence += 1;
    fileName = `${baseName}_${sequence}${meta.extension}`;
  }

  return Object.freeze({
    projectName,
    safeProjectName,
    baseName,
    fileName,
    extension: meta.extension,
    format,
    formatLabel: meta.label,
    frame: position.frame,
    fps,
    timecode: position.timecode,
    fileTimecode: position.fileTimecode,
    sequence,
  });
}

// --- Media pool re-import plan ---------------------------------------------

export function createMediaPoolImportPlan(input) {
  if (!isPlainObject(input)) throw new TypeError("media pool input must be an object");
  const enabled =
    input.enabled === undefined ? false : requireBoolean(input.enabled, "enabled");
  if (!enabled) {
    return Object.freeze({ enabled: false, clip: null });
  }

  const fileName = requireNonEmptyString(input.fileName, "fileName");
  const filePath = requireNonEmptyString(input.filePath, "filePath");
  const frame = requireNonNegativeInteger(input.frame, "frame");
  const fps = validateFps(input.fps);
  const width = requirePositiveInteger(input.width, "width");
  const height = requirePositiveInteger(input.height, "height");
  const durationSeconds =
    input.durationSeconds === undefined
      ? DEFAULT_STILL_DURATION_SECONDS
      : requirePositiveNumber(input.durationSeconds, "durationSeconds");
  const durationFrames = Math.max(1, Math.round(durationSeconds * fps));

  const clip = Object.freeze({
    type: "still",
    fileName,
    filePath,
    frame,
    fps,
    width,
    height,
    durationSeconds,
    durationFrames,
  });
  return Object.freeze({ enabled: true, clip });
}

// --- Platform adapter boundary ---------------------------------------------
// All macOS-specific defaults are isolated here so the host can replace them
// (path separator, default output directory, encoder ids, shortcut labels).

const MAC_PLATFORM_ADAPTER = Object.freeze({
  id: "mac",
  macOnly: true,
  pathSeparator: "/",
  defaultOutputDir: "~/Movies/MontaCut/Stills",
  encoder: Object.freeze({
    png: "imageio-png",
    jpeg: "imageio-jpeg",
  }),
  shortcuts: Object.freeze({
    exportStillFrame: "Cmd+Shift+S",
  }),
});

export const PLATFORM_ADAPTERS = Object.freeze({
  mac: MAC_PLATFORM_ADAPTER,
});

export const MAC_ONLY_FEATURES = Object.freeze([
  "defaultOutputDir: ~/Movies/MontaCut/Stills",
  "shortcut exportStillFrame: Cmd+Shift+S",
  "encoder ids: imageio-png, imageio-jpeg",
  "pathSeparator: /",
]);

export function getPlatformAdapter(platform = "mac") {
  requireString(platform, "platform");
  const adapter = PLATFORM_ADAPTERS[platform];
  if (!adapter) throw new RangeError(`unsupported platform: ${platform}`);
  return adapter;
}

export function listMacOnlyFeatures() {
  return MAC_ONLY_FEATURES;
}

export function joinOutputPath(outputDir, fileName, platform = "mac") {
  const adapter = getPlatformAdapter(platform);
  const dir = requireNonEmptyString(outputDir, "outputDir");
  const file = requireNonEmptyString(fileName, "fileName");
  if (/[\\/]/.test(file)) throw new RangeError("fileName must not contain path separators");
  const trimmedDir = dir.replace(/[\\/]+$/, "");
  return `${trimmedDir}${adapter.pathSeparator}${file}`;
}

// --- State -----------------------------------------------------------------

export function createStillFrameExportState(input) {
  if (!isPlainObject(input)) throw new TypeError("state input must be an object");
  const platform = input.platform === undefined ? "mac" : requireString(input.platform, "platform");
  const adapter = getPlatformAdapter(platform);
  const { projectName, safeProjectName } = validateProjectName(input.projectName);
  const fps = validateFps(input.fps);
  const position = resolveFramePosition({
    frame: input.frame,
    timecode: input.timecode,
    fps,
  });
  const format = validateFormat(input.format === undefined ? EXPORT_FORMATS.PNG : input.format);
  const quality =
    input.quality === undefined ? DEFAULT_JPEG_QUALITY : validateQuality(input.quality);
  const resolutionMode = validateResolutionMode(
    input.resolutionMode === undefined ? RESOLUTION_MODES.ORIGINAL : input.resolutionMode,
  );
  const sourceWidth = optionalPositiveInteger(input.sourceWidth, "sourceWidth");
  const sourceHeight = optionalPositiveInteger(input.sourceHeight, "sourceHeight");
  const timelineWidth = optionalPositiveInteger(input.timelineWidth, "timelineWidth");
  const timelineHeight = optionalPositiveInteger(input.timelineHeight, "timelineHeight");
  const resolution = resolveResolution({
    mode: resolutionMode,
    sourceWidth,
    sourceHeight,
    timelineWidth,
    timelineHeight,
  });
  const transparentBackground =
    input.transparentBackground === undefined
      ? true
      : requireBoolean(input.transparentBackground, "transparentBackground");
  const backgroundColor = normalizeHexColor(
    input.backgroundColor === undefined ? DEFAULT_BACKGROUND_COLOR : input.backgroundColor,
  );
  const colorSpace = validateColorSpace(
    input.colorSpace === undefined ? COLOR_SPACES.SRGB : input.colorSpace,
  );
  const outputDir = requireNonEmptyString(
    input.outputDir === undefined ? adapter.defaultOutputDir : input.outputDir,
    "outputDir",
  );
  const existingFileNames = normalizeExistingNames(input.existingFileNames);
  const addToMediaPool =
    input.addToMediaPool === undefined
      ? false
      : requireBoolean(input.addToMediaPool, "addToMediaPool");
  const mediaPoolStillDurationSeconds =
    input.mediaPoolStillDurationSeconds === undefined
      ? DEFAULT_STILL_DURATION_SECONDS
      : requirePositiveNumber(input.mediaPoolStillDurationSeconds, "mediaPoolStillDurationSeconds");

  return Object.freeze({
    kind: STATE_KIND,
    version: STILL_FRAME_EXPORT_VERSION,
    projectName,
    safeProjectName,
    fps,
    frame: position.frame,
    timecode: position.timecode,
    format,
    quality,
    resolutionMode,
    sourceWidth,
    sourceHeight,
    timelineWidth,
    timelineHeight,
    resolution,
    transparentBackground,
    backgroundColor,
    colorSpace,
    outputDir,
    existingFileNames,
    addToMediaPool,
    mediaPoolStillDurationSeconds,
    platform,
  });
}

// --- Export plan -----------------------------------------------------------

export function createStillFrameExportPlan(input) {
  if (isPlainObject(input) && input.kind === PLAN_KIND) return input;
  const state = createStillFrameExportState(input);
  const adapter = getPlatformAdapter(state.platform);
  const nameInfo = createStillFileName({
    projectName: state.projectName,
    frame: state.frame,
    timecode: state.timecode,
    fps: state.fps,
    format: state.format,
    existingFileNames: state.existingFileNames,
  });
  const outputPath = joinOutputPath(state.outputDir, nameInfo.fileName, state.platform);
  const colorAndAlpha = getColorAndAlphaGuidance({
    format: state.format,
    colorSpace: state.colorSpace,
    transparentBackground: state.transparentBackground,
    backgroundColor: state.backgroundColor,
  });
  const meta = FORMAT_META[state.format];
  const mediaPool = createMediaPoolImportPlan({
    enabled: state.addToMediaPool,
    fileName: nameInfo.fileName,
    filePath: outputPath,
    frame: state.frame,
    fps: state.fps,
    width: state.resolution.width,
    height: state.resolution.height,
    durationSeconds: state.mediaPoolStillDurationSeconds,
  });

  return Object.freeze({
    kind: PLAN_KIND,
    version: STILL_FRAME_EXPORT_VERSION,
    projectName: nameInfo.projectName,
    safeProjectName: nameInfo.safeProjectName,
    fileName: nameInfo.fileName,
    baseName: nameInfo.baseName,
    extension: nameInfo.extension,
    format: state.format,
    formatLabel: meta.label,
    quality: state.format === EXPORT_FORMATS.JPEG ? state.quality : null,
    resolution: state.resolution,
    position: Object.freeze({
      frame: state.frame,
      timecode: state.timecode,
      fileTimecode: nameInfo.fileTimecode,
      fps: state.fps,
    }),
    sequence: nameInfo.sequence,
    outputDir: state.outputDir,
    outputPath,
    colorSpace: state.colorSpace,
    colorAndAlpha,
    encoder: Object.freeze({
      id: adapter.encoder[state.format],
      mimeType: meta.mimeType,
      extension: meta.extension,
    }),
    mediaPool,
    platform: Object.freeze({
      id: adapter.id,
      macOnly: adapter.macOnly,
      shortcut: adapter.shortcuts.exportStillFrame,
    }),
  });
}

// --- Icon-centric UI view (camera icon button) -----------------------------

export function getStillFrameExportView(input) {
  const plan =
    isPlainObject(input) && input.kind === PLAN_KIND ? input : createStillFrameExportPlan(input);
  const colorAndAlpha = plan.colorAndAlpha;
  return Object.freeze({
    icon: "camera",
    label: "프레임 저장",
    fileName: plan.fileName,
    formatLabel: plan.formatLabel,
    qualityLabel: plan.format === EXPORT_FORMATS.JPEG ? String(plan.quality) : null,
    resolutionLabel: plan.resolution.label,
    transparencyLabel: colorAndAlpha.canPreserveTransparency ? "투명 배경 유지" : "배경 합성",
    mediaPoolLabel: plan.mediaPool.enabled ? "미디어 풀에 스틸 추가" : "저장만",
    canPreserveTransparency: colorAndAlpha.canPreserveTransparency,
    toggles: Object.freeze({
      transparentBackground: Object.freeze({
        available: plan.format === EXPORT_FORMATS.PNG,
        enabled: colorAndAlpha.transparentBackground,
      }),
      addToMediaPool: Object.freeze({
        enabled: plan.mediaPool.enabled,
      }),
    }),
  });
}

// --- AI / API command + recipe interface -----------------------------------

export function executeStillFrameExportCommand(input, command) {
  if (!isPlainObject(command)) throw new TypeError("command must be an object");
  if (typeof command.type !== "string") throw new TypeError("command.type must be a string");
  const base = createStillFrameExportState(input);

  switch (command.type) {
    case "setProjectName":
      return createStillFrameExportState({ ...base, projectName: command.projectName });
    case "setFormat":
      return createStillFrameExportState({ ...base, format: command.format });
    case "setQuality":
      return createStillFrameExportState({ ...base, quality: command.quality });
    case "setResolution": {
      if (command.mode === undefined) {
        throw new TypeError("setResolution requires mode");
      }
      const next = { ...base, resolutionMode: command.mode };
      if (command.sourceWidth !== undefined) next.sourceWidth = command.sourceWidth;
      if (command.sourceHeight !== undefined) next.sourceHeight = command.sourceHeight;
      if (command.timelineWidth !== undefined) next.timelineWidth = command.timelineWidth;
      if (command.timelineHeight !== undefined) next.timelineHeight = command.timelineHeight;
      return createStillFrameExportState(next);
    }
    case "setPosition": {
      const next = { ...base };
      const hasFrame = command.frame !== undefined;
      const hasTimecode = command.timecode !== undefined;
      if (!hasFrame && !hasTimecode) {
        throw new TypeError("setPosition requires frame or timecode");
      }
      if (hasFrame && hasTimecode) {
        next.frame = command.frame;
        next.timecode = command.timecode;
      } else if (hasFrame) {
        delete next.timecode;
        next.frame = command.frame;
      } else {
        delete next.frame;
        next.timecode = command.timecode;
      }
      return createStillFrameExportState(next);
    }
    case "setTransparentBackground":
      return createStillFrameExportState({
        ...base,
        transparentBackground: command.enabled,
      });
    case "setBackgroundColor":
      return createStillFrameExportState({ ...base, backgroundColor: command.backgroundColor });
    case "setColorSpace":
      return createStillFrameExportState({ ...base, colorSpace: command.colorSpace });
    case "setOutputDir":
      return createStillFrameExportState({ ...base, outputDir: command.outputDir });
    case "setExistingFileNames":
      return createStillFrameExportState({
        ...base,
        existingFileNames: command.existingFileNames,
      });
    case "setAddToMediaPool":
      return createStillFrameExportState({ ...base, addToMediaPool: command.enabled });
    case "setMediaPoolStillDuration":
      return createStillFrameExportState({
        ...base,
        mediaPoolStillDurationSeconds: command.durationSeconds,
      });
    default:
      throw new RangeError(`unknown command type: ${command.type}`);
  }
}

function parseRecipeObject(recipe) {
  let parsed = recipe;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new RangeError("invalid recipe JSON");
    }
  }
  if (!isPlainObject(parsed)) throw new TypeError("recipe must be an object");
  if (parsed.version !== STILL_FRAME_EXPORT_VERSION) {
    throw new RangeError(`recipe.version must be ${STILL_FRAME_EXPORT_VERSION}`);
  }
  if (!Array.isArray(parsed.steps)) throw new TypeError("recipe.steps must be an array");
  return parsed;
}

export function runStillFrameExportRecipe(input, recipe) {
  const parsed = parseRecipeObject(recipe);
  let state = createStillFrameExportState(input);
  for (let i = 0; i < parsed.steps.length; i += 1) {
    const step = parsed.steps[i];
    if (!isPlainObject(step)) throw new TypeError(`recipe.steps[${i}] must be an object`);
    state = executeStillFrameExportCommand(state, step);
  }
  return createStillFrameExportPlan(state);
}
