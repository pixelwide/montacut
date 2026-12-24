import { describe, expect, it } from 'vitest';
import {
  REVIEW_MODES,
  DEFAULT_AI_REVIEW_POLICY,
  normalizeReviewMode,
  listReviewModes,
  getReviewMode,
  estimateReviewTokens,
  selectAiCandidates,
  compareReviewTokens,
  stableStringify,
  buildReviewCacheKey,
  canReuseCachedReview,
  localFilterPass,
  splitByLocalFilter,
} from '../src/modules/ai-review-mode.mjs';

const FRAMES = [
  { id: 'f1', riskScore: 0.15 },
  { id: 'f2', riskScore: 0.95 },
  { id: 'f3', riskScore: 0.4 },
  { id: 'f4', riskScore: 0.8 },
  { id: 'f5', riskScore: 0.2 },
  { id: 'f6', riskScore: 0.7 },
];

describe('모드 정의', () => {
  it('3단계 모드를 순서대로 제공한다', () => {
    const modes = listReviewModes();
    expect(modes.map((m) => m.id)).toEqual(['full-ai', 'token-saver', 'local-only']);
    expect(modes.filter((m) => m.usesAi)).toHaveLength(2);
    expect(modes.find((m) => m.id === 'local-only').usesAi).toBe(false);
  });

  it('모드 정의는 동결되어 있다', () => {
    expect(Object.isFrozen(REVIEW_MODES)).toBe(true);
    expect(Object.isFrozen(DEFAULT_AI_REVIEW_POLICY)).toBe(true);
    expect(Object.isFrozen(listReviewModes()[0])).toBe(true);
  });

  it('별칭/대소문자/공백을 정규화한다', () => {
    expect(normalizeReviewMode('FULL_AI')).toBe(REVIEW_MODES.FULL_AI);
    expect(normalizeReviewMode('  전체 AI ')).toBe(REVIEW_MODES.FULL_AI);
    expect(normalizeReviewMode('토큰 절약')).toBe(REVIEW_MODES.TOKEN_SAVER);
    expect(normalizeReviewMode('local-only')).toBe(REVIEW_MODES.LOCAL_ONLY);
    expect(normalizeReviewMode({ id: 'full-ai' })).toBe(REVIEW_MODES.FULL_AI);
  });

  it('알 수 없는 모드는 토큰 절약으로 폴백한다', () => {
    expect(normalizeReviewMode('unknown-mode')).toBe(REVIEW_MODES.TOKEN_SAVER);
    expect(normalizeReviewMode(null)).toBe(REVIEW_MODES.TOKEN_SAVER);
    expect(normalizeReviewMode(42)).toBe(REVIEW_MODES.TOKEN_SAVER);
  });

  it('getReviewMode는 모드 정의를 반환한다', () => {
    expect(getReviewMode('local').label).toBe('로컬만 검수');
  });
});

describe('예상 토큰 추정', () => {
  const input = { frames: FRAMES, hardRules: 2, exportPresets: ['mp4', 'webm'] };

  it('로컬만 모드는 항상 0 토큰', () => {
    const est = estimateReviewTokens(REVIEW_MODES.LOCAL_ONLY, input);
    expect(est.usesAi).toBe(false);
    expect(est.estimatedTokens).toBe(0);
    expect(est.aiFrameCount).toBe(0);
    expect(est.localFrameCount).toBe(FRAMES.length);
  });

  it('전체 AI는 모든 프레임(상한)과 규칙/프리셋을 반영한다', () => {
    const est = estimateReviewTokens(REVIEW_MODES.FULL_AI, input);
    const { basePromptTokens, tokensPerFrame, tokensPerHardRule, tokensPerExportPreset } = DEFAULT_AI_REVIEW_POLICY;
    expect(est.aiFrameCount).toBe(FRAMES.length);
    expect(est.estimatedTokens)
      .toBe(basePromptTokens + 2 * tokensPerHardRule + 2 * tokensPerExportPreset + FRAMES.length * tokensPerFrame);
  });

  it('토큰 절약은 로컬 필터 통과 프레임만 상위 위험도 순으로 보낸다', () => {
    const est = estimateReviewTokens(REVIEW_MODES.TOKEN_SAVER, input);
    expect(est.aiFrameCount).toBe(DEFAULT_AI_REVIEW_POLICY.maxAiFrames);
    expect(est.localFrameCount).toBe(FRAMES.length - DEFAULT_AI_REVIEW_POLICY.maxAiFrames);
  });

  it('selectAiCandidates는 위험도 내림차순으로 정렬한다', () => {
    const picked = selectAiCandidates(FRAMES, { maxAiFrames: 3 });
    expect(picked.map((f) => f.id)).toEqual(['f2', 'f4', 'f6']);
  });

  it('토큰 절약은 전체 AI보다 적은 토큰을 추정한다', () => {
    const cmp = compareReviewTokens(REVIEW_MODES.FULL_AI, REVIEW_MODES.TOKEN_SAVER, input);
    expect(cmp.savedTokens).toBeGreaterThan(0);
    expect(cmp.savedRatio).toBeGreaterThan(0);
    expect(cmp.savedRatio).toBeLessThanOrEqual(1);
    const toLocal = compareReviewTokens(REVIEW_MODES.FULL_AI, REVIEW_MODES.LOCAL_ONLY, input);
    expect(toLocal.savedTokens).toBe(cmp.fromTokens);
    expect(toLocal.savedRatio).toBe(1);
  });

  it('프레임이 없어도 안전하다', () => {
    const est = estimateReviewTokens(REVIEW_MODES.TOKEN_SAVER, {});
    expect(est.aiFrameCount).toBe(0);
    expect(est.basis.baseTokens).toBe(DEFAULT_AI_REVIEW_POLICY.basePromptTokens);
  });

  it('정책을 주입하면 추정이 반영된다', () => {
    const est = estimateReviewTokens(REVIEW_MODES.FULL_AI, { frames: [FRAMES[0]] }, {
      basePromptTokens: 100, tokensPerFrame: 10,
    });
    expect(est.estimatedTokens).toBe(110);
  });
});

describe('해시 캐시 키', () => {
  it('stableStringify는 키 순서와 무관하게 같다', () => {
    expect(stableStringify({ b: 1, a: [2, { d: 3, c: 4 }] }))
      .toBe(stableStringify({ a: [2, { c: 4, d: 3 }], b: 1 }));
  });

  it('stableStringify는 순환 참조와 undefined/함수를 안전하게 처리한다', () => {
    const node = { a: 1 };
    node.self = node;
    node.fn = () => {};
    node.missing = undefined;
    const s = stableStringify(node);
    expect(s).toContain('circular');
    expect(s).not.toContain('fn');
    expect(s).not.toContain('missing');
  });

  it('같은 내용은 같은 키를 낸다', () => {
    const a = buildReviewCacheKey({ mode: 'token-saver', media: { w: 1920, h: 1080 }, frames: [{ id: 'f1' }] });
    const b = buildReviewCacheKey({ mode: 'TOKEN SAVER', frames: [{ id: 'f1' }], media: { h: 1080, w: 1920 } });
    expect(a.key).toBe(b.key);
    expect(a.hash).toHaveLength(16);
    expect(a.key).toContain('airev:token-saver:');
  });

  it('내용/모드가 다르면 키가 다르다', () => {
    const base = { media: { w: 1 }, frames: [{ id: 'f1' }] };
    const k1 = buildReviewCacheKey({ ...base, mode: 'token-saver' });
    const k2 = buildReviewCacheKey({ ...base, mode: 'full-ai' });
    const k3 = buildReviewCacheKey({ ...base, mode: 'token-saver', frames: [{ id: 'f2' }] });
    expect(k1.key).not.toBe(k2.key);
    expect(k1.key).not.toBe(k3.key);
  });
});

describe('캐시 재사용 판정', () => {
  const key = buildReviewCacheKey({ mode: 'token-saver', frames: [{ id: 'f1' }] }).key;

  it('같은 키면 재사용한다', () => {
    expect(canReuseCachedReview(key, { key })).toEqual({ reusable: true, reason: 'hit' });
  });

  it('키가 다르면 재사용하지 않는다', () => {
    expect(canReuseCachedReview(key, { key: 'airev:other' }))
      .toEqual({ reusable: false, reason: 'key-mismatch' });
  });

  it('캐시가 없으면 missing-cache', () => {
    expect(canReuseCachedReview(key, null).reason).toBe('missing-cache');
    expect(canReuseCachedReview('', { key }).reason).toBe('missing-cache');
  });

  it('만료 시각을 지나면 재사용하지 않는다', () => {
    const cached = { key, expiresAt: 1000 };
    expect(canReuseCachedReview(key, cached, { nowMs: 999 }).reusable).toBe(true);
    expect(canReuseCachedReview(key, cached, { nowMs: 1000 })).toEqual({ reusable: false, reason: 'expired' });
  });

  it('미디어 해시/프롬프트 버전이 바뀌면 재사용하지 않는다', () => {
    const cached = { key, mediaHash: 'm1', promptVersion: 2 };
    expect(canReuseCachedReview(key, cached, { expectedMediaHash: 'm2' }).reason).toBe('media-changed');
    expect(canReuseCachedReview(key, cached, { expectedPromptVersion: 3 }).reason).toBe('prompt-changed');
    expect(canReuseCachedReview(key, cached, { expectedMediaHash: 'm1', expectedPromptVersion: 2 }).reusable).toBe(true);
  });
});

describe('로컬 필터 통과 기준', () => {
  it('위험도/하드룰/이슈 중 하나라도 기준을 넘으면 통과', () => {
    expect(localFilterPass({ riskScore: 0.9 }).pass).toBe(true);
    expect(localFilterPass({ riskScore: 0.1 }).pass).toBe(false);
    expect(localFilterPass({ hardRuleViolations: 2 }).pass).toBe(true);
    expect(localFilterPass({ issues: 1 }).reasons).toContain('local-issues');
  });

  it('이슈가 상한을 넘으면 이슈 사유는 붙지 않는다', () => {
    const verdict = localFilterPass({ riskScore: 0, issues: 10 });
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons).not.toContain('local-issues');
  });

  it('후보가 없으면 통과하지 않는다', () => {
    expect(localFilterPass(null)).toEqual({ pass: false, score: 0, hardRuleScore: 0, reasons: ['no-candidate-data'] });
  });

  it('splitByLocalFilter는 입력 순서를 보존해 분할한다', () => {
    const split = splitByLocalFilter([
      { id: 'a', riskScore: 0.8 },
      { id: 'b', riskScore: 0.1 },
      { id: 'c', riskScore: 0.7 },
    ]);
    expect(split.passed.map((p) => p.id)).toEqual(['a', 'c']);
    expect(split.filtered.map((p) => p.id)).toEqual(['b']);
  });
});
