#!/usr/bin/env node
// MontaCut local QC engine CLI / API (token-free). Subcommands:
//   review  --mode <name> --inputs a.mp4,b.mp4 [--json out.json] [--concurrency N]
//   compare --inputs a.mp4,b.mp4 ... (runs every builtin mode and prints a score table)
//   modes   [--profiles profiles.json]            (list builtin + custom modes)
//   save-mode --profiles p.json --draft d.json    (save a custom mode by name)
//   record  --learning l.json --mode m --clip id --kind keep|drop [--reasons "QC_X,QC_Y"]
//   train   --learning l.json --mode m            (suggest + apply weights)
//   help

import { readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BUILTIN_PROFILES, listProfiles, normalizeProfile, resolveProfile, saveProfile, deleteProfile, describeAiReviewMode,
} from '../src/lib/qc/profiles.mjs';
import { runBatch, createQcCache, profileFingerprint, planAiReviewPass } from '../src/lib/qc/batch.mjs';
import { measureClip } from '../src/lib/qc/metrics.mjs';
import { createLearningStore, recordDecision, applySuggestedWeights, modeSummary, serializeLearning } from '../src/lib/qc/learning.mjs';
import { fetchFrames, fetchAudio, probe, fileContentHashAsync, lipsyncOffset } from '../src/lib/qc/decode.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'help';
const opt = (name, def = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1] ?? true) : def;
};
function readJson(p, def) {
  if (!p || !existsSync(p)) return def;
  return JSON.parse(readFileSync(p, 'utf8'));
}
function loadProfiles() { return readJson(opt('profiles'), []) ?? []; }

/** Measure one clip: frames (rgb24) + audio envelope + lipsync offset. */
export async function measureFile(path, { mode = 'music_video', samples = 8, width = 160, height = 90, configHash = '', contentHash = null } = {}) {
  const info = await probe(path);
  // frames + audio read the source concurrently (two independent pipes, no shared state).
  const [frames, audio] = await Promise.all([
    fetchFrames(path, { width, height, count: samples, info }),
    info.has_audio ? fetchAudio(path, { rate: 8000 }) : Promise.resolve(null),
  ]);
  const frameDiffs = [];
  for (let i = 1; i < frames.length; i++) {
    let d = 0;
    const a = frames[i - 1].pixels, b = frames[i].pixels;
    for (let k = 0; k < a.length; k++) d += Math.abs(a[k] - b[k]);
    frameDiffs.push(d / a.length);
  }
  const frameTimestampsMs = frames.map((f) => f.timestamp_ms);
  const sync = audio
    ? lipsyncOffset({ frameDiffs, audioEnvelope: audio.envelope, frameRate: info.fps, frameTimestampsMs })
    : null;
  const measured = measureClip({
    clip_id: path,
    frames,
    audio: audio ? {
      mean_dbfs: audio.mean_dbfs, peak_dbfs: audio.peak_dbfs,
      lipsync_score: sync?.score ?? null, lipsync_offset_frames: sync ? Math.abs(sync.offset_frames ?? 0) : null,
    } : {},
  }, { configHash });
  measured.info = info;
  measured.sync = sync;
  measured.contentHash = contentHash ?? await fileContentHashAsync(path);
  return measured;
}

/** Decode once, measure once per clip, then judge with one profile. */
export async function doReview({ inputs, profile, customProfiles = [], concurrency = 4, cache = createQcCache(), samples = 8, aiMode = null }) {
  const measuredById = new Map();
  const clips = await Promise.all(inputs.map(async (p) => {
    const clip = { clip_id: p, path: p, configHash: `s${samples}` };
    try {
      clip.contentHash = await fileContentHashAsync(p);
    } catch (e) {
      clip.hashError = String(e?.message ?? e);
    }
    return clip;
  }));
  const run = await runBatch({
    clips, profile, cache, concurrency,
    measure: async (clip) => {
      if (clip.hashError) throw new Error(clip.hashError);
      const m = await measureFile(clip.path, {
        mode: profile.name, samples, configHash: `s${samples}`, width: 160, height: 90,
        contentHash: clip.contentHash,
      });
      measuredById.set(clip.clip_id, m);
      return m;
    },
  });
  // Attach content-addressed metric info + raw measured payload (sync/info/audio) on results.
  for (let i = 0; i < run.results.length; i++) {
    const r = run.results[i];
    if (r.metrics) r.contentHash = clips[i].contentHash;
    const m = measuredById.get(clips[i].clip_id);
    if (m) {
      r.sync = m.sync ?? null;
      r.audio = m.metrics?.audio ?? null;
      r.info = m.info ? { width: m.info.width ?? null, height: m.info.height ?? null, fps: m.info.fps ?? null, duration_s: m.info.duration_s ?? null, has_audio: !!m.info.has_audio } : null;
    }
  }
  run.clips = clips;
  if (aiMode) {
    run.ai_pass = describeAiReviewModeLocal(aiMode, run.results);
  }
  return run;
}

function describeAiReviewModeLocal(aiMode, results) {
  const verdicts = results.filter((r) => r.verdict).map((r) => ({ clip_id: r.clip_id, passed: r.verdict.passed, score: r.verdict.score }));
  const plan = planAiReviewPass({ aiMode, verdicts });
  return {
    mode: aiMode, ai_targets: plan.ai_targets, ai_target_count: plan.ai_targets.length,
    saved_calls: plan.saved_calls ?? (verdicts.length - plan.ai_targets.length),
    note: plan.token_note,
  };
}

function isCliEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    const entryPath = realpathSync(entry);
    return pathToFileURL(entryPath).href === pathToFileURL(selfPath).href;
  } catch {
    try {
      return pathToFileURL(entry).href === import.meta.url;
    } catch {
      return false;
    }
  }
}

if (isCliEntry()) {
  main().catch((e) => { console.error('qc-engine error:', e?.message ?? e?.stack ?? e); process.exit(1); });
}

async function main() {
  if (cmd === 'review') {
    const cp = loadProfiles();
    const profile = resolveProfile(opt('mode', 'music_video'), cp);
    const inputs = String(opt('inputs', '')).split(',').filter(Boolean);
    const run = await doReview({
      inputs, profile, customProfiles: cp, concurrency: Number(opt('concurrency', 4)),
      samples: Number(opt('samples', 8)), aiMode: opt('ai-mode'),
    });
    const out = opt('json');
    const plain = {
      schema: 'montacut-qc-report/1.0.0', mode: profile.name, profile_fingerprint: run.profile_fingerprint,
      stats: run.stats, cache_size: run.cache_size, ai_pass: run.ai_pass ?? null,
      results: run.results.map((r) => ({
        clip_id: r.clip_id, contentHash: r.contentHash ?? null, cached: r.cached, error: r.error ?? null,
        verdict: r.verdict, metrics: r.metrics, audio: r.audio ?? null, sync: r.sync ?? null, info: r.info ?? null,
      })),
    };
    if (out) writeFileSync(out, JSON.stringify(plain, null, 2));
    console.log(JSON.stringify({ mode: profile.name, stats: run.stats, cache_size: run.cache_size, ai_pass: run.ai_pass ?? null, results: plain.results.map((r) => ({ clip_id: r.clip_id, cached: r.cached, score: r.verdict?.score, passed: r.verdict?.passed, reasons: r.verdict?.reasons?.map((x) => x.code) })) }, null, 2));
    return;
  }
  if (cmd === 'compare') {
    const cp = loadProfiles();
    const inputs = String(opt('inputs', '')).split(',').filter(Boolean);
    const rows = [];
    for (const name of Object.keys(BUILTIN_PROFILES)) {
      const profile = resolveProfile(name, cp);
      const run = await doReview({ inputs, profile, customProfiles: cp, concurrency: Number(opt('concurrency', 4)) });
      rows.push({
        mode: name,
        per_clip: run.results.map((r) => ({ clip: r.clip_id.split('/').pop(), score: r.verdict?.score, passed: r.verdict?.passed, reasons: r.verdict?.reasons?.map((x) => x.code) })),
        elapsed_ms: run.stats.elapsed_ms, cache_hits: run.stats.cache_hits,
      });
    }
    console.table(rows.flatMap((r) => r.per_clip.map((c) => ({ mode: r.mode, clip: c.clip, score: c.score, passed: c.passed, reasons: (c.reasons ?? []).join(' ') }))));
    return;
  }
  if (cmd === 'modes') {
    const cp = loadProfiles();
    console.log(JSON.stringify(listProfiles(cp).map((p) => ({ name: p.name, label: p.label, builtin: !!BUILTIN_PROFILES[p.name], checks: p.checks.length })), null, 2));
    return;
  }
  if (cmd === 'save-mode') {
    const cp = loadProfiles();
    const draft = readJson(opt('draft'));
    if (!draft) throw new Error('--draft <file.json> 필요');
    const next = saveProfile(cp, draft);
    if (opt('profiles')) writeFileSync(opt('profiles'), JSON.stringify(next, null, 2));
    console.log(JSON.stringify({ saved: normalizeProfile(draft).name, profiles_file: opt('profiles'), total: next.length }, null, 2));
    return;
  }
  if (cmd === 'record') {
    const learning = createLearningStore(readJson(opt('learning'), null));
    recordDecision(learning, {
      mode: opt('mode', 'music_video'), clip_id: opt('clip'), kind: opt('kind'),
      reasons: String(opt('reasons', '')).split(',').filter(Boolean), score: Number(opt('score', NaN)) || null,
    });
    if (opt('learning')) writeFileSync(opt('learning'), serializeLearning(learning));
    console.log(JSON.stringify(modeSummary(learning), null, 2));
    return;
  }
  if (cmd === 'train') {
    const learning = createLearningStore(readJson(opt('learning'), null));
    const s = applySuggestedWeights(learning, opt('mode', 'music_video'));
    if (opt('learning')) writeFileSync(opt('learning'), serializeLearning(learning));
    console.log(JSON.stringify({ mode: opt('mode', 'music_video'), adjustments: s.adjustments, weights: s.weights, samples: s.samples }, null, 2));
    return;
  }
  if (cmd !== 'help' && cmd !== '--help' && cmd !== '-h') {
    console.error(`알 수 없는 명령: ${cmd}`);
    process.exitCode = 2;
  }
  console.log(`MontaCut local QC engine CLI
  node scripts/qc-engine.mjs review --mode music_video --inputs a.mp4,b.mp4 [--json out.json] [--concurrency 8] [--ai-mode token_saver]
  node scripts/qc-engine.mjs compare --inputs a.mp4,b.mp4
  node scripts/qc-engine.mjs modes [--profiles p.json]
  node scripts/qc-engine.mjs save-mode --profiles p.json --draft d.json
  node scripts/qc-engine.mjs record --learning l.json --mode music_video --clip a.mp4 --kind keep
  node scripts/qc-engine.mjs train --learning l.json --mode music_video
  node scripts/qc-fixtures.mjs [outdir=fixtures/qc] [names csv]   (ffmpeg로 테스트 픽스처 재생성)`);
}
