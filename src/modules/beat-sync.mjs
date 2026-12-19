/**
 * beat-sync.mjs — pure planning helpers for beat-aligned montage cut boundaries.
 *
 * No I/O, no timers, no mutation of caller inputs. Times are in seconds.
 *
 * Public API:
 *   validateBeats(beats)                         -> number[] (sorted, unique)
 *   validateLockedRegions(regions, duration?)    -> [{ start, end }] (merged)
 *   snapToBeat(time, beats, tolerance)           -> { time, beatIndex, delta } | null
 *   snapCuts(cutTimes, beats, options?)          -> CutRecord[]
 *   enforceMinClipLength(cutTimes, minClipLength, options?) -> number[]
 *   generateCandidateCuts(options)               -> number[]
 *   planBeatSyncCuts(options)                    -> { beats, lockedRegions, cuts }
 */

const EPS = 1e-9;
const SOURCE_PRIORITY = { locked: 3, snapped: 2, beat: 1 };

function assertFiniteNonNegative(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  if (value < 0) {
    throw new RangeError(`${name} must be >= 0`);
  }
  return value;
}

function assertPositiveFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  if (value <= 0) {
    throw new RangeError(`${name} must be > 0`);
  }
  return value;
}

function assertTolerance(tolerance) {
  return assertFiniteNonNegative(tolerance, 'tolerance');
}

/**
 * Validate and normalize a beat list. Accepts numbers or `{ time }` objects.
 * Returns a new sorted array of unique numeric times (ascending).
 */
export function validateBeats(beats) {
  if (!Array.isArray(beats)) {
    throw new TypeError('beats must be an array');
  }
  const times = beats.map((entry, index) => {
    let time;
    if (typeof entry === 'number') {
      time = entry;
    } else if (entry && typeof entry === 'object' && typeof entry.time === 'number') {
      time = entry.time;
    } else {
      throw new TypeError(`beats[${index}] must be a finite non-negative number or { time }`);
    }
    if (!Number.isFinite(time)) {
      throw new RangeError(`beats[${index}] must be finite`);
    }
    if (time < 0) {
      throw new RangeError(`beats[${index}] must be >= 0`);
    }
    return time;
  });

  times.sort((a, b) => a - b);
  const unique = [];
  for (const time of times) {
    if (unique.length === 0 || time - unique[unique.length - 1] > EPS) {
      unique.push(time);
    }
  }
  return unique;
}

/**
 * Validate locked regions and merge overlapping/adjacent intervals.
 * Accepts `[start, end]` pairs or `{ start, end }` objects.
 * When `duration` is supplied, regions extending past it are rejected.
 */
export function validateLockedRegions(regions, duration) {
  if (!Array.isArray(regions)) {
    throw new TypeError('lockedRegions must be an array');
  }
  const hasDuration = duration !== undefined;
  if (hasDuration) {
    assertPositiveFinite(duration, 'duration');
  }

  const normalized = regions.map((region, index) => {
    let start;
    let end;
    if (Array.isArray(region) && region.length === 2) {
      [start, end] = region;
    } else if (region && typeof region === 'object' && 'start' in region && 'end' in region) {
      ({ start, end } = region);
    } else {
      throw new TypeError(`lockedRegions[${index}] must be [start, end] or { start, end }`);
    }
    assertFiniteNonNegative(start, `lockedRegions[${index}].start`);
    assertFiniteNonNegative(end, `lockedRegions[${index}].end`);
    if (end < start) {
      throw new RangeError(`lockedRegions[${index}] end must be >= start`);
    }
    if (hasDuration && end > duration + EPS) {
      throw new RangeError(`lockedRegions[${index}] end must be <= duration`);
    }
    return { start, end };
  });

  normalized.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const region of normalized) {
    const last = merged[merged.length - 1];
    if (last && region.start <= last.end + EPS) {
      last.end = Math.max(last.end, region.end);
    } else {
      merged.push({ start: region.start, end: region.end });
    }
  }
  return merged;
}

function isLockedTime(time, lockedRegions) {
  for (const region of lockedRegions) {
    if (time >= region.start - EPS && time <= region.end + EPS) {
      return true;
    }
  }
  return false;
}

function findNearestBeat(time, beats) {
  if (beats.length === 0) return null;
  let lo = 0;
  let hi = beats.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  const candidates = [];
  if (lo > 0) candidates.push(lo - 1);
  candidates.push(lo);

  let bestIndex = candidates[0];
  let bestDistance = Math.abs(beats[bestIndex] - time);
  for (let i = 1; i < candidates.length; i += 1) {
    const idx = candidates[i];
    const distance = Math.abs(beats[idx] - time);
    // On an exact tie prefer the earlier beat (deterministic).
    if (distance < bestDistance - EPS) {
      bestIndex = idx;
      bestDistance = distance;
    }
  }
  return { beatIndex: bestIndex, beatTime: beats[bestIndex], distance: bestDistance };
}

/**
 * Snap a single time to the nearest beat when within tolerance.
 * Returns null when no beat is within tolerance (or the beat list is empty).
 */
export function snapToBeat(time, beats, tolerance) {
  assertFiniteNonNegative(time, 'time');
  const normalizedBeats = validateBeats(beats);
  assertTolerance(tolerance);
  const nearest = findNearestBeat(time, normalizedBeats);
  if (!nearest || nearest.distance > tolerance + EPS) return null;
  return {
    time: nearest.beatTime,
    beatIndex: nearest.beatIndex,
    delta: nearest.beatTime - time,
  };
}

function validateCutTimes(cutTimes) {
  if (!Array.isArray(cutTimes)) {
    throw new TypeError('cutTimes must be an array');
  }
  return cutTimes.map((time, index) => assertFiniteNonNegative(time, `cutTimes[${index}]`));
}

/**
 * Snap existing cut boundaries onto nearby beats.
 * Cuts inside a locked region are preserved exactly (never snapped).
 * Returns CutRecord[] sorted by resulting time.
 */
export function snapCuts(cutTimes, beats, options = {}) {
  const times = validateCutTimes(cutTimes);
  const normalizedBeats = validateBeats(beats);
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options must be an object');
  }
  const tolerance = options.tolerance === undefined ? 0.05 : assertTolerance(options.tolerance);
  const lockedRegions = validateLockedRegions(options.lockedRegions ?? []);

  const records = times.map((original) => {
    if (isLockedTime(original, lockedRegions)) {
      return {
        time: original,
        original,
        delta: 0,
        beatIndex: null,
        source: 'locked',
        locked: true,
      };
    }
    const nearest = findNearestBeat(original, normalizedBeats);
    if (nearest && nearest.distance <= tolerance + EPS) {
      return {
        time: nearest.beatTime,
        original,
        delta: nearest.beatTime - original,
        beatIndex: nearest.beatIndex,
        source: 'snapped',
        locked: false,
      };
    }
    return {
      time: original,
      original,
      delta: 0,
      beatIndex: null,
      source: 'snapped',
      locked: false,
    };
  });

  records.sort((a, b) => a.time - b.time || a.original - b.original);
  return records;
}

function dedupeRecords(records) {
  const sorted = [...records].sort((a, b) => a.time - b.time || b.original - a.original);
  const unique = [];
  for (const record of sorted) {
    const last = unique[unique.length - 1];
    if (last && Math.abs(record.time - last.time) <= EPS) {
      if ((SOURCE_PRIORITY[record.source] ?? 0) > (SOURCE_PRIORITY[last.source] ?? 0)) {
        unique[unique.length - 1] = record;
      }
    } else {
      unique.push(record);
    }
  }
  return unique;
}

/**
 * Enforce minimum spacing between consecutive cuts and from timeline edges.
 * Locked cuts are always preserved; when a non-locked cut conflicts with a
 * locked cut, the non-locked cut is dropped. Locked cuts that are closer than
 * minClipLength to each other are both kept (locked regions win).
 *
 * Accepts numeric times and returns numeric times.
 */
export function enforceMinClipLength(cutTimes, minClipLength, options = {}) {
  const times = validateCutTimes(cutTimes);
  assertPositiveFinite(minClipLength, 'minClipLength');
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options must be an object');
  }
  const lockedRegions = validateLockedRegions(options.lockedRegions ?? []);
  const duration = options.duration === undefined
    ? null
    : assertPositiveFinite(options.duration, 'duration');
  const start = options.start === undefined
    ? 0
    : assertFiniteNonNegative(options.start, 'start');
  if (duration !== null && start >= duration) {
    throw new RangeError('start must be < duration');
  }

  const records = dedupeRecords(times.map((time) => {
    const locked = isLockedTime(time, lockedRegions);
    return {
      time,
      original: time,
      delta: 0,
      beatIndex: null,
      source: locked ? 'locked' : 'snapped',
      locked,
    };
  }));

  const kept = selectByMinClipLength(records, minClipLength, { duration, start });
  return kept.map((record) => record.time);
}

function selectByMinClipLength(records, minClipLength, { duration, start }) {
  const unique = dedupeRecords(records);
  const locked = unique.filter((record) => record.locked);
  const flexible = unique.filter((record) => !record.locked);
  const selected = [...locked];

  const canPlace = (time) => {
    // A cut exactly on the start boundary is the timeline origin, not a clip.
    if (start !== null && time > start + EPS && time - start < minClipLength - EPS) return false;
    if (duration !== null && duration - time < minClipLength - EPS) return false;
    for (const existing of selected) {
      if (Math.abs(existing.time - time) <= EPS) return false;
      if (Math.abs(existing.time - time) < minClipLength - EPS) return false;
    }
    return true;
  };

  for (const record of flexible) {
    if (canPlace(record.time)) {
      selected.push(record);
    }
  }

  selected.sort((a, b) => a.time - b.time);
  return selected;
}

/**
 * Build the full cut plan from beats, optional existing cuts and locked regions.
 *
 * options:
 *   beats            array of numbers or { time } (required, may be empty)
 *   duration         timeline duration in seconds (required)
 *   minClipLength    minimum clip length in seconds (required)
 *   tolerance        snap tolerance for existing cuts (default 0.05)
 *   lockedRegions    [[start, end] | { start, end }] (default [])
 *   cuts             existing cut times to snap (default [])
 *
 * Returns { beats, lockedRegions, cuts } where each cut record has:
 *   { time, original, delta, beatIndex, source, locked }
 */
export function planBeatSyncCuts(options = {}) {
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options must be an object');
  }
  const normalizedBeats = validateBeats(options.beats);
  const duration = assertPositiveFinite(options.duration, 'duration');
  const minClipLength = assertPositiveFinite(options.minClipLength, 'minClipLength');
  const tolerance = options.tolerance === undefined ? 0.05 : assertTolerance(options.tolerance);
  const lockedRegions = validateLockedRegions(options.lockedRegions ?? [], duration);
  const existingCuts = options.cuts === undefined ? [] : validateCutTimes(options.cuts);

  const records = [];

  // Existing cuts are snapped (or preserved when locked).
  for (const record of snapCuts(existingCuts, normalizedBeats, {
    tolerance,
    lockedRegions,
  })) {
    records.push(record);
  }

  // Beat markers become fresh cut candidates, excluding locked regions and edges.
  normalizedBeats.forEach((beatTime, beatIndex) => {
    if (beatTime <= EPS || beatTime >= duration - EPS) return;
    if (isLockedTime(beatTime, lockedRegions)) return;
    records.push({
      time: beatTime,
      original: beatTime,
      delta: 0,
      beatIndex,
      source: 'beat',
      locked: false,
    });
  });

  const cuts = selectByMinClipLength(records, minClipLength, {
    duration,
    start: 0,
  });

  return {
    beats: normalizedBeats,
    lockedRegions,
    cuts,
  };
}

/**
 * Convenience wrapper returning only candidate cut times (numbers).
 */
export function generateCandidateCuts(options = {}) {
  return planBeatSyncCuts(options).cuts.map((record) => record.time);
}
