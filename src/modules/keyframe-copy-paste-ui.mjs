/**
 * Pure keyframe copy/paste state module (DOM-independent, JSON-friendly).
 * Times are numbers in one consistent unit (seconds or frames).
 * Keyframe shape: { property: string, time: number, value: any, ...extras }
 */

export const CLIPBOARD_VERSION = 1;
export const PASTE_ANCHORS = Object.freeze({ PLAYHEAD: 'playhead', CLIP_START: 'clip-start', ORIGINAL: 'original' });
export const CONFLICT_POLICIES = Object.freeze({ OVERWRITE: 'overwrite', SKIP: 'skip', SHIFT: 'shift' });

const EPSILON = 1e-6;
const MAX_SHIFT_STEPS = 100000;
const clean = (n) => Math.round(n * 1e9) / 1e9;
const timeEq = (a, b, eps) => Math.abs(a - b) <= eps;
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const byTimeThenProperty = (a, b) => a.time - b.time
  || (a.property < b.property ? -1 : a.property > b.property ? 1 : 0);
const sortKeyframes = (keyframes) => [...keyframes].sort(byTimeThenProperty);

function assertFinite(n, name) {
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function normalizeKeyframes(keyframes) {
  if (!Array.isArray(keyframes)) throw new TypeError('keyframes must be an array');
  return keyframes.map((kf, i) => {
    if (!kf || typeof kf !== 'object' || Array.isArray(kf)) throw new TypeError(`keyframes[${i}] must be an object`);
    if (typeof kf.property !== 'string' || !kf.property) throw new TypeError(`keyframes[${i}].property must be a non-empty string`);
    assertFinite(kf.time, `keyframes[${i}].time`);
    if (!hasOwn(kf, 'value')) throw new TypeError(`keyframes[${i}].value is required`);
    return kf;
  });
}

function validateClipboard(clipboard) {
  if (!clipboard || typeof clipboard !== 'object' || Array.isArray(clipboard)) throw new TypeError('clipboard must be an object');
  if (clipboard.version !== CLIPBOARD_VERSION) throw new Error(`unsupported clipboard version: ${clipboard.version}`);
  assertFinite(clipboard.originTime, 'clipboard.originTime');
  if (!Array.isArray(clipboard.entries)) throw new TypeError('clipboard.entries must be an array');
  const entries = clipboard.entries.map((entry, i) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError(`clipboard.entries[${i}] must be an object`);
    if (typeof entry.property !== 'string' || !entry.property) throw new TypeError(`clipboard.entries[${i}].property must be a non-empty string`);
    assertFinite(entry.offset, `clipboard.entries[${i}].offset`);
    if (!hasOwn(entry, 'value')) throw new TypeError(`clipboard.entries[${i}].value is required`);
    return { ...entry };
  });
  return { version: CLIPBOARD_VERSION, originTime: clean(clipboard.originTime), sourceClipId: clipboard.sourceClipId ?? null, entries };
}

/**
 * Build a clipboard payload from selected keyframes.
 * Relative offsets are preserved against originTime (default: earliest selected time).
 * properties: null (all) or array of property names. Keyframe ids are dropped.
 */
export function createClipboard(keyframes, { properties = null, originTime = null, sourceClipId = null } = {}) {
  const source = normalizeKeyframes(keyframes);
  if (properties != null && !Array.isArray(properties)) throw new TypeError('properties must be an array or null');
  const filter = properties == null ? null : new Set(properties);
  const selected = filter ? source.filter((kf) => filter.has(kf.property)) : source;
  const origin = originTime == null ? (selected.length ? Math.min(...selected.map((kf) => kf.time)) : 0) : originTime;
  assertFinite(origin, 'originTime');
  const entries = selected
    .map(({ property, time, value, id, ...extras }) => ({ ...extras, property, offset: clean(time - origin), value }))
    .sort((a, b) => a.offset - b.offset || (a.property < b.property ? -1 : a.property > b.property ? 1 : 0));
  return { version: CLIPBOARD_VERSION, originTime: clean(origin), sourceClipId, entries };
}

export function serializeClipboard(clipboard) {
  return JSON.stringify(validateClipboard(clipboard));
}

export function deserializeClipboard(input) {
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (err) {
      throw new Error(`invalid clipboard JSON: ${err.message}`);
    }
  }
  return validateClipboard(data);
}

function transformValue(value, scale, invert, label) {
  if (scale === 1 && !invert) return value;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${label}: value must be a finite number for scale/invert`);
  const scaled = value * scale;
  return clean(invert ? -scaled : scaled);
}

/**
 * Paste a clipboard onto a target clip's keyframes.
 * Returns new keyframes, inserted/overwritten/skipped/excluded records, and undo info.
 * Does not mutate existingKeyframes or clipboard.
 */
export function pasteKeyframes(existingKeyframes, clipboard, {
  clip = null,
  anchor = PASTE_ANCHORS.PLAYHEAD,
  playheadTime = 0,
  conflictPolicy = CONFLICT_POLICIES.OVERWRITE,
  shiftStep = 1,
  valueScale = 1,
  invert = false,
  epsilon = EPSILON,
  properties = null,
} = {}) {
  const cb = validateClipboard(clipboard);
  const working = normalizeKeyframes(existingKeyframes).map((kf) => ({ ...kf }));

  let range = null;
  if (clip != null) {
    if (typeof clip !== 'object' || Array.isArray(clip)) throw new TypeError('clip must be an object');
    if (clip.start != null) assertFinite(clip.start, 'clip.start');
    if (clip.end != null) assertFinite(clip.end, 'clip.end');
    range = { start: clip.start ?? -Infinity, end: clip.end ?? Infinity };
    if (range.start > range.end) throw new RangeError('clip.start must be <= clip.end');
  }

  let anchorTime;
  if (anchor === PASTE_ANCHORS.PLAYHEAD) {
    assertFinite(playheadTime, 'playheadTime');
    anchorTime = playheadTime;
  } else if (anchor === PASTE_ANCHORS.CLIP_START) {
    if (!range || clip.start == null) throw new TypeError('clip.start is required for clip-start anchor');
    anchorTime = clip.start;
  } else if (anchor === PASTE_ANCHORS.ORIGINAL) {
    anchorTime = cb.originTime;
  } else {
    throw new Error(`unknown paste anchor: ${anchor}`);
  }

  if (!Object.values(CONFLICT_POLICIES).includes(conflictPolicy)) throw new Error(`unknown conflict policy: ${conflictPolicy}`);
  assertFinite(valueScale, 'valueScale');
  if (conflictPolicy === CONFLICT_POLICIES.SHIFT) {
    assertFinite(shiftStep, 'shiftStep');
    if (shiftStep <= 0) throw new RangeError('shiftStep must be > 0');
  }
  assertFinite(epsilon, 'epsilon');
  if (epsilon < 0) throw new RangeError('epsilon must be >= 0');
  if (properties != null && !Array.isArray(properties)) throw new TypeError('properties must be an array or null');
  const propFilter = properties == null ? null : new Set(properties);
  const findIndex = (property, time) => working.findIndex(
    (kf) => kf.property === property && timeEq(kf.time, time, epsilon),
  );
  const inRange = (t) => !range || (t >= range.start - epsilon && t <= range.end + epsilon);

  const inserted = [];
  const overwritten = [];
  const skipped = [];
  const excluded = [];
  const entries = [...cb.entries].sort(
    (a, b) => a.offset - b.offset || (a.property < b.property ? -1 : a.property > b.property ? 1 : 0),
  );

  for (const entry of entries) {
    if (propFilter && !propFilter.has(entry.property)) continue;
    const { property, offset, value, id, ...extras } = entry;
    let time = clean(anchorTime + offset);
    if (!inRange(time)) {
      excluded.push({ property, time, reason: 'out-of-range' });
      continue;
    }
    const nextValue = transformValue(value, valueScale, invert, `${property}@${time}`);

    if (conflictPolicy === CONFLICT_POLICIES.SHIFT) {
      let steps = 0;
      while (findIndex(property, time) !== -1) {
        time = clean(time + shiftStep);
        if (++steps > MAX_SHIFT_STEPS) throw new Error('shift policy exceeded maximum steps');
      }
      if (!inRange(time)) {
        excluded.push({ property, time, reason: 'out-of-range' });
        continue;
      }
      const kf = { ...extras, property, time, value: nextValue };
      working.push(kf);
      inserted.push(kf);
      continue;
    }

    const index = findIndex(property, time);
    if (index !== -1 && conflictPolicy === CONFLICT_POLICIES.SKIP) {
      skipped.push({ property, time, value: nextValue, reason: 'conflict' });
      continue;
    }
    const kf = { ...extras, property, time, value: nextValue };
    if (index !== -1) {
      overwritten.push({ ...working[index] });
      working[index] = kf;
    } else {
      working.push(kf);
    }
    inserted.push(kf);
  }

  return {
    keyframes: sortKeyframes(working),
    inserted,
    overwritten,
    skipped,
    excluded,
    undo: {
      targetClipId: clip?.id ?? null,
      inserted: inserted.map((kf) => ({ property: kf.property, time: kf.time })),
      overwritten: overwritten.map((kf) => ({ ...kf })),
    },
  };
}

/** Inverse of pasteKeyframes: removes pasted keyframes and restores overwritten ones. */
export function revertPaste(keyframes, undo, { epsilon = EPSILON } = {}) {
  const current = normalizeKeyframes(keyframes);
  if (!undo || typeof undo !== 'object') throw new TypeError('undo must be an object');
  assertFinite(epsilon, 'epsilon');
  const insertedKeys = Array.isArray(undo.inserted) ? undo.inserted : [];
  const overwritten = normalizeKeyframes(Array.isArray(undo.overwritten) ? undo.overwritten : []);
  for (const [i, key] of insertedKeys.entries()) {
    if (!key || typeof key.property !== 'string' || !key.property) throw new TypeError(`undo.inserted[${i}].property must be a non-empty string`);
    assertFinite(key.time, `undo.inserted[${i}].time`);
  }
  const kept = current.filter((kf) => !insertedKeys.some((k) => k.property === kf.property && timeEq(k.time, kf.time, epsilon)));
  return sortKeyframes([...kept, ...overwritten.map((kf) => ({ ...kf }))]);
}
