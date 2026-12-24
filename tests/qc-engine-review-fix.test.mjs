import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  BUILTIN_PROFILES,
  DEFAULT_WEIGHTS,
  judgeClip,
  measureClip,
  normalizeProfile,
  resolveProfile,
  shiftEstimate,
  createLearningStore,
  recordDecision,
  applySuggestedWeights,
  runBatch,
} from '../src/lib/qc/index.mjs';
import { summarizePcm, fileContentHash, fileContentHashAsync, lipsyncOffset } from '../src/lib/qc/decode.mjs';
import { doReview } from '../scripts/qc-engine.mjs';

const GOOD_METRICS = {
  shake: 0,
  exposure: 100,
  clipping: 0,
  sharpness: 10,
  black_frame: 0,
  face_ratio: 0.5,
  face_size: 0.2,
  lipsync: 0.8,
  audio_level: -20,
  audio_clip: -3,
  freeze: 2,
  ai_finger: 0,
  ai_face_melt: 0.1,
  ai_text_garble: 0,
  ai_consistency: 0,
  ai_lipsync: 0,
  ai_background_melt: 0,
  ai_object_vanish: 0,
};

function stripedFrame(width = 40, height = 20) {
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.floor(x / 2) % 2 === 0 ? 255 : 0;
      const o = (y * width + x) * 3;
      pixels[o] = v; pixels[o + 1] = v; pixels[o + 2] = v;
    }
  }
  return { width, height, pixels };
}

test('qc sharpness uses a reachable percentage scale for the 4.0/5.0 gates', () => {
  const frame = stripedFrame();
  const measured = measureClip({ frames: [frame, frame] });
  assert.ok(measured.metrics.sharpness > 4, `sharpness=${measured.metrics.sharpness}`);
  const profile = resolveProfile('music_video');
  const verdict = judgeClip({ clip_id: 'sharp', metrics: { ...GOOD_METRICS, sharpness: measured.metrics.sharpness } }, profile);
  assert.equal(verdict.per_check.sharpness.pass, true);
  const blurred = judgeClip({ clip_id: 'blur', metrics: { ...GOOD_METRICS, sharpness: 1.5 } }, profile);
  assert.equal(blurred.per_check.sharpness.pass, false);
});

test('qc negative dBFS thresholds judge quiet vs clipped audio correctly', () => {
  const profile = normalizeProfile({
    name: 'audio-thresholds',
    checks: ['audio', 'audio_clip'],
    thresholds: { audio_level: -38, audio_clip: -0.3 },
  });
  const good = judgeClip({ clip_id: 'good', metrics: { audio_level: -20, audio_clip: -3 } }, profile);
  assert.equal(good.per_check.audio.pass, true);
  assert.equal(good.per_check.audio_clip.pass, true);
  const quiet = judgeClip({ clip_id: 'quiet', metrics: { audio_level: -90, audio_clip: -3 } }, profile);
  assert.equal(quiet.per_check.audio.pass, false);
  assert.equal(quiet.per_check.audio.severity ?? quiet.reasons.find((r) => r.check === 'audio')?.severity, 'fail');
  const clipped = judgeClip({ clip_id: 'clipped', metrics: { audio_level: -20, audio_clip: 0 } }, profile);
  assert.equal(clipped.per_check.audio_clip.pass, false);
});

test('qc ai_face_melt fails when blur is high, not when the clip is crisp', () => {
  const profile = resolveProfile('music_video');
  const crisp = judgeClip({ clip_id: 'crisp', metrics: { ...GOOD_METRICS, ai_face_melt: 0.1 } }, profile);
  const melted = judgeClip({ clip_id: 'melted', metrics: { ...GOOD_METRICS, ai_face_melt: 0.9 } }, profile);
  assert.equal(crisp.per_check.ai_face_melt.pass, true);
  assert.equal(melted.per_check.ai_face_melt.pass, false);
  assert.equal(melted.reasons.find((r) => r.check === 'ai_face_melt')?.severity, 'fail');
});

test('qc shake detection can reach the 14/18 px thresholds', () => {
  const width = 100, height = 10;
  const ref = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    ref[y * width + x] = (x * 37 + y * 101 + x * x * 7) % 256;
  }
  const shift = 14;
  const cur = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    cur[y * width + x] = x >= shift ? ref[y * width + (x - shift)] : ref[y * width + ((x - shift + width) % width)];
  }
  const est = shiftEstimate(ref, cur, width, height);
  assert.equal(est.dx, shift);
  assert.equal(est.dy, 0);
  assert.ok(Math.hypot(est.dx, est.dy) >= 14);

  const toRgb = (gray) => {
    const pixels = new Uint8Array(gray.length * 3);
    for (let i = 0; i < gray.length; i++) {
      pixels[i * 3] = gray[i]; pixels[i * 3 + 1] = gray[i]; pixels[i * 3 + 2] = gray[i];
    }
    return { width, height, pixels };
  };
  const measured = measureClip({ frames: [toRgb(ref), toRgb(cur)] });
  assert.ok(measured.metrics.shake >= 14, `shake=${measured.metrics.shake}`);
});

test('qc background-melt and consistency gates can fire', () => {
  const profile = resolveProfile('music_video');
  const bg = judgeClip({ clip_id: 'bg', metrics: { ...GOOD_METRICS, ai_background_melt: 1.8 } }, profile);
  assert.equal(bg.per_check.ai_background_melt.pass, false);
  const cons = judgeClip({ clip_id: 'cons', metrics: { ...GOOD_METRICS, ai_consistency: 15 } }, profile);
  assert.equal(cons.per_check.ai_consistency.pass, false);
});

test('qc face-missing clip warns instead of hard-failing', () => {
  const profile = resolveProfile('music_video');
  const verdict = judgeClip({ clip_id: 'landscape', metrics: { ...GOOD_METRICS, face_ratio: 0, face_size: 0 } }, profile);
  const faceReason = verdict.reasons.find((r) => r.check === 'face');
  assert.ok(faceReason);
  assert.equal(faceReason.severity, 'warn');
  assert.equal(verdict.passed, true);
});

test('qc lipsync resamples audio to actual sampled frame intervals', () => {
  const frameDiffs = [0.1, 0.9, 0.2, 0.8, 0.3, 0.7, 0.4];
  const timestampsMs = [500, 750, 1000, 1250, 1500, 1750, 2000, 2250];
  const env = new Array(50).fill(0);
  for (let bin = 1; bin <= 6; bin++) {
    const value = frameDiffs[bin - 1];
    const startWindow = Math.floor((0.5 + bin * 0.25) / 0.05);
    for (let k = 0; k < 5; k++) env[startWindow + k] = value;
  }
  const res = lipsyncOffset({ frameDiffs, audioEnvelope: env, frameRate: 24, frameTimestampsMs: timestampsMs });
  assert.equal(res.offset_frames, 6);
  assert.equal(res.best_lag_s, 0.25);
  assert.ok(res.score > 0.9);
});

test('qc learning suggestions are idempotent and keep mode profile weights as base', () => {
  const store = createLearningStore();
  recordDecision(store, { mode: 'music_video', clip_id: 'a', kind: 'drop', reasons: ['QC_LIPSYNC'] });
  applySuggestedWeights(store, 'music_video');
  const first = { ...store.modes.music_video.weights };
  applySuggestedWeights(store, 'music_video');
  const second = { ...store.modes.music_video.weights };
  assert.deepEqual(second, first);
  // music_video profile base lipsync=1.5, +0.08 for one drop.
  assert.equal(first.lipsync, 1.58);
  assert.equal(DEFAULT_WEIGHTS.lipsync, 1.2);
});

test('qc file hashing is chunked/async-compatible and per-clip batch errors are isolated', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qc-hash-'));
  try {
    const file = join(dir, 'blob.bin');
    const data = Buffer.alloc(1024 * 1024 + 123, 7);
    writeFileSync(file, data);
    const expected = createHash('sha256').update(data).digest('hex');
    assert.equal(fileContentHash(file), expected);
    assert.equal(await fileContentHashAsync(file), expected);

    const run = await doReview({
      inputs: [join(dir, 'missing-a.mp4'), join(dir, 'missing-b.mp4')],
      profile: resolveProfile('music_video'),
      samples: 2,
    });
    assert.equal(run.results.length, 2);
    assert.ok(run.results.every((r) => r.error && r.verdict === null));
    assert.equal(run.stats.failed, 2);

    const isolated = await runBatch({
      clips: [{ clip_id: 'a', contentHash: 'ha' }, { clip_id: 'b', contentHash: 'hb' }],
      profile: resolveProfile('music_video'),
      measure: async (clip) => {
        if (clip.clip_id === 'a') throw new Error('boom');
        return { clip_id: clip.clip_id, metrics: { ...GOOD_METRICS } };
      },
    });
    assert.equal(isolated.stats.failed, 1);
    assert.equal(isolated.results[1].verdict.passed, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('qc CLI entry guard works through a symlink path with spaces', () => {
  const repo = resolve(import.meta.dirname, '..');
  const dir = mkdtempSync(join(tmpdir(), 'qc cli '));
  try {
    const link = join(dir, 'qc engine link.mjs');
    symlinkSync(join(repo, 'scripts', 'qc-engine.mjs'), link);
    const out = spawnSync(process.execPath, [link, 'modes'], { cwd: repo, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /music_video/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('qc silent audio is treated as -120 dBFS and fails the audio gate', () => {
  const empty = summarizePcm(new Uint8Array(0), 8000);
  assert.equal(empty.mean_dbfs, -120);
  const zeros = summarizePcm(new Uint8Array(3200), 8000);
  assert.equal(zeros.mean_dbfs, -120);
  assert.equal(zeros.silent, true);
  const profile = normalizeProfile({ name: 'audio-only', checks: ['audio'], thresholds: { audio_level: -38 } });
  const verdict = judgeClip({ clip_id: 'silent', metrics: { audio_level: zeros.mean_dbfs } }, profile);
  assert.equal(verdict.per_check.audio.pass, false);
  assert.equal(verdict.reasons.find((r) => r.check === 'audio')?.severity, 'fail');
});

test('qc normalizeProfile rejects bad threshold/weight types, ranges and unknown keys', () => {
  assert.throws(() => normalizeProfile({ name: 'x', thresholds: { sharpness: '4' } }), /임계값/);
  assert.throws(() => normalizeProfile({ name: 'x', thresholds: { sharpness: NaN } }), /임계값/);
  assert.throws(() => normalizeProfile({ name: 'x', thresholds: { clipping: 2 } }), /범위/);
  assert.throws(() => normalizeProfile({ name: 'x', thresholds: { nope: 1 } }), /알 수 없는 임계값/);
  assert.throws(() => normalizeProfile({ name: 'x', weights: { sharpness: -1 } }), /가중치/);
  assert.throws(() => normalizeProfile({ name: 'x', weights: { nope: 1 } }), /알 수 없는 가중치/);
  assert.throws(() => normalizeProfile({ name: 'x', bogus: true }), /알 수 없는 프로필 키/);
  const ok = normalizeProfile({ name: 'x', thresholds: { sharpness: 3 }, weights: { sharpness: 2 } });
  assert.equal(ok.thresholds.sharpness, 3);
  assert.equal(ok.weights.sharpness, 2);
});
