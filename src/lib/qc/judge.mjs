// Local QC verdict: applies a mode profile's thresholds/weights to a clip metric map.
// Decision is deterministic; every rejection carries a machine-readable reason code.

import { CHECKS } from './profiles.mjs';

export class JudgeError extends Error {
  constructor(code, message) { super(message); this.name = 'JudgeError'; this.code = code; }
}

/**
 * Penalty 0..1 for a metric against a threshold.
 * `dir` is the failure direction (`CHECKS[x].fail`): 'high' = the clip fails when the
 * metric exceeds the threshold (lower is better); 'low' = it fails when the metric
 * falls below the threshold (higher is better).
 */
function penalty(metric, threshold, dir, value) {
  if (!Number.isFinite(value) || !Number.isFinite(threshold)) return 0;
  const scale = Math.max(Math.abs(threshold), 1e-9);
  if (dir === 'high') { // fails when too high; threshold is max allowed
    if (value <= threshold) return 0;
    return clamp((value - threshold) / scale, 0, 1);
  }
  // fails when too low; threshold is min required
  if (value >= threshold) return 0;
  return clamp((threshold - value) / scale, 0, 1);
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/**
 * Evaluate a measured clip.
 * @param {object} measured measureClip() result ({metrics, ...})
 * @param {object} profile normalized profile
 * @param {object} opts { weightsOverride?, passScore? }
 */
export function judgeClip(measured, profile, opts = {}) {
  if (!profile || !Array.isArray(profile.checks)) throw new JudgeError('INVALID_PROFILE', '프로필이 필요합니다');
  const metrics = measured?.metrics ?? {};
  const th = profile.thresholds ?? {};
  const weights = { ...(profile.weights ?? {}), ...(opts.weightsOverride ?? {}) };
  const reasons = [];
  let penaltyTotal = 0;
  let weightTotal = 0;
  const perCheck = {};
  for (const checkId of profile.checks) {
    const def = CHECKS[checkId];
    if (!def) throw new JudgeError('UNKNOWN_CHECK', `알 수 없는 검수 항목: ${checkId}`);
    const w = Number.isFinite(weights[def.weightKey]) ? weights[def.weightKey] : 1;
    let p = 0;
    let value = metrics[def.metric];
    const limit = th[def.metric];
    if (checkId === 'exposure') {
      if (Number.isFinite(metrics.exposure)) {
        const lowT = th.exposure_low, highT = th.exposure_high;
        const pLow = Number.isFinite(lowT) ? penalty('exposure', lowT, 'low', metrics.exposure) : 0;
        const pHigh = Number.isFinite(highT) ? penalty('exposure', highT, 'high', metrics.exposure) : 0;
        p = Math.max(pLow, pHigh);
        perCheck[checkId] = { value: metrics.exposure, pass: p <= 0, penalty: p };
      }
    } else if (checkId === 'face') {
      const fr = metrics.face_ratio, sz = metrics.face_size;
      if (!Number.isFinite(fr)) { perCheck[checkId] = { value: null, pass: true, penalty: 0 }; continue; }
      // 얼굴이 전혀 없는 클립(풍경/인서트/사물 컷)은 하드 탈락 대신 경고로만 남긴다.
      const rawMiss = penalty('face_ratio', th.face_missing, 'low', fr);
      const pMiss = fr === 0 ? Math.min(rawMiss, 0.4) : rawMiss;
      const pSize = Number.isFinite(sz) ? penalty('face_size', th.face_size, 'high', sz) : 0;
      p = Math.max(pMiss, pSize);
      value = fr;
      perCheck[checkId] = { value: fr, face_size: sz, pass: p <= 0, penalty: p };
    } else if (checkId === 'audio' || checkId === 'lipsync' || checkId.startsWith('ai_lipsync')) {
      if (!Number.isFinite(value)) { perCheck[checkId] = { value: null, pass: true, penalty: 0 }; continue; }
      p = penalty(def.metric, limit, def.fail, value);
      perCheck[checkId] = { value, pass: p <= 0, penalty: p };
    } else {
      if (!Number.isFinite(value)) { perCheck[checkId] = { value: null, pass: true, penalty: 0 }; continue; }
      p = penalty(def.metric, limit, def.fail, value);
      perCheck[checkId] = { value, pass: p <= 0, penalty: p };
    }
    if (p > 0) {
      reasons.push({
        code: checkId.startsWith('ai_') ? `QC_${checkId.toUpperCase()}` : `QC_${checkId.toUpperCase()}`,
        check: checkId, title: def.title, metric: def.metric, value,
        threshold: checkId === 'face' ? th.face_missing : limit,
        severity: p >= 0.5 ? 'fail' : 'warn',
      });
    }
    penaltyTotal += p * w;
    weightTotal += w;
  }
  const penaltyScore = weightTotal > 0 ? penaltyTotal / weightTotal : 0;
  const score = clamp(1 - penaltyScore, 0, 1);
  const passScore = Number.isFinite(opts.passScore) ? opts.passScore : 0.7;
  const hardFail = reasons.some((r) => r.severity === 'fail');
  const passed = !hardFail && score >= passScore;
  return {
    clip_id: measured?.clip_id ?? null,
    mode: profile.name,
    score: Math.round(score * 1000) / 1000,
    passed,
    reasons,
    per_check: perCheck,
    pass_score: passScore,
  };
}

/** Judge every clip with one profile (order preserved). */
export function judgeBatch(clips, profile, opts = {}) {
  return clips.map((c) => judgeClip(c, profile, opts));
}
