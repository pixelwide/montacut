// Pure text-typing animation timeline. No DOM / no timers: callers pass timeMs.
export const TIMELINE_VERSION = 1;

export const DEFAULT_CONFIG = Object.freeze({
  text: '',
  mode: 'auto', // 'auto' | 'syllable' | 'jamo'
  charDelayMs: 60,
  totalDurationMs: null, // when set, scales typing to fit this duration
  lineReveal: 'all', // 'all' (lines in parallel) | 'sequential' (one after another)
  lineGapMs: 0, // gap between lines when lineReveal === 'sequential'
  holdMs: 0, // time kept on screen after typing completes
  cursor: Object.freeze({
    enabled: true,
    blinkPeriodMs: 1000,
    visibleRatio: 0.5, // fraction of each period the cursor is visible
    startVisible: true,
  }),
});

const LEADING_JAMO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const HANGUL_BASE = 0xac00;
const HANGUL_LAST = 0xd7a3;

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function toNumber(value, fallback, min = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, n);
}

export function normalizeConfig(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const cur = src.cursor && typeof src.cursor === 'object' ? src.cursor : {};
  const mode = src.mode === 'jamo' || src.mode === 'syllable' || src.mode === 'auto' ? src.mode : 'auto';
  return {
    text: src.text == null ? '' : String(src.text),
    mode,
    charDelayMs: toNumber(src.charDelayMs, DEFAULT_CONFIG.charDelayMs),
    totalDurationMs: src.totalDurationMs == null ? null : toNumber(src.totalDurationMs, 0),
    lineReveal: src.lineReveal === 'sequential' ? 'sequential' : 'all',
    lineGapMs: toNumber(src.lineGapMs, 0),
    holdMs: toNumber(src.holdMs, 0),
    cursor: {
      enabled: cur.enabled !== false,
      blinkPeriodMs: toNumber(cur.blinkPeriodMs, DEFAULT_CONFIG.cursor.blinkPeriodMs),
      visibleRatio: clamp(toNumber(cur.visibleRatio, DEFAULT_CONFIG.cursor.visibleRatio), 0, 1),
      startVisible: cur.startVisible !== false,
    },
  };
}

export function splitGraphemes(text) {
  const str = String(text ?? '');
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(str), (s) => s.segment);
  }
  return Array.from(str);
}

export function resolveRevealMode(text, requested = 'auto') {
  if (requested === 'jamo' || requested === 'syllable') return requested;
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0);
    if (code >= HANGUL_BASE && code <= HANGUL_LAST) return 'jamo';
  }
  return 'syllable';
}

function hangulSteps(grapheme) {
  const code = grapheme.codePointAt(0);
  if (grapheme.length !== 1 || code < HANGUL_BASE || code > HANGUL_LAST) return [grapheme];
  const offset = code - HANGUL_BASE;
  const initial = Math.floor(offset / 588);
  const medial = Math.floor((offset % 588) / 28);
  const finalIdx = offset % 28;
  const steps = [LEADING_JAMO[initial]];
  if (finalIdx === 0) {
    steps.push(grapheme); // LV syllable
  } else {
    steps.push(String.fromCharCode(HANGUL_BASE + (initial * 21 + medial) * 28));
    steps.push(grapheme); // LVT syllable
  }
  return steps;
}

function buildSteps(lineText, mode) {
  const graphemes = splitGraphemes(lineText);
  const steps = [];
  graphemes.forEach((grapheme, gi) => {
    const values = mode === 'jamo' ? hangulSteps(grapheme) : [grapheme];
    for (const text of values) steps.push({ grapheme: gi, text });
  });
  return { graphemes: graphemes.length, steps };
}

export function buildTimeline(input = {}) {
  const config = normalizeConfig(input);
  const mode = resolveRevealMode(config.text, config.mode);
  const lineTexts = config.text.split(/\r\n|\r|\n/);
  const built = lineTexts.map((text, index) => ({ index, text, ...buildSteps(text, mode) }));
  const totalSteps = built.reduce((sum, l) => sum + l.steps.length, 0);
  const maxSteps = built.reduce((max, l) => Math.max(max, l.steps.length), 0);
  const gapTotal = config.lineReveal === 'sequential' ? config.lineGapMs * Math.max(0, built.length - 1) : 0;

  let stepDelayMs;
  if (config.totalDurationMs != null) {
    if (config.lineReveal === 'sequential') {
      const budget = Math.max(0, config.totalDurationMs - gapTotal);
      stepDelayMs = totalSteps > 0 ? budget / totalSteps : 0;
    } else {
      stepDelayMs = maxSteps > 0 ? config.totalDurationMs / maxSteps : 0;
    }
  } else {
    stepDelayMs = config.charDelayMs;
  }

  let cursorAt = 0;
  const lines = built.map((line) => {
    const startAt = config.lineReveal === 'sequential' ? cursorAt : 0;
    const durationMs = line.steps.length * stepDelayMs;
    const endAt = startAt + durationMs;
    if (config.lineReveal === 'sequential') cursorAt = endAt + config.lineGapMs;
    return { ...line, startAt, endAt, durationMs };
  });

  const durationMs = lines.reduce((max, l) => Math.max(max, l.endAt), 0);
  return {
    version: TIMELINE_VERSION,
    config,
    resolvedMode: mode,
    stepDelayMs,
    lines,
    totalSteps,
    durationMs,
    holdEndMs: durationMs + config.holdMs,
  };
}

function revealedInLine(line, t, delay) {
  if (t < line.startAt || line.steps.length === 0) return 0;
  if (delay <= 0) return line.steps.length;
  return Math.min(line.steps.length, Math.floor((t - line.startAt) / delay) + 1);
}

function visibleLineText(line, count) {
  if (count <= 0) return '';
  const latest = new Map();
  const limit = Math.min(count, line.steps.length);
  for (let i = 0; i < limit; i++) {
    const step = line.steps[i];
    latest.set(step.grapheme, step.text);
  }
  return [...latest.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]).join('');
}

function safeTime(timeMs) {
  const n = Number(timeMs);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

export function visibleStepCountAt(timeline, timeMs) {
  const t = safeTime(timeMs);
  return timeline.lines.reduce((sum, line) => sum + revealedInLine(line, t, timeline.stepDelayMs), 0);
}

export function lineStatesAt(timeline, timeMs) {
  const t = safeTime(timeMs);
  return timeline.lines.map((line) => {
    const visibleSteps = revealedInLine(line, t, timeline.stepDelayMs);
    const totalSteps = line.steps.length;
    const state = visibleSteps === 0 ? 'pending' : visibleSteps < totalSteps ? 'typing' : 'complete';
    return {
      index: line.index,
      startAt: line.startAt,
      endAt: line.endAt,
      visibleSteps,
      totalSteps,
      state,
      text: line.text,
      visibleText: visibleLineText(line, visibleSteps),
    };
  });
}

export function visibleTextAt(timeline, timeMs) {
  return lineStatesAt(timeline, timeMs).map((l) => l.visibleText).join('\n');
}

export function cursorStateAt(timeline, timeMs) {
  const c = timeline.config.cursor;
  if (!c.enabled) return { enabled: false, visible: false, phase: 0, blinkCount: 0 };
  const t = safeTime(timeMs);
  if (!(c.blinkPeriodMs > 0)) return { enabled: true, visible: true, phase: 0, blinkCount: 0 };
  const phase = (t % c.blinkPeriodMs) / c.blinkPeriodMs;
  const on = phase < c.visibleRatio;
  return {
    enabled: true,
    visible: c.startVisible ? on : !on,
    phase,
    blinkCount: Math.floor(t / c.blinkPeriodMs),
  };
}

export function frameAt(timeline, timeMs) {
  const t = safeTime(timeMs);
  const progress = timeline.durationMs > 0 ? clamp(t / timeline.durationMs, 0, 1) : 1;
  let state = 'typing';
  if (t >= timeline.durationMs) state = t < timeline.holdEndMs ? 'holding' : 'done';
  const lines = lineStatesAt(timeline, t);
  return {
    timeMs: t,
    state,
    progress,
    totalSteps: timeline.totalSteps,
    visibleSteps: lines.reduce((sum, l) => sum + l.visibleSteps, 0),
    visibleText: lines.map((l) => l.visibleText).join('\n'),
    lines,
    cursor: cursorStateAt(timeline, t),
  };
}

export function serializeTimeline(timeline) {
  return JSON.stringify(timeline);
}

export function deserializeTimeline(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const valid =
    data &&
    data.version === TIMELINE_VERSION &&
    data.config &&
    typeof data.durationMs === 'number' &&
    Array.isArray(data.lines) &&
    data.lines.every(
      (l) =>
        l &&
        typeof l.startAt === 'number' &&
        typeof l.endAt === 'number' &&
        typeof l.text === 'string' &&
        Array.isArray(l.steps) &&
        l.steps.every((s) => typeof s.grapheme === 'number' && typeof s.text === 'string'),
    );
  if (!valid) throw new Error('Invalid text-typing timeline');
  return data;
}
