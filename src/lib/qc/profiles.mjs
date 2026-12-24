// Review-mode profiles: one measurement engine (measure.mjs) + per-mode thresholds and weights.
// Built-in modes: music_video / film / drama. Users can save custom modes by name.

export const QC_SCHEMA = 'montacut-qc/1.0.0';

/** Metric catalogue: name -> {unit, direction, default}. direction 'high' = higher is better. */
export const METRICS = {
  shake: { unit: 'px/frame', direction: 'low', default: 14 },
  exposure_low: { unit: 'mean luma', direction: 'high', default: 40 },
  exposure_high: { unit: 'mean luma', direction: 'low', default: 215 },
  clipping: { unit: 'ratio', direction: 'low', default: 0.22 },
  sharpness: { unit: 'edge density %', direction: 'high', default: 4.0 },
  black_frame: { unit: 'black ratio', direction: 'low', default: 0.9 },
  face_missing: { unit: 'face ratio', direction: 'high', default: 0.5 },
  face_size: { unit: 'frame ratio', direction: 'low', default: 0.55 },
  lipsync: { unit: 'sync score', direction: 'high', default: 0.35 },
  audio_level: { unit: 'dBFS mean', direction: 'high', default: -38 },
  audio_clip: { unit: 'peak dBFS', direction: 'low', default: -0.3 },
  freeze: { unit: 'frame delta', direction: 'high', default: 0.6 },

  // AI-video failure modes (generative artefacts).
  ai_finger: { unit: 'anomaly score', direction: 'low', default: 0.7 },
  ai_face_melt: { unit: 'blur ratio', direction: 'low', default: 0.45 },
  ai_text_garble: { unit: 'glyph anomaly', direction: 'low', default: 0.6 },
  ai_consistency: { unit: 'face/wardrobe drift', direction: 'low', default: 14 },
  ai_lipsync: { unit: 'offset frames', direction: 'low', default: 3 },
  ai_background_melt: { unit: 'warp score', direction: 'low', default: 1.6 },
  ai_object_vanish: { unit: 'object loss score', direction: 'low', default: 0.5 },
};

/** Check definitions: which metrics each gate reads and how a gate fails. */
export const CHECKS = {
  shake: { title: '흔들림', metric: 'shake', fail: 'high', weightKey: 'shake' },
  exposure: { title: '노출', metric: 'exposure_low', metricHigh: 'exposure_high', weightKey: 'exposure' },
  clipping: { title: '하이라이트/암부 클리핑', metric: 'clipping', fail: 'high', weightKey: 'exposure' },
  sharpness: { title: '선명도', metric: 'sharpness', fail: 'low', weightKey: 'sharpness' },
  black_frame: { title: '블랙 프레임', metric: 'black_frame', fail: 'high', weightKey: 'black_frame' },
  face: { title: '얼굴 검출·크기', metric: 'face_missing', fail: 'low', weightKey: 'face' },
  lipsync: { title: '립싱크 타이밍', metric: 'lipsync', fail: 'low', weightKey: 'lipsync' },
  audio: { title: '오디오 레벨', metric: 'audio_level', fail: 'low', weightKey: 'audio' },
  audio_clip: { title: '오디오 클리핑', metric: 'audio_clip', fail: 'high', weightKey: 'audio' },
  freeze: { title: '정지 프레임', metric: 'freeze', fail: 'low', weightKey: 'freeze' },

  ai_finger: { title: 'AI: 손가락 개수 이상', metric: 'ai_finger', fail: 'high', weightKey: 'ai_defect' },
  ai_face_melt: { title: 'AI: 얼굴 뭉개짐', metric: 'ai_face_melt', fail: 'high', weightKey: 'ai_defect' },
  ai_text_garble: { title: 'AI: 글자 깨짐', metric: 'ai_text_garble', fail: 'high', weightKey: 'ai_defect' },
  ai_consistency: { title: 'AI: 얼굴·옷 일관성 오류', metric: 'ai_consistency', fail: 'high', weightKey: 'ai_defect' },
  ai_lipsync: { title: 'AI: 립싱크 어긋남', metric: 'ai_lipsync', fail: 'high', weightKey: 'ai_defect' },
  ai_background_melt: { title: 'AI: 배경 녹아내림', metric: 'ai_background_melt', fail: 'high', weightKey: 'ai_defect' },
  ai_object_vanish: { title: 'AI: 물체 소실', metric: 'ai_object_vanish', fail: 'high', weightKey: 'ai_defect' },
};

export const DEFAULT_WEIGHTS = {
  shake: 1.0, exposure: 1.0, sharpness: 1.0, black_frame: 1.4, face: 0.8,
  lipsync: 1.2, audio: 1.0, freeze: 1.0, ai_defect: 1.0,
};

const BASE_GATES = {
  shake: 14, exposure_low: 40, exposure_high: 215, clipping: 0.22, sharpness: 4.0,
  black_frame: 0.9, face_missing: 0.4, face_size: 0.55, lipsync: 0.35,
  audio_level: -38, audio_clip: -0.3, freeze: 0.6,
  ai_finger: 0.7, ai_face_melt: 0.45, ai_text_garble: 0.6, ai_consistency: 14,
  ai_lipsync: 3, ai_background_melt: 1.6, ai_object_vanish: 0.5,
};

const AI_CHECKS = ['ai_finger', 'ai_face_melt', 'ai_text_garble', 'ai_consistency', 'ai_lipsync', 'ai_background_melt', 'ai_object_vanish'];

/** Built-in modes. `checks` = active gates; `thresholds` = gate values; `weights` = score weights. */
export const BUILTIN_PROFILES = {
  music_video: {
    name: 'music_video', label: '뮤직비디오', builtin: true,
    checks: ['shake', 'exposure', 'clipping', 'sharpness', 'black_frame', 'face', 'lipsync', 'audio', 'audio_clip', 'freeze', ...AI_CHECKS],
    thresholds: { ...BASE_GATES, shake: 18, face_missing: 0.3, lipsync: 0.30, ai_lipsync: 3 },
    weights: { ...DEFAULT_WEIGHTS, lipsync: 1.5, face: 1.0 },
  },
  film: {
    name: 'film', label: '영화', builtin: true,
    checks: ['shake', 'exposure', 'clipping', 'sharpness', 'black_frame', 'face', 'audio', 'audio_clip', 'freeze', ...AI_CHECKS],
    thresholds: { ...BASE_GATES, shake: 8, exposure_low: 28, exposure_high: 228, sharpness: 5.0, face_missing: 0.25, black_frame: 0.85 },
    weights: { ...DEFAULT_WEIGHTS, shake: 1.6, sharpness: 1.4, black_frame: 1.0, lipsync: 0.5 },
  },
  drama: {
    name: 'drama', label: '드라마', builtin: true,
    checks: ['shake', 'exposure', 'clipping', 'sharpness', 'black_frame', 'face', 'lipsync', 'audio', 'audio_clip', 'freeze', ...AI_CHECKS],
    thresholds: { ...BASE_GATES, shake: 10, face_missing: 0.35, lipsync: 0.40, audio_level: -42 },
    weights: { ...DEFAULT_WEIGHTS, face: 1.3, lipsync: 1.3, audio: 1.2 },
  },
};

export class ProfileError extends Error {
  constructor(code, message) { super(message); this.name = 'ProfileError'; this.code = code; }
}

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

const PROFILE_KEYS = new Set(['schema', 'name', 'label', 'builtin', 'base', 'checks', 'thresholds', 'weights', 'allowOverride']);
const THRESHOLD_RANGES = {
  shake: [0, Infinity], exposure_low: [0, 255], exposure_high: [0, 255], clipping: [0, 1],
  sharpness: [0, Infinity], black_frame: [0, 1], face_missing: [0, 1], face_size: [0, 1],
  lipsync: [0, 1], audio_level: [-120, 0], audio_clip: [-120, 0], freeze: [0, Infinity],
  ai_finger: [0, 1], ai_face_melt: [0, 1], ai_text_garble: [0, 1], ai_consistency: [0, Infinity],
  ai_lipsync: [0, Infinity], ai_background_melt: [0, Infinity], ai_object_vanish: [0, 1],
};

/** Validate + normalize a profile (builtin or custom). Unknown keys rejected. */
export function normalizeProfile(input) {
  if (!isObj(input)) throw new ProfileError('INVALID_PROFILE', '프로필은 객체여야 합니다');
  for (const key of Object.keys(input)) {
    if (!PROFILE_KEYS.has(key)) throw new ProfileError('UNKNOWN_KEY', `알 수 없는 프로필 키: ${key}`);
  }
  if (input.base !== undefined && input.base !== null && !BUILTIN_PROFILES[input.base]) {
    throw new ProfileError('UNKNOWN_BASE', `알 수 없는 기본 모드: ${input.base}`);
  }
  const base = BUILTIN_PROFILES[input.base ?? input.name] ?? null;
  const name = String(input.name ?? '').trim();
  if (!name) throw new ProfileError('INVALID_NAME', '모드 이름이 필요합니다');
  if (input.checks !== undefined && !Array.isArray(input.checks)) {
    throw new ProfileError('INVALID_CHECKS', 'checks는 배열이어야 합니다');
  }
  const checks = input.checks ?? base?.checks ?? BUILTIN_PROFILES.music_video.checks;
  for (const c of checks) {
    if (typeof c !== 'string' || !CHECKS[c]) throw new ProfileError('UNKNOWN_CHECK', `알 수 없는 검수 항목: ${c}`);
  }
  const thresholds = { ...(base?.thresholds ?? BUILTIN_PROFILES.music_video.thresholds) };
  if (input.thresholds !== undefined) {
    if (!isObj(input.thresholds)) throw new ProfileError('INVALID_THRESHOLDS', 'thresholds는 객체여야 합니다');
    for (const [key, value] of Object.entries(input.thresholds)) {
      if (!(key in METRICS)) throw new ProfileError('UNKNOWN_THRESHOLD', `알 수 없는 임계값 키: ${key}`);
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ProfileError('INVALID_THRESHOLD', `임계값은 유한한 숫자여야 합니다: ${key}`);
      }
      const range = THRESHOLD_RANGES[key];
      if (range && (value < range[0] || value > range[1])) {
        throw new ProfileError('INVALID_THRESHOLD', `임계값 범위(${range[0]}..${range[1]}) 위반: ${key}=${value}`);
      }
      thresholds[key] = value;
    }
  }
  const weights = { ...(base?.weights ?? DEFAULT_WEIGHTS) };
  if (input.weights !== undefined) {
    if (!isObj(input.weights)) throw new ProfileError('INVALID_WEIGHTS', 'weights는 객체여야 합니다');
    for (const [key, value] of Object.entries(input.weights)) {
      if (!(key in DEFAULT_WEIGHTS)) throw new ProfileError('UNKNOWN_WEIGHT', `알 수 없는 가중치 키: ${key}`);
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 5) {
        throw new ProfileError('INVALID_WEIGHT', `가중치는 0..5 유한 숫자여야 합니다: ${key}=${value}`);
      }
      weights[key] = value;
    }
  }
  const uniqChecks = [...new Set(checks)];
  return {
    schema: QC_SCHEMA,
    name, label: String(input.label ?? name), builtin: false,
    base: input.base ?? base?.name ?? 'music_video',
    checks: uniqChecks,
    thresholds, weights,
  };
}

export function listProfiles(customProfiles = []) {
  return [...Object.values(BUILTIN_PROFILES), ...customProfiles];
}

/** Resolve a mode by name: custom profiles override builtins when names collide. */
export function resolveProfile(name, customProfiles = []) {
  const hit = customProfiles.find((p) => p && p.name === name);
  if (hit) return normalizeProfile(hit);
  const builtin = BUILTIN_PROFILES[name];
  if (builtin) return { schema: QC_SCHEMA, ...builtin };
  throw new ProfileError('NOT_FOUND', `모드를 찾을 수 없습니다: ${name}`);
}

/** Create/update a custom mode. Total renames are not allowed (name is the key). */
export function saveProfile(customProfiles = [], draft) {
  const norm = normalizeProfile(draft);
  if (BUILTIN_PROFILES[norm.name] && !draft.allowOverride) {
    throw new ProfileError('RESERVED_NAME', `기본 모드 이름은 덮어쓸 수 없습니다: ${norm.name}`);
  }
  const rest = customProfiles.filter((p) => p && p.name !== norm.name);
  return [...rest, norm];
}

export function deleteProfile(customProfiles = [], name) {
  const next = customProfiles.filter((p) => p && p.name !== name);
  if (next.length === customProfiles.length) throw new ProfileError('NOT_FOUND', `커스텀 모드가 없습니다: ${name}`);
  return next;
}

/** AI review mode (p58): how the local QC stage is used by each AI mode. */
export const AI_REVIEW_MODES = {
  local_only: { label: '로컬 검수만', local_qc: true, ai_pass: false, caption: '로컬 검수만 실행 (토큰 0)' },
  token_saver: { label: '토큰 절약', local_qc: true, ai_pass: 'flagged_only', caption: '로컬 검수로 후보를 걸러 통과분만 AI로' },
  full_ai: { label: '전체 AI', local_qc: true, ai_pass: 'all', caption: '전체 클립을 AI로, 로컬 검수는 사전 기준선' },
};
export const DEFAULT_AI_REVIEW_MODE = 'token_saver';

export function describeAiReviewMode(modeName) {
  const m = AI_REVIEW_MODES[modeName];
  if (!m) throw new ProfileError('UNKNOWN_AI_MODE', `알 수 없는 AI 검수 모드: ${modeName}`);
  return { name: modeName, ...m };
}

/** Which clips reach the AI pass for a given mode given local verdicts. */
export function selectClipsForAiPass(modeName, verdicts) {
  const mode = describeAiReviewMode(modeName);
  const list = Array.isArray(verdicts) ? verdicts : [];
  if (!mode.ai_pass) return [];
  if (mode.ai_pass === 'all') return list.map((v) => v.clip_id);
  return list.filter((v) => v && v.passed).map((v) => v.clip_id);
}
