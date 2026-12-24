// 몬타컷 AI 검수 모드 코어 (의존성 없는 순수 ESM 모듈)
//
// 3단계 검수 모드(전체 AI / 토큰 절약 / 로컬만)를 정의하고,
// 모드별 예상 토큰을 추정하며, 결정적 해시 캐시 키와 재사용 판정,
// 로컬 필터 통과 기준을 순수 함수로 제공한다.
// 파일/네트워크/시계/환경 변수에 접근하지 않는다.

export const REVIEW_MODES = Object.freeze({
  FULL_AI: 'full-ai',
  TOKEN_SAVER: 'token-saver',
  LOCAL_ONLY: 'local-only',
});

export const DEFAULT_AI_REVIEW_POLICY = Object.freeze({
  basePromptTokens: 400,
  tokensPerFrame: 260,
  tokensPerHardRule: 45,
  tokensPerExportPreset: 90,
  maxAiFrames: 3,
  minHardRuleScore: 0.5,
  maxLocalIssues: 3,
  minFrameScoreForAi: 0.65,
  maxFullAiFrames: 24,
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function normalizePolicy(policy) {
  const merged = { ...DEFAULT_AI_REVIEW_POLICY, ...(policy || {}) };
  const n = (v, fallback) => (isNum(v) ? v : fallback);
  const clamp01 = (v, fallback) => Math.min(1, Math.max(0, n(v, fallback)));
  return {
    basePromptTokens: Math.max(0, Math.round(n(merged.basePromptTokens, 400))),
    tokensPerFrame: Math.max(0, Math.round(n(merged.tokensPerFrame, 260))),
    tokensPerHardRule: Math.max(0, Math.round(n(merged.tokensPerHardRule, 45))),
    tokensPerExportPreset: Math.max(0, Math.round(n(merged.tokensPerExportPreset, 90))),
    maxAiFrames: Math.max(0, Math.round(n(merged.maxAiFrames, 3))),
    minHardRuleScore: clamp01(merged.minHardRuleScore, 0.5),
    maxLocalIssues: Math.max(0, Math.round(n(merged.maxLocalIssues, 3))),
    minFrameScoreForAi: clamp01(merged.minFrameScoreForAi, 0.65),
    maxFullAiFrames: Math.max(0, Math.round(n(merged.maxFullAiFrames, 24))),
  };
}

// ─────────────────────────── 모드 정의 ───────────────────────────

const MODE_SPECS = Object.freeze({
  [REVIEW_MODES.FULL_AI]: Object.freeze({
    id: REVIEW_MODES.FULL_AI,
    label: '전체 AI 검수',
    usesAi: true,
    localFilterOnly: false,
    sendsAllFrames: true,
    description: '모든 프레임과 규칙을 AI로 검수한다. 품질 우선, 토큰 사용 최대.',
  }),
  [REVIEW_MODES.TOKEN_SAVER]: Object.freeze({
    id: REVIEW_MODES.TOKEN_SAVER,
    label: '토큰 절약 검수',
    usesAi: true,
    localFilterOnly: true,
    sendsAllFrames: false,
    description: '로컬 필터로 후보 프레임만 고르고 위험도 상위 프레임만 AI로 검수한다.',
  }),
  [REVIEW_MODES.LOCAL_ONLY]: Object.freeze({
    id: REVIEW_MODES.LOCAL_ONLY,
    label: '로컬만 검수',
    usesAi: false,
    localFilterOnly: true,
    sendsAllFrames: false,
    description: 'AI 호출 없이 로컬 규칙/필터만으로 검수한다. 토큰 0.',
  }),
});

const MODE_ORDER = Object.freeze([REVIEW_MODES.FULL_AI, REVIEW_MODES.TOKEN_SAVER, REVIEW_MODES.LOCAL_ONLY]);

const ALIAS_GROUPS = Object.freeze([
  [REVIEW_MODES.FULL_AI, ['full', 'fullai', 'full-ai', 'full_ai', 'thorough', '전체', '전체ai', '전체-ai', '정밀']],
  [REVIEW_MODES.TOKEN_SAVER, ['token-saver', 'tokensaver', 'token_saver', 'standard', '토큰절약', '토큰-절약', '절약', '기본']],
  [REVIEW_MODES.LOCAL_ONLY, ['local', 'localonly', 'local-only', 'local_only', 'off', '로컬', '로컬만', '꺼짐']],
]);

const ALIAS_MAP = new Map();
for (const [id, words] of ALIAS_GROUPS) {
  for (const w of words) ALIAS_MAP.set(w, id);
}

export function normalizeReviewMode(mode) {
  if (mode === null || mode === undefined) return REVIEW_MODES.TOKEN_SAVER;
  if (typeof mode === 'object' && typeof mode.id === 'string') {
    return normalizeReviewMode(mode.id);
  }
  if (typeof mode !== 'string') return REVIEW_MODES.TOKEN_SAVER;
  const key = mode.trim().toLowerCase().replace(/\s+/g, '-').replace(/-+/g, '-');
  if (MODE_SPECS[key]) return key;
  if (ALIAS_MAP.has(key)) return ALIAS_MAP.get(key);
  return REVIEW_MODES.TOKEN_SAVER;
}

export function listReviewModes() {
  return MODE_ORDER.map((id) => MODE_SPECS[id]);
}

export function getReviewMode(mode) {
  return MODE_SPECS[normalizeReviewMode(mode)];
}

// ─────────────────────────── 예상 토큰 추정 ───────────────────────────

function countOf(value) {
  if (Array.isArray(value)) return value.length;
  if (isNum(value)) return Math.max(0, Math.round(value));
  return 0;
}

function frameEntries(input) {
  const frames = Array.isArray(input?.frames) ? input.frames : [];
  return frames
    .map((f, index) => {
      const raw = isNum(f?.riskScore) ? f.riskScore : isNum(f?.score) ? f.score : 0;
      return { id: f?.id ?? `frame-${index}`, index, riskScore: Math.min(1, Math.max(0, raw)) };
    })
    .sort((a, b) => (b.riskScore - a.riskScore) || (a.index - b.index));
}

export function selectAiCandidates(entries, policy = null) {
  const config = normalizePolicy(policy);
  const ordered = Array.isArray(entries) ? entries : [];
  return ordered
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => localFilterPass(entry, config).pass)
    .sort((a, b) => {
      const risk = (item) => {
        const raw = isNum(item?.riskScore) ? item.riskScore : isNum(item?.score) ? item.score : 0;
        return Math.min(1, Math.max(0, raw));
      };
      return (risk(b.entry) - risk(a.entry)) || (a.index - b.index);
    })
    .slice(0, config.maxAiFrames)
    .map(({ entry }) => entry);
}

export function estimateReviewTokens(mode, input = {}, policy = null) {
  const config = normalizePolicy(policy);
  const spec = getReviewMode(mode);
  const entries = frameEntries(input);
  const frameCount = entries.length;
  const hardRuleCount = countOf(input?.hardRules);
  const exportPresetCount = countOf(input?.exportPresets);

  const baseTokens = config.basePromptTokens
    + hardRuleCount * config.tokensPerHardRule
    + exportPresetCount * config.tokensPerExportPreset;

  if (!spec.usesAi) {
    return {
      mode: spec.id,
      usesAi: false,
      estimatedTokens: 0,
      aiFrameCount: 0,
      localFrameCount: frameCount,
      basis: { frameCount, hardRuleCount, exportPresetCount, baseTokens },
    };
  }

  const aiFrameCount = spec.sendsAllFrames
    ? Math.min(frameCount, config.maxFullAiFrames)
    : selectAiCandidates(entries, config).length;

  return {
    mode: spec.id,
    usesAi: true,
    estimatedTokens: baseTokens + aiFrameCount * config.tokensPerFrame,
    aiFrameCount,
    localFrameCount: frameCount - aiFrameCount,
    basis: { frameCount, hardRuleCount, exportPresetCount, baseTokens },
  };
}

export function compareReviewTokens(fromMode, toMode, input = {}, policy = null) {
  const from = estimateReviewTokens(fromMode, input, policy);
  const to = estimateReviewTokens(toMode, input, policy);
  const saved = from.estimatedTokens - to.estimatedTokens;
  return {
    from: from.mode,
    to: to.mode,
    fromTokens: from.estimatedTokens,
    toTokens: to.estimatedTokens,
    savedTokens: saved,
    savedRatio: from.estimatedTokens > 0 ? saved / from.estimatedTokens : 0,
  };
}

// ─────────────────────────── 해시 캐시 키 ───────────────────────────

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function stableStringify(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return 'null';
  const t = typeof value;
  if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (t === 'string' || t === 'boolean') return JSON.stringify(value);
  if (t === 'bigint') return JSON.stringify(value.toString());
  if (t === 'function' || t === 'symbol') return 'null';
  if (t === 'object') {
    if (seen.has(value)) return '"[circular]"';
    seen.add(value);
    let out;
    if (Array.isArray(value)) {
      out = `[${value.map((item) => stableStringify(item, seen)).join(',')}]`;
    } else {
      const keys = Object.keys(value).sort();
      const parts = keys
        .filter((k) => typeof value[k] !== 'function' && typeof value[k] !== 'symbol' && value[k] !== undefined)
        .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k], seen)}`);
      out = `{${parts.join(',')}}`;
    }
    seen.delete(value);
    return out;
  }
  return 'null';
}

export function buildReviewCacheKey(parts = {}) {
  const normalized = {
    mode: normalizeReviewMode(parts.mode),
    promptVersion: parts.promptVersion ?? 1,
    media: parts.media ?? null,
    frames: parts.frames ?? [],
    rules: parts.rules ?? [],
    exportPresets: parts.exportPresets ?? [],
    policy: normalizePolicy(parts.policy),
  };
  const serialized = stableStringify(normalized);
  const h1 = fnv1a32(serialized).toString(16).padStart(8, '0');
  const h2 = fnv1a32(`${serialized}#salt`).toString(16).padStart(8, '0');
  const hash = `${h1}${h2}`;
  return { key: `airev:${normalized.mode}:${hash}`, hash, serialized };
}

export function canReuseCachedReview(cacheKeyOrKey, cached, options = {}) {
  const requested = typeof cacheKeyOrKey === 'string' ? cacheKeyOrKey : cacheKeyOrKey?.key;
  if (!requested || !cached || typeof cached !== 'object') {
    return { reusable: false, reason: 'missing-cache' };
  }
  if (cached.key !== requested) {
    return { reusable: false, reason: 'key-mismatch' };
  }
  if (isNum(options.nowMs) && isNum(cached.expiresAt) && cached.expiresAt <= options.nowMs) {
    return { reusable: false, reason: 'expired' };
  }
  if (options.expectedMediaHash && cached.mediaHash !== options.expectedMediaHash) {
    return { reusable: false, reason: 'media-changed' };
  }
  if (isNum(options.expectedPromptVersion) && cached.promptVersion !== options.expectedPromptVersion) {
    return { reusable: false, reason: 'prompt-changed' };
  }
  return { reusable: true, reason: 'hit' };
}

// ─────────────────────────── 로컬 필터 통과 기준 ───────────────────────────

export function localFilterPass(candidate, policy = null) {
  const config = normalizePolicy(policy);
  if (!candidate || typeof candidate !== 'object') {
    return { pass: false, score: 0, hardRuleScore: 0, reasons: ['no-candidate-data'] };
  }
  const raw = isNum(candidate.riskScore) ? candidate.riskScore
    : isNum(candidate.score) ? candidate.score : 0;
  const score = Math.min(1, Math.max(0, raw));
  const hardRuleScore = isNum(candidate.hardRuleScore)
    ? Math.min(1, Math.max(0, candidate.hardRuleScore))
    : Math.min(1, score + countOf(candidate.hardRuleViolations) * 0.25);
  const issues = countOf(candidate.issues);

  const reasons = [];
  if (hardRuleScore >= config.minHardRuleScore) reasons.push('hard-rule');
  if (score >= config.minFrameScoreForAi) reasons.push('risk-score');
  if (issues > 0 && issues <= config.maxLocalIssues) reasons.push('local-issues');

  return { pass: reasons.length > 0, score, hardRuleScore, reasons };
}

export function splitByLocalFilter(candidates, policy = null) {
  const config = normalizePolicy(policy);
  const list = Array.isArray(candidates) ? candidates : [];
  const passed = [];
  const filtered = [];
  list.forEach((c, index) => {
    const verdict = localFilterPass(c, config);
    const item = { id: c?.id ?? `frame-${index}`, index, verdict };
    if (verdict.pass) passed.push(item);
    else filtered.push(item);
  });
  return { passed, filtered };
}
