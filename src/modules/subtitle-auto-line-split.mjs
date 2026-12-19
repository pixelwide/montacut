// MontaCut subtitle auto line-break + split pure module.
// No DOM, no I/O, no platform APIs. All times are milliseconds.
// Korean/fullwidth/emoji graphemes use koreanWeight (default 2), Latin/ASCII
// graphemes use latinWeight (default 1). One "character" limit is measured in
// those weighted units (default 32 => ~16 Korean chars or ~32 English chars).

export const AUTO_LINE_SPLIT_SCHEMA_VERSION = 1;

export const AUTO_LINE_SPLIT_DEFAULT_CONFIG = Object.freeze({
  maxCharsPerLine: 32, // weighted width units
  maxLines: 2,
  koreanWeight: 2,
  latinWeight: 1,
  minDisplayMs: 800,
  allowExtendForMinDuration: true,
  durationWeight: 'chars', // 'chars' | 'width'
});

// Named presets for icon-button / AI recipe invocation. Values merge over defaults.
export const AUTO_LINE_SPLIT_RECIPES = Object.freeze({
  default: Object.freeze({}),
  shorts: Object.freeze({ maxCharsPerLine: 24, minDisplayMs: 600 }),
  longform: Object.freeze({ maxCharsPerLine: 40, minDisplayMs: 1000 }),
  'english-heavy': Object.freeze({ maxCharsPerLine: 48 }),
});

const CONFIG_KEYS = new Set(Object.keys(AUTO_LINE_SPLIT_DEFAULT_CONFIG));
const DURATION_WEIGHTS = Object.freeze(['chars', 'width']);

const segmenter =
  typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter('ko', { granularity: 'grapheme' })
    : null;

function fail(code, message, ErrorType = RangeError) {
  const err = new ErrorType(message);
  err.code = code;
  throw err;
}

const isFiniteNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value);

function assertObject(value, code, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(code, `${name} must be a plain object`, TypeError);
  }
}

// ---------- text + width ----------

export function toSubtitleGraphemes(text) {
  const value = String(text ?? '');
  if (segmenter) {
    return Array.from(segmenter.segment(value), (entry) => entry.segment);
  }
  return Array.from(value);
}

function isWideCodePoint(cp) {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

function graphemeWeight(grapheme, koreanWeight, latinWeight) {
  const value = String(grapheme ?? '');
  if (!value) return 0;
  if (/^[\p{M}\u200d\ufe0e\ufe0f]+$/u.test(value)) return 0;
  const cp = value.codePointAt(0);
  if (/\p{Extended_Pictographic}/u.test(value)) return koreanWeight;
  if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return koreanWeight;
  return isWideCodePoint(cp) ? koreanWeight : latinWeight;
}

export function normalizeAutoLineSplitConfig(input = {}) {
  assertObject(input, 'CONFIG_INVALID', 'config');
  for (const key of Object.keys(input)) {
    if (!CONFIG_KEYS.has(key)) {
      fail('CONFIG_UNKNOWN_KEY', `unknown config key: ${key}`, TypeError);
    }
  }
  const config = { ...AUTO_LINE_SPLIT_DEFAULT_CONFIG, ...input };

  if (!isFiniteNumber(config.maxCharsPerLine) || config.maxCharsPerLine <= 0) {
    fail('CONFIG_RANGE', 'maxCharsPerLine must be a finite number > 0');
  }
  if (!isFiniteNumber(config.maxLines) || config.maxLines < 1) {
    fail('CONFIG_RANGE', 'maxLines must be a finite number >= 1');
  }
  if (!Number.isInteger(config.maxLines)) {
    fail('CONFIG_RANGE', 'maxLines must be an integer');
  }
  if (!isFiniteNumber(config.koreanWeight) || config.koreanWeight <= 0) {
    fail('CONFIG_RANGE', 'koreanWeight must be a finite number > 0');
  }
  if (!isFiniteNumber(config.latinWeight) || config.latinWeight <= 0) {
    fail('CONFIG_RANGE', 'latinWeight must be a finite number > 0');
  }
  if (!isFiniteNumber(config.minDisplayMs) || config.minDisplayMs < 0) {
    fail('CONFIG_RANGE', 'minDisplayMs must be a finite number >= 0');
  }
  if (typeof config.allowExtendForMinDuration !== 'boolean') {
    fail('CONFIG_TYPE', 'allowExtendForMinDuration must be a boolean', TypeError);
  }
  if (!DURATION_WEIGHTS.includes(config.durationWeight)) {
    fail(
      'CONFIG_RANGE',
      `durationWeight must be one of: ${DURATION_WEIGHTS.join(', ')}`,
    );
  }

  return {
    maxCharsPerLine: config.maxCharsPerLine,
    maxLines: config.maxLines,
    koreanWeight: config.koreanWeight,
    latinWeight: config.latinWeight,
    minDisplayMs: config.minDisplayMs,
    allowExtendForMinDuration: config.allowExtendForMinDuration,
    durationWeight: config.durationWeight,
  };
}

export function measureSubtitleWeight(text, configInput = {}) {
  if (typeof text !== 'string') {
    fail('TEXT_TYPE', 'text must be a string', TypeError);
  }
  const config = normalizeAutoLineSplitConfig(configInput);
  let width = 0;
  for (const grapheme of toSubtitleGraphemes(text)) {
    width += graphemeWeight(grapheme, config.koreanWeight, config.latinWeight);
  }
  return width;
}

function normalizeText(text) {
  if (typeof text !== 'string') {
    fail('TEXT_TYPE', 'text must be a string', TypeError);
  }
  return text.replace(/\r\n?/g, '\n').replace(/\s+/gu, ' ').trim();
}

function countVisibleGraphemes(text) {
  return toSubtitleGraphemes(String(text ?? '').replace(/\s+/gu, '')).length;
}

function balanceScore(a, b) {
  const max = Math.max(a, b);
  if (max <= 0) return 1;
  return Math.min(a, b) / max;
}

function buildTokens(normalized, config) {
  const warnings = [];
  const spaceWidth = config.latinWeight;
  const tokens = [];
  if (!normalized) return { tokens, warnings, spaceWidth };

  const words = normalized.split(' ');
  words.forEach((word, wordIndex) => {
    const wordWidth = measureSubtitleWeight(word, config);
    if (wordWidth <= config.maxCharsPerLine) {
      tokens.push({ text: word, spaceBefore: wordIndex > 0 });
      return;
    }
    warnings.push({
      code: 'WORD_TOO_LONG',
      message: `Word exceeds maxCharsPerLine (${wordWidth} > ${config.maxCharsPerLine}); hard-split by grapheme.`,
      word,
      width: wordWidth,
      limit: config.maxCharsPerLine,
    });
    const graphemes = toSubtitleGraphemes(word);
    let chunk = '';
    let chunkWidth = 0;
    let firstChunk = true;
    const pushChunk = () => {
      if (!chunk) return;
      tokens.push({
        text: chunk,
        spaceBefore: firstChunk ? wordIndex > 0 : false,
      });
      firstChunk = false;
      chunk = '';
      chunkWidth = 0;
    };
    for (const grapheme of graphemes) {
      const gw = graphemeWeight(grapheme, config.koreanWeight, config.latinWeight);
      if (chunk && chunkWidth + gw > config.maxCharsPerLine) pushChunk();
      chunk += grapheme;
      chunkWidth += gw;
    }
    pushChunk();
  });
  return { tokens, warnings, spaceWidth };
}

function tokenWidth(token, config) {
  return measureSubtitleWeight(token.text, config);
}

function sliceLineWidth(tokens, start, end, config, spaceWidth) {
  let width = 0;
  for (let i = start; i < end; i += 1) {
    if (i > start && tokens[i].spaceBefore) width += spaceWidth;
    width += tokenWidth(tokens[i], config);
  }
  return width;
}

function joinTokens(tokens) {
  let out = '';
  tokens.forEach((token, index) => {
    if (index > 0 && token.spaceBefore) out += ' ';
    out += token.text;
  });
  return out;
}

function greedyWrapTokens(tokens, config, spaceWidth) {
  const lines = [];
  let current = [];
  let currentWidth = 0;
  for (const token of tokens) {
    const width = tokenWidth(token, config);
    const add = current.length === 0
      ? width
      : (token.spaceBefore ? spaceWidth : 0) + width;
    if (current.length === 0 || currentWidth + add <= config.maxCharsPerLine) {
      current.push(token);
      currentWidth += add;
    } else {
      lines.push(current);
      current = [token];
      currentWidth = width;
    }
  }
  if (current.length) lines.push(current);
  return lines;
}

function bestTwoLineTokens(tokens, config, spaceWidth) {
  let best = null;
  for (let i = 1; i < tokens.length; i += 1) {
    const leftWidth = sliceLineWidth(tokens, 0, i, config, spaceWidth);
    const rightWidth = sliceLineWidth(tokens, i, tokens.length, config, spaceWidth);
    if (leftWidth > config.maxCharsPerLine || rightWidth > config.maxCharsPerLine) {
      continue;
    }
    const score = balanceScore(leftWidth, rightWidth);
    if (
      !best ||
      score > best.score ||
      (score === best.score && leftWidth < best.leftWidth)
    ) {
      best = { index: i, score, leftWidth };
    }
  }
  return best;
}

export function wrapSubtitleText(text, configInput = {}) {
  const config = normalizeAutoLineSplitConfig(configInput);
  const normalized = normalizeText(text);
  if (!normalized) {
    return {
      config,
      input: normalized,
      lines: [],
      widths: [],
      totalWidth: 0,
      wrappedText: '',
      overflow: false,
      splitSuggested: false,
      warnings: [
        { code: 'EMPTY_TEXT', message: 'Subtitle text is empty.' },
      ],
    };
  }

  const { tokens, warnings, spaceWidth } = buildTokens(normalized, config);
  let lineTokens = greedyWrapTokens(tokens, config, spaceWidth);
  if (lineTokens.length === 2 && config.maxLines >= 2) {
    const best = bestTwoLineTokens(tokens, config, spaceWidth);
    if (best) {
      lineTokens = [tokens.slice(0, best.index), tokens.slice(best.index)];
    }
  }

  const lines = lineTokens.map((line) => joinTokens(line));
  const widths = lineTokens.map((line, index) =>
    sliceLineWidth(line, 0, line.length, config, spaceWidth) || measureSubtitleWeight(lines[index], config),
  );
  widths.forEach((width, lineIndex) => {
    if (width > config.maxCharsPerLine) {
      warnings.push({
        code: 'LINE_TOO_LONG',
        message: `Line ${lineIndex + 1} exceeds maxCharsPerLine (${width} > ${config.maxCharsPerLine}).`,
        lineIndex,
        width,
        limit: config.maxCharsPerLine,
      });
    }
  });
  const overflow = lines.length > config.maxLines || widths.some((w) => w > config.maxCharsPerLine);
  const splitSuggested = lines.length > config.maxLines;

  return {
    config,
    input: normalized,
    lines,
    widths,
    totalWidth: measureSubtitleWeight(normalized, config),
    wrappedText: lines.join('\n'),
    overflow,
    splitSuggested,
    warnings,
  };
}

function wrapPart(text, config) {
  return wrapSubtitleText(text, config);
}

function hardSplitByGrapheme(normalized, config) {
  const graphemes = toSubtitleGraphemes(normalized);
  if (graphemes.length < 2) return null;
  let total = 0;
  for (const g of graphemes) {
    total += graphemeWeight(g, config.koreanWeight, config.latinWeight);
  }
  let running = 0;
  let bestIndex = -1;
  let bestDiff = Infinity;
  for (let i = 1; i < graphemes.length; i += 1) {
    running += graphemeWeight(
      graphemes[i - 1],
      config.koreanWeight,
      config.latinWeight,
    );
    const diff = Math.abs(total - running * 2);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIndex = i;
    }
  }
  if (bestIndex <= 0) return null;
  const before = graphemes.slice(0, bestIndex).join('').trim();
  const after = graphemes.slice(bestIndex).join('').trim();
  if (!before || !after) return null;
  return { before, after, wordCut: true };
}

export function findSubtitleSplitPoint(text, configInput = {}) {
  const config = normalizeAutoLineSplitConfig(configInput);
  const normalized = normalizeText(text);
  if (!normalized) return null;

  const words = normalized.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i += 1) {
    const before = words.slice(0, i).join(' ');
    const after = words.slice(i).join(' ');
    const beforeWrap = wrapPart(before, config);
    const afterWrap = wrapPart(after, config);
    const overflowLines =
      Math.max(0, beforeWrap.lines.length - config.maxLines) +
      Math.max(0, afterWrap.lines.length - config.maxLines);
    const overflowWidth =
      (beforeWrap.widths.some((w) => w > config.maxCharsPerLine) ? 1 : 0) +
      (afterWrap.widths.some((w) => w > config.maxCharsPerLine) ? 1 : 0);
    const fitsTwoCues =
      overflowLines === 0 &&
      overflowWidth === 0 &&
      beforeWrap.lines.length <= config.maxLines &&
      afterWrap.lines.length <= config.maxLines;
    const beforeWidth = measureSubtitleWeight(before, config);
    const afterWidth = measureSubtitleWeight(after, config);
    const score = balanceScore(beforeWidth, afterWidth);
    const candidate = {
      before,
      after,
      beforeLines: beforeWrap.lines,
      afterLines: afterWrap.lines,
      beforeWidth,
      afterWidth,
      balanceScore: score,
      fitsTwoCues,
      wordCut: false,
      index: i,
      overflowLines,
      overflowWidth,
    };
    if (!best) {
      best = candidate;
      continue;
    }
    if (candidate.fitsTwoCues !== best.fitsTwoCues) {
      if (candidate.fitsTwoCues) best = candidate;
      continue;
    }
    const candPenalty = candidate.overflowLines * 100 + candidate.overflowWidth;
    const bestPenalty = best.overflowLines * 100 + best.overflowWidth;
    if (candPenalty < bestPenalty) {
      best = candidate;
      continue;
    }
    if (candPenalty === bestPenalty) {
      if (candidate.balanceScore > best.balanceScore) {
        best = candidate;
      } else if (
        candidate.balanceScore === best.balanceScore &&
        candidate.index < best.index
      ) {
        best = candidate;
      }
    }
  }

  if (!best && words.length < 2) {
    const fallback = hardSplitByGrapheme(normalized, config);
    if (!fallback) return null;
    const beforeWrap = wrapPart(fallback.before, config);
    const afterWrap = wrapPart(fallback.after, config);
    const beforeWidth = measureSubtitleWeight(fallback.before, config);
    const afterWidth = measureSubtitleWeight(fallback.after, config);
    const fitsTwoCues =
      !beforeWrap.overflow &&
      !afterWrap.overflow &&
      beforeWrap.lines.length <= config.maxLines &&
      afterWrap.lines.length <= config.maxLines;
    return {
      before: fallback.before,
      after: fallback.after,
      beforeLines: beforeWrap.lines,
      afterLines: afterWrap.lines,
      beforeWidth,
      afterWidth,
      balanceScore: balanceScore(beforeWidth, afterWidth),
      fitsTwoCues,
      wordCut: true,
      index: 0,
      overflowLines:
        Math.max(0, beforeWrap.lines.length - config.maxLines) +
        Math.max(0, afterWrap.lines.length - config.maxLines),
      overflowWidth:
        (beforeWrap.widths.some((w) => w > config.maxCharsPerLine) ? 1 : 0) +
        (afterWrap.widths.some((w) => w > config.maxCharsPerLine) ? 1 : 0),
    };
  }
  return best;
}

export function analyzeSubtitleLineSplit(text, configInput = {}) {
  const config = normalizeAutoLineSplitConfig(configInput);
  const wrap = wrapSubtitleText(text, config);
  if (!wrap.input) {
    return {
      config,
      text: '',
      action: 'empty',
      lines: [],
      widths: [],
      wrappedText: '',
      overflow: false,
      split: null,
      warnings: wrap.warnings,
    };
  }

  const warnings = [...wrap.warnings];
  if (wrap.splitSuggested) {
    const split = findSubtitleSplitPoint(wrap.input, config);
    if (split) {
      if (!split.fitsTwoCues) {
        warnings.push({
          code: 'PART_OVERFLOW',
          message: 'One split part still exceeds maxLines or maxCharsPerLine.',
          overflowLines: split.overflowLines,
          overflowWidth: split.overflowWidth,
        });
      }
      if (split.wordCut) {
        warnings.push({
          code: 'WORD_CUT_FALLBACK',
          message: 'No word boundary available; split by grapheme fallback.',
        });
      }
    } else {
      warnings.push({
        code: 'SPLIT_UNAVAILABLE',
        message: 'Subtitle is too long to split into two cues.',
      });
    }
    return {
      config,
      text: wrap.input,
      action: 'split',
      lines: wrap.lines,
      widths: wrap.widths,
      wrappedText: wrap.wrappedText,
      overflow: wrap.overflow,
      split,
      warnings,
    };
  }

  return {
    config,
    text: wrap.input,
    action: wrap.lines.length > 1 ? 'wrap' : 'keep',
    lines: wrap.lines,
    widths: wrap.widths,
    wrappedText: wrap.wrappedText,
    overflow: wrap.overflow,
    split: null,
    warnings,
  };
}

// ---------- timing ----------

function durationWeightForText(text, config) {
  if (config.durationWeight === 'width') {
    return measureSubtitleWeight(text, config);
  }
  return countVisibleGraphemes(text);
}

export function allocateSplitTiming(range, partTexts, options = {}) {
  if (!range || typeof range !== 'object' || Array.isArray(range)) {
    fail('RANGE_INVALID', 'range must be an object with startMs/endMs', TypeError);
  }
  const { startMs, endMs } = range;
  if (!isFiniteNumber(startMs) || !isFiniteNumber(endMs) || endMs <= startMs) {
    fail('RANGE_INVALID', 'range requires finite startMs < endMs');
  }
  if (!Array.isArray(partTexts) || partTexts.length !== 2) {
    fail('PART_TEXTS_INVALID', 'partTexts must contain exactly two strings', TypeError);
  }
  if (partTexts.some((text) => typeof text !== 'string')) {
    fail('PART_TEXTS_INVALID', 'partTexts must contain exactly two strings', TypeError);
  }
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail('CONFIG_INVALID', 'options must be a plain object', TypeError);
  }
  const config = normalizeAutoLineSplitConfig(options.config ?? {});
  const prevEndMs = options.prevEndMs ?? null;
  const nextStartMs = options.nextStartMs ?? null;
  if (prevEndMs !== null && !isFiniteNumber(prevEndMs)) {
    fail('TIMING_INVALID', 'prevEndMs must be a finite number or null');
  }
  if (nextStartMs !== null && !isFiniteNumber(nextStartMs)) {
    fail('TIMING_INVALID', 'nextStartMs must be a finite number or null');
  }

  const warnings = [];
  const lowerBound = prevEndMs !== null ? prevEndMs : 0;
  const upperBound = nextStartMs !== null ? nextStartMs : Infinity;

  let newStart = startMs;
  let newEnd = endMs;

  if (newStart < lowerBound) newStart = lowerBound;
  if (newEnd > upperBound) newEnd = upperBound;
  if (newStart !== startMs || newEnd !== endMs) {
    warnings.push({
      code: 'NEIGHBOR_OVERLAP_TRIMMED',
      message: 'Split cue range was trimmed to avoid overlapping neighbors.',
      originalStartMs: startMs,
      originalEndMs: endMs,
      startMs: newStart,
      endMs: newEnd,
    });
  }
  if (newEnd <= newStart) {
    // Degenerate neighbor space: fall back to original midpoint inside original range.
    newStart = startMs;
    newEnd = endMs;
    warnings.push({
      code: 'NO_ROOM_BETWEEN_NEIGHBORS',
      message: 'Neighbors leave no room; keeping original cue range.',
    });
  }

  const minDisplayMs = config.minDisplayMs;
  const requiredTotal = minDisplayMs * 2;
  let duration = newEnd - newStart;
  if (duration < requiredTotal && config.allowExtendForMinDuration) {
    const originalStart = newStart;
    const originalEnd = newEnd;
    let extra = requiredTotal - duration;
    const availableBefore = Math.max(0, newStart - lowerBound);
    const availableAfter = nextStartMs !== null
      ? Math.max(0, upperBound - newEnd)
      : extra;
    let takeBefore = Math.min(availableBefore, Math.ceil(extra / 2));
    let takeAfter = Math.min(availableAfter, extra - takeBefore);
    let remaining = extra - takeBefore - takeAfter;
    if (remaining > 0) {
      const moreBefore = Math.min(availableBefore - takeBefore, remaining);
      takeBefore += moreBefore;
      remaining -= moreBefore;
    }
    if (remaining > 0) {
      const moreAfter = Math.min(availableAfter - takeAfter, remaining);
      takeAfter += moreAfter;
      remaining -= moreAfter;
    }
    newStart = originalStart - takeBefore;
    newEnd = originalEnd + takeAfter;
    duration = newEnd - newStart;
    if (newStart !== originalStart || newEnd !== originalEnd) {
      warnings.push({
        code: 'TIMING_EXTENDED',
        message: 'Split cue range was extended into neighbor gaps to meet minDisplayMs.',
        originalStartMs: originalStart,
        originalEndMs: originalEnd,
        startMs: newStart,
        endMs: newEnd,
      });
    }
  }

  const weights = partTexts.map((text) => durationWeightForText(text, config));
  let totalWeight = weights.reduce((sum, value) => sum + value, 0);
  if (totalWeight <= 0) {
    totalWeight = 2;
    weights[0] = 1;
    weights[1] = 1;
  }

  let firstDuration = Math.round((duration * weights[0]) / totalWeight);
  if (duration >= requiredTotal && minDisplayMs > 0) {
    firstDuration = Math.min(
      Math.max(firstDuration, minDisplayMs),
      duration - minDisplayMs,
    );
  }
  let secondDuration = duration - firstDuration;

  if (duration < requiredTotal) {
    warnings.push({
      code: 'MIN_DISPLAY_UNMET',
      message: 'Original range and neighbor gaps are too short to meet minDisplayMs for both parts.',
      requiredMs: requiredTotal,
      availableMs: duration,
      partDurationsMs: [firstDuration, secondDuration],
    });
  }

  const cutMs = newStart + firstDuration;
  const parts = [
    {
      startMs: newStart,
      endMs: cutMs,
      durationMs: firstDuration,
    },
    {
      startMs: cutMs,
      endMs: newStart + duration,
      durationMs: secondDuration,
    },
  ];

  return {
    startMs: newStart,
    endMs: newStart + duration,
    durationMs: duration,
    parts,
    weights,
    extended: newStart < startMs || newEnd > endMs,
    warnings,
  };
}

// ---------- cues + state ----------

export function normalizeAutoLineSplitCue(cue) {
  assertObject(cue, 'CUE_INVALID', 'cue');
  if (typeof cue.id !== 'string' || cue.id.length === 0) {
    fail('CUE_ID', 'cue.id must be a non-empty string', TypeError);
  }
  if (typeof cue.text !== 'string') {
    fail('CUE_TEXT', 'cue.text must be a string', TypeError);
  }
  if (!isFiniteNumber(cue.startMs) || !isFiniteNumber(cue.endMs)) {
    fail('CUE_TIME', 'cue.startMs and cue.endMs must be finite numbers');
  }
  if (cue.startMs < 0) {
    fail('CUE_RANGE', 'cue.startMs must be >= 0');
  }
  if (cue.endMs <= cue.startMs) {
    fail('CUE_RANGE', 'cue.endMs must be > cue.startMs');
  }
  return {
    id: cue.id,
    text: cue.text,
    startMs: cue.startMs,
    endMs: cue.endMs,
  };
}

export function normalizeAutoLineSplitState(state) {
  assertObject(state, 'STATE_INVALID', 'state');
  if (!Array.isArray(state.cues)) {
    fail('STATE_CUES', 'state.cues must be an array', TypeError);
  }
  const config = normalizeAutoLineSplitConfig(state.config ?? {});
  const seen = new Set();
  const cues = state.cues.map((rawCue, index) => {
    const cue = normalizeAutoLineSplitCue(rawCue);
    if (seen.has(cue.id)) {
      fail('DUPLICATE_CUE_ID', `duplicate cue id: ${cue.id}`);
    }
    seen.add(cue.id);
    return { ...cue, _index: index };
  });
  cues.sort((a, b) => a.startMs - b.startMs || a._index - b._index);
  return {
    schemaVersion: AUTO_LINE_SPLIT_SCHEMA_VERSION,
    config,
    cues: cues.map(({ _index, ...cue }) => cue),
  };
}

export function createAutoLineSplitState(cues = [], config = {}) {
  return normalizeAutoLineSplitState({ cues, config });
}

function resolveStateInput(input, configOverrides = {}) {
  if (Array.isArray(input)) {
    return normalizeAutoLineSplitState({
      cues: input,
      config: configOverrides,
    });
  }
  assertObject(input, 'STATE_INVALID', 'state');
  const mergedConfig = {
    ...(input.config ?? {}),
    ...(configOverrides ?? {}),
  };
  return normalizeAutoLineSplitState({
    cues: input.cues,
    config: mergedConfig,
  });
}

function uniqueCueId(base, suffix, usedIds) {
  let candidate = `${base}-${suffix}`;
  let counter = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}-${suffix}-${counter}`;
    counter += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

export function planAutoLineSplit(stateInput, configOverrides = {}) {
  const state = resolveStateInput(stateInput, configOverrides);
  const { config, cues } = state;
  const usedIds = new Set(cues.map((cue) => cue.id));
  const outCues = [];
  const actions = [];
  const warnings = [];
  let prevEndMs = null;

  cues.forEach((cue, cueIndex) => {
    const nextCue = cues[cueIndex + 1] ?? null;
    const nextStartMs = nextCue ? nextCue.startMs : null;
    const analysis = analyzeSubtitleLineSplit(cue.text, config);

    if (analysis.action === 'split' && analysis.split) {
      const split = analysis.split;
      const timing = allocateSplitTiming(
        { startMs: cue.startMs, endMs: cue.endMs },
        [split.before, split.after],
        { config, prevEndMs, nextStartMs },
      );
      const firstText = split.beforeLines.join('\n');
      const secondText = split.afterLines.join('\n');
      const firstId = uniqueCueId(cue.id, 1, usedIds);
      const secondId = uniqueCueId(cue.id, 2, usedIds);
      const parts = [
        {
          id: firstId,
          text: firstText,
          startMs: timing.parts[0].startMs,
          endMs: timing.parts[0].endMs,
        },
        {
          id: secondId,
          text: secondText,
          startMs: timing.parts[1].startMs,
          endMs: timing.parts[1].endMs,
        },
      ];
      outCues.push(...parts);
      prevEndMs = parts[parts.length - 1].endMs;

      const actionWarnings = [...analysis.warnings, ...timing.warnings];
      actionWarnings.forEach((warning) =>
        warnings.push({ cueId: cue.id, ...warning }),
      );
      actions.push({
        cueId: cue.id,
        action: 'split',
        parts,
        splitPoint: {
          before: split.before,
          after: split.after,
          beforeWeight: split.beforeWidth,
          afterWeight: split.afterWidth,
          balanceScore: split.balanceScore,
          fitsTwoCues: split.fitsTwoCues,
          wordCut: split.wordCut,
        },
        timing: {
          startMs: timing.startMs,
          endMs: timing.endMs,
          durationMs: timing.durationMs,
          extended: timing.extended,
        },
        warnings: actionWarnings,
      });
      return;
    }

    if (analysis.action === 'wrap') {
      const wrappedCue = {
        id: cue.id,
        text: analysis.wrappedText,
        startMs: cue.startMs,
        endMs: cue.endMs,
      };
      outCues.push(wrappedCue);
      prevEndMs = wrappedCue.endMs;
      analysis.warnings.forEach((warning) =>
        warnings.push({ cueId: cue.id, ...warning }),
      );
      actions.push({
        cueId: cue.id,
        action: 'wrap',
        text: analysis.wrappedText,
        lines: analysis.lines,
        widths: analysis.widths,
        warnings: analysis.warnings,
      });
      return;
    }

    if (analysis.action === 'empty') {
      const keptCue = {
        id: cue.id,
        text: cue.text,
        startMs: cue.startMs,
        endMs: cue.endMs,
      };
      outCues.push(keptCue);
      prevEndMs = keptCue.endMs;
      analysis.warnings.forEach((warning) =>
        warnings.push({ cueId: cue.id, ...warning }),
      );
      actions.push({
        cueId: cue.id,
        action: 'empty',
        text: cue.text,
        warnings: analysis.warnings,
      });
      return;
    }

    const keptCue = {
      id: cue.id,
      text: analysis.text,
      startMs: cue.startMs,
      endMs: cue.endMs,
    };
    outCues.push(keptCue);
    prevEndMs = keptCue.endMs;
    actions.push({
      cueId: cue.id,
      action: 'keep',
      text: analysis.text,
      lines: analysis.lines,
      widths: analysis.widths,
      warnings: [],
    });
  });

  const summary = {
    totalCues: cues.length,
    outputCues: outCues.length,
    keep: actions.filter((a) => a.action === 'keep').length,
    wrap: actions.filter((a) => a.action === 'wrap').length,
    split: actions.filter((a) => a.action === 'split').length,
    empty: actions.filter((a) => a.action === 'empty').length,
    warnings: warnings.length,
  };

  return {
    schemaVersion: AUTO_LINE_SPLIT_SCHEMA_VERSION,
    config,
    cues: outCues,
    actions,
    warnings,
    summary,
  };
}

// ---------- recipes + API ----------

export function applyAutoLineSplitRecipe(stateInput, recipeName, overrides = {}) {
  if (typeof recipeName !== 'string' || !(recipeName in AUTO_LINE_SPLIT_RECIPES)) {
    fail(
      'RECIPE_UNKNOWN',
      `unknown recipe: ${String(recipeName)} (available: ${Object.keys(AUTO_LINE_SPLIT_RECIPES).join(', ')})`,
    );
  }
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) {
    fail('CONFIG_INVALID', 'overrides must be a plain object', TypeError);
  }
  const base = resolveStateInput(stateInput);
  const config = normalizeAutoLineSplitConfig({
    ...base.config,
    ...AUTO_LINE_SPLIT_RECIPES[recipeName],
    ...overrides,
  });
  return normalizeAutoLineSplitState({ cues: base.cues, config });
}

export function planAutoLineSplitRecipe(stateInput, recipeName, overrides = {}) {
  const state = applyAutoLineSplitRecipe(stateInput, recipeName, overrides);
  return planAutoLineSplit(state);
}

export function describeAutoLineSplitApi() {
  return {
    name: 'subtitle-auto-line-split',
    version: AUTO_LINE_SPLIT_SCHEMA_VERSION,
    actions: ['keep', 'wrap', 'split', 'empty'],
    defaultConfig: { ...AUTO_LINE_SPLIT_DEFAULT_CONFIG },
    recipes: Object.fromEntries(
      Object.entries(AUTO_LINE_SPLIT_RECIPES).map(([key, value]) => [
        key,
        { ...value },
      ]),
    ),
    functions: [
      'normalizeAutoLineSplitConfig',
      'measureSubtitleWeight',
      'wrapSubtitleText',
      'findSubtitleSplitPoint',
      'analyzeSubtitleLineSplit',
      'allocateSplitTiming',
      'normalizeAutoLineSplitCue',
      'normalizeAutoLineSplitState',
      'createAutoLineSplitState',
      'planAutoLineSplit',
      'applyAutoLineSplitRecipe',
      'planAutoLineSplitRecipe',
      'serializeAutoLineSplitState',
      'deserializeAutoLineSplitState',
    ],
  };
}

// ---------- serialization ----------

export function serializeAutoLineSplitState(state) {
  const normalized = normalizeAutoLineSplitState(state);
  return JSON.stringify({
    schemaVersion: AUTO_LINE_SPLIT_SCHEMA_VERSION,
    state: normalized,
  });
}

export function deserializeAutoLineSplitState(json) {
  if (typeof json !== 'string') {
    fail('JSON_TYPE', 'serialized state must be a string', TypeError);
  }
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    fail('JSON_INVALID', `invalid state JSON: ${error.message}`, SyntaxError);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('STATE_INVALID', 'serialized state root must be an object', TypeError);
  }
  if (parsed.schemaVersion !== AUTO_LINE_SPLIT_SCHEMA_VERSION) {
    fail(
      'SCHEMA_VERSION',
      `unsupported schemaVersion: ${String(parsed.schemaVersion)}`,
    );
  }
  return normalizeAutoLineSplitState(parsed.state);
}
