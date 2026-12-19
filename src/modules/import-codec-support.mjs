/**
 * 몬타컷 가져오기 코덱·컨테이너 지원 판정 모듈
 *
 * DOM/브라우저/Node 전용 API에 의존하지 않는 순수 모듈이다.
 * 모든 함수는 입력을 변경하지 않고 JSON 직렬화 가능한 동결 객체를 반환한다.
 */

export const IMPORT_STATUS = Object.freeze({
  READY: 'ready',
  PROXY: 'proxy',
  TRANSCODE: 'transcode',
  UNSUPPORTED: 'unsupported',
});

export const IMPORT_STATUSES = Object.freeze([
  IMPORT_STATUS.READY,
  IMPORT_STATUS.PROXY,
  IMPORT_STATUS.TRANSCODE,
  IMPORT_STATUS.UNSUPPORTED,
]);

export const IMPORT_REASONS = Object.freeze({
  OK: 'OK',
  CONTAINER_MISSING: 'CONTAINER_MISSING',
  CONTAINER_UNSUPPORTED: 'CONTAINER_UNSUPPORTED',
  VIDEO_CODEC_MISSING: 'VIDEO_CODEC_MISSING',
  VIDEO_CODEC_UNKNOWN: 'VIDEO_CODEC_UNKNOWN',
  VIDEO_CODEC_UNSUPPORTED: 'VIDEO_CODEC_UNSUPPORTED',
  AUDIO_CODEC_MISSING: 'AUDIO_CODEC_MISSING',
  AUDIO_CODEC_UNKNOWN: 'AUDIO_CODEC_UNKNOWN',
  AUDIO_CODEC_UNSUPPORTED: 'AUDIO_CODEC_UNSUPPORTED',
  CONTAINER_VIDEO_MISMATCH: 'CONTAINER_VIDEO_MISMATCH',
  CONTAINER_AUDIO_MISMATCH: 'CONTAINER_AUDIO_MISMATCH',
  PROXY_HIGH_RESOLUTION: 'PROXY_HIGH_RESOLUTION',
  PROXY_HIGH_FRAMERATE: 'PROXY_HIGH_FRAMERATE',
  PROXY_HIGH_BITRATE: 'PROXY_HIGH_BITRATE',
});

export const IMPORT_LIMITS = Object.freeze({
  proxyMinWidth: 3840,
  proxyMinHeight: 2160,
  proxyMinFps: 60,
  proxyMinBitrateMbps: 50,
});

/** 상태별 아이콘·라벨 메타 (아이콘 중심 심플 UI 전제) */
export const IMPORT_STATUS_META = Object.freeze({
  [IMPORT_STATUS.READY]: Object.freeze({
    icon: 'check',
    label: '바로 편집',
    tone: 'green',
  }),
  [IMPORT_STATUS.PROXY]: Object.freeze({
    icon: 'gauge',
    label: '프록시 권장',
    tone: 'blue',
  }),
  [IMPORT_STATUS.TRANSCODE]: Object.freeze({
    icon: 'refresh-cw',
    label: '변환 필요',
    tone: 'amber',
  }),
  [IMPORT_STATUS.UNSUPPORTED]: Object.freeze({
    icon: 'alert-triangle',
    label: '미지원',
    tone: 'red',
  }),
});

export const IMPORT_REASON_HINTS = Object.freeze({
  [IMPORT_REASONS.OK]: '바로 편집할 수 있어요.',
  [IMPORT_REASONS.CONTAINER_MISSING]: '컨테이너 정보가 없어 변환이 필요해요.',
  [IMPORT_REASONS.CONTAINER_UNSUPPORTED]: '지원하지 않는 컨테이너예요.',
  [IMPORT_REASONS.VIDEO_CODEC_MISSING]: '영상 코덱 정보가 없어 변환이 필요해요.',
  [IMPORT_REASONS.VIDEO_CODEC_UNKNOWN]: '알 수 없는 영상 코덱이라 변환이 필요해요.',
  [IMPORT_REASONS.VIDEO_CODEC_UNSUPPORTED]: '지원하지 않는 영상 코덱이에요.',
  [IMPORT_REASONS.AUDIO_CODEC_MISSING]: '오디오 코덱 정보가 없어 변환이 필요해요.',
  [IMPORT_REASONS.AUDIO_CODEC_UNKNOWN]: '알 수 없는 오디오 코덱이라 변환이 필요해요.',
  [IMPORT_REASONS.AUDIO_CODEC_UNSUPPORTED]: '지원하지 않는 오디오 코덱이에요.',
  [IMPORT_REASONS.CONTAINER_VIDEO_MISMATCH]: '컨테이너와 영상 코덱 조합이 맞지 않아 변환이 필요해요.',
  [IMPORT_REASONS.CONTAINER_AUDIO_MISMATCH]: '컨테이너와 오디오 코덱 조합이 맞지 않아 변환이 필요해요.',
  [IMPORT_REASONS.PROXY_HIGH_RESOLUTION]: '해상도가 높아 프록시를 권장해요.',
  [IMPORT_REASONS.PROXY_HIGH_FRAMERATE]: '프레임레이트가 높아 프록시를 권장해요.',
  [IMPORT_REASONS.PROXY_HIGH_BITRATE]: '비트레이트가 높아 프록시를 권장해요.',
});

/** 컨테이너 별칭 → 표준 이름 */
const CONTAINER_ALIASES = Object.freeze({
  m4v: 'mp4',
  mts: 'ts',
  m2ts: 'ts',
  qt: 'mov',
});

/** 지원 컨테이너와 허용 코덱 조합 */
const CONTAINER_SUPPORT = Object.freeze({
  mp4: Object.freeze({
    video: Object.freeze(['h264', 'hevc', 'av1', 'prores', 'mpeg4', 'mjpeg']),
    audio: Object.freeze(['aac', 'mp3', 'pcm', 'ac3', 'eac3', 'alac']),
  }),
  mov: Object.freeze({
    video: Object.freeze(['h264', 'hevc', 'av1', 'prores', 'mpeg4', 'mjpeg', 'mpeg2']),
    audio: Object.freeze(['aac', 'mp3', 'pcm', 'ac3', 'eac3', 'alac']),
  }),
  mkv: Object.freeze({
    video: Object.freeze(['h264', 'hevc', 'av1', 'vp9', 'vp8', 'prores', 'mpeg4', 'mjpeg', 'mpeg2']),
    audio: Object.freeze(['aac', 'mp3', 'opus', 'vorbis', 'pcm', 'flac', 'alac', 'ac3', 'eac3']),
  }),
  webm: Object.freeze({
    video: Object.freeze(['vp8', 'vp9', 'av1']),
    audio: Object.freeze(['opus', 'vorbis']),
  }),
  avi: Object.freeze({
    video: Object.freeze(['h264', 'hevc', 'mpeg4', 'mjpeg', 'mpeg2']),
    audio: Object.freeze(['mp3', 'pcm', 'aac', 'ac3']),
  }),
  ts: Object.freeze({
    video: Object.freeze(['h264', 'hevc', 'mpeg2']),
    audio: Object.freeze(['aac', 'mp3', 'ac3', 'eac3', 'pcm']),
  }),
});

export const IMPORT_CONTAINERS = Object.freeze([
  ...Object.keys(CONTAINER_SUPPORT),
  'wmv',
  'flv',
  'ogv',
  '3gp',
]);

export const IMPORT_VIDEO_CODECS = Object.freeze([
  'h264',
  'hevc',
  'av1',
  'vp9',
  'vp8',
  'prores',
  'mpeg4',
  'mjpeg',
  'mpeg2',
  'wmv3',
  'vc1',
  'rv40',
  'theora',
  'h263',
]);

export const IMPORT_AUDIO_CODECS = Object.freeze([
  'aac',
  'mp3',
  'opus',
  'pcm',
  'vorbis',
  'flac',
  'alac',
  'ac3',
  'eac3',
  'wma',
  'wmav2',
  'adpcm',
]);

const UNSUPPORTED_CONTAINERS = new Set(['wmv', 'flv', 'ogv', '3gp']);
const UNSUPPORTED_VIDEO_CODECS = new Set(['wmv3', 'vc1', 'rv40', 'theora', 'h263']);
const UNSUPPORTED_AUDIO_CODECS = new Set(['wma', 'wmav2', 'adpcm']);
const SUPPORTED_VIDEO_CODECS = new Set(
  IMPORT_VIDEO_CODECS.filter((codec) => !UNSUPPORTED_VIDEO_CODECS.has(codec)),
);
const SUPPORTED_AUDIO_CODECS = new Set(
  IMPORT_AUDIO_CODECS.filter((codec) => !UNSUPPORTED_AUDIO_CODECS.has(codec)),
);

const VIDEO_ALIASES = Object.freeze({
  'h.264': 'h264',
  'h.265': 'hevc',
  h265: 'hevc',
  hev1: 'hevc',
  hvc1: 'hevc',
  x265: 'hevc',
  avc: 'h264',
  avc1: 'h264',
  x264: 'h264',
  av01: 'av1',
  vp09: 'vp9',
  divx: 'mpeg4',
  xvid: 'mpeg4',
});

const AUDIO_ALIASES = Object.freeze({
  mp4a: 'aac',
  aac_latm: 'aac',
  mp3float: 'mp3',
  vorb: 'vorbis',
  pcm_s16le: 'pcm',
  pcm_s24le: 'pcm',
  pcm_s32le: 'pcm',
  pcm_f32le: 'pcm',
  pcm_alaw: 'pcm',
  pcm_mulaw: 'pcm',
  wmav1: 'wma',
  wmav2: 'wmav2',
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    for (const entry of value) deepFreeze(entry);
  } else {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return Object.freeze(value);
}

function normalizeToken(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim().toLowerCase();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function normalizeContainer(value) {
  let token = normalizeToken(value);
  if (!token) return '';
  if (token.startsWith('.')) token = token.slice(1);
  return CONTAINER_ALIASES[token] ?? token;
}

function normalizeVideoCodec(value) {
  let token = normalizeToken(value);
  if (!token) return '';
  if (token.startsWith('.')) token = token.slice(1);
  if (token.startsWith('prores')) return 'prores';
  return VIDEO_ALIASES[token] ?? token;
}

function normalizeAudioCodec(value) {
  let token = normalizeToken(value);
  if (!token) return '';
  if (token.startsWith('.')) token = token.slice(1);
  if (token === 'none' || token === 'silent') return 'none';
  if (token.startsWith('pcm')) return 'pcm';
  return AUDIO_ALIASES[token] ?? token;
}

function toNonNegativeNumber(value, field, warnings) {
  if (value === null || value === undefined || value === '') return 0;
  let numeric;
  if (typeof value === 'number') {
    numeric = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    numeric = Number(value);
  } else {
    numeric = Number.NaN;
  }
  if (!Number.isFinite(numeric) || numeric < 0) {
    warnings.push(Object.freeze({
      code: 'INVALID_NUMERIC',
      field,
      value: typeof value === 'number' || typeof value === 'string' ? value : String(value),
    }));
    return 0;
  }
  return numeric;
}

function resolveLimits(options) {
  if (options === undefined || options === null) return IMPORT_LIMITS;
  if (!isPlainObject(options)) {
    throw new TypeError('options must be a plain object');
  }
  const limits = { ...IMPORT_LIMITS };
  for (const key of Object.keys(IMPORT_LIMITS)) {
    if (options[key] === undefined) continue;
    const value = options[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new RangeError(`options.${key} must be a non-negative finite number`);
    }
    limits[key] = value;
  }
  return limits;
}

/**
 * 미디어 메타데이터를 정규화한다.
 * 음수·비숫자 수치는 0으로 방어하고 warnings에 INVALID_NUMERIC을 기록한다.
 */
export function normalizeMediaMeta(media) {
  if (!isPlainObject(media)) {
    throw new TypeError('media must be a plain object');
  }
  const warnings = [];
  const container = normalizeContainer(media.container);
  const videoCodec = normalizeVideoCodec(media.videoCodec ?? media.video_codec);
  const rawAudio = media.audioCodec ?? media.audio_codec;
  const hasAudio = media.hasAudio === false
    ? false
    : !(normalizeToken(rawAudio) === 'none' || normalizeToken(rawAudio) === 'silent');
  let audioCodec = normalizeAudioCodec(rawAudio);
  if (!hasAudio) audioCodec = 'none';

  const width = toNonNegativeNumber(media.width, 'width', warnings);
  const height = toNonNegativeNumber(media.height, 'height', warnings);
  const fps = toNonNegativeNumber(media.fps ?? media.frameRate, 'fps', warnings);
  const bitrateMbps = toNonNegativeNumber(
    media.bitrateMbps ?? media.bitrate_mbps ?? media.bitrate,
    'bitrateMbps',
    warnings,
  );

  const id = typeof media.id === 'string' && media.id.trim() !== '' ? media.id.trim() : null;
  const fileName = typeof media.fileName === 'string' ? media.fileName : '';

  return deepFreeze({
    id,
    fileName,
    container,
    videoCodec,
    audioCodec,
    hasAudio,
    width,
    height,
    fps,
    bitrateMbps,
    warnings,
  });
}

function buildUi(status, primaryReason) {
  const meta = IMPORT_STATUS_META[status];
  const hint = IMPORT_REASON_HINTS[primaryReason] ?? '상태를 확인해 주세요.';
  return Object.freeze({
    icon: meta.icon,
    label: meta.label,
    tone: meta.tone,
    hint,
  });
}

function buildVerdict({ id, fileName, normalized, status, reasons, warnings }) {
  const primaryReason = reasons[0];
  const ui = buildUi(status, primaryReason);
  return deepFreeze({
    id: id ?? null,
    fileName: fileName ?? '',
    container: normalized.container,
    videoCodec: normalized.videoCodec,
    audioCodec: normalized.audioCodec,
    hasAudio: normalized.hasAudio,
    width: normalized.width,
    height: normalized.height,
    fps: normalized.fps,
    bitrateMbps: normalized.bitrateMbps,
    status,
    primaryReason,
    reasons: [...reasons],
    proxyRecommended: status === IMPORT_STATUS.PROXY,
    editableNow: status === IMPORT_STATUS.READY,
    usableWithProxy: status === IMPORT_STATUS.PROXY,
    needsTranscode: status === IMPORT_STATUS.TRANSCODE,
    supported: status !== IMPORT_STATUS.UNSUPPORTED,
    ui,
    warnings: warnings ? [...warnings] : [],
  });
}

/**
 * 단일 미디어의 컨테이너·코덱·해상도·프레임레이트·비트레이트를 판정한다.
 *
 * @param {object} media
 * @param {object} [options] IMPORT_LIMITS 일부 덮어쓰기
 */
export function evaluateMediaSupport(media, options) {
  const normalized = normalizeMediaMeta(media);
  const limits = resolveLimits(options);
  const reasons = [];

  if (!normalized.container) {
    reasons.push(IMPORT_REASONS.CONTAINER_MISSING);
  } else if (
    UNSUPPORTED_CONTAINERS.has(normalized.container) ||
    !Object.prototype.hasOwnProperty.call(CONTAINER_SUPPORT, normalized.container)
  ) {
    reasons.push(IMPORT_REASONS.CONTAINER_UNSUPPORTED);
  } else {
    const support = CONTAINER_SUPPORT[normalized.container];
    const video = normalized.videoCodec;
    if (!video) {
      reasons.push(IMPORT_REASONS.VIDEO_CODEC_MISSING);
    } else if (UNSUPPORTED_VIDEO_CODECS.has(video)) {
      reasons.push(IMPORT_REASONS.VIDEO_CODEC_UNSUPPORTED);
    } else if (!SUPPORTED_VIDEO_CODECS.has(video)) {
      reasons.push(IMPORT_REASONS.VIDEO_CODEC_UNKNOWN);
    } else if (!support.video.includes(video)) {
      reasons.push(IMPORT_REASONS.CONTAINER_VIDEO_MISMATCH);
    }

    if (normalized.hasAudio) {
      const audio = normalized.audioCodec;
      if (!audio) {
        reasons.push(IMPORT_REASONS.AUDIO_CODEC_MISSING);
      } else if (UNSUPPORTED_AUDIO_CODECS.has(audio)) {
        reasons.push(IMPORT_REASONS.AUDIO_CODEC_UNSUPPORTED);
      } else if (!SUPPORTED_AUDIO_CODECS.has(audio)) {
        reasons.push(IMPORT_REASONS.AUDIO_CODEC_UNKNOWN);
      } else if (!support.audio.includes(audio)) {
        reasons.push(IMPORT_REASONS.CONTAINER_AUDIO_MISMATCH);
      }
    }
  }

  let status;
  let finalReasons;
  const hasUnsupported = reasons.some((reason) =>
    reason === IMPORT_REASONS.CONTAINER_UNSUPPORTED ||
    reason === IMPORT_REASONS.VIDEO_CODEC_UNSUPPORTED ||
    reason === IMPORT_REASONS.AUDIO_CODEC_UNSUPPORTED);
  const hasTranscode = reasons.length > 0;

  if (hasUnsupported) {
    status = IMPORT_STATUS.UNSUPPORTED;
    finalReasons = reasons;
  } else if (hasTranscode) {
    status = IMPORT_STATUS.TRANSCODE;
    finalReasons = reasons;
  } else {
    const proxyReasons = [];
    if (normalized.width >= limits.proxyMinWidth || normalized.height >= limits.proxyMinHeight) {
      proxyReasons.push(IMPORT_REASONS.PROXY_HIGH_RESOLUTION);
    }
    if (normalized.fps >= limits.proxyMinFps) {
      proxyReasons.push(IMPORT_REASONS.PROXY_HIGH_FRAMERATE);
    }
    if (normalized.bitrateMbps >= limits.proxyMinBitrateMbps) {
      proxyReasons.push(IMPORT_REASONS.PROXY_HIGH_BITRATE);
    }
    if (proxyReasons.length > 0) {
      status = IMPORT_STATUS.PROXY;
      finalReasons = proxyReasons;
    } else {
      status = IMPORT_STATUS.READY;
      finalReasons = [IMPORT_REASONS.OK];
    }
  }

  return buildVerdict({
    id: normalized.id,
    fileName: normalized.fileName,
    normalized,
    status,
    reasons: finalReasons,
    warnings: normalized.warnings,
  });
}

function ratio(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : 0;
}

/**
 * 일괄 가져오기 요약. null 항목·중복 id는 invalid에 기록하고 건너뛴다.
 * 음수 수치는 evaluateMediaSupport에서 0으로 방어한다.
 */
export function summarizeImportBatch(items, options) {
  if (!Array.isArray(items)) {
    throw new TypeError('items must be an array');
  }
  const limits = resolveLimits(options);
  const counts = {
    [IMPORT_STATUS.READY]: 0,
    [IMPORT_STATUS.PROXY]: 0,
    [IMPORT_STATUS.TRANSCODE]: 0,
    [IMPORT_STATUS.UNSUPPORTED]: 0,
  };
  const verdicts = [];
  const invalid = [];
  const duplicateIds = [];
  const seenIds = new Set();

  items.forEach((item, index) => {
    if (item === null || item === undefined) {
      invalid.push(deepFreeze({ index, reason: 'null_entry' }));
      return;
    }
    if (!isPlainObject(item)) {
      invalid.push(deepFreeze({ index, reason: 'invalid_entry' }));
      return;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) {
      invalid.push(deepFreeze({ index, reason: 'missing_id' }));
      return;
    }
    if (seenIds.has(id)) {
      invalid.push(deepFreeze({ index, id, reason: 'duplicate_id' }));
      if (!duplicateIds.includes(id)) duplicateIds.push(id);
      return;
    }
    seenIds.add(id);
    const verdict = evaluateMediaSupport({ ...item, id }, limits);
    counts[verdict.status] += 1;
    verdicts.push(verdict);
  });

  const evaluatedCount = verdicts.length;
  const total = items.length;
  const transcodeTargets = verdicts
    .filter((verdict) => verdict.status === IMPORT_STATUS.TRANSCODE)
    .map((verdict) => deepFreeze({
      id: verdict.id,
      fileName: verdict.fileName,
      container: verdict.container,
      videoCodec: verdict.videoCodec,
      audioCodec: verdict.audioCodec,
      primaryReason: verdict.primaryReason,
      reasons: verdict.reasons,
      ui: verdict.ui,
    }));
  const proxyTargets = verdicts
    .filter((verdict) => verdict.status === IMPORT_STATUS.PROXY)
    .map((verdict) => deepFreeze({
      id: verdict.id,
      fileName: verdict.fileName,
      primaryReason: verdict.primaryReason,
      reasons: verdict.reasons,
    }));
  const unsupportedTargets = verdicts
    .filter((verdict) => verdict.status === IMPORT_STATUS.UNSUPPORTED)
    .map((verdict) => deepFreeze({
      id: verdict.id,
      fileName: verdict.fileName,
      primaryReason: verdict.primaryReason,
      reasons: verdict.reasons,
    }));

  return deepFreeze({
    total,
    evaluatedCount,
    invalidCount: invalid.length,
    counts,
    readyCount: counts[IMPORT_STATUS.READY],
    proxyCount: counts[IMPORT_STATUS.PROXY],
    transcodeCount: counts[IMPORT_STATUS.TRANSCODE],
    unsupportedCount: counts[IMPORT_STATUS.UNSUPPORTED],
    readyRatio: ratio(counts[IMPORT_STATUS.READY], evaluatedCount),
    usableRatio: ratio(
      counts[IMPORT_STATUS.READY] + counts[IMPORT_STATUS.PROXY],
      evaluatedCount,
    ),
    transcodeRatio: ratio(counts[IMPORT_STATUS.TRANSCODE], evaluatedCount),
    unsupportedRatio: ratio(counts[IMPORT_STATUS.UNSUPPORTED], evaluatedCount),
    transcodeTargets,
    proxyTargets,
    unsupportedTargets,
    items: verdicts,
    invalid,
    duplicateIds,
  });
}

const VERDICT_ENVELOPE_KIND = 'import-codec-verdict';
const SUMMARY_ENVELOPE_KIND = 'import-codec-summary';
const ENVELOPE_VERSION = 1;

function assertNonNegativeFinite(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`verdict.${field} must be a non-negative finite number`);
  }
  return value;
}

function assertStringArray(value, field, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    throw new TypeError(`verdict.${field} must be a non-empty string array`);
  }
  for (const entry of value) {
    if (typeof entry !== 'string' || entry === '') {
      throw new TypeError(`verdict.${field} must contain non-empty strings`);
    }
  }
  return value;
}

function parseEnvelope(input, kind) {
  let raw = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      throw new TypeError('serialized payload must be valid JSON');
    }
  }
  if (!isPlainObject(raw)) {
    throw new TypeError('serialized payload must be an object or JSON string');
  }
  if (raw.version !== undefined && raw.version !== ENVELOPE_VERSION) {
    throw new RangeError(`unsupported version: ${raw.version}`);
  }
  if (raw.kind !== undefined && raw.kind !== kind) {
    throw new RangeError(`unexpected kind: ${raw.kind}`);
  }
  return raw;
}

function assertVerdictShape(verdict) {
  if (!isPlainObject(verdict)) {
    throw new TypeError('verdict must be an object');
  }
  if (!IMPORT_STATUSES.includes(verdict.status)) {
    throw new RangeError(`unknown status: ${verdict.status}`);
  }
  const reasons = assertStringArray(verdict.reasons, 'reasons');
  if (verdict.primaryReason !== reasons[0]) {
    throw new RangeError('primaryReason must match reasons[0]');
  }
  if (typeof verdict.container !== 'string' ||
      typeof verdict.videoCodec !== 'string' ||
      typeof verdict.audioCodec !== 'string') {
    throw new TypeError('verdict codec fields must be strings');
  }
  const width = assertNonNegativeFinite(verdict.width, 'width');
  const height = assertNonNegativeFinite(verdict.height, 'height');
  const fps = assertNonNegativeFinite(verdict.fps, 'fps');
  const bitrateMbps = assertNonNegativeFinite(verdict.bitrateMbps, 'bitrateMbps');
  const warnings = verdict.warnings === undefined
    ? []
    : (Array.isArray(verdict.warnings) ? verdict.warnings : (() => {
      throw new TypeError('verdict.warnings must be an array');
    })());
  const id = verdict.id === null || verdict.id === undefined ? null : verdict.id;
  if (id !== null && typeof id !== 'string') {
    throw new TypeError('verdict.id must be a string or null');
  }
  const fileName = verdict.fileName === undefined ? '' : verdict.fileName;
  if (typeof fileName !== 'string') {
    throw new TypeError('verdict.fileName must be a string');
  }
  const hasAudio = verdict.hasAudio !== false;
  return {
    id,
    fileName,
    normalized: {
      container: verdict.container,
      videoCodec: verdict.videoCodec,
      audioCodec: verdict.audioCodec,
      hasAudio,
      width,
      height,
      fps,
      bitrateMbps,
      warnings: [],
    },
    status: verdict.status,
    reasons,
    warnings,
  };
}

export function serializeImportVerdict(verdict) {
  const parsed = assertVerdictShape(verdict);
  const payload = {
    version: ENVELOPE_VERSION,
    kind: VERDICT_ENVELOPE_KIND,
    verdict: {
      id: parsed.id,
      fileName: parsed.fileName,
      container: parsed.normalized.container,
      videoCodec: parsed.normalized.videoCodec,
      audioCodec: parsed.normalized.audioCodec,
      hasAudio: parsed.normalized.hasAudio,
      width: parsed.normalized.width,
      height: parsed.normalized.height,
      fps: parsed.normalized.fps,
      bitrateMbps: parsed.normalized.bitrateMbps,
      status: parsed.status,
      primaryReason: parsed.reasons[0],
      reasons: [...parsed.reasons],
      warnings: [...parsed.warnings],
    },
  };
  return JSON.stringify(payload);
}

export function deserializeImportVerdict(input) {
  const envelope = parseEnvelope(input, VERDICT_ENVELOPE_KIND);
  const rawVerdict = isPlainObject(envelope.verdict) ? envelope.verdict : envelope;
  const parsed = assertVerdictShape(rawVerdict);
  return buildVerdict({
    id: parsed.id,
    fileName: parsed.fileName,
    normalized: parsed.normalized,
    status: parsed.status,
    reasons: parsed.reasons,
    warnings: parsed.warnings,
  });
}

export function serializeImportSummary(summary) {
  if (!isPlainObject(summary)) {
    throw new TypeError('summary must be an object');
  }
  if (!Array.isArray(summary.items) || !Array.isArray(summary.invalid)) {
    throw new TypeError('summary must include items and invalid arrays');
  }
  return JSON.stringify({
    version: ENVELOPE_VERSION,
    kind: SUMMARY_ENVELOPE_KIND,
    summary,
  });
}

export function deserializeImportSummary(input) {
  const envelope = parseEnvelope(input, SUMMARY_ENVELOPE_KIND);
  const summary = isPlainObject(envelope.summary) ? envelope.summary : envelope;
  if (!isPlainObject(summary)) {
    throw new TypeError('summary must be an object');
  }
  if (!Array.isArray(summary.items) || !Array.isArray(summary.invalid)) {
    throw new TypeError('summary must include items and invalid arrays');
  }
  if (!isPlainObject(summary.counts)) {
    throw new TypeError('summary.counts must be an object');
  }
  for (const status of IMPORT_STATUSES) {
    const count = summary.counts[status];
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
      throw new RangeError(`summary.counts.${status} must be a non-negative finite number`);
    }
  }
  const verdicts = summary.items.map((item) => {
    const parsed = assertVerdictShape(item);
    return buildVerdict({
      id: parsed.id,
      fileName: parsed.fileName,
      normalized: parsed.normalized,
      status: parsed.status,
      reasons: parsed.reasons,
      warnings: parsed.warnings,
    });
  });
  return deepFreeze({
    ...summary,
    items: verdicts,
  });
}

export const IMPORT_RECIPE_OPS = Object.freeze([
  'evaluate',
  'summarize',
  'serialize-verdict',
  'deserialize-verdict',
  'serialize-summary',
  'deserialize-summary',
]);

/**
 * AI/API 레시피 실행기. 같은 판정 함수를 op 이름으로 호출한다.
 *
 * recipe:
 *  - { op: 'evaluate', media, options? }
 *  - { op: 'summarize', items, options? }
 *  - { op: 'serialize-verdict', verdict }
 *  - { op: 'deserialize-verdict', payload }
 *  - { op: 'serialize-summary', summary }
 *  - { op: 'deserialize-summary', payload }
 */
export function runImportCodecRecipe(recipe) {
  if (!isPlainObject(recipe)) {
    throw new TypeError('recipe must be a plain object');
  }
  switch (recipe.op) {
    case 'evaluate':
      return evaluateMediaSupport(recipe.media, recipe.options);
    case 'summarize':
      return summarizeImportBatch(recipe.items, recipe.options);
    case 'serialize-verdict':
      return serializeImportVerdict(recipe.verdict);
    case 'deserialize-verdict':
      return deserializeImportVerdict(recipe.payload);
    case 'serialize-summary':
      return serializeImportSummary(recipe.summary);
    case 'deserialize-summary':
      return deserializeImportSummary(recipe.payload);
    default:
      throw new RangeError(`unknown recipe op: ${recipe.op}`);
  }
}
