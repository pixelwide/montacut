// Batch orchestration: hash cache, per-mode learning records, parallel run stats.
// Pure JS (no DOM); callers supply `measure(input)` so this works in browser and Node.

import { judgeClip } from './judge.mjs';

export class BatchError extends Error { constructor(code, message) { super(message); this.name = 'BatchError'; this.code = code; } }

/** 64-bit FNV-1a over 16 hex chars — cache key for a measure input (pixels + audio + config). */
export function fnv1a64Hex(str) {
  let h = 0xcbf29ce484222325n;
  const P = 0x100000001b3n;
  const M = 0xffffffffffffffffn;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i) & 0xff);
    h = (h * P) & M;
  }
  return h.toString(16).padStart(16, '0');
}

/** Cache key: clip content digest + measurement config + profile name + profile hash. */
export function cacheKey({ contentHash, configHash = '', profileName, profileHash }) {
  if (!contentHash) throw new BatchError('MISSING_HASH', 'contentHash가 필요합니다');
  return fnv1a64Hex(`${contentHash}|${configHash}|${profileName}|${profileHash ?? ''}`);
}

/** Stable digest of a profile's thresholds+weights so threshold edits invalidate cache entries. */
export function profileFingerprint(profile) {
  if (!profile) return '';
  const th = profile.thresholds ?? {};
  const wt = profile.weights ?? {};
  const parts = [
    profile.name,
    ...Object.keys(th).sort().map((k) => `${k}=${th[k]}`),
    ...Object.keys(wt).sort().map((k) => `w:${k}=${wt[k]}`),
    ...(profile.checks ?? []).slice().sort().join(','),
  ];
  return fnv1a64Hex(parts.join(';'));
}

/** In-memory cache wrapper; a real host persists `entries` to disk. */
export function createQcCache(entries = {}) {
  const store = { ...entries };
  return {
    entries: store,
    get(key) { return store[key] ?? null; },
    set(key, value) { store[key] = value; return value; },
    has(key) { return Object.prototype.hasOwnProperty.call(store, key); },
    size() { return Object.keys(store).length; },
  };
}

/**
 * Run QC on many clips with bounded concurrency + cache.
 * @param {object} p
 * @param {Array} p.clips [{clip_id, contentHash?, ...input}]
 * @param {object} p.profile normalized profile
 * @param {(clip: object) => Promise<object>} p.measure async measurement returning measureClip() shape
 * @param {object} p.cache createQcCache()
 * @param {number} p.concurrency default 4
 * @param {object} p.judgeOpts
 */
export async function runBatch({ clips, profile, measure, cache = createQcCache(), concurrency = 4, judgeOpts = {}, now = () => Date.now() }) {
  if (!Array.isArray(clips)) throw new BatchError('INVALID_CLIPS', 'clips 배열이 필요합니다');
  if (!profile || typeof profile !== 'object') throw new BatchError('INVALID_PROFILE', '프로필이 필요합니다');
  if (typeof measure !== 'function') throw new BatchError('INVALID_MEASURE', 'measure 함수가 필요합니다');
  const t0 = now();
  const fp = profileFingerprint(profile);
  const results = new Array(clips.length);
  const stats = { total: clips.length, cache_hits: 0, measured: 0, failed: 0, judged: 0 };
  let cursor = 0;
  const workers = new Array(Math.max(1, Math.min(concurrency, clips.length || 1))).fill(0).map(async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= clips.length) return;
      const clip = clips[idx];
      const id = clip.clip_id ?? `clip-${idx}`;
      try {
        const key = cacheKey({ contentHash: clip.contentHash ?? id, configHash: clip.configHash, profileName: profile.name, profileHash: fp });
        const present = cache.has ? cache.has(key) : Boolean(cache.get(key));
        let measured = present ? cache.get(key) : null;
        let cached = false;
        if (present && measured != null) { stats.cache_hits++; cached = true; }
        else {
          measured = await measure(clip);
          stats.measured++;
          cache.set(key, measured);
        }
        const verdict = judgeClip({ ...measured, clip_id: id }, profile, judgeOpts);
        stats.judged++;
        results[idx] = { clip_id: id, cache_key: key, cached, verdict, metrics: measured.metrics };
      } catch (err) {
        stats.failed++;
        results[idx] = { clip_id: id, error: String(err?.message ?? err), verdict: null, metrics: null };
      }
    }
  });
  await Promise.all(workers);
  const elapsed_ms = Math.max(0, now() - t0);
  return {
    mode: profile.name,
    profile_fingerprint: fp,
    results,
    stats: { ...stats, elapsed_ms, clips_per_sec: elapsed_ms > 0 ? Math.round((stats.total / elapsed_ms) * 10000) / 10 : null },
    cache_size: cache.size(),
  };
}

/** Local QC stage for AI review modes (p58): decides which clips are sent to the AI pass. */
export function planAiReviewPass({ aiMode, verdicts }) {
  const list = Array.isArray(verdicts) ? verdicts : [];
  const flagged = list.filter((v) => !v.passed);
  if (aiMode === 'local_only') return { mode: aiMode, local_verdicts: list, ai_targets: [], token_note: 'AI 호출 없음 (토큰 0)' };
  if (aiMode === 'token_saver') {
    const ai = list.filter((v) => v.passed).map((v) => v.clip_id);
    return {
      mode: aiMode, local_verdicts: list, ai_targets: ai,
      token_note: `로컬 탈락 ${flagged.length}개는 AI 호출 생략, 통과 ${ai.length}개만 AI 전달`,
      saved_calls: flagged.length,
    };
  }
  if (aiMode === 'full_ai') return { mode: aiMode, local_verdicts: list, ai_targets: list.map((v) => v.clip_id), token_note: '전체 AI 검수 + 로컬 사전 기준선' };
  throw new BatchError('UNKNOWN_AI_MODE', `알 수 없는 AI 검수 모드: ${aiMode}`);
}
