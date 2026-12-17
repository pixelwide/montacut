/**
 * MontaCut GIF export planning — pure, dependency-free module.
 *
 * Responsibilities:
 *  - validate selection / resolution / fps inputs
 *  - estimate frame count and GIF file size
 *  - build a 2-pass palettegen/paletteuse ffmpeg filter plan
 *  - suggest a smaller plan when duration / frames / size limits are exceeded
 */

export const DEFAULT_LIMITS = Object.freeze({
  maxDurationSec: 30,
  maxFrames: 600,
  maxWidth: 960,
  maxHeight: 960,
  minWidth: 16,
  minHeight: 16,
  minFps: 1,
  maxFps: 50,
  maxBytes: 25 * 1024 * 1024,
});

export const DITHER_MODES = Object.freeze([
  'sierra2_4a',
  'bayer',
  'floyd_steinberg',
  'none',
]);

export const STATS_MODES = Object.freeze(['diff', 'full', 'single']);

const EPS = 1e-9;
const MB = 1024 * 1024;

export class GifExportError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'GifExportError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new GifExportError(code, message, details);
}

function roundTo(value, digits) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

function formatNumber(value) {
  return String(roundTo(value, 3));
}

function mergeLimits(limits) {
  if (limits === undefined || limits === null) return { ...DEFAULT_LIMITS };
  if (typeof limits !== 'object' || Array.isArray(limits)) {
    fail('LIMITS_INVALID', 'limits must be a plain object');
  }
  return { ...DEFAULT_LIMITS, ...limits };
}

function checkDimension(name, value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('DIMENSION_INVALID', `${name} must be a finite number`, { field: name, value });
  }
  if (!Number.isInteger(value)) {
    fail('DIMENSION_NOT_INTEGER', `${name} must be an integer`, { field: name, value });
  }
  if (value < min) {
    fail('DIMENSION_TOO_SMALL', `${name} must be at least ${min}px`, { field: name, value, min });
  }
  if (value > max) {
    fail('RESOLUTION_TOO_LARGE', `${name} exceeds the maximum of ${max}px`, {
      field: name,
      value,
      max,
    });
  }
}

/**
 * Validate and normalize GIF export input.
 *
 * @param {object} input
 * @param {object} [limits]
 * @returns {{start:number,end:number,duration:number,width:number,height:number,fps:number}}
 */
export function validateGifExportInput(input, limits) {
  const L = mergeLimits(limits);

  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail('INPUT_INVALID', 'input must be an object');
  }

  const { start, end, width, height, fps } = input;

  if (typeof start !== 'number' || !Number.isFinite(start)) {
    fail('START_INVALID', 'start must be a finite number', { field: 'start', value: start });
  }
  if (typeof end !== 'number' || !Number.isFinite(end)) {
    fail('END_INVALID', 'end must be a finite number', { field: 'end', value: end });
  }
  if (start < 0) {
    fail('START_NEGATIVE', 'start must be >= 0', { field: 'start', value: start });
  }
  if (end < start) {
    fail('SEGMENT_REVERSED', 'selection end must be greater than or equal to start', {
      start,
      end,
    });
  }
  if (end === start) {
    fail('SEGMENT_EMPTY', 'selection must have a positive duration', { start, end });
  }

  const duration = end - start;
  if (!Number.isFinite(duration) || duration <= 0) {
    fail('DURATION_INVALID', 'selection duration must be a positive finite number', {
      start,
      end,
      duration,
    });
  }

  checkDimension('width', width, L.minWidth, L.maxWidth);
  checkDimension('height', height, L.minHeight, L.maxHeight);

  if (typeof fps !== 'number' || !Number.isFinite(fps)) {
    fail('FPS_INVALID', 'fps must be a finite number', { field: 'fps', value: fps });
  }
  if (fps < L.minFps) {
    fail('FPS_TOO_LOW', `fps must be at least ${L.minFps}`, { fps, min: L.minFps });
  }
  if (fps > L.maxFps) {
    fail('FPS_TOO_HIGH', `fps must be at most ${L.maxFps}`, { fps, max: L.maxFps });
  }

  const normalized = {
    start,
    end,
    duration,
    width,
    height,
    fps: roundTo(fps, 3),
  };
  return Object.freeze(normalized);
}

/**
 * Estimate how many frames ffmpeg's fps filter will emit for a selection.
 */
export function estimateFrameCount(duration, fps) {
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    fail('DURATION_INVALID', 'duration must be a positive finite number', { duration });
  }
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
    fail('FPS_INVALID', 'fps must be a positive finite number', { fps });
  }
  return Math.max(1, Math.round(duration * fps));
}

/**
 * Heuristic GIF size estimate. Deterministic and conservative; meant for
 * pre-flight UI warnings and shrink decisions, not exact byte accounting.
 *
 * @param {object} input {width,height,fps,duration,frames?}
 * @param {object} [options] {bytesPerPixelPerFrame?,complexity?,headerBytes?}
 */
export function estimateGifSize(input, options = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail('INPUT_INVALID', 'input must be an object');
  }
  const { width, height, fps, duration } = input;

  if (typeof width !== 'number' || !Number.isInteger(width) || width <= 0) {
    fail('DIMENSION_INVALID', 'width must be a positive integer', { width });
  }
  if (typeof height !== 'number' || !Number.isInteger(height) || height <= 0) {
    fail('DIMENSION_INVALID', 'height must be a positive integer', { height });
  }
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
    fail('FPS_INVALID', 'fps must be a positive finite number', { fps });
  }
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    fail('DURATION_INVALID', 'duration must be a positive finite number', { duration });
  }

  const frames =
    input.frames === undefined ? estimateFrameCount(duration, fps) : input.frames;
  if (typeof frames !== 'number' || !Number.isFinite(frames) || frames <= 0) {
    fail('FRAMES_INVALID', 'frames must be a positive finite number', { frames });
  }

  const bytesPerPixelPerFrame = options.bytesPerPixelPerFrame ?? 0.25;
  const complexity = options.complexity ?? 1;
  const headerBytes = options.headerBytes ?? 2048;

  for (const [key, value] of Object.entries({
    bytesPerPixelPerFrame,
    complexity,
  })) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      fail('ESTIMATE_OPTION_INVALID', `${key} must be a positive finite number`, {
        field: key,
        value,
      });
    }
  }
  if (typeof headerBytes !== 'number' || !Number.isFinite(headerBytes) || headerBytes < 0) {
    fail('ESTIMATE_OPTION_INVALID', 'headerBytes must be a non-negative finite number', {
      field: 'headerBytes',
      value: headerBytes,
    });
  }

  const pixelsPerFrame = width * height;
  const bytesPerFrame = Math.round(pixelsPerFrame * bytesPerPixelPerFrame * complexity);
  const estimatedBytes = Math.max(
    1,
    Math.round(headerBytes + frames * pixelsPerFrame * bytesPerPixelPerFrame * complexity),
  );

  return {
    width,
    height,
    fps,
    duration,
    frames,
    pixelsPerFrame,
    bytesPerFrame,
    estimatedBytes,
    estimatedMB: roundTo(estimatedBytes / MB, 3),
  };
}

/**
 * Build the 2-pass palette ffmpeg plan:
 *   pass 1: extract selection -> fps/scale -> palettegen (palette.png)
 *   pass 2: extract selection -> fps/scale + paletteuse (palette.png) -> output.gif
 *
 * @param {object} input {start,end,width,height,fps}
 * @param {object} [options] {inputPath,palettePath,outputPath,loop,maxColors,dither,statsMode}
 */
export function planPaletteFilters(input, options = {}) {
  const normalized = validateGifExportInput(input);
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail('OPTIONS_INVALID', 'options must be an object');
  }

  const {
    inputPath = 'input.mp4',
    palettePath = 'palette.png',
    outputPath = 'output.gif',
    loop = 0,
    maxColors = 256,
    dither = 'sierra2_4a',
    statsMode = 'diff',
  } = options;

  for (const [field, value] of Object.entries({ inputPath, palettePath, outputPath })) {
    if (typeof value !== 'string' || value.trim() === '') {
      fail('PATH_INVALID', `${field} must be a non-empty string`, { field, value });
    }
  }
  if (!Number.isInteger(maxColors) || maxColors < 2 || maxColors > 256) {
    fail('MAX_COLORS_INVALID', 'maxColors must be an integer between 2 and 256', { maxColors });
  }
  if (!DITHER_MODES.includes(dither)) {
    fail('DITHER_INVALID', `dither must be one of: ${DITHER_MODES.join(', ')}`, { dither });
  }
  if (!STATS_MODES.includes(statsMode)) {
    fail('STATS_MODE_INVALID', `statsMode must be one of: ${STATS_MODES.join(', ')}`, {
      statsMode,
    });
  }
  if (!Number.isInteger(loop) || loop < -1) {
    fail('LOOP_INVALID', 'loop must be an integer >= -1 (0 = infinite)', { loop });
  }

  const { start, duration, width, height, fps } = normalized;
  const frames = estimateFrameCount(duration, fps);
  const trimArgs = ['-ss', formatNumber(start), '-t', formatNumber(duration)];
  const baseFilter = `fps=${formatNumber(fps)},scale=${width}:${height}:flags=lanczos`;

  const pass1Filter = `${baseFilter},palettegen=max_colors=${maxColors}:stats_mode=${statsMode}`;
  const pass2Filter = `[0:v]${baseFilter}[x];[x][1:v]paletteuse=dither=${dither}:diff_mode=rectangle`;

  const pass1Args = [
    '-hide_banner',
    '-y',
    ...trimArgs,
    '-i',
    inputPath,
    '-vf',
    pass1Filter,
    palettePath,
  ];

  const pass2Args = [
    '-hide_banner',
    '-y',
    ...trimArgs,
    '-i',
    inputPath,
    '-i',
    palettePath,
    '-filter_complex',
    pass2Filter,
    '-an',
    '-loop',
    String(loop),
    outputPath,
  ];

  return {
    input: {
      path: inputPath,
      start,
      end: normalized.end,
      duration,
      width,
      height,
      fps,
    },
    output: {
      path: outputPath,
      loop,
      frames,
      maxColors,
      dither,
      statsMode,
    },
    pass1: {
      filter: pass1Filter,
      args: pass1Args,
      output: palettePath,
    },
    pass2: {
      filter: pass2Filter,
      args: pass2Args,
      output: outputPath,
    },
  };
}

function roundEven(value, min) {
  const floored = Math.floor(value / 2) * 2;
  return Math.max(min, floored);
}

function normalizeEstimate(estimate) {
  if (estimate === null || typeof estimate !== 'object' || Array.isArray(estimate)) {
    fail('ESTIMATE_INVALID', 'estimate must be an object');
  }

  const start = estimate.start ?? 0;
  const duration =
    estimate.duration ??
    (typeof estimate.end === 'number' && typeof start === 'number'
      ? estimate.end - start
      : undefined);

  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) {
    fail('START_INVALID', 'start must be a finite number >= 0', { start });
  }
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    fail('DURATION_INVALID', 'duration must be a positive finite number', { duration });
  }
  for (const field of ['width', 'height']) {
    const value = estimate[field];
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
      fail('DIMENSION_INVALID', `${field} must be a positive integer`, { [field]: value });
    }
  }
  if (typeof estimate.fps !== 'number' || !Number.isFinite(estimate.fps) || estimate.fps <= 0) {
    fail('FPS_INVALID', 'fps must be a positive finite number', { fps: estimate.fps });
  }

  const frames =
    typeof estimate.frames === 'number'
      ? estimate.frames
      : estimateFrameCount(duration, estimate.fps);
  if (!Number.isFinite(frames) || frames <= 0) {
    fail('FRAMES_INVALID', 'frames must be a positive finite number', { frames });
  }

  const estimatedBytes =
    typeof estimate.estimatedBytes === 'number'
      ? estimate.estimatedBytes
      : estimateGifSize({
          width: estimate.width,
          height: estimate.height,
          fps: estimate.fps,
          duration,
          frames,
        }).estimatedBytes;
  if (!Number.isFinite(estimatedBytes) || estimatedBytes <= 0) {
    fail('ESTIMATE_INVALID', 'estimatedBytes must be a positive finite number', {
      estimatedBytes,
    });
  }

  return {
    start,
    end: start + duration,
    duration,
    width: estimate.width,
    height: estimate.height,
    fps: estimate.fps,
    frames,
    estimatedBytes,
  };
}

/**
 * Suggest a reduced plan when duration / frames / resolution / size exceed limits.
 * Pure: never mutates the input estimate.
 *
 * @param {object} estimate {start?,end?,duration,width,height,fps,frames?,estimatedBytes?}
 * @param {object} [limits]
 */
export function suggestShrink(estimate, limits) {
  const L = mergeLimits(limits);
  const orig = normalizeEstimate(estimate);

  const violations = [];
  if (orig.duration > L.maxDurationSec + EPS) violations.push('duration');
  if (orig.width > L.maxWidth || orig.height > L.maxHeight) violations.push('resolution');
  if (orig.frames > L.maxFrames) violations.push('frames');
  if (orig.fps > L.maxFps) violations.push('fps');
  if (orig.estimatedBytes > L.maxBytes) violations.push('bytes');

  let width = orig.width;
  let height = orig.height;
  let fps = orig.fps;
  let duration = orig.duration;

  // 1) duration cap
  if (duration > L.maxDurationSec) {
    duration = L.maxDurationSec;
  }

  // 2) resolution cap (preserve aspect ratio, keep even dimensions)
  if (width > L.maxWidth || height > L.maxHeight) {
    const scale = Math.min(L.maxWidth / width, L.maxHeight / height);
    width = roundEven(width * scale, L.minWidth);
    height = roundEven(height * scale, L.minHeight);
    if (width > L.maxWidth) width = roundEven(L.maxWidth, L.minWidth);
    if (height > L.maxHeight) height = roundEven(L.maxHeight, L.minHeight);
  }

  // 3) fps cap
  if (fps > L.maxFps) {
    fps = L.maxFps;
  }

  // 4) frame cap
  if (estimateFrameCount(duration, fps) > L.maxFrames) {
    const targetFps = Math.floor((L.maxFrames / duration) * 100) / 100;
    fps = Math.min(fps, Math.max(L.minFps, targetFps));
    if (estimateFrameCount(duration, fps) > L.maxFrames) {
      fps = Math.max(L.minFps, roundTo(fps - 0.01, 2));
    }
    if (estimateFrameCount(duration, fps) > L.maxFrames) {
      // Even at minFps, duration must be shortened to fit the frame budget.
      duration = Math.floor((L.maxFrames / L.minFps) * 1000) / 1000;
      fps = L.minFps;
    }
  }

  // 5) byte cap: shrink dimensions first, then fps, then duration
  let bytes = estimateGifSize({ width, height, fps, duration }).estimatedBytes;
  let guard = 0;
  while (bytes > L.maxBytes && guard++ < 60) {
    const prev = { width, height, fps, duration };
    const ratio = L.maxBytes / bytes;

    if (width > L.minWidth || height > L.minHeight) {
      const factor = Math.min(0.9, Math.sqrt(ratio) * 0.97);
      const nextWidth = roundEven(width * factor, L.minWidth);
      const nextHeight = roundEven(height * factor, L.minHeight);
      if (nextWidth !== width || nextHeight !== height) {
        width = nextWidth;
        height = nextHeight;
      } else {
        width = Math.max(L.minWidth, width - 2);
        height = Math.max(L.minHeight, height - 2);
      }
    } else if (fps > L.minFps) {
      const nextFps = Math.max(L.minFps, Math.floor(fps * ratio * 0.97 * 100) / 100);
      fps = nextFps < fps ? nextFps : Math.max(L.minFps, roundTo(fps - 0.5, 2));
    } else if (duration > 0.1) {
      const nextDuration = Math.max(0.1, Math.floor(duration * ratio * 0.97 * 1000) / 1000);
      duration =
        nextDuration < duration
          ? nextDuration
          : Math.max(0.1, roundTo(duration - 0.05, 3));
    } else {
      break;
    }

    bytes = estimateGifSize({ width, height, fps, duration }).estimatedBytes;
    if (
      prev.width === width &&
      prev.height === height &&
      prev.fps === fps &&
      prev.duration === duration
    ) {
      break;
    }
  }

  // Ensure the frame cap still holds after any duration/fps adjustment.
  let frames = estimateFrameCount(duration, fps);
  if (frames > L.maxFrames) {
    fps = Math.max(L.minFps, Math.floor((L.maxFrames / duration) * 100) / 100);
    frames = estimateFrameCount(duration, fps);
    if (frames > L.maxFrames) {
      duration = Math.floor((L.maxFrames / fps) * 1000) / 1000;
      frames = estimateFrameCount(duration, fps);
    }
    bytes = estimateGifSize({ width, height, fps, duration }).estimatedBytes;
  }

  const changes = [];
  if (width !== orig.width || height !== orig.height) {
    changes.push(`resolution:${orig.width}x${orig.height}->${width}x${height}`);
  }
  if (fps !== orig.fps) {
    changes.push(`fps:${orig.fps}->${fps}`);
  }
  if (duration !== orig.duration) {
    changes.push(`duration:${orig.duration}->${duration}`);
  }

  const feasible =
    duration <= L.maxDurationSec + EPS &&
    width <= L.maxWidth &&
    height <= L.maxHeight &&
    width >= L.minWidth &&
    height >= L.minHeight &&
    fps <= L.maxFps &&
    fps >= L.minFps &&
    frames <= L.maxFrames &&
    bytes <= L.maxBytes;

  return {
    needed: violations.length > 0,
    feasible,
    violations,
    changes,
    original: {
      start: orig.start,
      end: roundTo(orig.end, 6),
      duration: orig.duration,
      width: orig.width,
      height: orig.height,
      fps: orig.fps,
      frames: orig.frames,
      estimatedBytes: orig.estimatedBytes,
      estimatedMB: roundTo(orig.estimatedBytes / MB, 3),
    },
    proposal: {
      start: orig.start,
      end: roundTo(orig.start + duration, 6),
      duration: roundTo(duration, 6),
      width,
      height,
      fps: roundTo(fps, 3),
      frames,
      estimatedBytes: bytes,
      estimatedMB: roundTo(bytes / MB, 3),
    },
  };
}

/**
 * Combined plan: validation + frame/size estimate + ffmpeg palette plan +
 * shrink suggestion. Use `shrink.proposal` as a new input when `withinLimits`
 * is false.
 */
export function createGifExportPlan(input, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail('OPTIONS_INVALID', 'options must be an object');
  }
  const limits = mergeLimits(options.limits);
  const normalized = validateGifExportInput(input, limits);
  const frames = estimateFrameCount(normalized.duration, normalized.fps);
  const estimate = estimateGifSize({
    width: normalized.width,
    height: normalized.height,
    fps: normalized.fps,
    duration: normalized.duration,
    frames,
  });
  const palette = planPaletteFilters(normalized, options.ffmpeg ?? {});
  const shrink = suggestShrink(
    {
      ...normalized,
      frames,
      estimatedBytes: estimate.estimatedBytes,
    },
    limits,
  );

  return {
    input: normalized,
    frames,
    estimate,
    palette,
    shrink,
    withinLimits: !shrink.needed,
  };
}
