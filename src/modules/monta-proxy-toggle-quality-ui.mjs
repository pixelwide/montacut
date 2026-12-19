// 몬타컷 프록시 사용 토글·화질(원본/1/2/1/4)·프록시 생성 상태 UI 순수 모듈 (DOM 의존 없음)
// 프록시 상태/전이표/배지/해상도 프리셋은 기존 scripts/proxy-media-ui/proxy-media-ui.mjs 를 재사용한다.
// 실제 프록시 파일 생성·삭제는 하지 않고 상태 전이와 화면 표시 값만 다룬다.
import {
  PROXY_STATES,
  RESOLUTION_PRESETS,
  isValidState,
  transitionProxy,
  setProxyProgress as applyProxyProgress,
  getProxyBadge,
} from '../../scripts/proxy-media-ui/proxy-media-ui.mjs';

export const SCHEMA_VERSION = 1;
export const SOURCE_MODES = Object.freeze(['original', 'proxy']);
export const PROXY_STATUSES = Object.freeze(Object.values(PROXY_STATES));
export const QUALITY_OPTIONS = Object.freeze([
  Object.freeze({ id: 'original', label: '원본', scale: 1 }),
  Object.freeze({ id: '1/2', label: RESOLUTION_PRESETS['1/2'].label, scale: RESOLUTION_PRESETS['1/2'].scale }),
  Object.freeze({ id: '1/4', label: RESOLUTION_PRESETS['1/4'].label, scale: RESOLUTION_PRESETS['1/4'].scale }),
]);
export const QUALITY_IDS = Object.freeze(QUALITY_OPTIONS.map((option) => option.id));
export const DEFAULT_SOURCE = Object.freeze({ width: 1920, height: 1080 });
// 맥 전용 경로·단축키는 이 경계 하나에만 둔다. 다른 OS는 이 객체 교체로 확장한다.
export const PLATFORM_BOUNDARY = Object.freeze({
  platform: 'mac',
  modifierKey: 'Meta',
  toggleSourceShortcut: 'Meta+Shift+P',
  proxyCacheDir: '~/Library/Caches/MontaCut/proxy',
  macOnly: Object.freeze(['toggleSourceShortcut', 'proxyCacheDir']),
});

const QUALITY_SET = new Set(QUALITY_IDS);
const QUALITY_BY_ID = new Map(QUALITY_OPTIONS.map((option) => [option.id, option]));
const DEFAULT_QUALITY = '1/2';
const DONE = PROXY_STATES.DONE;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (state) => ({ ...state, source: { ...state.source } });
const fail = (state, reason, message) => ({ ok: false, state: clone(state), changed: false, reason, message });
const same = (state) => ({ ok: true, state: clone(state), changed: false });
const done = (previous, next) => ({ ok: true, state: clone(next), changed: serialize(next) !== serialize(previous) });

function assertBoolean(value, name) {
  if (typeof value !== 'boolean') throw new RangeError(`${name} must be a boolean`);
  return value;
}
function assertQuality(value) {
  if (typeof value !== 'string' || !QUALITY_SET.has(value)) {
    throw new RangeError(`quality must be one of ${QUALITY_IDS.join(', ')}`);
  }
  return value;
}
function assertStatus(value) {
  if (!isValidState(value)) throw new RangeError(`proxyStatus must be one of ${PROXY_STATUSES.join(', ')}`);
  return value;
}
function assertProgress(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError('proxyProgress must be a finite number between 0 and 1');
  }
  return value;
}
function assertProxyError(value) {
  if (value !== null && typeof value !== 'string') throw new RangeError('proxyError must be a string or null');
  return value;
}
function assertDimension(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    throw new RangeError(`${name} must be a finite number >= 1`);
  }
  return Math.round(value);
}

export function createState(options = {}) {
  if (!isPlainObject(options)) throw new RangeError('options must be an object');
  const {
    useProxy = true,
    quality = DEFAULT_QUALITY,
    proxyStatus = PROXY_STATES.NONE,
    proxyProgress,
    proxyError = null,
    source = DEFAULT_SOURCE,
  } = options;
  assertBoolean(useProxy, 'useProxy');
  assertQuality(quality);
  assertStatus(proxyStatus);
  assertProxyError(proxyError);
  if (!isPlainObject(source)) throw new RangeError('source must be an object');
  const width = assertDimension(source.width, 'source.width');
  const height = assertDimension(source.height, 'source.height');
  let progress = proxyProgress === undefined
    ? (proxyStatus === DONE ? 1 : 0)
    : assertProgress(proxyProgress);
  if (proxyStatus === DONE) progress = 1;
  return {
    version: SCHEMA_VERSION,
    useProxy,
    quality,
    proxyStatus,
    proxyProgress: progress,
    proxyError,
    source: { width, height },
  };
}

export function computeProxySize(width, height, quality = DEFAULT_QUALITY) {
  assertQuality(quality);
  const w = assertDimension(width, 'width');
  const h = assertDimension(height, 'height');
  const { scale } = QUALITY_BY_ID.get(quality);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale,
  };
}

export function getEffectiveQuality(state) {
  if (!state.useProxy || state.proxyStatus !== DONE || state.quality === 'original') return 'original';
  return state.quality;
}

export function getEffectiveMode(state) {
  return getEffectiveQuality(state) === 'original' ? 'original' : 'proxy';
}

export function deriveView(state) {
  const s = createState(state);
  const effectiveQuality = getEffectiveQuality(s);
  const mode = effectiveQuality === 'original' ? 'original' : 'proxy';
  const size = mode === 'proxy'
    ? computeProxySize(s.source.width, s.source.height, effectiveQuality)
    : { ...s.source };
  const badge = getProxyBadge({
    state: s.proxyStatus,
    progress: s.proxyProgress,
    error: s.proxyError,
  });
  const selectedQuality = QUALITY_BY_ID.get(s.quality);
  const effectiveQualityOption = QUALITY_BY_ID.get(effectiveQuality);

  let notice;
  if (!s.useProxy) notice = '프록시 사용이 꺼져 있어 원본을 재생합니다.';
  else if (s.quality === 'original') notice = '원본 화질을 선택했습니다.';
  else if (s.proxyStatus === PROXY_STATES.NONE) notice = '프록시가 없어 원본을 재생합니다.';
  else if (s.proxyStatus === PROXY_STATES.PENDING) notice = '프록시 생성을 기다리는 중입니다.';
  else if (s.proxyStatus === PROXY_STATES.GENERATING) notice = '프록시 생성 중이라 원본을 재생합니다.';
  else if (s.proxyStatus === PROXY_STATES.FAILED) notice = '프록시 생성에 실패해 원본을 재생합니다.';
  else if (s.proxyStatus === PROXY_STATES.DISCONNECTED) notice = '프록시 연결이 끊겨 원본을 재생합니다.';
  else notice = '프록시를 사용할 수 있습니다.';

  const canSwitchToProxy = s.useProxy && s.quality !== 'original' && s.proxyStatus === DONE && mode === 'original';
  const canSwitchToOriginal = mode === 'proxy';
  return {
    useProxy: s.useProxy,
    quality: s.quality,
    qualityLabel: selectedQuality.label,
    qualityOptions: QUALITY_OPTIONS,
    effectiveQuality,
    effectiveQualityLabel: effectiveQualityOption.label,
    mode,
    effectiveMode: mode,
    proxyStatus: s.proxyStatus,
    proxyProgress: s.proxyProgress,
    proxyError: s.proxyError,
    statusLabel: badge.label,
    statusToken: badge.token,
    statusColor: badge.color,
    statusStage: badge.stage,
    statusProgress: badge.progress,
    statusProgressPercent: badge.progressPercent,
    showProgress: badge.showProgress,
    badge,
    canToggleProxy: s.useProxy && s.quality !== 'original' && s.proxyStatus === DONE,
    canSwitchToProxy,
    canSwitchToOriginal,
    canGenerateProxy: s.useProxy && [PROXY_STATES.NONE, PROXY_STATES.FAILED, PROXY_STATES.DISCONNECTED].includes(s.proxyStatus),
    width: size.width,
    height: size.height,
    sourceLabel: mode === 'proxy' ? `프록시 ${effectiveQuality}` : '원본',
    displayText: mode === 'proxy'
      ? `프록시 ${effectiveQuality} (${size.width}x${size.height})`
      : `원본 (${s.source.width}x${s.source.height})`,
    notice,
  };
}

export function setUseProxy(state, enabled) {
  if (typeof enabled !== 'boolean') return fail(state, 'INVALID_ENABLED', 'enabled must be a boolean');
  if (state.useProxy === enabled) return same(state);
  const next = clone(state);
  next.useProxy = enabled;
  return { ok: true, state: next, changed: true };
}

export function toggleUseProxy(state) {
  return setUseProxy(state, !state.useProxy);
}

export function toggleSource(state) {
  return toggleUseProxy(state);
}

export function setQuality(state, quality) {
  if (typeof quality !== 'string' || !QUALITY_SET.has(quality)) {
    return fail(state, 'INVALID_QUALITY', `quality must be one of ${QUALITY_IDS.join(', ')}`);
  }
  if (state.quality === quality) return same(state);
  const next = clone(state);
  next.quality = quality;
  return { ok: true, state: next, changed: true };
}

export function setProxyStatus(state, proxyStatus) {
  if (!isValidState(proxyStatus)) {
    return fail(state, 'INVALID_STATUS', `proxyStatus must be one of ${PROXY_STATUSES.join(', ')}`);
  }
  if (state.proxyStatus === proxyStatus) return same(state);
  const result = transitionProxy(
    { state: state.proxyStatus, progress: state.proxyProgress, error: state.proxyError },
    proxyStatus,
  );
  if (!result.ok) return fail(state, result.reason, result.message);
  const next = clone(state);
  next.proxyStatus = result.proxy.state;
  next.proxyProgress = result.proxy.progress;
  next.proxyError = result.proxy.error;
  return { ok: true, state: next, changed: true };
}

export function setProxyProgress(state, progress) {
  const result = applyProxyProgress(
    { state: state.proxyStatus, progress: state.proxyProgress, error: state.proxyError },
    progress,
  );
  if (!result.ok) return fail(state, result.reason, result.message);
  if (result.proxy.progress === state.proxyProgress) return same(state);
  const next = clone(state);
  next.proxyProgress = result.proxy.progress;
  return { ok: true, state: next, changed: true };
}

export function setSource(state, width, height) {
  if (typeof width !== 'number' || !Number.isFinite(width) || width < 1) {
    return fail(state, 'INVALID_WIDTH', 'width must be a finite number >= 1');
  }
  if (typeof height !== 'number' || !Number.isFinite(height) || height < 1) {
    return fail(state, 'INVALID_HEIGHT', 'height must be a finite number >= 1');
  }
  const w = Math.round(width);
  const h = Math.round(height);
  if (w === state.source.width && h === state.source.height) return same(state);
  const next = clone(state);
  next.source = { width: w, height: h };
  return { ok: true, state: next, changed: true };
}

export function serialize(state) {
  if (!isPlainObject(state)) throw new RangeError('state must be an object');
  const normalized = createState({
    useProxy: state.useProxy,
    quality: state.quality,
    proxyStatus: state.proxyStatus,
    proxyProgress: state.proxyProgress,
    proxyError: state.proxyError,
    source: state.source,
  });
  return JSON.stringify(normalized);
}

export function deserialize(text) {
  if (typeof text !== 'string') throw new TypeError('serialized state must be a string');
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new RangeError(`Invalid serialized state: ${err.message}`);
  }
  if (!isPlainObject(data)) throw new RangeError('Invalid serialized state');
  if (data.version !== SCHEMA_VERSION) throw new RangeError(`Unsupported schema version: ${String(data.version)}`);
  for (const key of ['useProxy', 'quality', 'proxyStatus', 'proxyProgress', 'proxyError', 'source']) {
    if (!(key in data)) throw new RangeError(`Missing serialized field: ${key}`);
  }
  if (!isPlainObject(data.source) || !('width' in data.source) || !('height' in data.source)) {
    throw new RangeError('Invalid serialized source');
  }
  return createState({
    useProxy: data.useProxy,
    quality: data.quality,
    proxyStatus: data.proxyStatus,
    proxyProgress: data.proxyProgress,
    proxyError: data.proxyError,
    source: data.source,
  });
}

export function applyDirective(state, directive) {
  if (!isPlainObject(directive)) return fail(state, 'INVALID_DIRECTIVE', 'directive must be an object');
  switch (directive.type) {
    case 'setUseProxy': return setUseProxy(state, directive.enabled);
    case 'toggleUseProxy': return toggleUseProxy(state);
    case 'toggleSource': return toggleSource(state);
    case 'setQuality': return setQuality(state, directive.quality);
    case 'setRatio': return setQuality(state, directive.ratio);
    case 'setProxyStatus': return setProxyStatus(state, directive.status);
    case 'setProxyProgress': return setProxyProgress(state, directive.progress);
    case 'setSource': return setSource(state, directive.width, directive.height);
    default: return fail(state, 'UNKNOWN_DIRECTIVE', `unknown directive type: ${String(directive.type)}`);
  }
}

export function applyRecipe(state, directives) {
  if (!Array.isArray(directives)) return fail(state, 'INVALID_RECIPE', 'recipe must be an array of directives');
  let next = clone(state);
  for (let i = 0; i < directives.length; i += 1) {
    const result = applyDirective(next, directives[i]);
    if (!result.ok) return fail(state, result.reason, `#${i}: ${result.message}`);
    next = result.state;
  }
  return { ok: true, state: next, changed: serialize(next) !== serialize(state) };
}

export default {
  SCHEMA_VERSION,
  SOURCE_MODES,
  PROXY_STATUSES,
  QUALITY_OPTIONS,
  QUALITY_IDS,
  DEFAULT_SOURCE,
  PLATFORM_BOUNDARY,
  createState,
  computeProxySize,
  getEffectiveQuality,
  getEffectiveMode,
  deriveView,
  setUseProxy,
  toggleUseProxy,
  toggleSource,
  setQuality,
  setProxyStatus,
  setProxyProgress,
  setSource,
  serialize,
  deserialize,
  applyDirective,
  applyRecipe,
};
