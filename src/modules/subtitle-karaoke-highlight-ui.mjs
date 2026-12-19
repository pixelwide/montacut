/**
 * subtitle-karaoke-highlight-ui.mjs
 * Pure (DOM-free) module: normalize per-word subtitle timings, compute the
 * current word, per-word fill progress and sentence progress for karaoke
 * highlighting. Time unit: seconds.
 */

export const PRESETS = Object.freeze({
  fill: Object.freeze({ name: 'fill', mode: 'fill', highlightColor: '#ffd54a', baseColor: '#ffffff' }),
  underline: Object.freeze({ name: 'underline', mode: 'underline', highlightColor: '#ffd54a', baseColor: '#ffffff' }),
  glow: Object.freeze({ name: 'glow', mode: 'glow', highlightColor: '#fff176', baseColor: '#ffffff' }),
  pill: Object.freeze({ name: 'pill', mode: 'fill', highlightColor: '#111111', baseColor: '#ffffff' }),
});

export const DEFAULT_PRESET = 'fill';

export function isValidPreset(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, name);
}

export function getPreset(name) {
  return isValidPreset(name) ? PRESETS[name] : null;
}

export function resolvePreset(name) {
  const valid = isValidPreset(name);
  return { preset: valid ? PRESETS[name] : PRESETS[DEFAULT_PRESET], fallback: !valid };
}

function toNum(value) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Normalize word timings:
 * - drop entries with empty/non-string text or non-finite start
 * - negative times clamped to 0, reversed (end < start) swapped
 * - missing/non-finite end treated as start (zero-length)
 * - stable sort by start, then end
 * - overlaps resolved by clamping earlier word's end to next word's start
 */
export function normalizeWords(words) {
  if (!words || typeof words[Symbol.iterator] !== 'function') return [];
  const out = [];
  let order = 0;
  for (const raw of words) {
    if (!raw || typeof raw !== 'object') continue;
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (!text) continue;
    let start = toNum(raw.start);
    if (start === null) continue;
    let end = toNum(raw.end);
    if (end === null) end = start;
    start = Math.max(0, start);
    end = Math.max(0, end);
    if (end < start) [start, end] = [end, start];
    out.push({ text, start, end, _order: order++ });
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end || a._order - b._order);
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    const next = out[i + 1];
    if (next && cur.end > next.start) cur.end = next.start;
    if (cur.end < cur.start) cur.end = cur.start;
    delete cur._order;
  }
  return out.map(({ text, start, end }) => ({ text, start, end }));
}

/**
 * Compute highlight state at `timeSec`.
 * Boundary conventions:
 * - touching words (prev.end === next.start): at that instant the next word is current
 * - last word's end is inclusive (progress 1)
 * - zero-length word is current only at t === start with progress 1
 * - before first start: phase 'before', index -1, progress 0, sentenceProgress 0
 * - after last end: phase 'after', index -1, progress 0, sentenceProgress 1
 */
export function buildHighlightState(words, timeSec, options = {}) {
  const normalized = normalizeWords(words);
  const t = toNum(timeSec) ?? 0;
  const { preset, fallback } = resolvePreset(options.preset);
  const count = normalized.length;

  let phase = 'active';
  let index = -1;
  let progress = 0;
  let sentenceProgress = 0;

  if (count === 0) {
    phase = 'before';
  } else {
    const firstStart = normalized[0].start;
    const lastEnd = normalized[count - 1].end;
    if (t < firstStart) {
      phase = 'before';
    } else if (t > lastEnd) {
      phase = 'after';
    } else {
      for (let i = 0; i < count; i++) {
        const w = normalized[i];
        if (t >= w.start && t <= w.end) index = i;
      }
      if (index >= 0) {
        const w = normalized[index];
        progress = w.end > w.start ? (t - w.start) / (w.end - w.start) : 1;
      }
    }
    if (t <= firstStart) sentenceProgress = 0;
    else if (t >= lastEnd) sentenceProgress = 1;
    else if (lastEnd <= firstStart) sentenceProgress = 0;
    else sentenceProgress = (t - firstStart) / (lastEnd - firstStart);
    if (count && lastEnd <= firstStart && t >= firstStart) sentenceProgress = 1;
  }

  const styledWords = normalized.map((w, i) => {
    let state;
    if (phase === 'after') state = 'past';
    else if (phase === 'before') state = i === 0 ? 'next' : 'future';
    else if (i < index) state = 'past';
    else if (i === index) state = 'current';
    else if (i === index + 1) state = 'next';
    else state = 'future';
    const fill = state === 'past' ? 1 : state === 'current' ? progress : 0;
    const color = state === 'current' ? preset.highlightColor : preset.baseColor;
    return { text: w.text, start: w.start, end: w.end, state, fill, color };
  });

  return {
    phase,
    index,
    progress,
    sentenceProgress,
    preset: { ...preset },
    presetFallback: fallback,
    words: styledWords,
  };
}

/** Serialize normalized words + preset to a versioned JSON string. */
export function serializeHighlight(input) {
  const words = normalizeWords(input && input.words);
  const { preset } = resolvePreset(input && input.preset);
  return JSON.stringify({ v: 1, preset: preset.name, words });
}

/** Deserialize a JSON string produced by serializeHighlight; throws on bad input. */
export function deserializeHighlight(json) {
  if (typeof json !== 'string') throw new TypeError('deserializeHighlight expects a JSON string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new SyntaxError(`Invalid highlight JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('Invalid highlight payload');
  }
  const { preset } = resolvePreset(parsed.preset);
  return { preset: preset.name, words: normalizeWords(parsed.words) };
}
