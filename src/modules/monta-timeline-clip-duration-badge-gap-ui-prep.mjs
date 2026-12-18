// Monta timeline clip duration / neighbor gap badge logic (DOM-free, pure).
export const OPERATION_NAME = 'monta.timeline.clipDurationGapBadge';
export const OPERATION_VERSION = 1;

export const FRAME_RATES = Object.freeze({
  '23.976': Object.freeze([24000, 1001]),
  '24': Object.freeze([24, 1]),
  '25': Object.freeze([25, 1]),
  '29.97': Object.freeze([30000, 1001]),
  '30': Object.freeze([30, 1]),
  '50': Object.freeze([50, 1]),
  '59.94': Object.freeze([60000, 1001]),
  '60': Object.freeze([60, 1]),
});

const DEFAULT_DECIMALS = 2;
const MAX_DECIMALS = 3;
const GAP_LABELS = Object.freeze({ gap: '간격', touching: '맞닿음', overlap: '겹침' });

function fail(message) {
  throw new TypeError(`[monta-badge] ${message}`);
}

function isInt(value) {
  return Number.isInteger(value);
}

function requireObject(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${name} must be an object`);
}

export function resolveFrameRate(rate) {
  let key;
  if (typeof rate === 'number' && Number.isFinite(rate)) key = String(rate);
  else if (typeof rate === 'string') key = rate.trim();
  else fail('frameRate must be a supported number or string');
  const pair = FRAME_RATES[key];
  if (!pair) fail(`unsupported frameRate: ${String(rate)}`);
  return Object.freeze({ key, numerator: pair[0], denominator: pair[1] });
}

export function framesToSeconds(frames, frameRate) {
  if (!isInt(frames) || frames < 0) fail('frames must be a non-negative integer');
  const rate = resolveFrameRate(frameRate);
  return (frames * rate.denominator) / rate.numerator;
}

export function secondsToFrames(seconds, frameRate) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
    fail('seconds must be a non-negative finite number');
  }
  const rate = resolveFrameRate(frameRate);
  return Math.round((seconds * rate.numerator) / rate.denominator);
}

export function formatSeconds(frames, frameRate, decimals = DEFAULT_DECIMALS) {
  if (!isInt(frames) || frames < 0) fail('frames must be a non-negative integer');
  if (!isInt(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    fail(`decimals must be an integer 0..${MAX_DECIMALS}`);
  }
  const rate = resolveFrameRate(frameRate);
  const scale = 10 ** decimals;
  const scaledNumerator = frames * rate.denominator * scale;
  const rounded = Math.floor((scaledNumerator * 2 + rate.numerator) / (2 * rate.numerator));
  const whole = Math.floor(rounded / scale);
  if (decimals === 0) return `${whole}s`;
  const fraction = String(rounded % scale).padStart(decimals, '0');
  return `${whole}.${fraction}s`;
}

function validateClip(clip, name) {
  requireObject(clip, name);
  const { startFrame, endFrame } = clip;
  if (!isInt(startFrame) || startFrame < 0) fail(`${name}.startFrame must be a non-negative integer`);
  if (!isInt(endFrame) || endFrame <= startFrame) fail(`${name}.endFrame must be an integer greater than startFrame`);
  if (clip.id !== undefined && typeof clip.id !== 'string') fail(`${name}.id must be a string when provided`);
  return { id: clip.id ?? null, startFrame, endFrame };
}

function buildGap(side, difference, neighbor, rate, decimals) {
  if (!neighbor) return null;
  const kind = difference > 0 ? 'gap' : difference === 0 ? 'touching' : 'overlap';
  const frames = Math.abs(difference);
  const seconds = (frames * rate.denominator) / rate.numerator;
  const secondsText = formatSeconds(frames, rate.key, decimals);
  const framesText = `${frames}f`;
  return {
    side,
    neighborId: neighbor.id,
    kind,
    frames,
    seconds,
    text: { frames: framesText, seconds: secondsText, badge: `${GAP_LABELS[kind]} ${framesText} · ${secondsText}` },
  };
}

export function computeClipBadge(input) {
  requireObject(input, 'input');
  const rate = resolveFrameRate(input.frameRate);
  const clip = validateClip(input.clip, 'clip');

  if (input.precision !== undefined) requireObject(input.precision, 'precision');
  const decimals = input.precision?.secondsDecimals ?? DEFAULT_DECIMALS;
  if (!isInt(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    fail(`precision.secondsDecimals must be an integer 0..${MAX_DECIMALS}`);
  }

  const neighbors = input.neighbors ?? {};
  requireObject(neighbors, 'neighbors');
  const previous = neighbors.previous ? validateClip(neighbors.previous, 'neighbors.previous') : null;
  const next = neighbors.next ? validateClip(neighbors.next, 'neighbors.next') : null;

  const durationFrames = clip.endFrame - clip.startFrame;
  const durationSeconds = (durationFrames * rate.denominator) / rate.numerator;
  const durationSecondsText = formatSeconds(durationFrames, rate.key, decimals);
  const durationFramesText = `${durationFrames}f`;

  return {
    operation: OPERATION_NAME,
    version: OPERATION_VERSION,
    frameRate: rate.key,
    precision: { secondsDecimals: decimals },
    clip: {
      id: clip.id,
      startFrame: clip.startFrame,
      endFrame: clip.endFrame,
      durationFrames,
      durationSeconds,
      durationText: {
        frames: durationFramesText,
        seconds: durationSecondsText,
        badge: `${durationFramesText} · ${durationSecondsText}`,
      },
    },
    gaps: {
      previous: buildGap('previous', clip.startFrame - (previous?.endFrame ?? 0), previous, rate, decimals),
      next: buildGap('next', (next?.startFrame ?? 0) - clip.endFrame, next, rate, decimals),
    },
  };
}

export const OPERATION_SPEC = Object.freeze({
  name: OPERATION_NAME,
  version: OPERATION_VERSION,
  description: 'Selected timeline clip duration and neighbor gaps (gap/touching/overlap) in frames and seconds.',
  input: {
    frameRate: Object.keys(FRAME_RATES),
    clip: { id: 'string?', startFrame: 'non-negative integer', endFrame: 'integer > startFrame' },
    neighbors: { previous: 'clip?', next: 'clip?' },
    precision: { secondsDecimals: `integer 0..${MAX_DECIMALS} (default ${DEFAULT_DECIMALS})` },
  },
  output: 'Badge result with frames/seconds text and gap kind (gap | touching | overlap).',
});

export function toOperation(input) {
  computeClipBadge(input); // validates and rejects malformed input
  return {
    op: OPERATION_NAME,
    version: OPERATION_VERSION,
    input: JSON.parse(JSON.stringify(input)),
  };
}

export function serializeOperation(input) {
  return JSON.stringify(toOperation(input));
}

export function parseOperation(value) {
  const envelope = typeof value === 'string' ? JSON.parse(value) : value;
  requireObject(envelope, 'operation');
  if (envelope.op !== OPERATION_NAME || envelope.version !== OPERATION_VERSION) {
    fail('invalid operation envelope (op/version mismatch)');
  }
  requireObject(envelope.input, 'operation.input');
  return envelope.input;
}

export function runOperation(value) {
  return computeClipBadge(parseOperation(value));
}
