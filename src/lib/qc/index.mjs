// MontaCut local QC engine public surface (token-free numeric review).
export * from './measure.mjs';
export * from './metrics.mjs';
export * from './profiles.mjs';
export * from './judge.mjs';
export * from './batch.mjs';
export * from './learning.mjs';

import { judgeClip } from './judge.mjs';
import { measureClip } from './metrics.mjs';
import { resolveProfile } from './profiles.mjs';
import { recordDecision, applySuggestedWeights } from './learning.mjs';

export const QC_ENGINE_VERSION = '1.0.1';

/** Module-level health flags: the decode path needs ffmpeg/ffprobe on PATH (no network, no tokens). */
export const QC_ENGINE_CAPS = Object.freeze({
  measure: true,
  decode: true,
  cacheKeys: ['contentHash', 'statKey', 'configHash', 'profileHash'],
  version: QC_ENGINE_VERSION,
});

/**
 * One-call QC for an AI editor recipe: measure + judge + optionally record the user's decision.
 * @param {object} p {clip, mode|customProfile, profileName, weightsOverride, learning?, decision?}
 */
export function reviewClip(p) {
  const profile = p.customProfile
    ? p.customProfile
    : resolveProfile(p.profileName ?? p.mode ?? 'music_video', p.customProfiles ?? []);
  const measured = p.metrics ? { clip_id: p.clip?.clip_id, metrics: p.metrics } : measureClip(p.clip, p.config ?? {});
  const weights = p.learning ? (p.learning.modes?.[profile.name]?.weights ?? null) : null;
  const verdict = judgeClip(measured, profile, { weightsOverride: { ...(weights ?? {}), ...(p.weightsOverride ?? {}) }, passScore: p.passScore });
  if (p.learning && p.decision) {
    recordDecision(p.learning, {
      mode: profile.name, clip_id: measured.clip_id ?? p.clip?.clip_id, kind: p.decision,
      reasons: verdict.reasons.map((r) => r.code), score: verdict.score, verdict_reasons: verdict.passed ? [] : verdict.reasons.map((r) => r.code),
    });
  }
  return { mode: profile.name, measured, verdict };
}

/** Apply collected decisions to the mode weights (explicit user action). */
export function trainMode(learning, mode, opts = {}) {
  return applySuggestedWeights(learning, mode, opts.baseWeights ?? null, opts);
}
