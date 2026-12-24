import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validatePcmProvider,
  validatePcmRequest,
  normalizeAnalysisParams,
  createFftCacheKey,
  getCacheKeyParts,
  shouldInvalidateCacheEntry,
  resolveCacheEntry,
  createCacheInvalidationPolicy,
  applyCacheInvalidationPolicy,
} from '../src/modules/fft-supply-contract.mjs';

const baseAsset = {
  assetId: 'asset-1',
  sampleRate: 48000,
  channels: 2,
  version: '3',
  contentHash: 'abc123',
};

const baseRequest = {
  assetId: 'asset-1',
  channelIndex: 0,
  startSample: 0,
  frameCount: 2048,
};

const baseParams = { windowSize: 2048, hopSize: 512, window: 'hann' };

test('validatePcmProvider: accepts and normalizes a valid provider', () => {
  assert.deepEqual(validatePcmProvider(baseAsset), {
    assetId: 'asset-1',
    sampleRate: 48000,
    channels: 2,
    version: '3',
    contentHash: 'abc123',
  });
  // aliases: hash, numeric version, channel buffer array
  const aliased = validatePcmProvider({
    assetId: 'a',
    sampleRate: 44100,
    channels: [new Float32Array(4), new Float32Array(4)],
    hash: 'h1',
    version: 7,
  });
  assert.equal(aliased.contentHash, 'h1');
  assert.equal(aliased.version, '7');
  assert.equal(aliased.channels, 2);
});

test('validatePcmProvider: rejects incomplete or inconsistent providers', () => {
  assert.throws(() => validatePcmProvider(null), TypeError);
  assert.throws(() => validatePcmProvider('x'), TypeError);
  assert.throws(() => validatePcmProvider({ ...baseAsset, assetId: '' }), TypeError);
  assert.throws(() => validatePcmProvider({ ...baseAsset, sampleRate: 0 }), RangeError);
  assert.throws(() => validatePcmProvider({ ...baseAsset, sampleRate: NaN }), TypeError);
  assert.throws(() => validatePcmProvider({ ...baseAsset, channels: 0 }), RangeError);
  assert.throws(() => validatePcmProvider({ ...baseAsset, channels: 1.5 }), RangeError);
  assert.throws(() => validatePcmProvider({ ...baseAsset, channels: [] }), RangeError);
  // must carry version or hash
  assert.throws(() => validatePcmProvider({ assetId: 'a', sampleRate: 48000, channels: 1 }), RangeError);
  assert.throws(
    () => validatePcmProvider({ ...baseAsset, hash: 'other' }),
    RangeError,
  );
});

test('validatePcmRequest: normalizes defaults and rejects invalid ranges', () => {
  assert.deepEqual(validatePcmRequest({ assetId: 'asset-1' }), {
    assetId: 'asset-1',
    channelIndex: null,
    startSample: 0,
    frameCount: null,
  });
  assert.throws(() => validatePcmRequest(null), TypeError);
  assert.throws(() => validatePcmRequest({ assetId: '' }), TypeError);
  assert.throws(() => validatePcmRequest({ assetId: 'a', channelIndex: -1 }), RangeError);
  assert.throws(() => validatePcmRequest({ assetId: 'a', startSample: 1.2 }), RangeError);
  assert.throws(() => validatePcmRequest({ assetId: 'a', frameCount: 0 }), RangeError);
});

test('normalizeAnalysisParams: applies defaults and rejects bad params', () => {
  const defaults = normalizeAnalysisParams();
  assert.deepEqual(defaults, {
    windowSize: 2048,
    hopSize: 512,
    window: 'hann',
    scale: 'linear',
    normalize: false,
    smoothing: 0,
  });
  assert.deepEqual(normalizeAnalysisParams({}), defaults);
  assert.deepEqual(normalizeAnalysisParams(baseParams), defaults);
  assert.throws(() => normalizeAnalysisParams('bad'), TypeError);
  assert.throws(() => normalizeAnalysisParams({ windowSize: 1024, hopSize: 2048 }), RangeError);
  assert.throws(() => normalizeAnalysisParams({ windowSize: 0 }), RangeError);
  assert.throws(() => normalizeAnalysisParams({ normalize: 'yes' }), TypeError);
  assert.throws(() => normalizeAnalysisParams({ smoothing: -1 }), RangeError);
});

test('createFftCacheKey: is deterministic and order-independent for params', () => {
  const keyA = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: baseParams });
  const keyB = createFftCacheKey({
    asset: { ...baseAsset },
    request: { ...baseRequest },
    params: { window: 'hann', hopSize: 512, windowSize: 2048 },
  });
  assert.equal(keyA, keyB);
  // defaults equal explicit defaults
  const keyC = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: {} });
  assert.equal(keyC, createFftCacheKey({ asset: baseAsset, request: baseRequest }));
});

test('createFftCacheKey: changes with asset version, hash, format and params', () => {
  const base = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: baseParams });
  const versionBumped = createFftCacheKey({
    asset: { ...baseAsset, version: '4' },
    request: baseRequest,
    params: baseParams,
  });
  const hashBumped = createFftCacheKey({
    asset: { ...baseAsset, contentHash: 'def456' },
    request: baseRequest,
    params: baseParams,
  });
  const sampleRateChanged = createFftCacheKey({
    asset: { ...baseAsset, sampleRate: 44100 },
    request: baseRequest,
    params: baseParams,
  });
  const paramsChanged = createFftCacheKey({
    asset: baseAsset,
    request: baseRequest,
    params: { ...baseParams, windowSize: 4096, hopSize: 1024 },
  });
  const rangeChanged = createFftCacheKey({
    asset: baseAsset,
    request: { ...baseRequest, startSample: 512 },
    params: baseParams,
  });
  for (const other of [versionBumped, hashBumped, sampleRateChanged, paramsChanged, rangeChanged]) {
    assert.notEqual(base, other);
  }
});

test('createFftCacheKey: rejects mismatched request asset and out-of-range channel', () => {
  assert.throws(
    () => createFftCacheKey({ asset: baseAsset, request: { ...baseRequest, assetId: 'other' }, params: baseParams }),
    RangeError,
  );
  assert.throws(
    () => createFftCacheKey({ asset: baseAsset, request: { ...baseRequest, channelIndex: 2 }, params: baseParams }),
    RangeError,
  );
  assert.throws(() => createFftCacheKey(null), TypeError);
});

test('getCacheKeyParts: round-trips a generated key', () => {
  const key = createFftCacheKey({
    asset: baseAsset,
    request: { ...baseRequest, channelIndex: null, frameCount: null },
    params: baseParams,
  });
  const parts = getCacheKeyParts(key);
  assert.equal(parts.assetId, 'asset-1');
  assert.equal(parts.assetVersion, '3');
  assert.equal(parts.contentHash, 'abc123');
  assert.equal(parts.sampleRate, 48000);
  assert.equal(parts.channels, 2);
  assert.equal(parts.channelIndex, null);
  assert.equal(parts.range, 'full');
  assert.match(parts.paramDigest, /^[0-9a-f]{16}$/);
  assert.throws(() => getCacheKeyParts('not-a-key'), RangeError);
  assert.throws(() => getCacheKeyParts(''), TypeError);
});

test('shouldInvalidateCacheEntry: valid entry reports no invalidation', () => {
  const key = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: baseParams });
  const verdict = shouldInvalidateCacheEntry(key, {
    asset: baseAsset,
    request: baseRequest,
    params: baseParams,
  });
  assert.equal(verdict.invalidate, false);
  assert.deepEqual(verdict.reasons, []);
  // object entries with .key are accepted too
  const objectVerdict = shouldInvalidateCacheEntry({ key, result: [1, 2] }, { asset: baseAsset });
  assert.equal(objectVerdict.invalidate, false);
});

test('shouldInvalidateCacheEntry: reports reasons for each stale dimension', () => {
  const key = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: baseParams });

  const versionVerdict = shouldInvalidateCacheEntry(key, {
    asset: { ...baseAsset, version: '4' },
    request: baseRequest,
    params: baseParams,
  });
  assert.equal(versionVerdict.invalidate, true);
  assert.deepEqual(versionVerdict.reasons, ['version-changed']);

  const hashVerdict = shouldInvalidateCacheEntry(key, {
    asset: { ...baseAsset, contentHash: 'def456' },
    request: baseRequest,
    params: baseParams,
  });
  assert.deepEqual(hashVerdict.reasons, ['hash-changed']);

  const paramsVerdict = shouldInvalidateCacheEntry(key, {
    asset: baseAsset,
    request: baseRequest,
    params: { ...baseParams, scale: 'db' },
  });
  assert.deepEqual(paramsVerdict.reasons, ['params-changed']);

  const rangeVerdict = shouldInvalidateCacheEntry(key, {
    asset: baseAsset,
    request: { ...baseRequest, startSample: 1024 },
    params: baseParams,
  });
  assert.deepEqual(rangeVerdict.reasons, ['range-changed']);

  const formatVerdict = shouldInvalidateCacheEntry(key, {
    asset: { ...baseAsset, sampleRate: 44100, channels: 1 },
  });
  assert.equal(formatVerdict.invalidate, true);
  assert.ok(formatVerdict.reasons.includes('sample-rate-changed'));
  assert.ok(formatVerdict.reasons.includes('channel-count-changed'));
});

test('resolveCacheEntry: hit on matching entry, miss after asset change', () => {
  const key = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: baseParams });
  const entries = [{ key, result: 'fft-result' }];
  const context = { asset: baseAsset, request: baseRequest, params: baseParams };

  const hit = resolveCacheEntry(entries, context);
  assert.equal(hit.hit, true);
  assert.equal(hit.entry.result, 'fft-result');

  const miss = resolveCacheEntry(entries, {
    asset: { ...baseAsset, version: '9' },
    request: baseRequest,
    params: baseParams,
  });
  assert.equal(miss.hit, false);
  assert.equal(miss.entry, null);
  assert.deepEqual(miss.reasons, ['miss']);

  // context without request/params falls back to validity scan
  const looseHit = resolveCacheEntry(entries, { asset: baseAsset });
  assert.equal(looseHit.hit, true);
  assert.throws(() => resolveCacheEntry(null, context), TypeError);
});

test('createCacheInvalidationPolicy: defaults and validation', () => {
  const policy = createCacheInvalidationPolicy();
  assert.deepEqual(policy, {
    namespace: 'fft',
    maxEntries: 64,
    compareParams: true,
    compareVersion: true,
    compareHash: true,
  });
  assert.equal(createCacheInvalidationPolicy({ maxEntries: 2, compareParams: false }).compareParams, false);
  assert.throws(() => createCacheInvalidationPolicy({ maxEntries: 0 }), RangeError);
  assert.throws(() => createCacheInvalidationPolicy({ namespace: '' }), TypeError);
  assert.throws(() => createCacheInvalidationPolicy('x'), TypeError);
});

test('applyCacheInvalidationPolicy: keeps fresh entries and evicts stale ones with reasons', () => {
  const freshKey = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: baseParams });
  const staleVersionKey = createFftCacheKey({
    asset: { ...baseAsset, version: '1' },
    request: baseRequest,
    params: baseParams,
  });
  const entries = [freshKey, staleVersionKey, 'garbage'];
  const result = applyCacheInvalidationPolicy(entries, {
    asset: baseAsset,
    request: baseRequest,
    params: baseParams,
  });
  assert.deepEqual(result.keep, [freshKey]);
  assert.deepEqual(result.evict, [
    { entry: staleVersionKey, reasons: ['version-changed'] },
    { entry: 'garbage', reasons: ['invalid-key'] },
  ]);
});

test('applyCacheInvalidationPolicy: enforces capacity and honors comparison toggles', () => {
  const keys = ['1', '2', '3'].map((version) =>
    createFftCacheKey({
      asset: { ...baseAsset, version },
      request: baseRequest,
      params: baseParams,
    }),
  );
  const context = { asset: { ...baseAsset, version: '3' }, request: baseRequest, params: baseParams };

  // capacity drops oldest first
  const capped = applyCacheInvalidationPolicy(keys, context, createCacheInvalidationPolicy({ maxEntries: 1 }));
  assert.equal(capped.keep.length, 1);
  assert.deepEqual(capped.evict.map((item) => item.reasons), [['version-changed'], ['version-changed']]);

  // ignoring version keeps all three, then capacity still trims
  const ignored = applyCacheInvalidationPolicy(
    keys,
    context,
    createCacheInvalidationPolicy({ compareVersion: false, maxEntries: 3 }),
  );
  assert.deepEqual(ignored.keep, keys);
  assert.deepEqual(ignored.evict, []);

  // ignoring params keeps a params-changed entry
  const paramKey = createFftCacheKey({ asset: baseAsset, request: baseRequest, params: { scale: 'db' } });
  const paramsIgnored = applyCacheInvalidationPolicy(
    [paramKey],
    { asset: baseAsset, request: baseRequest, params: baseParams },
    createCacheInvalidationPolicy({ compareParams: false }),
  );
  assert.deepEqual(paramsIgnored.keep, [paramKey]);

  assert.throws(() => applyCacheInvalidationPolicy(null, context), TypeError);
  assert.throws(() => applyCacheInvalidationPolicy([], context, 'x'), TypeError);
});
