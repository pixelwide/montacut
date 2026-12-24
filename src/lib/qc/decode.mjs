// ffmpeg/ffprobe decoding helpers for the local QC engine (Node only; requires ffmpeg on PATH).
// Media is never modified: frames are read from stdout pipes of copies.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, openSync, readSync, statSync } from 'node:fs';

const pexec = promisify(execFile);
export const FFMPEG = process.env.MONTACUT_FFMPEG || 'ffmpeg';
export const FFPROBE = process.env.MONTACUT_FFPROBE || 'ffprobe';

export class DecodeError extends Error {
  constructor(code, message) { super(message); this.name = 'DecodeError'; this.code = code; }
}

const AUDIO_FAILURES = /Stream map|output file .*(does not contain|matches no streams)|does not contain any stream/i;

const describe = (e) => String(e?.stderr ?? e?.message ?? e).trim().split('\n').pop() || 'failed';

export async function probe(path) {
  // Cheap header-only read (moov/stsd). Falls back to a full format scan if fields are missing.
  let stdout;
  try {
    ({ stdout } = await pexec(FFPROBE, [
      '-v', 'error', '-print_format', 'json',
      '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames', path,
    ], { maxBuffer: 1 << 24, timeout: 20000 }));
  } catch (e) {
    throw new DecodeError('PROBE_FAILED', `ffprobe 실패: ${describe(e)}`);
  }
  let doc;
  try {
    doc = JSON.parse(stdout || '{}');
  } catch {
    throw new DecodeError('PROBE_PARSE', 'ffprobe 출력을 해석할 수 없습니다');
  }
  return parseProbe(path, doc);
}

export function parseProbe(path, doc) {
  const v = (doc.streams ?? []).find((s) => s.codec_type === 'video') ?? null;
  const a = (doc.streams ?? []).find((s) => s.codec_type === 'audio') ?? null;
  const [num, den] = String(v?.r_frame_rate ?? '30/1').split('/').map((x) => Number(x) || 0);
  const fps = den ? num / den : 30;
  const nb = Number(v?.nb_frames ?? 0);
  const duration_s = Number(doc.format?.duration ?? 0) || (nb && fps ? nb / fps : 0);
  return {
    path,
    duration_s, size_bytes: Number(doc.format?.size ?? 0),
    width: v?.width ?? 0, height: v?.height ?? 0, fps,
    video_codec: v?.codec_name ?? null, audio_codec: a?.codec_name ?? null,
    has_audio: !!a,
  };
}

/**
 * Decode n frames evenly spaced over the clip in ONE sequential pass:
 * fps=count/span resamples the window, -frames:v stops right after the n-th sample.
 */
export async function fetchFrames(path, { width = 160, height = 90, count = 6, from_s = 0, to_s = null, info = null } = {}) {
  const i = info ?? await probe(path);
  const dur = i.duration_s || 1;
  const start = Math.max(0, from_s);
  const end = to_s == null ? dur : Math.min(dur, to_s);
  const span = Math.max(0.01, end - start);
  const frameSize = width * height * 3;
  const args = ['-v', 'error'];
  if (start > 0) args.push('-ss', start.toFixed(3));
  args.push('-t', span.toFixed(3));
  args.push('-i', path, '-an', '-vf', `fps=${(count / span).toFixed(6)},scale=${width}:${height}:flags=area`,
    '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1');
  let stdout;
  try {
    ({ stdout } = await pexec(FFMPEG, args, { encoding: 'buffer', maxBuffer: frameSize * Math.max(4, count + 4), timeout: 60000 }));
  } catch (e) {
    throw new DecodeError('FRAME_DECODE', `ffmpeg 프레임 디코드 실패: ${describe(e)}`);
  }
  const frames = [];
  const step = span / Math.max(1, count);
  for (let k = 0; k * frameSize < stdout.length && k < count; k++) {
    frames.push({
      width, height,
      timestamp_ms: Math.round((start + step * (k + 0.5)) * 1000),
      pixels: new Uint8Array(stdout.subarray(k * frameSize, (k + 1) * frameSize)),
    });
  }
  if (!frames.length) throw new DecodeError('NO_FRAMES', '디코드된 프레임이 없습니다');
  return frames;
}

/** Decode full-clip mono s16le PCM at `rate` Hz and summarize level + loudness envelope. */
export async function fetchAudio(path, { rate = 8000, from_s = 0, dur_s = null, allowMissing = true } = {}) {
  const args = ['-v', 'error'];
  if (from_s > 0) args.push('-ss', from_s.toFixed(3));
  args.push('-i', path);
  if (dur_s != null) args.push('-t', dur_s.toFixed(3));
  args.push('-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1');
  let stdout;
  try {
    ({ stdout } = await pexec(FFMPEG, args, { encoding: 'buffer', maxBuffer: 1 << 28, timeout: 30000 }));
  } catch (e) {
    // No audio stream / empty stream span -> silence, not a failed clip.
    if (allowMissing && AUDIO_FAILURES.test(describe(e))) return summarizePcm(new Uint8Array(0), rate);
    throw new DecodeError('AUDIO_DECODE', `ffmpeg 오디오 디코드 실패: ${describe(e)}`);
  }
  return summarizePcm(stdout, rate);
}

const SILENCE_DBFS = -120;

export function summarizePcm(buf, rate) {
  const n = Math.floor(buf.length / 2);
  if (!n) return { samples: 0, mean_dbfs: SILENCE_DBFS, peak_dbfs: SILENCE_DBFS, rms: 0, envelope: [], rate, silent: true };
  const s = new Int16Array(buf.buffer, buf.byteOffset, n);
  let sum2 = 0, peak = 0;
  for (let i = 0; i < n; i++) {
    const v = s[i] / 32768;
    sum2 += v * v;
    const av = Math.abs(v);
    if (av > peak) peak = av;
  }
  const rms = Math.sqrt(sum2 / n);
  const win = Math.max(1, Math.round(rate * 0.05)); // 50ms window
  const envelope = [];
  for (let i = 0; i + win <= n; i += win) {
    let e = 0;
    for (let k = 0; k < win; k++) { const v = s[i + k] / 32768; e += v * v; }
    envelope.push(Math.sqrt(e / win));
  }
  return {
    samples: n, rate,
    rms: round(rms),
    mean_dbfs: rms > 0 ? round(20 * Math.log10(rms)) : SILENCE_DBFS,
    peak_dbfs: peak > 0 ? round(20 * Math.log10(peak)) : SILENCE_DBFS,
    envelope: envelope.map((v) => round(v)),
    raw: s,
    silent: rms === 0,
  };
}

const round = (v) => Math.round(v * 10000) / 10000;

function ensureReadableFile(path) {
  try {
    statSync(path);
  } catch {
    throw new DecodeError('NO_FILE', `원본 파일 없음: ${path}`);
  }
}

/** Full SHA-256 of a file's bytes, lowercase hex. Chunked so large clips never load whole. */
export function fileContentHash(path) {
  ensureReadableFile(path);
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** Async streaming variant used by the CLI so hashing large clips does not block the event loop. */
export function fileContentHashAsync(path) {
  ensureReadableFile(path);
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', (err) => reject(new DecodeError('READ_FAILED', `파일 해시 실패: ${err?.message ?? err}`)));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** Short content hash (24 hex chars) — display/ID form; the cache key keeps the full digest. */
export function shortContentHash(path) {
  return fileContentHash(path).slice(0, 24);
}

export function statKey(path) {
  const st = statSync(path);
  return `${st.size}:${Math.floor(st.mtimeMs)}`;
}

/** Stable digest of a measurement config object, so config edits invalidate the cache. */
export function configHash(config = {}) {
  const canon = (v) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  };
  return createHash('sha256').update(canon(config)).digest('hex').slice(0, 16);
}

/**
 * QC cache key inputs for one source file: full content digest + stat + config digest.
 * Contents stay authoritative (the stat fields only help hosts invalidate cheaply).
 */
export function cacheKeyParts(path, config = {}, extra = {}) {
  return {
    contentHash: fileContentHash(path),
    statKey: statKey(path),
    configHash: configHash(config),
    ...extra,
  };
}

/**
 * Audio/visual sync: cross-correlate the loudness envelope with the frame-difference
 * (motion) series. Frame differences may come from evenly spaced samples rather than
 * consecutive frames, so the audio envelope is resampled to the exact same time bins
 * before correlation and the lag is converted back to real frames.
 * Returns {offset_frames, score (-1..1), best_lag_s}.
 */
export function lipsyncOffset({
  frameDiffs,
  audioEnvelope,
  frameRate,
  frameTimestampsMs = null,
  sampleIntervalS = null,
  windowFrames = 3,
  maxLagFrames = 12,
}) {
  const fd = normalizeSeries(frameDiffs);
  if (!fd.length) return { offset_frames: null, score: 0, best_lag_s: null };
  let stepS = null;
  let bins = null;
  if (Array.isArray(frameTimestampsMs) && frameTimestampsMs.length === frameDiffs.length + 1) {
    bins = [];
    const deltas = [];
    for (let i = 0; i < frameDiffs.length; i++) {
      const t0 = frameTimestampsMs[i] / 1000;
      const t1 = frameTimestampsMs[i + 1] / 1000;
      bins.push([t0, t1]);
      if (t1 > t0) deltas.push(t1 - t0);
    }
    if (deltas.length) stepS = deltas.reduce((a, b) => a + b, 0) / deltas.length;
  }
  if (!Number.isFinite(stepS) || stepS <= 0) {
    stepS = Number.isFinite(sampleIntervalS) && sampleIntervalS > 0
      ? sampleIntervalS
      : 1 / Math.max(1, frameRate);
    bins = frameDiffs.map((_, i) => [i * stepS, (i + 1) * stepS]);
  }
  const ae = normalizeSeries(resampleEnvelopeToBins(audioEnvelope, bins));
  if (!ae.length) return { offset_frames: null, score: 0, best_lag_s: null };
  const frameStep = Math.max(1e-9, stepS * Math.max(1, frameRate));
  const maxLagSteps = Math.max(1, Math.round(maxLagFrames / frameStep));
  let best = { lag: 0, corr: -Infinity };
  for (let lag = -maxLagSteps; lag <= maxLagSteps; lag++) {
    let sum = 0, sa = 0, sb = 0, c = 0;
    for (let i = 0; i < fd.length; i++) {
      const j = i + lag;
      if (j < 0 || j >= ae.length) continue;
      sum += fd[i] * ae[j]; sa += fd[i] * fd[i]; sb += ae[j] * ae[j]; c++;
    }
    if (c < Math.max(4, fd.length / 3)) continue;
    const denom = Math.sqrt(sa * sb);
    const corr = denom > 0 ? sum / denom : 0;
    if (corr > best.corr) best = { lag, corr };
  }
  if (best.corr === -Infinity) return { offset_frames: null, score: 0, best_lag_s: null };
  return {
    offset_frames: round(best.lag * frameStep),
    score: round(Math.max(0, best.corr)),
    best_lag_s: round(best.lag * stepS),
    window_frames: windowFrames,
  };
}

function resampleEnvelopeToBins(env, bins, windowS = 0.05) {
  if (!Array.isArray(env) || !env.length) return [];
  return bins.map(([t0, t1]) => {
    const a0 = Math.max(0, t0);
    const a1 = Math.max(a0, t1);
    if (a1 <= a0) return 0;
    let sum = 0, weight = 0;
    const k0 = Math.max(0, Math.floor(a0 / windowS));
    const k1 = Math.min(env.length - 1, Math.floor((a1 - 1e-9) / windowS));
    for (let k = k0; k <= k1; k++) {
      const s = Math.max(a0, k * windowS);
      const e = Math.min(a1, (k + 1) * windowS);
      if (e > s) { sum += env[k] * (e - s); weight += e - s; }
    }
    return weight > 0 ? sum / weight : 0;
  });
}

function normalizeSeries(xs) {
  if (!xs?.length) return [];
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  const out = xs.map((v) => v - mean);
  const norm = Math.sqrt(out.reduce((s, v) => s + v * v, 0) / out.length) || 1;
  return out.map((v) => v / norm);
}
