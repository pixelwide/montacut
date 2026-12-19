// monta-render-frame-drop-report-ui-prep.mjs
// 렌더 출력의 프레임 누락·중복·타임스탬프 역전을 감지해 구간별 보고와 재렌더 권고를 만드는 순수 모듈.
// DOM/FS/플랫폼 API 의존 없음. AI API·레시피는 OPERATIONS/describeOperations/applyRecipe 로 같은 연산을 지시한다.
export const SCHEMA_VERSION = 1;
export const ISSUE_KINDS = Object.freeze(['missing', 'duplicate', 'reversal']);
export const SEVERITIES = Object.freeze(['warning', 'critical']);
export const DECISIONS = Object.freeze(['ok', 'review', 'rerender']);
export const DEFAULT_CONFIG = Object.freeze({ fps: 30, toleranceMs: 1, criticalMissingFrames: 3, criticalDuplicateFrames: 3 });
// 플랫폼 경계: 경로·인코더·단축키 의존 없음(맥 기준 개발, 타 OS 동일 동작).
export const PLATFORM = Object.freeze({ target: 'darwin', platformDependent: false });
export class FrameReportError extends Error {
  constructor(code, message) { super(message); this.name = 'FrameReportError'; this.code = code; }
}
const fail = (code, message) => { throw new FrameReportError(code, message); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v, min = 0) => Number.isInteger(v) && v >= min;
const KIND_ORDER = Object.freeze({ missing: 0, duplicate: 1, reversal: 2 });

function pickNumber(input, key, fallback, { min = 0, exclusiveMin = false, integer = false } = {}) {
  const value = input[key] ?? fallback;
  const ok = isNum(value) && (exclusiveMin ? value > min : value >= min) && (!integer || Number.isInteger(value));
  if (!ok) fail('INVALID_CONFIG', `${key} must be ${integer ? 'an integer' : 'a finite number'} ${exclusiveMin ? '>' : '>='} ${min}`);
  return value;
}
function normalizeConfig(input = {}) {
  if (!isObj(input)) fail('INVALID_CONFIG', 'config must be an object');
  return {
    fps: pickNumber(input, 'fps', DEFAULT_CONFIG.fps, { min: 0, exclusiveMin: true }),
    toleranceMs: pickNumber(input, 'toleranceMs', DEFAULT_CONFIG.toleranceMs),
    criticalMissingFrames: pickNumber(input, 'criticalMissingFrames', DEFAULT_CONFIG.criticalMissingFrames, { min: 1, integer: true }),
    criticalDuplicateFrames: pickNumber(input, 'criticalDuplicateFrames', DEFAULT_CONFIG.criticalDuplicateFrames, { min: 1, integer: true }),
  };
}
function normalizeFrames(frames) {
  if (!Array.isArray(frames)) fail('INVALID_FRAMES', 'frames must be an array');
  return frames.map((f, i) => {
    if (!isObj(f)) fail('INVALID_FRAME', `frames[${i}] must be an object`);
    if (!isInt(f.frame)) fail('INVALID_FRAME', `frames[${i}].frame must be a non-negative integer`);
    if (!isNum(f.timestampMs) || f.timestampMs < 0) fail('INVALID_TIMESTAMP', `frames[${i}].timestampMs must be a non-negative finite number`);
    return { frame: f.frame, timestampMs: f.timestampMs };
  });
}
function buildMissing(seen, maxFrame, config) {
  const segments = [];
  let start = null;
  for (let frame = 0; frame <= maxFrame + 1; frame++) {
    if (frame <= maxFrame && !seen.has(frame)) { if (start === null) start = frame; continue; }
    if (start === null) continue;
    const endFrame = frame - 1, frameCount = endFrame - start + 1;
    const severity = frameCount >= config.criticalMissingFrames ? 'critical' : 'warning';
    segments.push({ kind: 'missing', startFrame: start, endFrame, frameCount, severity });
    start = null;
  }
  return segments;
}
function buildDuplicates(counts, config) {
  const segments = [];
  const duplicated = [...counts.entries()].filter(([, n]) => n > 1).sort((a, b) => a[0] - b[0]);
  for (const [frame, count] of duplicated) {
    const extraCount = count - 1, last = segments[segments.length - 1];
    if (last && last.endFrame + 1 === frame) { last.endFrame = frame; last.extraCount += extraCount; }
    else segments.push({ kind: 'duplicate', startFrame: frame, endFrame: frame, extraCount, severity: 'warning' });
    const seg = segments[segments.length - 1];
    seg.severity = seg.extraCount >= config.criticalDuplicateFrames ? 'critical' : 'warning';
  }
  return segments;
}
function buildReversals(frames, toleranceMs) {
  const segments = [];
  let current = null;
  for (let i = 1; i < frames.length; i++) {
    const dropMs = frames[i - 1].timestampMs - frames[i].timestampMs;
    if (dropMs <= toleranceMs) continue;
    if (current && current.endIndex === i - 1) {
      current.endIndex = i;
      current.endFrame = frames[i].frame;
      current.maxDropMs = Math.max(current.maxDropMs, dropMs);
    } else {
      if (current) segments.push(current);
      const startFrame = frames[i - 1].frame, endFrame = frames[i].frame;
      current = { kind: 'reversal', startIndex: i - 1, endIndex: i, startFrame, endFrame, maxDropMs: dropMs, severity: 'critical' };
    }
  }
  if (current) segments.push(current);
  return segments;
}
function freezeReport(report) {
  Object.freeze(report.config); report.segments.forEach(Object.freeze);
  Object.freeze(report.segments); Object.freeze(report.summary);
  return Object.freeze(report);
}
export function buildFrameDropReport(input = {}) {
  if (!isObj(input)) fail('INVALID_INPUT', 'input must be an object');
  const config = normalizeConfig(input);
  const frames = normalizeFrames(input.frames);
  const counts = new Map();
  for (const { frame } of frames) counts.set(frame, (counts.get(frame) ?? 0) + 1);
  const seen = new Set(counts.keys());
  let maxFrame = -1;
  for (const frame of seen) maxFrame = Math.max(maxFrame, frame);
  const missing = buildMissing(seen, maxFrame, config);
  const duplicate = buildDuplicates(counts, config);
  const reversal = buildReversals(frames, config.toleranceMs);
  const segments = [...missing, ...duplicate, ...reversal]
    .sort((a, b) => a.startFrame - b.startFrame || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  const severityCounts = { warning: 0, critical: 0 };
  for (const segment of segments) severityCounts[segment.severity] += 1;
  const decision = segments.length === 0 ? 'ok' : severityCounts.critical > 0 ? 'rerender' : 'review';
  return freezeReport({
    schemaVersion: SCHEMA_VERSION, config,
    frameCount: frames.length, uniqueFrameCount: seen.size, maxFrame: maxFrame < 0 ? null : maxFrame,
    segments,
    summary: {
      missingFrames: missing.reduce((n, s) => n + s.frameCount, 0),
      duplicateFrames: duplicate.reduce((n, s) => n + s.extraCount, 0),
      reversalCount: reversal.length,
      warningCount: severityCounts.warning, criticalCount: severityCounts.critical,
      decision, rerenderRecommended: decision === 'rerender',
    },
    decision, rerenderRecommended: decision === 'rerender',
  });
}
export function assertReport(report) {
  const bad = (msg) => fail('INVALID_REPORT', msg);
  if (!isObj(report)) bad('report must be an object');
  if (report.schemaVersion !== SCHEMA_VERSION) bad(`schemaVersion must be ${SCHEMA_VERSION}`);
  normalizeConfig(report.config);
  if (!Array.isArray(report.segments)) bad('segments must be an array');
  for (const s of report.segments) {
    if (!isObj(s) || !ISSUE_KINDS.includes(s.kind)) bad('segment kind is invalid');
    if (!isInt(s.startFrame)) bad('segment startFrame is invalid');
    if (!isInt(s.endFrame) || s.endFrame < s.startFrame) bad('segment endFrame is invalid');
    if (!SEVERITIES.includes(s.severity)) bad('segment severity is invalid');
    if (s.kind === 'missing' && !isInt(s.frameCount, 1)) bad('missing segment frameCount is invalid');
    if (s.kind === 'duplicate' && !isInt(s.extraCount, 1)) bad('duplicate segment extraCount is invalid');
    const badReversal = s.kind === 'reversal' && (
      !isInt(s.startIndex) || !isInt(s.endIndex) || s.endIndex <= s.startIndex ||
      !isNum(s.maxDropMs) || s.maxDropMs <= 0
    );
    if (badReversal) bad('reversal segment fields are invalid');
  }
  if (!DECISIONS.includes(report.decision)) bad('decision is invalid');
  if (!isObj(report.summary) || report.summary.decision !== report.decision) bad('summary must match decision');
  if (typeof report.rerenderRecommended !== 'boolean') bad('rerenderRecommended must be a boolean');
  return report;
}

export function serializeReport(report) { assertReport(report); return JSON.stringify(report); }
export function parseReport(json) {
  let parsed;
  try { parsed = JSON.parse(json); } catch { fail('INVALID_JSON', 'report must be valid JSON'); }
  assertReport(parsed);
  return freezeReport(parsed);
}
export const OPERATIONS = Object.freeze({
  inspect: Object.freeze(['frames', 'fps?', 'toleranceMs?', 'criticalMissingFrames?', 'criticalDuplicateFrames?']),
  serialize: Object.freeze([]), parse: Object.freeze(['json']), reset: Object.freeze([]),
});
export function describeOperations() {
  const entries = Object.entries(OPERATIONS).map(([op, params]) => [op, Object.freeze({ params })]);
  return Object.freeze(Object.fromEntries(entries));
}
export function applyRecipe(initial, recipe) {
  if (!Array.isArray(recipe)) fail('INVALID_RECIPE', 'recipe must be an array of operations');
  let state = initial;
  for (const step of recipe) {
    if (!isObj(step) || typeof step.op !== 'string') fail('INVALID_RECIPE', 'each recipe step must be { op, ... }');
    switch (step.op) {
      case 'inspect': state = buildFrameDropReport(step); break;
      case 'serialize': state = serializeReport(state); break;
      case 'parse': state = parseReport(step.json ?? state); break;
      case 'reset': state = null; break;
      default: fail('UNKNOWN_OP', `unknown op: ${step.op}`);
    }
  }
  return state;
}
