// Taste learning: records user keep/drop decisions per mode and adapts score weights.
// Records are per mode (mode is part of the key). Initial phase: records + weight settings,
// and a deterministic weight adjustment that the user can apply or ignore.

import { BUILTIN_PROFILES, DEFAULT_WEIGHTS } from './profiles.mjs';

export const LEARNING_SCHEMA = 'montacut-qc-learning/1.0.0';

export class LearningError extends Error { constructor(code, message) { super(message); this.name = 'LearningError'; this.code = code; } }

export function createLearningStore(doc = null) {
  const store = {
    schema: LEARNING_SCHEMA,
    modes: {},
    ...(doc && typeof doc === 'object' ? doc : {}),
  };
  if (!store.modes || typeof store.modes !== 'object') store.modes = {};
  return store;
}

function modeBucket(store, mode) {
  if (!store.modes[mode]) store.modes[mode] = { decisions: [], weights: null, updated_seq: 0 };
  const b = store.modes[mode];
  if (!Array.isArray(b.decisions)) b.decisions = [];
  if (b.updated_seq == null) b.updated_seq = b.decisions.length;
  return b;
}

export const DECISION_KINDS = ['keep', 'drop', 'exclude'];

/**
 * Record a user decision. kind: 'keep' | 'drop' | 'exclude'.
 *  - keep    : user kept the clip (좋은 결과로 선택)
 *  - drop    : user rejected the clip (나쁜 결과로 선택)
 *  - exclude : user manually excluded the clip (수동 제외 — weighted out, not a taste signal)
 * reasons are rejection codes from the verdict; verdict_reasons is the raw verdict record.
 * Returns the mutated store (internal document is plain JSON so it can be persisted as-is).
 */
export function recordDecision(store, { mode, clip_id, kind, reasons = [], score = null, verdict_reasons = [] }) {
  if (!mode) throw new LearningError('MISSING_MODE', '모드가 필요합니다');
  if (!clip_id) throw new LearningError('MISSING_CLIP', 'clip_id가 필요합니다');
  if (!DECISION_KINDS.includes(kind)) throw new LearningError('INVALID_KIND', `kind는 ${DECISION_KINDS.join(', ')} 중 하나여야 합니다`);
  const b = modeBucket(store, mode);
  const seq = (b.updated_seq += 1);
  b.decisions.push({
    seq, clip_id, kind,
    score: Number.isFinite(score) ? score : null,
    reasons: [...new Set(reasons)],
    verdict_reasons: [...new Set(verdict_reasons)],
    at: Date.now(),
  });
  return store;
}

export function decisionsForMode(store, mode) {
  return (store?.modes?.[mode]?.decisions ?? []).slice();
}

/** Explicit user weight override for a mode (saved alongside learning records). */
export function setModeWeights(store, mode, weights) {
  if (!mode) throw new LearningError('MISSING_MODE', '모드가 필요합니다');
  const b = modeBucket(store, mode);
  const clean = {};
  for (const [k, v] of Object.entries(weights ?? {})) {
    if (!Number.isFinite(v) || v < 0 || v > 5) throw new LearningError('INVALID_WEIGHT', `가중치 범위(0..5) 위반: ${k}=${v}`);
    clean[k] = v;
  }
  b.weights = { ...(b.weights ?? {}), ...clean };
  b.updated_seq += 1;
  return store;
}

/**
 * Suggest weight adjustments from recorded decisions.
 * keep: reasons that fired on kept clips are over-reported -> lower their weight.
 * drop: reasons that fired on dropped clips matter -> raise their weight.
 * Returns {weights, adjustments:{key:{before,after,drops,keeps}}, samples}.
 */
export function suggestWeights(store, mode, baseWeights = null, opts = {}) {
  const rate = Number.isFinite(opts.rate) ? opts.rate : 0.08; // per-decision step
  const clamp = opts.clamp ?? [0.25, 3.0];
  const b = modeBucket(store, mode);
  const keepHits = {}, dropHits = {};
  const reasonToWeight = opts.reasonToWeight ?? defaultReasonToWeight();
  for (const d of b.decisions) {
    if (d.kind === 'exclude') continue; // 수동 제외는 취향 신호가 아니므로 가중치에 반영하지 않는다
    const bucket = d.kind === 'keep' ? keepHits : dropHits;
    for (const r of d.reasons ?? []) {
      const key = reasonToWeight[r] ?? weightKeyFromCode(r);
      if (key) bucket[key] = (bucket[key] ?? 0) + 1;
    }
  }
  // Base weights are deterministic for a mode: profile defaults + explicit override.
  // Stored b.weights already contains previous suggestions, so including it here would
  // compound the same decisions every time `train` is applied.
  const base = {
    ...DEFAULT_WEIGHTS,
    ...(BUILTIN_PROFILES[mode]?.weights ?? {}),
    ...(baseWeights ?? {}),
  };
  const weights = { ...base };
  const adjustments = {};
  const keys = new Set([...Object.keys(keepHits), ...Object.keys(dropHits)]);
  for (const key of keys) {
    const drops = dropHits[key] ?? 0;
    const keeps = keepHits[key] ?? 0;
    const delta = (drops - keeps) * rate;
    if (delta === 0) continue;
    const before = weights[key] ?? 1;
    const after = Math.round(Math.min(clamp[1], Math.max(clamp[0], before + delta)) * 1000) / 1000;
    if (after !== before) { adjustments[key] = { before, after, drops, keeps }; weights[key] = after; }
  }
  return { weights, adjustments, samples: countKinds(b.decisions) };
}

function weightKeyFromCode(code) {
  const c = String(code ?? '').toLowerCase().replace(/^qc_/, '');
  if (c.startsWith('ai_')) return 'ai_defect';
  if (c === 'clipping') return 'exposure';
  if (c === 'audio_clip' || c === 'audio') return 'audio';
  if (c.startsWith('face')) return 'face';
  if (c.startsWith('lip')) return 'lipsync';
  return c || null;
}

function defaultReasonToWeight() { return {}; }

/** Apply suggested weights into the mode's saved weights (explicit call = user accepted). */
export function applySuggestedWeights(store, mode, baseWeights = null, opts = {}) {
  const s = suggestWeights(store, mode, baseWeights, opts);
  setModeWeights(store, mode, s.weights);
  return s;
}

/** Per-mode summary for UI badges. */
export function modeSummary(store) {
  return Object.entries(store.modes ?? {}).map(([mode, b]) => {
    const c = countKinds(b.decisions ?? []);
    return { mode, keeps: c.keep, drops: c.drop, excludes: c.exclude, weights: b.weights ?? {} };
  });
}

/** Tally decisions by kind (exclude is counted but never trains weights). */
export function countKinds(decisions = []) {
  const counts = { keep: 0, drop: 0, exclude: 0 };
  for (const d of decisions) if (d && d.kind in counts) counts[d.kind]++;
  return counts;
}

export function serializeLearning(store) {
  return JSON.stringify(store, null, 2);
}

export function deserializeLearning(json) {
  const doc = typeof json === 'string' ? JSON.parse(json) : json;
  if (!doc || typeof doc !== 'object') throw new LearningError('INVALID_JSON', '학습 기록 JSON이 아닙니다');
  return createLearningStore(doc);
}
