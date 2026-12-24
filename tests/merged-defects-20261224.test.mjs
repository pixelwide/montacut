import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeReviewMode,
  selectAiCandidates,
  stableStringify,
  canReuseCachedReview,
  buildReviewCacheKey,
  localFilterPass,
} from '../src/modules/ai-review-mode.mjs';
import { getFont } from '../src/modules/subtitle-style.mjs';
import { buildAssetPreviewUrl } from '../src/lib/editor/mediaPreview.ts';
import { resolveCanvasSize } from '../src/modules/preview-safe-area-guide.mjs';
import {
  toCodepointSet,
  fromCmapDump,
  coverageReport,
  buildSampleCodepoints,
} from '../scripts/monta-prep-fontglyph/glyph-coverage.mjs';
import {
  createFftCacheKey,
  getCacheKeyParts,
  applyCacheInvalidationPolicy,
} from '../src/modules/fft-supply-contract.mjs';
import {
  mergeDuplicateMarkers,
  validateChapterMarkers,
} from '../src/modules/marker-chapter-ui.mjs';

test('aireview: selectAiCandidates sorts passing frames by risk descending', () => {
  const frames = [
    { id: 'low', riskScore: 0.2 },
    { id: 'mid', riskScore: 0.7 },
    { id: 'high', riskScore: 0.95 },
    { id: 'second', riskScore: 0.8 },
  ];
  const picked = selectAiCandidates(frames, { maxAiFrames: 2 });
  assert.deepEqual(picked.map((f) => f.id), ['high', 'second']);
  // Input order must not leak through when risk differs.
  const reversed = [...frames].reverse();
  assert.deepEqual(selectAiCandidates(reversed, { maxAiFrames: 2 }).map((f) => f.id), ['high', 'second']);
});

test('aireview: stableStringify does not mislabel shared non-circular references as circular', () => {
  const shared = { b: 2, a: 1 };
  const withShared = { first: shared, second: shared };
  const withCopies = { first: { a: 1, b: 2 }, second: { a: 1, b: 2 } };
  assert.equal(stableStringify(withShared), stableStringify(withCopies));
  assert.ok(!stableStringify(withShared).includes('circular'));
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  assert.ok(stableStringify(cyclic).includes('circular'));
});

test('aireview: cache reuse rejects missing media hash / prompt version when expected', () => {
  const key = buildReviewCacheKey({ mode: 'token-saver', frames: [{ id: 'f1' }] }).key;
  assert.equal(
    canReuseCachedReview(key, { key }, { expectedMediaHash: 'm1' }).reason,
    'media-changed'
  );
  assert.equal(
    canReuseCachedReview(key, { key }, { expectedPromptVersion: 2 }).reason,
    'prompt-changed'
  );
  assert.equal(
    canReuseCachedReview(key, { key, mediaHash: 'm1', promptVersion: 2 }, {
      expectedMediaHash: 'm1',
      expectedPromptVersion: 2,
    }).reusable,
    true
  );
});

test('aireview: design-doc mode aliases normalize to implementation modes', () => {
  assert.equal(normalizeReviewMode('thorough'), 'full-ai');
  assert.equal(normalizeReviewMode('standard'), 'token-saver');
  assert.equal(normalizeReviewMode('off'), 'local-only');
});

test('aireview: policy score thresholds are clamped to 0..1', () => {
  assert.equal(localFilterPass({ riskScore: 0.1, hardRuleScore: 0 }, { minFrameScoreForAi: -5 }).pass, true);
  assert.equal(localFilterPass({ riskScore: 0.9, hardRuleScore: 0 }, { minFrameScoreForAi: 5 }).pass, false);
});

test('subtitle-style: font id lookup is case/whitespace insensitive', () => {
  assert.equal(getFont('NOTO-SANS-KR')?.id, 'noto-sans-kr');
  assert.equal(getFont('  Noto-Sans-KR  ')?.id, 'noto-sans-kr');
});

test('mediaPreview: asset preview URL normalizes Windows separators', () => {
  assert.equal(
    buildAssetPreviewUrl('clips\\part-1\\모라 가창.mp4'),
    '/media/clips/part-1/%EB%AA%A8%EB%9D%BC%20%EA%B0%80%EC%B0%BD.mp4'
  );
});

test('safe-area: aspectRatio preset object resolves to the same preset pixels', () => {
  for (const preset of ['16:9', '9:16', '1:1', '4:3']) {
    const direct = resolveCanvasSize(preset);
    const viaObject = resolveCanvasSize({ aspectRatio: preset });
    assert.equal(viaObject.width, direct.width, preset);
    assert.equal(viaObject.height, direct.height, preset);
  }
});

test('glyph: plain hex-looking text is treated as literal characters', () => {
  assert.deepEqual([...toCodepointSet('A')], [0x41]);
  assert.deepEqual([...toCodepointSet('face')], [0x66, 0x61, 0x63, 0x65]);
  assert.deepEqual([...toCodepointSet('123')], [0x31, 0x32, 0x33]);
  assert.deepEqual([...fromCmapDump({ chars: 'face' })].sort((a, b) => a - b), [0x61, 0x63, 0x65, 0x66]);
  // Existing explicit hex/range syntax still works.
  assert.ok(toCodepointSet('AC00-D7A3 30 U+0021').has(0xac00));
  assert.ok(toCodepointSet('AC00-D7A3 30 U+0021').has(0x30));
});

test('glyph: array string entries accept literal text as documented', () => {
  assert.deepEqual([...toCodepointSet(['가나다'])], [0xac00, 0xb098, 0xb2e4]);
  const report = coverageReport(toCodepointSet(['가나다']), { sets: ['hangulSyllables'] });
  assert.equal(report.categories[0].covered, 1); // 가
  assert.ok(buildSampleCodepoints().includes(0xac00));
});

test('fft: parsed cache key channelIndex is numeric and matches invalidation', () => {
  const key = createFftCacheKey({
    asset: { assetId: 'a', sampleRate: 48000, channels: 2, version: '1' },
    request: { assetId: 'a', channelIndex: 1, startSample: 0, frameCount: 512 },
  });
  const parts = getCacheKeyParts(key);
  assert.equal(parts.channelIndex, 1);
  assert.equal(typeof parts.channelIndex, 'number');
});

test('fft: invalidation policy validates maxEntries on direct policy objects', () => {
  const key = createFftCacheKey({
    asset: { assetId: 'a', sampleRate: 48000, channels: 1, version: '1' },
    request: { assetId: 'a' },
  });
  const context = { asset: { assetId: 'a', sampleRate: 48000, channels: 1, version: '1' } };
  assert.throws(() => applyCacheInvalidationPolicy([key], context, { maxEntries: 0 }), RangeError);
});

test('marker: validateChapterMarkers detects overlap with a non-adjacent earlier chapter', () => {
  const result = validateChapterMarkers([
    { start: 0, end: 100, label: 'Long' },
    { start: 20, end: 30, label: 'Inner' },
    { start: 40, end: 50, label: 'StillInsideLong' },
  ], { duration: 120, minChapterLength: 1, minChapters: 3 });
  const overlaps = result.issues.filter((i) => i.code === 'overlap');
  assert.ok(overlaps.length >= 2);
  assert.ok(overlaps.some((i) => i.index === 3 && i.previousIndex === 1));
});

test('marker: mergeDuplicateMarkers does not mutate input mergedIds arrays', () => {
  const input = [
    { id: 'a', type: 'point', time: 5, kind: 'chapter', mergedIds: ['a'] },
    { id: 'b', type: 'point', time: 5, kind: 'chapter', mergedIds: ['b'] },
  ];
  const snapshot = JSON.stringify(input);
  const merged = mergeDuplicateMarkers(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(merged[0].mergedIds, ['a', 'b']);
});
