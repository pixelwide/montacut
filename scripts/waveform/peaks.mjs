/**
 * Pure waveform peak helpers.
 *
 * Inputs are mono sample arrays (plain arrays or numeric typed arrays) with
 * finite values, typically in the -1..1 range. Nothing here mutates inputs.
 */

export const DEFAULT_BUCKETS = 100;
export const DEFAULT_FLOOR_DB = -120;

function assertSamples(samples) {
  if (!Array.isArray(samples) && !(ArrayBuffer.isView(samples) && !(samples instanceof DataView))) {
    throw new TypeError('samples must be an array or typed array');
  }
}

function assertOptions(options) {
  if (options === undefined) return {};
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  return options;
}

function assertPositiveInteger(value, name) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

function assertPeaks(peaks) {
  if (!Array.isArray(peaks)) {
    throw new TypeError('peaks must be an array');
  }
  for (let i = 0; i < peaks.length; i += 1) {
    const peak = peaks[i];
    if (peak === null || typeof peak !== 'object') {
      throw new TypeError(`peaks[${i}] must be an object`);
    }
    if (!Number.isFinite(peak.min) || !Number.isFinite(peak.max)) {
      throw new RangeError(`peaks[${i}] must have finite min and max`);
    }
  }
}

function resolveBucketSize(length, options) {
  const hasBuckets = options.buckets !== undefined;
  const hasBucketSize = options.bucketSize !== undefined;

  if (hasBuckets && hasBucketSize) {
    throw new RangeError('provide either buckets or bucketSize, not both');
  }
  if (hasBucketSize) {
    assertPositiveInteger(options.bucketSize, 'bucketSize');
    return options.bucketSize;
  }

  const buckets = hasBuckets ? options.buckets : DEFAULT_BUCKETS;
  assertPositiveInteger(buckets, 'buckets');
  return Math.max(1, Math.ceil(length / buckets));
}

/**
 * Downsample mono samples into fixed-size buckets of raw min/max peaks.
 *
 * @param {ArrayLike<number>} samples
 * @param {{ buckets?: number, bucketSize?: number }} [options]
 * @returns {Array<{ start: number, end: number, min: number, max: number }>}
 *   `start` is inclusive and `end` is exclusive in sample indices.
 */
export function computePeaks(samples, options) {
  assertSamples(samples);
  const opts = assertOptions(options);
  const length = samples.length;
  const bucketSize = resolveBucketSize(length, opts);

  if (length === 0) return [];

  const peaks = [];
  for (let start = 0; start < length; start += bucketSize) {
    const end = Math.min(start + bucketSize, length);
    let min = Infinity;
    let max = -Infinity;

    for (let i = start; i < end; i += 1) {
      const sample = samples[i];
      if (typeof sample !== 'number' || !Number.isFinite(sample)) {
        throw new RangeError(`samples[${i}] must be a finite number`);
      }
      if (sample < min) min = sample;
      if (sample > max) max = sample;
    }

    peaks.push({ start, end, min, max });
  }

  return peaks;
}

/**
 * Scale peaks so the largest absolute amplitude reaches `target`.
 * Silence (all zero) stays zero. Returns new peak objects.
 *
 * @param {Array<{ start: number, end: number, min: number, max: number }>} peaks
 * @param {{ target?: number }} [options]
 * @returns {Array<{ start: number, end: number, min: number, max: number }>}
 */
export function normalizePeaks(peaks, options) {
  assertPeaks(peaks);
  const opts = assertOptions(options);
  const target = opts.target === undefined ? 1 : opts.target;
  if (typeof target !== 'number' || !Number.isFinite(target) || target <= 0) {
    throw new RangeError('target must be a positive finite number');
  }

  let maxAbs = 0;
  for (const peak of peaks) {
    maxAbs = Math.max(maxAbs, Math.abs(peak.min), Math.abs(peak.max));
  }

  const scale = maxAbs === 0 ? 0 : target / maxAbs;
  const scaleValue = (value) => (value * scale) || 0;

  return peaks.map((peak) => ({
    start: peak.start,
    end: peak.end,
    min: scaleValue(peak.min),
    max: scaleValue(peak.max),
  }));
}

function resolveFloorDb(options) {
  const opts = assertOptions(options);
  const floorDb = opts.floorDb === undefined ? DEFAULT_FLOOR_DB : opts.floorDb;
  if (typeof floorDb !== 'number' || !Number.isFinite(floorDb) || floorDb > 0) {
    throw new RangeError('floorDb must be a finite number <= 0');
  }
  return floorDb;
}

/**
 * Convert a linear amplitude to dB (20 * log10(|amplitude|)), clamped at floorDb.
 * Zero amplitude returns floorDb.
 *
 * @param {number} amplitude
 * @param {{ floorDb?: number }} [options]
 * @returns {number}
 */
export function amplitudeToDb(amplitude, options) {
  if (typeof amplitude !== 'number' || !Number.isFinite(amplitude)) {
    throw new RangeError('amplitude must be a finite number');
  }
  const floorDb = resolveFloorDb(options);
  const abs = Math.abs(amplitude);
  if (abs === 0) return floorDb;
  const db = 20 * Math.log10(abs);
  return db < floorDb ? floorDb : db;
}

/**
 * Convert peak min/max amplitudes to dB. Sign is discarded by the dB conversion.
 *
 * @param {Array<{ start: number, end: number, min: number, max: number }>} peaks
 * @param {{ floorDb?: number }} [options]
 * @returns {Array<{ start: number, end: number, minDb: number, maxDb: number }>}
 */
export function peaksToDb(peaks, options) {
  assertPeaks(peaks);
  const floorDb = resolveFloorDb(options);
  return peaks.map((peak) => ({
    start: peak.start,
    end: peak.end,
    minDb: amplitudeToDb(peak.min, { floorDb }),
    maxDb: amplitudeToDb(peak.max, { floorDb }),
  }));
}
