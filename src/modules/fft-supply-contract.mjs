/**
 * fft-supply-contract.mjs — pure contract helpers for supplying PCM to the FFT
 * analysis stage and for caching its results.
 *
 * No I/O, no timers, no mutation of caller inputs. All functions are
 * deterministic for equal inputs.
 *
 * Public API:
 *   validatePcmProvider(provider)                            -> normalized provider descriptor
 *   validatePcmRequest(request)                              -> normalized request descriptor
 *   normalizeAnalysisParams(params)                          -> canonical param object
 *   createFftCacheKey({ asset, request, params })            -> canonical cache key string
 *   getCacheKeyParts(key)                                    -> parsed parts of a cache key
 *   shouldInvalidateCacheEntry(entry, context)              -> { invalidate, reasons }
 *   resolveCacheEntry(entries, context)                      -> { hit, entry | null, reasons }
 *   createCacheInvalidationPolicy(options?)                  -> policy object
 *   applyCacheInvalidationPolicy(entries, context, policy?)  -> { keep, evict }
 */

const DEFAULT_CACHE_NAMESPACE = 'fft';
const DEFAULT_MAX_ENTRIES = 64;
const DEFAULT_WINDOW_SIZE = 2048;
const DEFAULT_HOP_SIZE = 512;

const KEY_VERSION = 'fft-cache-v1';

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function assertPositiveFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  if (value <= 0) {
    throw new RangeError(`${name} must be > 0`);
  }
  return value;
}

function assertPositiveInteger(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

/**
 * Small, deterministic 64-bit FNV-1a style digest rendered as hex. Used to fold
 * analysis parameters into a stable, collision-resistant cache key segment.
 */
function stableDigest(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9dc5811c;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x01000193) >>> 0;
    h2 = ((h2 << 13) | (h2 >>> 19)) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * Canonical, stable stringification: object keys sorted, undefined members
 * dropped. Arrays keep their order.
 */
function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalStringify(value[key])}`).join(',')}}`;
}

/**
 * Validate a PCM provider contract. A provider must describe the asset it
 * supplies (assetId, sampleRate, channels) and a version or content hash so
 * cached FFT results can be invalidated when the underlying PCM changes.
 *
 * `channels` may be a positive integer count or an array of channel buffers;
 * the normalized descriptor always exposes a numeric `channels` count.
 */
export function validatePcmProvider(provider) {
  if (!isPlainObject(provider)) {
    throw new TypeError('provider must be an object');
  }
  const assetId = assertNonEmptyString(provider.assetId, 'provider.assetId');
  const sampleRate = assertPositiveFinite(provider.sampleRate, 'provider.sampleRate');

  let channels;
  if (Array.isArray(provider.channels)) {
    if (provider.channels.length === 0) {
      throw new RangeError('provider.channels must not be empty');
    }
    channels = provider.channels.length;
  } else {
    channels = assertPositiveInteger(provider.channels, 'provider.channels');
  }

  let version = null;
  if (provider.version !== undefined && provider.version !== null) {
    if (typeof provider.version === 'number' && Number.isFinite(provider.version)) {
      version = String(provider.version);
    } else {
      version = assertNonEmptyString(provider.version, 'provider.version');
    }
  }

  let contentHash = null;
  if (provider.contentHash !== undefined && provider.contentHash !== null) {
    contentHash = assertNonEmptyString(provider.contentHash, 'provider.contentHash');
  }
  if (provider.hash !== undefined && provider.hash !== null) {
    const hash = assertNonEmptyString(provider.hash, 'provider.hash');
    if (contentHash !== null && hash !== contentHash) {
      throw new RangeError('provider.hash and provider.contentHash disagree');
    }
    contentHash = hash;
  }
  if (version === null && contentHash === null) {
    throw new RangeError('provider must carry a version or a content hash');
  }

  return { assetId, sampleRate, channels, version, contentHash };
}

/**
 * Validate a PCM supply request: which asset, channel selection and sample
 * range the FFT stage wants.
 */
export function validatePcmRequest(request) {
  if (!isPlainObject(request)) {
    throw new TypeError('request must be an object');
  }
  const assetId = assertNonEmptyString(request.assetId, 'request.assetId');

  let channelIndex = null;
  if (request.channelIndex !== undefined && request.channelIndex !== null) {
    if (!Number.isInteger(request.channelIndex) || request.channelIndex < 0) {
      throw new RangeError('request.channelIndex must be a non-negative integer');
    }
    channelIndex = request.channelIndex;
  }

  let startSample = 0;
  if (request.startSample !== undefined && request.startSample !== null) {
    if (!Number.isInteger(request.startSample) || request.startSample < 0) {
      throw new RangeError('request.startSample must be a non-negative integer');
    }
    startSample = request.startSample;
  }

  let frameCount = null;
  if (request.frameCount !== undefined && request.frameCount !== null) {
    frameCount = assertPositiveInteger(request.frameCount, 'request.frameCount');
  }

  return { assetId, channelIndex, startSample, frameCount };
}

/**
 * Normalize FFT analysis parameters into a canonical object with defaults
 * applied, so equal analyses always produce equal cache keys.
 */
export function normalizeAnalysisParams(params) {
  let source = params;
  if (source === undefined || source === null) {
    source = {};
  }
  if (!isPlainObject(source)) {
    throw new TypeError('params must be an object');
  }

  const windowSize = assertPositiveInteger(
    source.windowSize === undefined ? DEFAULT_WINDOW_SIZE : source.windowSize,
    'params.windowSize',
  );
  const hopSize = assertPositiveInteger(
    source.hopSize === undefined ? DEFAULT_HOP_SIZE : source.hopSize,
    'params.hopSize',
  );
  if (hopSize > windowSize) {
    throw new RangeError('params.hopSize must not exceed params.windowSize');
  }

  const window = source.window === undefined ? 'hann' : assertNonEmptyString(source.window, 'params.window');
  const scale = source.scale === undefined ? 'linear' : assertNonEmptyString(source.scale, 'params.scale');

  let normalize = false;
  if (source.normalize !== undefined) {
    if (typeof source.normalize !== 'boolean') {
      throw new TypeError('params.normalize must be a boolean');
    }
    normalize = source.normalize;
  }

  let smoothing = 0;
  if (source.smoothing !== undefined && source.smoothing !== null) {
    if (typeof source.smoothing !== 'number' || !Number.isFinite(source.smoothing)) {
      throw new TypeError('params.smoothing must be a finite number');
    }
    if (source.smoothing < 0) {
      throw new RangeError('params.smoothing must be >= 0');
    }
    smoothing = source.smoothing;
  }

  return { windowSize, hopSize, window, scale, normalize, smoothing };
}

/**
 * Build a deterministic cache key that includes the asset id, its version
 * and/or content hash, the PCM format, the frame range and the normalized
 * analysis parameters.
 */
export function createFftCacheKey(input) {
  if (!isPlainObject(input)) {
    throw new TypeError('input must be an object');
  }
  const asset = validatePcmProvider(input.asset);
  const request = validatePcmRequest(input.request);
  if (request.assetId !== asset.assetId) {
    throw new RangeError('request.assetId must match asset.assetId');
  }
  if (request.channelIndex !== null && request.channelIndex >= asset.channels) {
    throw new RangeError('request.channelIndex is out of range for the asset');
  }
  const params = normalizeAnalysisParams(input.params);

  const paramDigest = stableDigest(canonicalStringify(params));
  const versionSegment = asset.version === null ? 'v-' : `v${asset.version}`;
  const hashSegment = asset.contentHash === null ? 'h-' : `h${asset.contentHash}`;
  const channelSegment = request.channelIndex === null ? 'all' : String(request.channelIndex);
  const rangeSegment = request.frameCount === null ? 'full' : `${request.startSample}+${request.frameCount}`;

  return [
    KEY_VERSION,
    asset.assetId,
    versionSegment,
    hashSegment,
    `sr${asset.sampleRate}`,
    `ch${asset.channels}`,
    `sel${channelSegment}`,
    rangeSegment,
    `p${paramDigest}`,
  ].join('|');
}

/**
 * Parse a cache key produced by `createFftCacheKey` back into its parts.
 */
export function getCacheKeyParts(key) {
  assertNonEmptyString(key, 'key');
  const segments = key.split('|');
  if (segments.length !== 9 || segments[0] !== KEY_VERSION) {
    throw new RangeError('key is not a valid FFT cache key');
  }
  const [version, assetId, rawVersion, rawHash, rawSampleRate, rawChannels, rawSelection, rawRange, rawParams] =
    segments;
  return {
    version,
    assetId,
    assetVersion: rawVersion === 'v-' ? null : rawVersion.slice(1),
    contentHash: rawHash === 'h-' ? null : rawHash.slice(1),
    sampleRate: Number(rawSampleRate.slice(2)),
    channels: Number(rawChannels.slice(2)),
    channelIndex: rawSelection === 'selall' ? null : rawSelection.slice(3),
    range: rawRange,
    paramDigest: rawParams.slice(1),
  };
}

function normalizeContext(context) {
  if (!isPlainObject(context)) {
    throw new TypeError('context must be an object');
  }
  const asset = validatePcmProvider(context.asset);
  const request =
    context.request === undefined || context.request === null ? null : validatePcmRequest(context.request);
  const params =
    context.params === undefined || context.params === null ? null : normalizeAnalysisParams(context.params);
  return { asset, request, params };
}

function entryKey(entry) {
  if (typeof entry === 'string') {
    return entry;
  }
  if (isPlainObject(entry) && typeof entry.key === 'string') {
    return entry.key;
  }
  throw new TypeError('cache entry must be a key string or an object with a key');
}

/**
 * Decide whether a cached FFT entry is still valid for the given context.
 * Invalid with reasons: asset version/hash changed, PCM format changed, frame
 * or channel selection changed, or analysis params changed.
 */
export function shouldInvalidateCacheEntry(entry, context) {
  const key = entryKey(entry);
  const parts = getCacheKeyParts(key);
  const { asset, request, params } = normalizeContext(context);
  const reasons = [];

  if (parts.assetId !== asset.assetId) {
    reasons.push('asset-mismatch');
  }
  if (asset.version !== null && parts.assetVersion !== asset.version) {
    reasons.push('version-changed');
  }
  if (parts.assetVersion !== null && asset.version === null) {
    reasons.push('version-changed');
  }
  if (asset.contentHash !== null && parts.contentHash !== asset.contentHash) {
    reasons.push('hash-changed');
  }
  if (parts.contentHash !== null && asset.contentHash === null) {
    reasons.push('hash-changed');
  }
  if (parts.sampleRate !== asset.sampleRate) {
    reasons.push('sample-rate-changed');
  }
  if (parts.channels !== asset.channels) {
    reasons.push('channel-count-changed');
  }

  if (request !== null) {
    if (request.assetId !== asset.assetId) {
      reasons.push('request-asset-mismatch');
    }
    const expectedSelection = request.channelIndex === null ? null : String(request.channelIndex);
    if (parts.channelIndex !== expectedSelection) {
      reasons.push('selection-changed');
    }
    const expectedRange = request.frameCount === null ? 'full' : `${request.startSample}+${request.frameCount}`;
    if (parts.range !== expectedRange) {
      reasons.push('range-changed');
    }
  }

  if (params !== null) {
    const expectedDigest = stableDigest(canonicalStringify(params));
    if (parts.paramDigest !== expectedDigest) {
      reasons.push('params-changed');
    }
  }

  return { invalidate: reasons.length > 0, reasons };
}

/**
 * Look up a reusable cache entry for the given context. Returns a hit only
 * when an entry exists and is not invalidated.
 */
export function resolveCacheEntry(entries, context) {
  if (!Array.isArray(entries)) {
    throw new TypeError('entries must be an array');
  }
  const { asset, request, params } = normalizeContext(context);
  if (request !== null && params !== null) {
    const expectedKey = createFftCacheKey({ asset, request, params });
    const direct = entries.find((entry) => {
      try {
        return entryKey(entry) === expectedKey;
      } catch {
        return false;
      }
    });
    if (direct !== undefined) {
      return { hit: true, entry: direct, reasons: [] };
    }
    return { hit: false, entry: null, reasons: ['miss'] };
  }
  for (const entry of entries) {
    let verdict;
    try {
      verdict = shouldInvalidateCacheEntry(entry, context);
    } catch {
      continue;
    }
    if (!verdict.invalidate) {
      return { hit: true, entry, reasons: [] };
    }
  }
  return { hit: false, entry: null, reasons: ['miss'] };
}

/**
 * Create an invalidation policy. The policy bounds cache size and controls
 * which comparison dimensions force an entry to be evicted.
 */
export function createCacheInvalidationPolicy(options = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError('options must be an object');
  }
  const maxEntries =
    options.maxEntries === undefined
      ? DEFAULT_MAX_ENTRIES
      : assertPositiveInteger(options.maxEntries, 'options.maxEntries');
  const namespace =
    options.namespace === undefined
      ? DEFAULT_CACHE_NAMESPACE
      : assertNonEmptyString(options.namespace, 'options.namespace');
  return {
    namespace,
    maxEntries,
    compareParams: options.compareParams !== false,
    compareVersion: options.compareVersion !== false,
    compareHash: options.compareHash !== false,
  };
}

/**
 * Apply an invalidation policy to a set of entries. Entries are partitioned
 * into `keep` and `evict`; evicted entries are annotated with reasons.
 * `keep` is truncated to `policy.maxEntries`, dropping the oldest entries
 * first (entries are expected in insertion order).
 */
export function applyCacheInvalidationPolicy(entries, context, policy = createCacheInvalidationPolicy()) {
  if (!Array.isArray(entries)) {
    throw new TypeError('entries must be an array');
  }
  if (!isPlainObject(policy)) {
    throw new TypeError('policy must be an object');
  }
  const keep = [];
  const evict = [];
  for (const entry of entries) {
    let verdict;
    try {
      verdict = shouldInvalidateCacheEntry(entry, context);
    } catch {
      evict.push({ entry, reasons: ['invalid-key'] });
      continue;
    }
    const reasons = verdict.reasons.filter((reason) => {
      if (reason === 'params-changed' && policy.compareParams === false) return false;
      if (reason === 'version-changed' && policy.compareVersion === false) return false;
      if (reason === 'hash-changed' && policy.compareHash === false) return false;
      return true;
    });
    if (reasons.length > 0) {
      evict.push({ entry, reasons });
    } else {
      keep.push(entry);
    }
  }
  const maxEntries = policy.maxEntries === undefined ? DEFAULT_MAX_ENTRIES : policy.maxEntries;
  while (keep.length > maxEntries) {
    const dropped = keep.shift();
    evict.push({ entry: dropped, reasons: ['capacity'] });
  }
  return { keep, evict };
}
