// montacut framerate conversion / pulldown cadence checker (pure functions, no deps)
// All frame-position math uses exact rational fps to stay deterministic.

export const CONVERSIONS = ['nearest', 'blend', 'optical-flow', 'pulldown'];

export const PATTERN_PRESETS = Object.freeze({
  '1:1:1:2': [1, 1, 1, 2], // 4 source frames -> 5 output frames (classic 24->30 / 23.976->29.97)
  '2:3': [2, 3],           // 2 source frames -> 5 output frames (24->60 field cadence)
  '3:2': [3, 2],
  '2:2:2:4': [2, 2, 2, 4], // 4 source frames -> 10 output frames
  '1:2': [1, 2],
  '2:2': [2, 2],
});

const NTSC_RATES = [
  { num: 24000, den: 1001 },
  { num: 30000, den: 1001 },
  { num: 48000, den: 1001 },
  { num: 60000, den: 1001 },
  { num: 120000, den: 1001 },
];

const FPS_ALIASES = {
  '23.976': { num: 24000, den: 1001 },
  '23.98': { num: 24000, den: 1001 },
  '29.97': { num: 30000, den: 1001 },
  '47.952': { num: 48000, den: 1001 },
  '59.94': { num: 60000, den: 1001 },
  '119.88': { num: 120000, den: 1001 },
};

const EPS = 1e-9;
const MAX_SEGMENTS = 20;

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a || 1;
}

function makeFps(num, den) {
  const g = gcd(num, den);
  num /= g;
  den /= g;
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) {
    throw codedError('INVALID_FPS', `invalid fps rational ${num}/${den}`);
  }
  const value = num / den;
  if (value < 0.5 || value > 1000) {
    throw codedError('INVALID_FPS', `fps out of supported range (0.5..1000): ${value}`);
  }
  return { num, den, value };
}

function decimalToRational(str) {
  const s = str.trim();
  if (!/^[0-9]*\.?[0-9]+$/.test(s)) {
    throw codedError('INVALID_FPS', `invalid fps string: ${str}`);
  }
  const [intPart, fracPart = ''] = s.split('.');
  const den = 10 ** fracPart.length;
  const num = Number((intPart || '0') + fracPart);
  return makeFps(num, den);
}

export function parseFps(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) {
      throw codedError('INVALID_FPS', `fps must be a positive finite number: ${input}`);
    }
    if (Number.isInteger(input)) return makeFps(input, 1);
    for (const r of NTSC_RATES) {
      const v = r.num / r.den;
      if (Math.abs(input - v) <= 0.005) return makeFps(r.num, r.den);
    }
    return decimalToRational(input.toString());
  }
  if (typeof input === 'string') {
    const s = input.trim();
    if (s.includes('/')) {
      const parts = s.split('/');
      if (parts.length !== 2) throw codedError('INVALID_FPS', `invalid fps fraction: ${input}`);
      const num = Number(parts[0]);
      const den = Number(parts[1]);
      if (!Number.isInteger(num) || !Number.isInteger(den)) {
        throw codedError('INVALID_FPS', `invalid fps fraction: ${input}`);
      }
      return makeFps(num, den);
    }
    if (Object.hasOwn(FPS_ALIASES, s)) return makeFps(FPS_ALIASES[s].num, FPS_ALIASES[s].den);
    return decimalToRational(s);
  }
  throw codedError('INVALID_FPS', `unsupported fps type: ${typeof input}`);
}

export function parsePattern(pattern) {
  if (pattern === null || pattern === undefined) return null;
  let counts;
  let label;
  if (Array.isArray(pattern)) {
    counts = Array.from(pattern);
    label = counts.join(':');
  } else if (typeof pattern === 'string') {
    const s = pattern.trim();
    if (Object.hasOwn(PATTERN_PRESETS, s)) {
      counts = PATTERN_PRESETS[s].slice();
      label = s;
    } else {
      counts = s.split(/[:,\s]+/).filter(Boolean).map((x) => Number(x));
      label = s;
    }
  } else {
    throw codedError('INVALID_PATTERN', `unsupported pattern type: ${typeof pattern}`);
  }
  if (!counts.length || counts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw codedError('INVALID_PATTERN', `pattern must be non-negative integers: ${label}`);
  }
  if (counts.reduce((a, b) => a + b, 0) <= 0) {
    throw codedError('INVALID_PATTERN', `pattern must have positive sum: ${label}`);
  }
  return { counts, label };
}

function emptyResult(input, issues) {
  return {
    ok: false,
    status: 'error',
    input,
    frames: null,
    mapping: [],
    stats: null,
    issues,
    reasonCodes: [...new Set(issues.map((i) => i.code))],
  };
}

function modeOf(values) {
  const m = new Map();
  for (const v of values) m.set(v, (m.get(v) || 0) + 1);
  let best = null;
  let bestCount = -1;
  for (const [v, c] of m) {
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

function mergeSegments(raw) {
  if (!raw.length) return { segments: [], truncated: false };
  const sorted = raw.slice().sort((a, b) => a.startOutputFrame - b.startOutputFrame);
  const merged = [];
  for (const seg of sorted) {
    const last = merged[merged.length - 1];
    if (last && seg.startOutputFrame <= last.endOutputFrame + 1) {
      last.endOutputFrame = Math.max(last.endOutputFrame, seg.endOutputFrame);
      if (seg.risk === 'high' || (seg.risk === 'medium' && last.risk === 'low')) last.risk = seg.risk;
      for (const r of seg.reasons) if (!last.reasons.includes(r)) last.reasons.push(r);
    } else {
      merged.push({
        startOutputFrame: seg.startOutputFrame,
        endOutputFrame: seg.endOutputFrame,
        risk: seg.risk,
        reasons: seg.reasons.slice(),
      });
    }
  }
  const truncated = merged.length > MAX_SEGMENTS;
  return { segments: merged.slice(0, MAX_SEGMENTS), truncated };
}

function buildMapping(conversion, sourceFrames, outputFrames, stepNum, stepDen, pattern, phaseMod) {
  const mapping = [];
  if (conversion === 'pulldown') {
    const L = pattern.counts.length;
    let out = 0;
    for (let i = 0; i < sourceFrames; i++) {
      const repeats = pattern.counts[(i + phaseMod) % L];
      for (let r = 0; r < repeats; r++) {
        mapping.push({
          outputIndex: out++,
          sourceIndex: i,
          sourceIndexB: i,
          frac: 0,
          weight: 0,
          kind: r === 0 ? 'single' : 'repeat',
        });
      }
    }
    return mapping;
  }
  for (let n = 0; n < outputFrames; n++) {
    const pos = (n * stepNum) / stepDen;
    if (conversion === 'nearest') {
      const src = Math.floor((2 * n * stepNum + stepDen) / (2 * stepDen));
      const clamped = Math.min(sourceFrames - 1, Math.max(0, src));
      const prev = n > 0 ? mapping[n - 1].sourceIndex : -1;
      mapping.push({
        outputIndex: n,
        sourceIndex: clamped,
        sourceIndexB: clamped,
        frac: pos - Math.floor(pos),
        weight: 0,
        kind: n > 0 && clamped === prev ? 'duplicate' : 'single',
      });
    } else {
      let a = Math.floor(pos);
      let frac = pos - a;
      if (a >= sourceFrames) {
        a = sourceFrames - 1;
        frac = 0;
      }
      if (a < 0) a = 0;
      const b = Math.min(sourceFrames - 1, a + 1);
      const pure = b === a || frac < EPS;
      mapping.push({
        outputIndex: n,
        sourceIndex: a,
        sourceIndexB: pure ? a : b,
        frac: pure ? 0 : frac,
        weight: pure ? 0 : Number(frac.toFixed(6)),
        kind: pure ? 'single' : conversion === 'blend' ? 'blend' : 'interpolated',
      });
    }
  }
  return mapping;
}

export function analyzeConversion(input) {
  const issues = [];
  const addIssue = (severity, code, message, details = {}) => {
    issues.push({ severity, code, message, details });
  };

  if (!input || typeof input !== 'object') {
    addIssue('error', 'INVALID_INPUT', 'input must be an object');
    return emptyResult({}, issues);
  }

  let sourceFps;
  let timelineFps;
  try {
    sourceFps = parseFps(input.sourceFps);
  } catch (e) {
    addIssue('error', 'INVALID_FPS', `sourceFps: ${e.message}`, { field: 'sourceFps' });
  }
  try {
    timelineFps = parseFps(input.timelineFps);
  } catch (e) {
    addIssue('error', 'INVALID_FPS', `timelineFps: ${e.message}`, { field: 'timelineFps' });
  }
  if (issues.length) {
    return emptyResult(
      { sourceFps: input.sourceFps, timelineFps: input.timelineFps, conversion: input.conversion },
      issues,
    );
  }

  const conversion = input.conversion;
  if (!CONVERSIONS.includes(conversion)) {
    addIssue('error', 'INVALID_CONVERSION', `unsupported conversion: ${conversion}`, {
      allowed: CONVERSIONS,
    });
    return emptyResult(
      { sourceFps: sourceFps.value, timelineFps: timelineFps.value, conversion },
      issues,
    );
  }

  const durationSeconds = input.durationSeconds === undefined ? 1 : input.durationSeconds;
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    addIssue('error', 'INVALID_DURATION', `durationSeconds must be > 0: ${durationSeconds}`);
    return emptyResult(
      { sourceFps: sourceFps.value, timelineFps: timelineFps.value, conversion, durationSeconds },
      issues,
    );
  }

  const phaseRaw = input.phase === undefined ? 0 : input.phase;
  if (!Number.isInteger(phaseRaw)) {
    addIssue('error', 'INVALID_PHASE', `phase must be an integer: ${phaseRaw}`);
    return emptyResult(
      { sourceFps: sourceFps.value, timelineFps: timelineFps.value, conversion, durationSeconds, phase: phaseRaw },
      issues,
    );
  }

  let pattern = null;
  try {
    pattern = parsePattern(input.pattern);
  } catch (e) {
    addIssue('error', 'INVALID_PATTERN', e.message, { pattern: input.pattern });
    return emptyResult(
      { sourceFps: sourceFps.value, timelineFps: timelineFps.value, conversion, durationSeconds, phase: phaseRaw },
      issues,
    );
  }

  if (conversion === 'pulldown' && !pattern) {
    addIssue('error', 'PULLDOWN_PATTERN_REQUIRED', 'pulldown conversion requires pattern');
    return emptyResult(
      { sourceFps: sourceFps.value, timelineFps: timelineFps.value, conversion, durationSeconds, phase: phaseRaw },
      issues,
    );
  }

  const sourceFrameCount =
    input.sourceFrameCount !== undefined
      ? input.sourceFrameCount
      : Math.max(1, Math.round((durationSeconds * sourceFps.num) / sourceFps.den));
  const expectedOutputFrameCount =
    input.outputFrameCount !== undefined
      ? input.outputFrameCount
      : Math.max(1, Math.round((durationSeconds * timelineFps.num) / timelineFps.den));
  if (!Number.isInteger(sourceFrameCount) || sourceFrameCount <= 0) {
    addIssue('error', 'INVALID_FRAME_COUNT', `sourceFrameCount must be a positive integer: ${sourceFrameCount}`);
    return emptyResult(
      { sourceFps: sourceFps.value, timelineFps: timelineFps.value, conversion, durationSeconds, phase: phaseRaw },
      issues,
    );
  }
  if (!Number.isInteger(expectedOutputFrameCount) || expectedOutputFrameCount <= 0) {
    addIssue('error', 'INVALID_FRAME_COUNT', `outputFrameCount must be a positive integer: ${expectedOutputFrameCount}`);
    return emptyResult(
      { sourceFps: sourceFps.value, timelineFps: timelineFps.value, conversion, durationSeconds, phase: phaseRaw },
      issues,
    );
  }

  const phaseMod = pattern ? ((phaseRaw % pattern.counts.length) + pattern.counts.length) % pattern.counts.length : 0;
  const stepNum = sourceFps.num * timelineFps.den;
  const stepDen = sourceFps.den * timelineFps.num;
  const ratio = (timelineFps.num * sourceFps.den) / (timelineFps.den * sourceFps.num);

  const mapping = buildMapping(
    conversion,
    sourceFrameCount,
    expectedOutputFrameCount,
    stepNum,
    stepDen,
    pattern,
    phaseMod,
  );
  const actualOutputFrameCount = mapping.length;

  const stats = {
    uniqueSourceFramesUsed: 0,
    duplicateOutputFrames: 0,
    duplicateRuns: 0,
    longestDuplicateRun: 0,
    skippedSourceFrames: 0,
    skippedSourceIndices: [],
    blendedFrames: 0,
    interpolatedFrames: 0,
    singleFrames: 0,
    steps: { hold: 0, advance: 0, jump: 0 },
    cadence: null,
    judder: { risk: 'none', score: 0, segments: [], segmentsTruncated: false },
  };

  const cadence = {
    applicable: false,
    pattern: pattern ? pattern.label : null,
    expectedOffset: phaseMod,
    matched: null,
    matchedOffset: null,
    periodic: null,
    modalGap: null,
    irregularGapCount: 0,
  };

  // ---------- cadence / repeat analysis ----------
  let repeatCounts = null;
  if (conversion === 'nearest' || conversion === 'pulldown') {
    repeatCounts = new Array(sourceFrameCount).fill(0);
    for (const m of mapping) repeatCounts[m.sourceIndex]++;
    stats.uniqueSourceFramesUsed = repeatCounts.filter((c) => c > 0).length;
    stats.duplicateOutputFrames = mapping.filter((m) => m.kind === 'duplicate' || m.kind === 'repeat').length;
    stats.skippedSourceIndices = [];
    for (let i = 0; i < sourceFrameCount; i++) if (repeatCounts[i] === 0) stats.skippedSourceIndices.push(i);
    stats.skippedSourceFrames = stats.skippedSourceIndices.length;

    // step sequence between consecutive output frames
    const steps = [];
    for (let i = 1; i < mapping.length; i++) {
      const d = mapping[i].sourceIndex - mapping[i - 1].sourceIndex;
      steps.push(d);
      if (d === 0) stats.steps.hold++;
      else if (d === 1) stats.steps.advance++;
      else stats.steps.jump++;
    }

    const holds = [];
    const jumps = [];
    for (let i = 0; i < steps.length; i++) {
      if (steps[i] === 0) holds.push(i + 1);
      else if (steps[i] >= 2) jumps.push(i + 1);
    }

    // maximal hold runs (consecutive holds => 3+ identical frames)
    const holdRuns = [];
    for (let i = 0; i < holds.length; ) {
      let j = i;
      while (j + 1 < holds.length && holds[j + 1] === holds[j] + 1) j++;
      holdRuns.push({ start: holds[i], end: holds[j], length: j - i + 1 });
      i = j + 1;
    }
    stats.duplicateRuns = holdRuns.length;
    stats.longestDuplicateRun = holdRuns.reduce((mx, r) => Math.max(mx, r.length), 0);
    const longRuns = holdRuns.filter((r) => r.length >= 2);

    const primary = ratio >= 1 ? (holds.length ? holds : jumps) : jumps.length ? jumps : holds;
    const gaps = [];
    for (let i = 1; i < primary.length; i++) gaps.push(primary[i] - primary[i - 1]);
    const modalGap = gaps.length ? modeOf(gaps) : null;
    const irregularGapCount = gaps.filter((g) => g !== modalGap).length;
    cadence.applicable = true;
    cadence.periodic = primary.length > 0 ? irregularGapCount === 0 && longRuns.length === 0 : true;
    cadence.modalGap = modalGap;
    cadence.irregularGapCount = irregularGapCount;

    // pattern match (rotation-aware)
    if (pattern) {
      const L = pattern.counts.length;
      const fullFrames = Math.floor(sourceFrameCount / L) * L;
      const compareLen = fullFrames > 0 ? fullFrames : sourceFrameCount;
      const matchedOffsets = [];
      for (let off = 0; off < L; off++) {
        let ok = true;
        for (let i = 0; i < compareLen; i++) {
          if (repeatCounts[i] !== pattern.counts[(i + off) % L]) {
            ok = false;
            break;
          }
        }
        if (ok) matchedOffsets.push(off);
      }
      cadence.matched = matchedOffsets.length > 0;
      if (matchedOffsets.includes(phaseMod)) {
        cadence.matchedOffset = phaseMod;
      } else if (matchedOffsets.length) {
        cadence.matchedOffset = matchedOffsets[0];
        addIssue(
          'warning',
          'CADENCE_PHASE_SHIFT',
          `cadence matches pattern with phase offset ${cadence.matchedOffset} (expected ${phaseMod})`,
          { pattern: pattern.label, expectedOffset: phaseMod, matchedOffset: cadence.matchedOffset },
        );
      } else {
        let firstMismatch = null;
        for (let i = 0; i < compareLen; i++) {
          const expected = pattern.counts[(i + phaseMod) % L];
          if (repeatCounts[i] !== expected) {
            firstMismatch = { sourceFrame: i, actual: repeatCounts[i], expected };
            break;
          }
        }
        addIssue('error', 'CADENCE_MISMATCH', `repeat cadence does not match pattern ${pattern.label}`, {
          pattern: pattern.label,
          expectedOffset: phaseMod,
          firstMismatch,
        });
      }
    }

    // judder segments
    const rawSegments = [];
    if (gaps.length) {
      for (let i = 0; i < gaps.length; i++) {
        if (gaps[i] === modalGap) continue;
        const risk = gaps[i] <= 1 || Math.abs(gaps[i] - modalGap) >= 2 ? 'high' : 'medium';
        rawSegments.push({
          startOutputFrame: primary[i],
          endOutputFrame: primary[i + 1],
          risk,
          reasons: ['irregular_cadence_gap'],
        });
      }
    }
    for (const run of longRuns) {
      rawSegments.push({
        startOutputFrame: Math.max(0, run.start - 1),
        endOutputFrame: run.end,
        risk: 'high',
        reasons: ['long_duplicate_run'],
      });
    }
    const { segments, truncated } = mergeSegments(rawSegments);
    let judderRisk = 'none';
    if (longRuns.length > 0 || segments.some((s) => s.risk === 'high')) judderRisk = 'high';
    else if (irregularGapCount > 0) judderRisk = 'medium';
    else if (primary.length > 0) judderRisk = 'low';
    let score = 0;
    if (primary.length > 0) score += 0.2;
    if (irregularGapCount > 0) {
      score += 0.25 + 0.35 * (irregularGapCount / Math.max(1, gaps.length));
    }
    if (longRuns.length > 0) score += 0.35 + Math.min(0.2, longRuns.length * 0.05);
    score = Math.min(1, Number(score.toFixed(2)));
    stats.judder = { risk: judderRisk, score, segments, segmentsTruncated: truncated };

    // duplicate / skip issues
    if (stats.duplicateOutputFrames > 0) {
      const periodic = cadence.periodic && longRuns.length === 0;
      addIssue(
        periodic ? 'info' : 'warning',
        'DUPLICATE_FRAMES',
        `${stats.duplicateOutputFrames} duplicate/repeated output frame(s)`,
        {
          count: stats.duplicateOutputFrames,
          runs: stats.duplicateRuns,
          longestRun: stats.longestDuplicateRun,
          periodic,
        },
      );
    }
    if (longRuns.length > 0) {
      addIssue('warning', 'LONG_DUPLICATE_RUN', `${longRuns.length} run(s) of 3+ identical frames`, {
        count: longRuns.length,
        longestRun: stats.longestDuplicateRun,
      });
    }
    if (stats.skippedSourceFrames > 0) {
      const periodic = ratio < 1 ? cadence.periodic : false;
      addIssue(
        periodic ? 'info' : 'warning',
        'FRAME_SKIPPED',
        `${stats.skippedSourceFrames} source frame(s) never used`,
        {
          count: stats.skippedSourceFrames,
          sourceIndices: stats.skippedSourceIndices.slice(0, 20),
          periodic,
        },
      );
    }
    if (judderRisk === 'medium' || judderRisk === 'high') {
      addIssue('warning', 'JUDDER_RISK', `cadence judder risk: ${judderRisk}`, {
        risk: judderRisk,
        score,
        segmentCount: stats.judder.segments.length,
        segmentsTruncated: truncated,
      });
    }
  } else {
    // blend / optical-flow
    const midLo = conversion === 'blend' ? 0.35 : 0.4;
    const midHi = conversion === 'blend' ? 0.65 : 0.6;
    const midPositions = [];
    for (const m of mapping) {
      if (m.kind === 'single') stats.singleFrames++;
      else if (m.kind === 'blend') stats.blendedFrames++;
      else if (m.kind === 'interpolated') stats.interpolatedFrames++;
      if (m.kind !== 'single' && m.weight >= midLo && m.weight <= midHi) midPositions.push(m.outputIndex);
    }
    stats.uniqueSourceFramesUsed = new Set(mapping.flatMap((m) => [m.sourceIndex, m.sourceIndexB])).size;
    cadence.applicable = false;
    cadence.periodic = null;

    const rawSegments = [];
    for (let i = 0; i < midPositions.length; ) {
      let j = i;
      while (j + 1 < midPositions.length && midPositions[j + 1] === midPositions[j] + 1) j++;
      const len = j - i + 1;
      const risk = conversion === 'blend' ? (len >= 3 ? 'high' : 'medium') : len >= 4 ? 'high' : 'medium';
      rawSegments.push({
        startOutputFrame: midPositions[i],
        endOutputFrame: midPositions[j],
        risk,
        reasons: [conversion === 'blend' ? 'ghosting_blend_weight' : 'interpolation_mid_weight'],
      });
      i = j + 1;
    }
    const { segments, truncated } = mergeSegments(rawSegments);
    const mixedFrames = conversion === 'blend' ? stats.blendedFrames : stats.interpolatedFrames;
    let judderRisk = 'none';
    if (segments.some((s) => s.risk === 'high')) judderRisk = 'high';
    else if (segments.length) judderRisk = 'medium';
    else if (mixedFrames > 0) judderRisk = 'low';
    const score = Number(
      Math.min(1, (mixedFrames > 0 ? 0.15 : 0) + (midPositions.length / Math.max(1, mapping.length)) * 0.8).toFixed(2),
    );
    stats.judder = { risk: judderRisk, score, segments, segmentsTruncated: truncated };

    if (midPositions.length > 0) {
      addIssue(
        'warning',
        conversion === 'blend' ? 'GHOSTING_RISK' : 'INTERPOLATION_ARTIFACT_RISK',
        conversion === 'blend'
          ? `${midPositions.length} frame(s) blended near 50/50 (ghosting risk)`
          : `${midPositions.length} frame(s) interpolated near 50% (artifact risk)`,
        {
          count: midPositions.length,
          risk: judderRisk,
          segments: segments.slice(0, 5),
          segmentsTruncated: truncated,
        },
      );
    }
  }

  // ---------- pulldown ratio / frame count checks ----------
  if (conversion === 'pulldown') {
    const patternSum = pattern.counts.reduce((a, b) => a + b, 0);
    const patternRatio = patternSum / pattern.counts.length;
    const relDiff = Math.abs(ratio - patternRatio) / patternRatio;
    if (relDiff > 0.01) {
      addIssue(
        'error',
        'PULLDOWN_RATIO_MISMATCH',
        `pattern ${pattern.label} gives ratio ${patternRatio} but fps ratio is ${ratio.toFixed(5)}`,
        { fpsRatio: Number(ratio.toFixed(6)), patternRatio, relativeDiff: Number(relDiff.toFixed(6)) },
      );
    } else {
      if (relDiff > 1e-6) {
        addIssue(
          'warning',
          'PULLDOWN_RATIO_DRIFT',
          `pattern ${pattern.label} ratio ${patternRatio} differs slightly from fps ratio ${ratio.toFixed(5)}`,
          { fpsRatio: Number(ratio.toFixed(6)), patternRatio, relativeDiff: Number(relDiff.toFixed(6)) },
        );
      }
      const diff = actualOutputFrameCount - expectedOutputFrameCount;
      if (Math.abs(diff) > 1) {
        addIssue(
          'error',
          'PULLDOWN_FRAME_COUNT_MISMATCH',
          `pulldown generated ${actualOutputFrameCount} frames, expected ${expectedOutputFrameCount}`,
          { generated: actualOutputFrameCount, expected: expectedOutputFrameCount },
        );
      } else if (Math.abs(diff) === 1) {
        addIssue(
          'warning',
          'PULLDOWN_TAIL_TRUNCATION',
          `pulldown frame count differs from expected by 1 (tail truncation)`,
          { generated: actualOutputFrameCount, expected: expectedOutputFrameCount },
        );
      }
    }
  }

  stats.cadence = cadence;
  stats.judder.segmentsTruncated = stats.judder.segmentsTruncated || false;

  const reasonCodes = [...new Set(issues.map((i) => i.code))];
  const status = issues.some((i) => i.severity === 'error')
    ? 'error'
    : issues.some((i) => i.severity === 'warning')
      ? 'warning'
      : 'ok';

  return {
    ok: status !== 'error',
    status,
    input: {
      sourceFps: sourceFps.value,
      sourceFpsRational: `${sourceFps.num}/${sourceFps.den}`,
      timelineFps: timelineFps.value,
      timelineFpsRational: `${timelineFps.num}/${timelineFps.den}`,
      conversion,
      durationSeconds,
      pattern: pattern ? pattern.label : null,
      phase: phaseRaw,
    },
    frames: {
      sourceFrameCount,
      outputFrameCount: actualOutputFrameCount,
      expectedOutputFrameCount,
      fpsRatio: Number(ratio.toFixed(6)),
    },
    mapping,
    stats,
    issues,
    reasonCodes,
  };
}
