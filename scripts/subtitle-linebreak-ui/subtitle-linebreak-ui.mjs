// Pure subtitle line-breaking module (no DOM, no timing/style edits).
export const SCHEMA_VERSION = 1;
export const DEFAULT_OPTIONS = Object.freeze({
  maxCharsPerLine: 32, // display columns (Hangul/fullwidth/emoji = 2)
  maxLines: 2,
  respectManualBreaks: true,
  charsPerSecond: 14,
});
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('ko', { granularity: 'grapheme' })
  : null;

export function toGraphemes(text) {
  const s = String(text ?? '');
  if (segmenter) return Array.from(segmenter.segment(s), (x) => x.segment);
  return Array.from(s);
}
function isFullwidth(cp) {
  return (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x20000 && cp <= 0x3fffd);
}
export function graphemeWidth(grapheme) {
  const g = String(grapheme ?? '');
  if (!g) return 0;
  if (/^[\p{M}\u200d\ufe0e\ufe0f]+$/u.test(g)) return 0;
  const cp = g.codePointAt(0);
  if (/\p{Extended_Pictographic}/u.test(g) || (cp >= 0x1f1e6 && cp <= 0x1f1ff)) return 2;
  return isFullwidth(cp) ? 2 : 1;
}
export function displayWidth(text) {
  let width = 0;
  for (const g of toGraphemes(text)) width += graphemeWidth(g);
  return width;
}
// 0..1, 1 = perfectly balanced.
export function balanceScore(lineA, lineB) {
  const a = typeof lineA === 'number' ? lineA : displayWidth(lineA);
  const b = typeof lineB === 'number' ? lineB : displayWidth(lineB);
  const max = Math.max(a, b);
  return max === 0 ? 1 : Math.min(a, b) / max;
}
function normalizeText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
}
function resolveOptions(options = {}) {
  const m = { ...DEFAULT_OPTIONS, ...options };
  const pos = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const duration = Number(m.durationSec);
  return {
    maxCharsPerLine: Math.max(1, Math.floor(pos(m.maxCharsPerLine, DEFAULT_OPTIONS.maxCharsPerLine))),
    maxLines: Math.max(1, Math.floor(pos(m.maxLines, DEFAULT_OPTIONS.maxLines))),
    respectManualBreaks: m.respectManualBreaks !== false,
    charsPerSecond: pos(m.charsPerSecond, DEFAULT_OPTIONS.charsPerSecond),
    durationSec: Number.isFinite(duration) && duration > 0 ? duration : null,
  };
}
function splitWordToWidth(word, max) {
  const chunks = [];
  let cur = '', curW = 0;
  for (const g of toGraphemes(word)) {
    const gw = graphemeWidth(g);
    if (cur && curW + gw > max) {
      chunks.push(cur);
      cur = ''; curW = 0;
    }
    cur += g;
    curW += gw;
  }
  if (cur) chunks.push(cur);
  return chunks;
}
function joinTokens(tokens) {
  let out = '';
  tokens.forEach((t, i) => {
    if (i > 0 && t.spaceBefore) out += ' ';
    out += t.text;
  });
  return out;
}
function tokensWidth(tokens) {
  let width = 0;
  tokens.forEach((t, i) => {
    if (i > 0 && t.spaceBefore) width += 1;
    width += displayWidth(t.text);
  });
  return width;
}
function greedyWrapTokens(tokens, max) {
  const lines = [];
  let cur = [], curW = 0;
  for (const t of tokens) {
    const tw = displayWidth(t.text);
    const add = cur.length === 0 ? tw : (t.spaceBefore ? 1 : 0) + tw;
    if (cur.length === 0 || curW + add <= max) {
      cur.push(t); curW += add;
    } else {
      lines.push(cur); cur = [t]; curW = tw;
    }
  }
  if (cur.length) lines.push(cur);
  return lines;
}
function bestTwoLineSplit(tokens, max) {
  let best = null;
  for (let i = 1; i < tokens.length; i += 1) {
    if (!tokens[i].spaceBefore) continue;
    const left = tokens.slice(0, i), right = tokens.slice(i);
    const lw = tokensWidth(left), rw = tokensWidth(right);
    if (lw > max || rw > max) continue;
    const score = balanceScore(lw, rw);
    if (!best || score > best.score || (score === best.score && lw < best.leftWidth)) {
      best = { index: i, score, leftWidth: lw };
    }
  }
  return best;
}

export function suggestSplit(text, options = {}) {
  const opts = resolveOptions(options);
  const normalized = normalizeText(text).replace(/\n+/g, ' ');
  const words = [];
  for (const match of normalized.matchAll(/\S+/g)) {
    words.push({ text: match[0], offset: match.index, width: displayWidth(match[0]) });
  }
  if (words.length < 2) return null;
  let best = null, leftWidth = 0;
  const total = words.reduce((s, w) => s + w.width, 0) + (words.length - 1);
  for (let i = 1; i < words.length; i += 1) {
    leftWidth += words[i - 1].width + (i > 1 ? 1 : 0);
    const rightWidth = total - leftWidth - 1;
    const score = balanceScore(leftWidth, rightWidth);
    if (!best || score > best.score || (score === best.score && leftWidth < best.leftWidth)) {
      best = { score, leftWidth, index: i };
    }
  }
  if (!best) return null;
  const offset = words[best.index].offset;
  const before = normalized.slice(0, offset).trim();
  const after = normalized.slice(offset).trim();
  return {
    offset, before, after,
    balanceScore: balanceScore(before, after),
    fitsLineLimit: displayWidth(before) <= opts.maxCharsPerLine && displayWidth(after) <= opts.maxCharsPerLine,
  };
}

export function wrapSubtitle(text, options = {}) {
  const opts = resolveOptions(options);
  const normalized = normalizeText(text);
  const warnings = [];
  if (!normalized) {
    return {
      schemaVersion: SCHEMA_VERSION, input: '', options: opts, lines: [], text: '',
      widths: [], balanceScore: null,
      warnings: [{ code: 'EMPTY_TEXT', message: 'Subtitle text is empty.' }],
      ok: false, readingSpeed: null,
    };
  }
  let lineTokens;
  if (normalized.includes('\n') && opts.respectManualBreaks) {
    lineTokens = normalized.split('\n').map((l) => l.trim()).filter(Boolean)
      .map((l) => l.split(/\s+/).map((w, i) => ({ text: w, spaceBefore: i > 0 })));
  } else {
    const tokens = [];
    for (const word of normalized.replace(/\n+/g, ' ').split(/\s+/).filter(Boolean)) {
      const ww = displayWidth(word);
      if (ww > opts.maxCharsPerLine) {
        warnings.push({
          code: 'WORD_TOO_LONG',
          message: `Word exceeds maxCharsPerLine (${ww} > ${opts.maxCharsPerLine}).`,
          word, width: ww, limit: opts.maxCharsPerLine,
        });
        splitWordToWidth(word, opts.maxCharsPerLine).forEach((chunk, i) => {
          tokens.push({ text: chunk, spaceBefore: i === 0 });
        });
      } else {
        tokens.push({ text: word, spaceBefore: true });
      }
    }
    lineTokens = greedyWrapTokens(tokens, opts.maxCharsPerLine);
    if (lineTokens.length === 2 && opts.maxLines >= 2) {
      const best = bestTwoLineSplit(tokens, opts.maxCharsPerLine);
      if (best) lineTokens = [tokens.slice(0, best.index), tokens.slice(best.index)];
    }
  }
  const lines = lineTokens.map(joinTokens);
  const widths = lines.map(displayWidth);
  widths.forEach((w, index) => {
    if (w > opts.maxCharsPerLine) {
      warnings.push({
        code: 'LINE_TOO_LONG',
        message: `Line ${index + 1} exceeds maxCharsPerLine (${w} > ${opts.maxCharsPerLine}).`,
        lineIndex: index, width: w, limit: opts.maxCharsPerLine,
      });
    }
  });
  if (lines.length > opts.maxLines) {
    warnings.push({
      code: 'MAX_LINES_EXCEEDED',
      message: `Subtitle needs ${lines.length} lines but maxLines is ${opts.maxLines}.`,
      lines: lines.length, limit: opts.maxLines,
      suggestedSplit: suggestSplit(normalized, opts),
    });
  }
  let readingSpeed = null;
  if (opts.durationSec !== null) {
    const chars = displayWidth(lines.join('').replace(/\s+/g, ''));
    const cps = chars / opts.durationSec;
    const ok = cps <= opts.charsPerSecond;
    readingSpeed = {
      chars, durationSec: opts.durationSec,
      charsPerSecond: Number(cps.toFixed(2)), limit: opts.charsPerSecond, ok,
    };
    if (!ok) {
      warnings.push({
        code: 'READING_SPEED_EXCEEDED',
        message: `Reading speed ${readingSpeed.charsPerSecond} chars/s exceeds ${opts.charsPerSecond}.`,
        charsPerSecond: readingSpeed.charsPerSecond, limit: opts.charsPerSecond,
      });
    }
  }
  return {
    schemaVersion: SCHEMA_VERSION, input: normalized, options: opts, lines,
    text: lines.join('\n'), widths,
    balanceScore: lines.length === 2 ? balanceScore(widths[0], widths[1]) : null,
    warnings, ok: warnings.length === 0, readingSpeed,
  };
}

export function serializeState(state) {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, state });
}

export function deserializeState(json) {
  const parsed = JSON.parse(json);
  if (!parsed || parsed.schemaVersion !== SCHEMA_VERSION || !parsed.state ||
    !Array.isArray(parsed.state.lines) || typeof parsed.state.text !== 'string') {
    throw new Error('Invalid subtitle linebreak state');
  }
  return parsed.state;
}
