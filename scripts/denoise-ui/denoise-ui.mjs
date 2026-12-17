// denoise-ui.mjs — 클립별 영상·오디오 노이즈 제거 UI 순수 상태/연산 모듈 (DOM 의존 없음)

export const LIMITS = {
  video: { strength: [0, 100], temporalMix: [0, 100], detailPreserve: [0, 100] },
  audio: { strength: [0, 100], gateThreshold: [-60, 0], noiseProfileMaxSec: 30 },
  previewMaxSec: 10,
  detailLossThreshold: 80,
  cost: { medium: 40, high: 180, proxyRelative: 120 },
};

export const PRESETS = {
  weak: {
    label: '약하게', video: { strength: 25, temporalMix: 50, detailPreserve: 75, skinToneProtect: true },
    audio: { strength: 20, reverbReduction: false, gateThreshold: -50 },
  },
  standard: {
    label: '표준', video: { strength: 50, temporalMix: 60, detailPreserve: 50, skinToneProtect: true },
    audio: { strength: 45, reverbReduction: false, gateThreshold: -40 },
  },
  strong: {
    label: '강하게', video: { strength: 75, temporalMix: 70, detailPreserve: 30, skinToneProtect: false },
    audio: { strength: 75, reverbReduction: true, gateThreshold: -35 },
  },
  indoorLowLight: {
    label: '실내 저조도', video: { strength: 65, temporalMix: 80, detailPreserve: 40, skinToneProtect: true },
    audio: { strength: 35, reverbReduction: true, gateThreshold: -45 },
  },
  windNoise: {
    label: '바람 소리', video: { strength: 20, temporalMix: 40, detailPreserve: 80, skinToneProtect: true },
    audio: { strength: 60, reverbReduction: false, gateThreshold: -30 },
  },
};

export const ANALYSIS_STATUS = ['idle', 'analyzing', 'done', 'failed'];

export const STATE_VERSION = 1;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (name, v) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new TypeError(`${name} must be a finite number`); return v; };
const bool = (name, v) => { if (typeof v !== "boolean") throw new TypeError(`${name} must be a boolean`); return v; };
const assertKey = (v) => typeof v === 'string' && v.length > 0;
const sourceKeyError = () => new TypeError('sourceKey must be a non-empty string');
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const round3 = (v) => Math.round(v * 1000) / 1000;
const clone = (v) => structuredClone(v);
const VIDEO_NUM_KEYS = ['strength', 'temporalMix', 'detailPreserve'];
const AUDIO_NUM_KEYS = ['strength', 'gateThreshold'];
function applyVideoPatch(video, patch) {
  if (!isObj(patch)) throw new TypeError('video patch must be an object');
  const next = { ...video };
  for (const [k, v] of Object.entries(patch)) {
    if (VIDEO_NUM_KEYS.includes(k)) next[k] = clamp(num(k, v), LIMITS.video[k]);
    else if (k === 'skinToneProtect') next.skinToneProtect = bool(k, v);
    else throw new RangeError(`unknown video param: ${k}`);
  }
  return next;
}
function applyAudioPatch(audio, patch) {
  if (!isObj(patch)) throw new TypeError('audio patch must be an object');
  const next = { ...audio };
  for (const [k, v] of Object.entries(patch)) {
    if (AUDIO_NUM_KEYS.includes(k)) next[k] = clamp(num(k, v), LIMITS.audio[k]);
    else if (k === 'reverbReduction') next.reverbReduction = bool(k, v);
    else throw new RangeError(`unknown audio param: ${k}`);
  }
  return next;
}
function syncPreset(state, video, audio) {
  if (state.preset === 'custom') return 'custom';
  const p = PRESETS[state.preset];
  if (!p) return 'custom';
  const same = (a, b) => Object.entries(a).every(([k, v]) => b[k] === v);
  return same(p.video, video) && same(p.audio, audio) ? state.preset : 'custom';
}
const withUndo = (prev, next) => ({ ...next, undo: clone(prev) });
export function createState() {
  return {
    video: { ...PRESETS.standard.video },
    audio: { ...PRESETS.standard.audio, noiseProfile: null },
    preset: 'standard',
    analysis: { status: 'idle', progress: 0, error: null, needsReanalysis: false, sourceKey: null },
    preview: { ab: 'A', active: false, startSec: 0, endSec: 0 },
    undo: null,
  };
}
export function undo(state) {
  return state.undo ? clone(state.undo) : state;
}
export function updateVideo(state, patch) {
  const video = applyVideoPatch(state.video, patch);
  return withUndo(state, { ...state, video, preset: syncPreset(state, video, state.audio) });
}
export function updateAudio(state, patch) {
  const audio = applyAudioPatch(state.audio, patch);
  return withUndo(state, { ...state, audio, preset: syncPreset(state, state.video, audio) });
}
export function setNoiseProfile(state, seg, opts = {}) {
  if (!isObj(seg)) throw new TypeError('noise profile segment required');
  const start = clamp(num('startSec', seg.startSec), [0, Infinity]);
  let end = num('endSec', seg.endSec);
  if (opts.durationSec !== undefined) {
    const d = num('durationSec', opts.durationSec);
    if (d <= 0) throw new RangeError('durationSec must be > 0');
    end = Math.min(end, d);
  }
  if (end <= start) throw new RangeError('endSec must be greater than startSec');
  end = Math.min(end, start + LIMITS.audio.noiseProfileMaxSec);
  const audio = { ...state.audio, noiseProfile: { startSec: round3(start), endSec: round3(end) } };
  const a = state.analysis;
  const hadAnalysis = a.sourceKey !== null || a.status !== 'idle';
  const analysis = hadAnalysis ? { ...a, status: 'idle', progress: 0, error: null, needsReanalysis: true } : a;
  return withUndo(state, { ...state, audio, analysis });
}
export function applyPreset(state, name) {
  const p = PRESETS[name];
  if (!p) throw new RangeError(`unknown preset: ${name}`);
  return withUndo(state, {
    ...state,
    video: { ...state.video, ...p.video },
    audio: { ...state.audio, ...p.audio },
    preset: name,
  });
}
export function startAnalysis(state, sourceKey) {
  if (!assertKey(sourceKey)) throw sourceKeyError();
  if (state.analysis.status === 'analyzing') throw new Error('analysis already running');
  const analysis = { status: 'analyzing', progress: 0, error: null, needsReanalysis: false, sourceKey };
  return withUndo(state, { ...state, analysis });
}
export function advanceAnalysis(state, progress) {
  if (state.analysis.status !== 'analyzing') throw new Error('analysis is not running');
  const p = clamp(num('progress', progress), [0, 100]);
  const done = p >= 100;
  const analysis = { ...state.analysis, progress: p, status: done ? 'done' : 'analyzing', error: null, needsReanalysis: false };
  return withUndo(state, { ...state, analysis });
}
export function failAnalysis(state, message = '분석 실패') {
  if (state.analysis.status !== 'analyzing') throw new Error('analysis is not running');
  const analysis = { ...state.analysis, status: 'failed', error: String(message), needsReanalysis: false };
  return withUndo(state, { ...state, analysis });
}
export function cancelAnalysis(state) {
  if (state.analysis.status !== 'analyzing') return state;
  const analysis = { ...state.analysis, status: 'idle', progress: 0, error: null, needsReanalysis: true };
  return withUndo(state, { ...state, analysis });
}
export function markSourceChanged(state, sourceKey) {
  if (!assertKey(sourceKey)) throw sourceKeyError();
  if (state.analysis.sourceKey === sourceKey) return state;
  const analysis = { status: 'idle', progress: 0, error: null, needsReanalysis: true, sourceKey };
  return withUndo(state, { ...state, analysis });
}
export function setPreviewRange(state, range, opts = {}) {
  if (!isObj(range)) throw new TypeError('preview range required');
  const maxSec = opts.maxSec === undefined ? LIMITS.previewMaxSec : num('maxSec', opts.maxSec);
  if (maxSec <= 0) throw new RangeError('maxSec must be > 0');
  const start = clamp(num('startSec', range.startSec), [0, Infinity]);
  let end = num('endSec', range.endSec);
  if (end <= start) throw new RangeError('endSec must be greater than startSec');
  if (end - start > maxSec) end = start + maxSec;
  const preview = { ...state.preview, startSec: round3(start), endSec: round3(end) };
  return withUndo(state, { ...state, preview });
}
export function setPreviewAB(state, ab) {
  if (ab !== 'A' && ab !== 'B') throw new RangeError('ab must be "A" or "B"');
  return withUndo(state, { ...state, preview: { ...state.preview, ab } });
}
export function togglePreviewAB(state) {
  const ab = state.preview.ab === 'A' ? 'B' : 'A';
  return withUndo(state, { ...state, preview: { ...state.preview, ab } });
}
export function setPreviewActive(state, active) {
  bool('active', active);
  return withUndo(state, { ...state, preview: { ...state.preview, active } });
}
export function estimateCost({ width, height, durationSec, strength } = {}) {
  const w = num('width', width);
  const h = num('height', height);
  const d = num('durationSec', durationSec);
  if (w <= 0 || h <= 0) throw new RangeError('width and height must be > 0');
  if (d < 0) throw new RangeError('durationSec must be >= 0');
  const s = clamp(num('strength', strength), LIMITS.video.strength);
  const pixels = w * h;
  const relativeCost = Math.round((pixels / (1920 * 1080)) * d * (0.5 + s / 100) * 100) / 100;
  const grade = relativeCost >= LIMITS.cost.high ? 'high' : relativeCost >= LIMITS.cost.medium ? 'medium' : 'low';
  const proxyRecommended = relativeCost >= LIMITS.cost.proxyRelative || (pixels > 1920 * 1080 && d >= 30);
  const detailLossWarning = s >= LIMITS.detailLossThreshold;
  return { relativeCost, grade, proxyRecommended, detailLossWarning };
}
export function serializeState(state) {
  return JSON.stringify({ version: STATE_VERSION, state });
}
export function deserializeState(json) {
  if (typeof json !== 'string') throw new TypeError('serialized state must be a string');
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SyntaxError('invalid state JSON');
  }
  if (!isObj(parsed) || parsed.version !== STATE_VERSION || !isObj(parsed.state)) {
    throw new RangeError('unsupported state payload');
  }
  const s = parsed.state;
  const base = createState();
  const { noiseProfile: rawProfile, ...audioPatch } = isObj(s.audio) ? s.audio : {};
  const video = applyVideoPatch({ ...base.video }, s.video ?? {});
  const audio = applyAudioPatch({ ...base.audio }, audioPatch);
  audio.noiseProfile = null;
  if (isObj(rawProfile)) {
    const startSec = Math.max(0, num('startSec', rawProfile.startSec));
    const endSec = Math.max(0, num('endSec', rawProfile.endSec));
    if (endSec > startSec) audio.noiseProfile = { startSec, endSec };
  }
  const preset = s.preset === 'custom' || PRESETS[s.preset] ? s.preset : syncPreset(base, video, audio);
  const a = s.analysis;
  if (!isObj(a) || !ANALYSIS_STATUS.includes(a.status)) throw new RangeError('invalid analysis state');
  const analysis = {
    status: a.status,
    progress: a.status === 'analyzing' ? clamp(num('progress', a.progress ?? 0), [0, 100]) : a.status === 'done' ? 100 : 0,
    error: a.error ?? null,
    needsReanalysis: Boolean(a.needsReanalysis),
    sourceKey: a.sourceKey ?? null,
  };
  const p = s.preview;
  if (!isObj(p)) throw new RangeError('invalid preview state');
  const preview = {
    ab: p.ab === 'B' ? 'B' : 'A',
    active: Boolean(p.active),
    startSec: Math.max(0, num('startSec', p.startSec ?? 0)),
    endSec: Math.max(0, num('endSec', p.endSec ?? 0)),
  };
  if (preview.endSec < preview.startSec) preview.endSec = preview.startSec;
  const undoSnap = isObj(s.undo) ? deserializeState(JSON.stringify({ version: STATE_VERSION, state: s.undo })) : null;
  return { video, audio, preset, analysis, preview, undo: undoSnap };
}
