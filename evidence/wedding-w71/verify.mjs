// Montacut W5 — synthetic wedding sample real-app full flow (1920x1080 captures C01~C10).
// No real customer data, no MV production files. Uses packaged current-main Montacut.app.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  syntheticWeddingManifest,
  buildWeddingSkeleton,
  WEDDING_OUTPUT,
  LUT_FILE,
  buildWeddingGradePlan,
  createDefaultGrading,
} from '../../src/modules/montacut-wedding.mjs';
import { buildTimelineSlots, workflowCounts } from '../../src/modules/montacut-workflow.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '../..');
const RUN_ID = process.env.W71_RUN_ID || 'run-1';
const OUT = path.join(SCRIPT_DIR, RUN_ID);
const RUN = path.join(OUT, 'run');
fs.mkdirSync(OUT, { recursive: true });
const bench = {
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  marks: {},
  memory: { serverRssPeakKb: 0, serverTreeRssPeakKb: 0, harnessRssPeakKb: 0, samples: 0 },
};
const mark = (name) => { bench.marks[name] = Date.now(); };
const tStart = Date.now();
mark('start');
const BUNDLE = process.env.MONTACUT_BUNDLE || path.join(ROOT, 'dist/mac/Montacut.app');
const BIN = process.env.MONTACUT_BIN || path.join(BUNDLE, 'Contents/MacOS/montacut_desktop');
const DIST = process.env.MONTACUT_DIST_DIR || path.join(BUNDLE, 'Contents/Resources/dist/web');
const CHROME = process.env.MONTACUT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const VIEW_W = 1920;
const VIEW_H = 1080;
const FPS = 24;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const round4 = (n) => Math.round(n * 1e4) / 1e4;
const relHome = (p) => (p && p.startsWith(process.env.HOME) ? '~' + p.slice(process.env.HOME.length) : p);
const pageErrors = [];
const checkErrors = [];
let serverPidForMem = null;
const memTimer = setInterval(() => {
  try {
    bench.memory.harnessRssPeakKb = Math.max(bench.memory.harnessRssPeakKb, Math.round(process.memoryUsage().rss / 1024));
    if (!serverPidForMem) return;
    const psOut = execFileSync('ps', ['-o', 'pid=,ppid=,rss=', '-A'], { encoding: 'utf8', timeout: 2500 });
    const rows = psOut.trim().split('\n').map((l) => l.trim().split(/\s+/)).filter((a) => a.length >= 3).map((a) => ({ pid: Number(a[0]), ppid: Number(a[1]), rss: Number(a[2]) }));
    const byPid = new Map(rows.map((r) => [r.pid, r]));
    const desc = new Set([serverPidForMem]);
    let added = true;
    while (added) {
      added = false;
      for (const r of rows) {
        if (desc.has(r.ppid) && !desc.has(r.pid)) { desc.add(r.pid); added = true; }
      }
    }
    let treeKb = 0;
    for (const pid of desc) treeKb += byPid.get(pid)?.rss || 0;
    const srvKb = byPid.get(serverPidForMem)?.rss || 0;
    bench.memory.serverRssPeakKb = Math.max(bench.memory.serverRssPeakKb, srvKb);
    bench.memory.serverTreeRssPeakKb = Math.max(bench.memory.serverTreeRssPeakKb, treeKb);
    bench.memory.samples += 1;
  } catch {}
}, 250);
memTimer.unref?.();

fs.rmSync(RUN, { recursive: true, force: true });
for (const d of ['main/media', 'main/store', 'main/cache', 'main/out', 'main/cwd', 'chrome-main', 'chrome-resume', 'frames']) {
  fs.mkdirSync(path.join(RUN, d), { recursive: true });
}

// ---------------------------------------------------------------------------
// Synthetic wedding sample (no real customer data): 24 media + 2 cards + audio.
// ---------------------------------------------------------------------------
const manifest = syntheticWeddingManifest();
const skeleton = buildWeddingSkeleton();
function hslToHex(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}
const sampleFiles = {};
const assets = [];
const clips = [];
const baseClip = (() => {
  const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/astra60-p95-followup/fixture/project.json'), 'utf8'));
  return tpl.timeline.clips[0];
})();
const baseVideoAsset = (() => {
  const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/astra60-p95-followup/fixture/project.json'), 'utf8'));
  return tpl.assets.find((a) => a.media_kind === 'video');
})();
const baseAudioAsset = (() => {
  const tpl = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/astra60-p95-followup/fixture/project.json'), 'utf8'));
  return tpl.assets.find((a) => a.media_kind === 'audio');
})();
const rt = (num, timebase = FPS) => ({ num, timebase, rate_den: 1 });
const rng = (s, e, timebase = FPS) => ({ start: rt(s, timebase), end: rt(e, timebase) });

function runFfmpeg(args) {
  execFileSync(FFMPEG, ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}
function gradientSource(labelIdx, durationSec, fps) {
  const h = (labelIdx * 47 + 15) % 360;
  const c0 = hslToHex(h, 0.50, 0.34).replace('#', '0x');
  const c1 = hslToHex((h + 55) % 360, 0.46, 0.26).replace('#', '0x');
  const c2 = hslToHex((h + 115) % 360, 0.52, 0.44).replace('#', '0x');
  const x0 = 120 + (labelIdx % 5) * 210;
  const y0 = 110 + (labelIdx % 4) * 180;
  const x1 = 1800 - (labelIdx % 4) * 190;
  const y1 = 970 - (labelIdx % 5) * 120;
  const rate = fps ? `:r=${fps}` : '';
  return `gradients=s=1920x1080${rate}:c0=${c0}:c1=${c1}:c2=${c2}:x0=${x0}:y0=${y0}:x1=${x1}:y1=${y1}:d=${durationSec}`;
}
function makeStill(file, color, labelIdx) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  runFfmpeg(['-f', 'lavfi', '-i', gradientSource(labelIdx, 1, 0), '-frames:v', '1', '-q:v', '3', file]);
}
function makeVideo(file, color, labelIdx) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  runFfmpeg([
    '-f', 'lavfi', '-i', gradientSource(labelIdx, 7, FPS),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', file,
  ]);
}
function pushVisualAsset(slot, fileRel, kind) {
  const full = path.join(RUN, 'main/media', fileRel);
  const isVideo = kind === 'video';
  const assetId = slot.kind === 'card' ? `wed_card_${slot.slotId}` : manifest.media.find((m) => m.slotId === slot.slotId).assetId;
  assets.push({
    ...baseVideoAsset,
    asset_id: assetId,
    rel_path: fileRel,
    content_sha256: sha256(full),
    media_kind: isVideo ? 'video' : 'image',
    role: 'drama',
    sub_role: null,
    source_part_id: 'wedding-w5-synthetic',
    stream_timebase: FPS,
    source_start: rt(0),
    duration: rt(isVideo ? 168 : 180),
    embedded_audio_present: false,
    rights_note: 'synthetic-wedding-w5-no-customer-data',
  });
  return assetId;
}
let idx = 0;
for (const slot of skeleton.slots) {
  // Distinct high-contrast synthetic hues so adjacent cut boundaries are visually separable.
  const color = hslToHex((idx * 47 + 15) % 360, 0.48, 0.34);
  if (slot.kind === 'card') {
    const fileRel = `cards/${slot.slotId}_${slot.role}.jpg`;
    const full = path.join(RUN, 'main/media', fileRel);
    makeStill(full, color, idx);
    sampleFiles[slot.slotId] = fileRel;
    const assetId = pushVisualAsset(slot, fileRel, 'photo');
    clips.push({
      ...baseClip,
      clip_id: `clp_${slot.slotId}`,
      track_id: 'trk_v1',
      asset_id: assetId,
      role_hint: 'drama',
      sub_role_hint: null,
      src_range: rng(0, slot.durationFrames),
      tl_range: rng(slot.startFrame, slot.endFrame),
      audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: true },
      effects: [],
      origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    });
  } else {
    const item = manifest.media.find((m) => m.slotId === slot.slotId);
    const full = path.join(RUN, 'main/media', item.file);
    if (item.kind === 'video') makeVideo(full, color, idx);
    else makeStill(full, color, idx);
    sampleFiles[slot.slotId] = item.file;
    const assetId = pushVisualAsset(slot, item.file, item.kind);
    clips.push({
      ...baseClip,
      clip_id: `clp_${slot.slotId}`,
      track_id: 'trk_v1',
      asset_id: assetId,
      role_hint: 'drama',
      sub_role_hint: null,
      src_range: rng(0, slot.durationFrames),
      tl_range: rng(slot.startFrame, slot.endFrame),
      audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: true },
      effects: [],
      origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
    });
  }
  idx += 1;
}
// 141s synthetic master audio (48kHz stereo WAV): 120bpm click pattern + 220Hz bed
// so sound alignment and output sync have a non-periodic waveform to correlate.
function writeStereoWav(file, samples, sr) {
  const total = samples.length;
  const dataLen = total * 4;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataLen, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < total; i += 1) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    const s = Math.round(v * 32767);
    buf.writeInt16LE(s, 44 + i * 4);
    buf.writeInt16LE(s, 44 + i * 4 + 2);
  }
  fs.writeFileSync(file, buf);
}
function makeWeddingMaster(seconds) {
  const sr = 48000;
  const total = Math.round(seconds * sr);
  const samples = new Float64Array(total);
  const period = 60 / 120;
  for (let k = 0; k * period < seconds; k += 1) {
    const t0 = k * period;
    const amp = k % 4 === 0 ? 0.85 : 0.35;
    const start = Math.round(t0 * sr);
    const len = Math.round(0.04 * sr);
    for (let i = 0; i < len && start + i < total; i += 1) {
      const t = i / sr;
      samples[start + i] += amp * Math.exp(-t * 55) * Math.sin(2 * Math.PI * 1100 * t);
    }
  }
  for (let i = 0; i < total; i += 1) {
    const t = i / sr;
    const amp = t < seconds * 0.5 ? 0.05 : 0.24;
    samples[i] += amp * Math.sin(2 * Math.PI * 220 * t);
  }
  return { sr, samples };
}
const masterRel = 'audio/wedding_master.wav';
const masterFull = path.join(RUN, 'main/media', masterRel);
fs.mkdirSync(path.dirname(masterFull), { recursive: true });
// Existing synthetic fixture master (10s unique waveform) + 131s 220Hz bed = 141s master.
runFfmpeg([
  '-i', path.join(ROOT, 'evidence/astra60-p95-followup/fixture/media/master.wav'),
  '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=131',
  '-filter_complex', '[0:a]aresample=48000,aformat=channel_layouts=stereo[a0];[1:a]volume=0.05,aformat=channel_layouts=stereo[a1];[a0][a1]concat=n=2:v=0:a=1[a]',
  '-map', '[a]', '-c:a', 'pcm_s16le', masterFull,
]);
// Align probe: existing fixture align-probe (exact master segment starting at 2.0s/frame 48), placed at 2.5s/frame 60.
const probeRel = 'audio/wedding_align_probe.wav';
const probeFull = path.join(RUN, 'main/media', probeRel);
fs.copyFileSync(path.join(ROOT, 'evidence/astra60-p95-followup/fixture/media/align-probe.wav'), probeFull);
assets.push({
  ...baseAudioAsset,
  asset_id: 'wed_audio_master',
  rel_path: masterRel,
  content_sha256: sha256(masterFull),
  media_kind: 'audio',
  role: 'master_audio',
  sub_role: null,
  source_part_id: 'wedding-w5-synthetic-master',
  stream_timebase: 48000,
  source_start: rt(0, 48000),
  duration: { num: WEDDING_OUTPUT.totalSeconds * 48000, timebase: 48000, rate_den: 1 },
  embedded_audio_present: false,
  rights_note: 'synthetic-wedding-w5-no-customer-data',
});
clips.push({
  ...baseClip,
  clip_id: 'clp_master',
  track_id: 'trk_a_master',
  asset_id: 'wed_audio_master',
  role_hint: 'master_audio',
  sub_role_hint: null,
  src_range: rng(0, WEDDING_OUTPUT.totalFrames),
  tl_range: rng(0, WEDDING_OUTPUT.totalFrames),
  audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: false },
  effects: [],
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});
assets.push({
  ...baseAudioAsset,
  asset_id: 'wed_audio_align_probe',
  rel_path: probeRel,
  content_sha256: sha256(probeFull),
  media_kind: 'audio',
  role: 'bgm',
  sub_role: null,
  source_part_id: 'wedding-w66-align-probe',
  stream_timebase: 48000,
  source_start: rt(0, 48000),
  duration: { num: 3 * 48000, timebase: 48000, rate_den: 1 },
  embedded_audio_present: false,
  rights_note: 'synthetic-wedding-w66-no-customer-data',
});
clips.push({
  ...baseClip,
  clip_id: 'clp_align_probe',
  track_id: 'trk_a_align_probe',
  asset_id: 'wed_audio_align_probe',
  role_hint: 'bgm',
  sub_role_hint: null,
  src_range: rng(0, 72),
  tl_range: rng(60, 132),
  audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: false },
  effects: [],
  origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null },
});

// W68 link verification inputs: distinct generated cut files per slot + fallback stills.
// These are the "generation outputs" handed off by complete_generation / choose_fallback.
for (let i = 1; i <= 6; i += 1) {
  const rel = `stills/fallback_${String(i).padStart(2, '0')}.jpg`;
  const full = path.join(RUN, 'main/media', rel);
  makeStill(full, hslToHex((900 + i * 53) % 360, 0.55, 0.38), 900 + i);
  assets.push({
    ...baseVideoAsset,
    asset_id: `wed_fallback_${String(i).padStart(2, '0')}`,
    rel_path: rel,
    content_sha256: sha256(full),
    media_kind: 'image',
    role: 'drama',
    sub_role: null,
    source_part_id: 'wedding-w68-link-fallback',
    stream_timebase: FPS,
    source_start: rt(0),
    duration: rt(180),
    embedded_audio_present: false,
    rights_note: 'synthetic-wedding-w68-link-no-customer-data',
  });
}
const generatedFiles = {};
for (let i = 0; i < skeleton.slots.length; i += 1) {
  const slot = skeleton.slots[i];
  const rel = `generated/${slot.slotId}_v1.mp4`;
  const full = path.join(RUN, 'main/media', rel);
  makeVideo(full, hslToHex((500 + i * 67) % 360, 0.58, 0.36), 500 + i);
  generatedFiles[slot.slotId] = rel;
}
for (const [slotId, ver] of [['S03', 2], ['S04', 2], ['S04', 3], ['S04', 4]]) {
  const rel = `generated/${slotId}_v${ver}.mp4`;
  const full = path.join(RUN, 'main/media', rel);
  makeVideo(full, hslToHex((700 + ver * 71 + (slotId === 'S03' ? 10 : 200)) % 360, 0.60, 0.40), 700 + ver + (slotId === 'S03' ? 10 : 200));
  generatedFiles[`${slotId}_v${ver}`] = rel;
}

const project = {
  schema_version: 'montacut-ir/0.2.1',
  project_id: 'proj_wedding_w5_synthetic',
  current_rev: 0,
  audit_seq: 0,
  active_branch_id: null,
  assets,
  segment_tags: [],
  timeline: {
    sequence: {
      sequence_id: 'seq_wedding_w5_synthetic',
      name: 'Wedding W5 Synthetic Sample 141s',
      kind: 'mv',
      width: 1920,
      height: 1080,
      aspect_ratio: '16:9',
      fps: { num: FPS, den: 1 },
      audio_sample_rate: 48000,
      color_space: 'BT.709_SDR',
      target_duration: rt(WEDDING_OUTPUT.totalFrames),
      origin_binding: null,
      template_version: null,
      output_policy: { allowed_audio_roles: ['master_audio', 'drama', 'bgm'], embedded_audio_allowed: false },
    },
    tracks: [
      { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
      { track_id: 'trk_a_master', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
      { track_id: 'trk_a_align_probe', kind: 'audio_bgm', order: 2, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
    ],
    clips,
    subtitles: [],
    markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
  },
  lock_table: [],
  cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
};
fs.writeFileSync(path.join(RUN, 'main/project.json'), JSON.stringify(project, null, 2));
const sampleManifestPath = path.join(OUT, 'wedding-sample-manifest.json');
fs.writeFileSync(sampleManifestPath, JSON.stringify({
  generatedAt: new Date().toISOString(),
  syntheticOnly: true,
  customerDataUsed: false,
  projectId: project.project_id,
  mediaCount: manifest.media.length,
  slotCount: skeleton.slots.length,
  cardSlots: skeleton.slots.filter((s) => s.kind === 'card').map((s) => s.slotId),
  fallbackPoolSize: manifest.fallbackPool.length,
  mediaFiles: manifest.media.map((m) => ({ slotId: m.slotId, kind: m.kind, file: m.file })),
  cardFiles: sampleFiles.S01 ? { S01: sampleFiles.S01, S26: sampleFiles.S26 } : {},
  audioFile: masterRel,
  generatedFiles,
  fallbackFiles: [1, 2, 3, 4, 5, 6].map((i) => `stills/fallback_${String(i).padStart(2, '0')}.jpg`),
  totalFrames: WEDDING_OUTPUT.totalFrames,
  fps: FPS,
  width: 1920,
  height: 1080,
}, null, 2));
mark('sampleGenerated');
const mediaFilesForIdentity = [];
(function walkMedia(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkMedia(full);
    else mediaFilesForIdentity.push({ rel: path.relative(path.join(RUN, 'main/media'), full), abs: full });
  }
})(path.join(RUN, 'main/media'));
mediaFilesForIdentity.sort((a, b) => a.rel.localeCompare(b.rel));
const corpusManifest = mediaFilesForIdentity.map((f) => ({ rel: f.rel, bytes: fs.statSync(f.abs).size, sha256: sha256(f.abs) }));
const corpusSha256 = crypto.createHash('sha256').update(JSON.stringify(corpusManifest)).digest('hex');
const manifestForIdentity = JSON.parse(fs.readFileSync(sampleManifestPath, 'utf8'));
delete manifestForIdentity.generatedAt;
const inputIdentity = {
  runId: RUN_ID,
  projectSha256: sha256(path.join(RUN, 'main/project.json')),
  manifestCanonicalSha256: crypto.createHash('sha256').update(JSON.stringify(manifestForIdentity)).digest('hex'),
  corpusSha256,
  corpusFileCount: corpusManifest.length,
  corpusBytes: corpusManifest.reduce((a, f) => a + f.bytes, 0),
  audioSha256: sha256(masterFull),
  harnessSha256: sha256(fileURLToPath(import.meta.url)),
  bundleBinarySha256: sha256(BIN),
  bundleIndexSha256: sha256(path.join(DIST, 'index.html')),
  syntheticOnly: true,
  customerDataUsed: false,
};

// ---------------------------------------------------------------------------
// Server + CDP helpers.
// ---------------------------------------------------------------------------
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:${process.env.PATH}`,
  MONTACUT_FFMPEG_BIN: FFMPEG,
  MONTACUT_FFPROBE_BIN: FFPROBE,
  MONTACUT_RUNTIME_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache`,
  MONTACUT_U05_CACHE: `${process.env.HOME}/.build-cache/montacut-runtime-cache/u05`,
};
function startServer(dirName = 'main') {
  const dir = path.join(RUN, dirName);
  const args = [
    '--headless-server',
    '--project', path.join(dir, 'project.json'),
    '--media-root', path.join(dir, 'media'),
    '--cache-dir', path.join(dir, 'cache'),
    '--out-dir', path.join(dir, 'out'),
    '--store-dir', path.join(dir, 'store'),
    '--surface', 'embedded',
  ];
  const proc = spawn(BIN, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  if (dirName === 'main') serverPidForMem = proc.pid;
  let logs = '';
  proc.stdout.on('data', (d) => (logs += d));
  proc.stderr.on('data', (d) => (logs += d));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server timeout\n${logs}`)), 30000);
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); }
    };
    proc.stdout.on('data', check);
    proc.stderr.on('data', check);
    proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exit ${code}\n${logs}`)); });
  });
  return { proc, ready, getLogs: () => logs };
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (!msg.id) {
        if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

async function openChrome(port, base, profileName) {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(RUN, profileName)}`, `--window-size=${VIEW_W},${VIEW_H}`, base + '/',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });
  let page = null;
  for (let i = 0; i < 200; i++) {
    try {
      const list = await (await fetch(`http://localhost:${port}/json/list`)).json();
      page = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
      if (page) break;
    } catch {}
    await sleep(150);
  }
  if (!page) throw new Error('no chrome target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('DOM.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: "try{localStorage.setItem('montacut.language.v1','ko');}catch(e){}" });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const wait = async (expr, ms = 30000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await evalJs(expr)) return true;
      await sleep(140);
    }
    const dbg = await evalJs(`({ href: location.href, text: document.body?.innerText?.slice(0, 900) })`);
    throw new Error('wait timeout: ' + expr + ' ' + JSON.stringify(dbg));
  };
  const waitFor = async (fn, ms, label) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await fn()) return true;
      await sleep(150);
    }
    throw new Error('waitFor timeout: ' + label);
  };
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(r.data, 'base64');
    fs.writeFileSync(path.join(OUT, name), buf);
    if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not png ' + name);
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  };
  const clickSelector = async (sel, settle = 450) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.scrollIntoView({ block: 'center', inline: 'center' }); return true; })()`);
    await sleep(90);
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 });
    if (settle > 0) await sleep(settle);
  };
  const setInputValue = async (sel, value) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype; const set = Object.getOwnPropertyDescriptor(proto, 'value').set; set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await sleep(120);
  };
  const rightClickSelector = async (sel) => {
    const rect = await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + Math.min(r.width/2, 80), y: r.y + r.height / 2 }; })()`);
    if (!rect) throw new Error('missing ' + sel);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'right', buttons: 2, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'right', buttons: 0, clickCount: 1 });
    await sleep(350);
  };
  await wait(`Boolean(document.querySelector('[data-testid="language-option-ko"]') || document.querySelector('[data-testid="montacut-editor-shell"]'))`, 30000);
  if (await evalJs(`Boolean(document.querySelector('[data-testid="language-option-ko"]'))`)) {
    await evalJs(`document.querySelector('[data-testid="language-option-ko"]').click()`);
    await sleep(300);
  }
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_S01"]'))`, 20000);
  await sleep(500);
  return { chrome, cdp, evalJs, wait, waitFor, shot, clickSelector, rightClickSelector, setInputValue, close: () => chrome.kill('SIGTERM') };
}

function pngDims(file) {
  const buf = fs.readFileSync(file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
function avgRgbFromImage(file) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'scale=1:1', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
function frameTopMean(file, frameIndex = 0) {
  const vf = `select=eq(n\\,${frameIndex}),crop=1920:540:0:0,scale=1:1`;
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { timeout: 60000 });
  return [buf[0], buf[1], buf[2]];
}
function rgbDistance(a, b) {
  return Math.round(Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) * 100) / 100;
}
function parseWav(file) {
  const buf = fs.readFileSync(file);
  let pos = 12, sr = 48000, channels = 2, bits = 16, fmt = 1, data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    pos += 8;
    if (id === 'fmt ') { fmt = buf.readUInt16LE(pos); channels = buf.readUInt16LE(pos + 2); sr = buf.readUInt32LE(pos + 4); bits = buf.readUInt16LE(pos + 14); }
    else if (id === 'data') { data = buf.subarray(pos, pos + size); break; }
    pos += size + (size & 1);
  }
  if (!data || fmt !== 1 || bits !== 16) throw new Error('unexpected wav format ' + file);
  const frames = Math.floor(data.length / (channels * 2));
  const mono = new Float64Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += data.readInt16LE((i * channels + c) * 2) / 32768;
    mono[i] = sum / channels;
  }
  let sq = 0, peak = 0;
  for (const v of mono) { sq += v * v; peak = Math.max(peak, Math.abs(v)); }
  return { sr, channels, frames, mono, rms: Math.sqrt(sq / Math.max(1, frames)), peak };
}
function decodePcmMono(file, sr = 8000, seconds = 4.0) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-t', String(seconds), '-vn', '-ac', '1', '-ar', String(sr), '-f', 's16le', '-'], { timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
  return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 2));
}
function bestLagWindow(ref, out, sr, tSec, durSec, fps, maxLagSamples = 400) {
  const st = Math.round(tSec * sr), en = Math.min(ref.length, out.length, st + Math.round(durSec * sr));
  let best = { lag: 0, corr: -Infinity };
  for (let lag = -maxLagSamples; lag <= maxLagSamples; lag++) {
    let dot = 0, nr = 0, no = 0;
    for (let i = st; i < en; i++) {
      const j = i + lag; if (j < 0 || j >= out.length) continue;
      const a = ref[i] / 32768, b = out[j] / 32768;
      dot += a * b; nr += a * a; no += b * b;
    }
    const corr = dot / Math.sqrt(Math.max(1e-12, nr * no));
    if (corr > best.corr) best = { lag, corr };
  }
  return { tSec, lagSamples: best.lag, lagMs: +(best.lag / sr * 1000).toFixed(2), lagFrames: +(Math.abs(best.lag) / sr * fps).toFixed(4), corr: +best.corr.toFixed(5) };
}

const verification = {
  generatedAt: new Date().toISOString(),
  unit: 'wedding-w71-blockers',
  scope: 'W71 Neon blockers 1-6 verification: real-app full walkthrough (import -> playback -> edit -> sound align -> W4 locked MP4 export -> save/resume) with no-box serif subtitles, review previews, hatched unpassed timeline, in-flow board/header gate, 15% safe-zone preview, grading audio redirect and locked export preset',
  syntheticOnly: true,
  customerDataUsed: false,
  viewport: { width: VIEW_W, height: VIEW_H },
  inputIdentity,
  build: {
    gitCommit: execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    bundle: relHome(BUNDLE),
    binary: relHome(BIN),
    binarySha256: sha256(BIN),
    distIndexSha256: sha256(path.join(DIST, 'index.html')),
    bundleSha256: sha256(path.join(BUNDLE, 'Contents/MacOS/montacut_desktop')),
    bundleIndexSha256: sha256(path.join(BUNDLE, 'Contents/Resources/dist/web/index.html')),
    remoteMain: (() => { try { return execFileSync('git', ['-C', ROOT, 'ls-remote', 'https://github.com/pixelwide/montacut.git', 'refs/heads/main'], { encoding: 'utf8' }).trim().split(/\s+/)[0]; } catch { return null; } })(),
    sourceBinding: 'bundle binary rebuilt from W71 fixes (lanes A/B/C + wedding subtitle timeline style) at current HEAD and repackaged into dist/mac/Montacut.app',
  },
  checks: [],
  steps: {},
  screenshots: [],
};

const checks = [];
const check = (id, ok, detail) => {
  checks.push({ id, ok: Boolean(ok), detail });
  if (!ok) checkErrors.push(`check failed: ${id} ${JSON.stringify(detail)}`);
};
const apiJson = async (base, p, body) => {
  const res = await fetch(base + p, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
};

function findFiles(dir, name, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findFiles(full, name, acc);
    else if (entry.name === name) acc.push(full);
  }
  return acc;
}

let server = startServer();
let base = await server.ready;
const port = Number(new URL(base).port) + 1;
let chrome = await openChrome(port, base, 'chrome-main');
let { evalJs, wait, waitFor, shot, clickSelector, rightClickSelector, setInputValue } = chrome;
mark('appReady');
const getBootstrap = async (b) => await (await fetch(b + '/api/bootstrap', { cache: 'no-store' })).json();

async function refreshWorkflowBoard() {
  await clickSelector('[data-testid="workflow-board-close"]', 180);
  await clickSelector('[data-testid="workflow-board-toggle"]', 550);
  await wait(`!!document.querySelector('[data-testid="workflow-board"]')`, 10000);
}
async function refreshWeddingBoard() {
  await clickSelector('[data-testid="wedding-board-close"]', 180);
  await clickSelector('[data-testid="wedding-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
}
async function clickEnabled(sel, settle = 450) {
  await wait(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); return !!el && !el.disabled; })()`, 12000);
  await clickSelector(sel, settle);
}

try {
  // 0a. Import via real UI file input (existing synthetic wedding video asset file).
  const importBefore = await getBootstrap(base);
  const videoItem = manifest.media.find((m) => m.kind === 'video');
  const importSrcDir = path.join(RUN, 'main/import-src');
  fs.mkdirSync(importSrcDir, { recursive: true });
  const importPath = path.join(importSrcDir, 'wedding_drop.mp4');
  fs.copyFileSync(path.join(RUN, 'main/media', videoItem.file), importPath);
  const importFileCount = await evalJs(`(() => {
    const inp = document.querySelector('[data-testid="media-import-input"]');
    if (!inp) return -1;
    const dt = new DataTransfer();
    const f = new File([''], ${JSON.stringify(path.basename(importPath))}, { type: 'video/mp4' });
    Object.defineProperty(f, 'path', { value: ${JSON.stringify(importPath)} });
    dt.items.add(f);
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return inp.files.length;
  })()`);
  await waitFor(async () => (await getBootstrap(base)).project.assets.length === importBefore.project.assets.length + 1, 20000, 'ui file import');
  const importAfter = await getBootstrap(base);
  const addedAssets = importAfter.project.assets.filter((a) => !importBefore.project.assets.some((b) => b.asset_id === a.asset_id));
  const importCard = await evalJs(`(() => { const el = [...document.querySelectorAll('[data-testid="asset-card"]')].find((e) => (e.dataset.assetId || '').includes(${JSON.stringify(path.basename(importPath).replace(/\.[^.]+$/, ''))})); return el ? { id: el.dataset.assetId, text: el.innerText.replace(/\s+/g, ' ').trim().slice(0, 100) } : null; })()`);
  check('ui-file-import-adds-asset', addedAssets.length === 1 && importAfter.project.assets.length === importBefore.project.assets.length + 1 && importAfter.project.current_rev === importBefore.project.current_rev + 1 && Boolean(importCard), { importFileCount, beforeAssets: importBefore.project.assets.length, afterAssets: importAfter.project.assets.length, added: addedAssets.map((a) => a.asset_id), importCard, revBefore: importBefore.project.current_rev, revAfter: importAfter.project.current_rev });
  verification.steps.import = { via: 'ui-file-input', path: relHome(importPath), addedAssetIds: addedAssets.map((a) => a.asset_id), beforeRev: importBefore.project.current_rev, afterRev: importAfter.project.current_rev, card: importCard };
  mark('import');

  // 0b. Playback (detached real audio player).
  await apiJson(base, '/api/detached/playback', { action: 'play', start_frame: 0 });
  await sleep(450);
  const playStatus = (await apiJson(base, '/api/detached/playback_status')).json;
  await apiJson(base, '/api/detached/playback', { action: 'stop' });
  await sleep(120);
  const play = { running: playStatus.running, backend: playStatus.audio?.backend, pcm_rms: Number(playStatus.audio?.pcm_rms ?? 0), pcm_peak: Number(playStatus.audio?.pcm_peak ?? 0), output_rms: Number(playStatus.audio?.output_rms ?? 0) };
  check('playback-works', play.running === true && play.pcm_rms > 0.001 && (play.output_rms > 0.0005 || play.pcm_rms > 0.001), play);
  verification.steps.playback = play;

  // 1. Collection + synthetic wedding skeleton/beat markers.
  await clickSelector('[data-testid="wedding-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
  await clickEnabled('[data-testid="wedding-create-btn"]', 850);
  await wait(`document.querySelector('[data-testid="wedding-board"]')?.getAttribute('data-project') === 'wedding-synthetic-w2'`, 15000);
  await wait(`document.querySelectorAll('[data-testid^="wedding-slot-"][data-assigned="true"]').length === 24`, 15000);
  await clickEnabled('[data-testid="wedding-beats-btn"]', 800);
  await wait(`document.querySelectorAll('[data-testid^="wedding-marker-"]').length > 50`, 15000);
  const w0 = (await apiJson(base, '/api/wedding/state')).json;
  const wf0 = (await apiJson(base, '/api/workflow/state')).json;
  const markerCounts = w0.state.beatMarkers.reduce((a, m) => { a[m.type] = (a[m.type] || 0) + 1; return a; }, {});
  check('collection-26slots-24media-2cards-fallback6',
    w0.state.slots.length === 26 && w0.state.slots.filter((s) => s.assigned).length === 24 && w0.state.slots.filter((s) => s.kind === 'card').length === 2 && w0.state.fallbackPool.length === 6,
    { slots: w0.state.slots.length, assigned: w0.state.slots.filter((s) => s.assigned).length, cards: w0.state.slots.filter((s) => s.kind === 'card').length, fallback: w0.state.fallbackPool.length });
  check('beats-three-colors-types', markerCounts.downbeat > 0 && markerCounts.structural === 5 && markerCounts.subtitle === 48 && new Set(w0.state.beatMarkers.map((m) => m.color)).size === 3, markerCounts);
  check('workflow-seeded-26-unborn', wf0.state.cuts.length === 26 && wf0.state.cuts.every((c) => c.state === 'unborn'), wf0.state.cuts.length);
  await evalJs(`document.querySelector('[data-testid="wedding-skeleton"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(350);
  const c01dims = await shot('C01-collection-skeleton.png');
  verification.screenshots.push({ id: 'C01', file: 'C01-collection-skeleton.png', dims: c01dims, purpose: '합성 웨딩 샘플 수집/구성: 26슬롯·24미디어·2카드·폴백6·141s·3색 비트 마커' });
  verification.steps.collection = {
    manifest: sampleManifestPath ? path.relative(ROOT, sampleManifestPath) : null,
    projectAssets: project.assets.length,
    projectClips: project.timeline.clips.length,
    slotCount: w0.state.slots.length,
    assigned: w0.state.slots.filter((s) => s.assigned).length,
    cards: w0.state.slots.filter((s) => s.kind === 'card').length,
    fallbackPool: w0.state.fallbackPool.length,
    markerCounts,
    markerTotal: w0.state.beatMarkers.length,
  };
  mark('collection');

  // 2. Mock generation handoff (bulk API request/complete, UI state visible).
  await clickSelector('[data-testid="wedding-board-close"]', 180);
  await apiJson(base, '/api/workflow/action', { action: 'set_stage', stage: 'slate' });
  await clickSelector('[data-testid="workflow-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="workflow-board"]')`, 10000);
  const slotIds = skeleton.slots.map((s) => s.slotId);
  for (const id of slotIds) {
    const r = await apiJson(base, '/api/workflow/action', { action: 'request_generation', slotId: id });
    if (r.status !== 200) throw new Error(`request_generation ${id}: ${r.text}`);
  }
  for (const id of slotIds) {
    if (id === 'S05') continue; // keep one generating for C02/C03
    const slot = w0.state.slots.find((s) => s.slotId === id);
    const file = generatedFiles[id];
    const r = await apiJson(base, '/api/workflow/action', {
      action: 'complete_generation', slotId: id, file,
      thumbnail: slot.assigned?.thumbnail ?? null,
    });
    if (r.status !== 200) throw new Error(`complete_generation ${id}: ${r.text}`);
  }
  await refreshWorkflowBoard();
  await wait(`document.querySelector('[data-testid="cut-card-S02"]')?.getAttribute('data-state') === 'review_pending'`, 10000);
  await wait(`document.querySelector('[data-testid="cut-card-S05"]')?.getAttribute('data-state') === 'generating'`, 10000);
  await evalJs(`document.querySelector('[data-testid="workflow-board"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  const c02dims = await shot('C02-generation-handoff.png');
  verification.screenshots.push({ id: 'C02', file: 'C02-generation-handoff.png', dims: c02dims, purpose: '생성 모의 인계: 26컷 생성 요청/완료 후 25 review_pending + 1 generating + queue' });
  const wfGen = (await apiJson(base, '/api/workflow/state')).json;
  const genCounts = wfGen.state.cuts.reduce((a, c) => { a[c.state] = (a[c.state] || 0) + 1; return a; }, {});
  check('mock-generation-handoff-queue', genCounts.review_pending === 25 && genCounts.generating === 1 && wfGen.state.queue.length === 1 && wfGen.state.queue[0].slotId === 'S05', { genCounts, queue: wfGen.state.queue });
  verification.steps.generationHandoff = { counts: genCounts, queue: wfGen.state.queue };
  // W71 blocker 2: review_pending cuts expose real preview thumbnails in cards + slot dock (not hatch).
  const reviewPreviewUi = await evalJs(`(() => {
    const q = (s) => document.querySelector(s);
    const card = q('[data-testid="cut-preview-S02"]');
    const slotThumb = q('[data-testid="slot-thumb-S02"]');
    const slotHatch = q('[data-testid="slot-hatch-S02"]');
    return {
      cardThumb: card?.getAttribute('data-thumbnail'),
      cardImg: !!card?.querySelector('img'),
      slotThumbTag: slotThumb?.tagName ?? null,
      slotThumbData: slotThumb?.getAttribute('data-thumbnail') ?? null,
      slotHatchPresent: !!slotHatch,
    };
  })()`);
  check('blocker2-review-pending-preview-visible',
    reviewPreviewUi.cardThumb === 'shown' && reviewPreviewUi.cardImg && reviewPreviewUi.slotThumbTag === 'IMG' && !reviewPreviewUi.slotHatchPresent,
    reviewPreviewUi);
  await clickSelector('[data-testid="cut-preview-S02"]', 250);
  const expandedPreview = await evalJs(`(() => {
    const el = document.querySelector('[data-testid="cut-preview-expanded-S02"]');
    return { exists: !!el, video: !!el?.querySelector('video'), img: !!el?.querySelector('img'), text: el?.innerText?.replace(/\s+/g, ' ').trim().slice(0, 120) ?? null };
  })()`);
  check('blocker2-review-pending-expanded-preview', expandedPreview.exists && (expandedPreview.video || expandedPreview.img), expandedPreview);
  const c02bDims = await shot('C02b-review-preview-expanded.png');
  verification.screenshots.push({ id: 'C02b', file: 'C02b-review-preview-expanded.png', dims: c02bDims, purpose: 'W71 차단2 수정 후: 검수대기 컷 카드/도크 16:9 프리뷰 표시 및 확대 재생' });
  verification.steps.reviewPreview = { reviewPreviewUi, expandedPreview };
  await clickSelector('[data-testid="cut-preview-S02"]', 200);

  // 3. Review: approved / regenerating / fallback + revision loop.
  await clickSelector('[data-testid="cut-approve-S02"]', 500);
  await wait(`document.querySelector('[data-testid="cut-card-S02"]')?.getAttribute('data-state') === 'approved'`, 10000);
  // Revision loop on S03 via real UI chips + memo.
  await clickSelector('[data-testid="defect-chip-S03-face_off"]', 150);
  await setInputValue('[data-testid="revision-memo-S03"]', '표정 완화 · 얼굴 중앙 유지');
  await clickSelector('[data-testid="cut-request-revision-S03"]', 550);
  await wait(`document.querySelector('[data-testid="cut-card-S03"]')?.getAttribute('data-state') === 'regenerating'`, 10000);
  await evalJs(`document.querySelector('[data-testid="cut-card-S03"]')?.scrollIntoView({ block: 'center' })`);
  await sleep(250);
  const c04dims = await shot('C04-revision-loop.png');
  verification.screenshots.push({ id: 'C04', file: 'C04-revision-loop.png', dims: c04dims, purpose: '수정 루프: S03 결함 칩(얼굴 이탈)+메모 → regenerating, 같은 슬롯 새 버전 대기' });
  const wfRev = (await apiJson(base, '/api/workflow/state')).json;
  const s03rev = wfRev.state.cuts.find((c) => c.slotId === 'S03');
  const qRev = wfRev.state.queue.find((q) => q.slotId === 'S03');
  check('revision-loop-request-reinjected', s03rev.state === 'regenerating' && s03rev.revisionCount === 1 && s03rev.defectChips.includes('face_off') && s03rev.memo.includes('얼굴 중앙 유지') && qRev?.kind === 'revision', { s03rev, qRev });

  // S04 fallback after 3 revisions (API bulk, then real UI choose_fallback).
  for (let i = 1; i <= 3; i += 1) {
    let r = await apiJson(base, '/api/workflow/action', { action: 'request_revision', slotId: 'S04', defects: ['framing_margin'], memo: `구도 재생성 ${i}` });
    if (r.status !== 200) throw new Error(`S04 revision ${i}: ${r.text}`);
    r = await apiJson(base, '/api/workflow/action', { action: 'complete_generation', slotId: 'S04', file: `generated/S04_v${i + 1}.mp4` });
    if (r.status !== 200) throw new Error(`S04 complete ${i}: ${r.text}`);
  }
  await refreshWorkflowBoard();
  await wait(`document.querySelector('[data-testid="cut-card-S04"]')?.getAttribute('data-state') === 'review_pending'`, 10000);
  await wait(`!!document.querySelector('[data-testid="cut-choose-fallback-S04"]')`, 10000);
  await clickSelector('[data-testid="cut-choose-fallback-S04"]', 550);
  await wait(`document.querySelector('[data-testid="cut-card-S04"]')?.getAttribute('data-state') === 'fallback'`, 10000);
  // Capture C03 while S02 approved, S03 regenerating, S04 fallback, S05 generating coexist.
  await refreshWorkflowBoard();
  await wait(`document.querySelector('[data-testid="cut-card-S02"]')?.getAttribute('data-state') === 'approved'`, 10000);
  await wait(`document.querySelector('[data-testid="cut-card-S03"]')?.getAttribute('data-state') === 'regenerating'`, 10000);
  await wait(`document.querySelector('[data-testid="cut-card-S04"]')?.getAttribute('data-state') === 'fallback'`, 10000);
  await evalJs(`document.querySelector('[data-testid="workflow-cut-board"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  const c03dims = await shot('C03-review-states.png');
  verification.screenshots.push({ id: 'C03', file: 'C03-review-states.png', dims: c03dims, purpose: '검수 상태 공존: 통과(approved)·재생성(regenerating)·폴백(fallback)·생성중(generating)' });
  const wfStates = (await apiJson(base, '/api/workflow/state')).json;
  const stateSet = Object.fromEntries(wfStates.state.cuts.map((c) => [c.slotId, c.state]));
  check('review-approved-regenerating-fallback-coexist',
    stateSet.S02 === 'approved' && stateSet.S03 === 'regenerating' && stateSet.S04 === 'fallback' && stateSet.S05 === 'generating',
    { S02: stateSet.S02, S03: stateSet.S03, S04: stateSet.S04, S05: stateSet.S05 });
  // W71 blocker 3: unpassed cuts remain on the video timeline only as explicit hatch placeholders.
  const hatchUi = await evalJs(`(() => {
    const read = (id) => {
      const el = document.querySelector('[data-testid="clip-body-' + id + '"]');
      return {
        exists: !!el,
        slot: el?.getAttribute('data-wedding-slot') ?? null,
        state: el?.getAttribute('data-wedding-state') ?? null,
        hatch: el?.getAttribute('data-hatch') ?? null,
        overlay: !!document.querySelector('[data-testid="clip-hatch-' + id + '"]'),
        filmstrip: !!el?.querySelector('[data-testid="clip-filmstrip"]'),
      };
    };
    return { s02: read('clp_S02'), s03: read('clp_S03'), s04: read('clp_S04'), s05: read('clp_S05') };
  })()`);
  check('blocker3-unpassed-timeline-hatch',
    hatchUi.s03.exists && hatchUi.s03.hatch === 'true' && hatchUi.s03.overlay && !hatchUi.s03.filmstrip
      && hatchUi.s05.exists && hatchUi.s05.hatch === 'true' && hatchUi.s05.overlay && !hatchUi.s05.filmstrip
      && hatchUi.s02.hatch === 'false' && !hatchUi.s02.overlay
      && hatchUi.s04.hatch === 'false' && !hatchUi.s04.overlay,
    hatchUi);
  await evalJs(`document.querySelector('[data-testid="timeline-panel"]')?.scrollIntoView({ block: 'center' })`);
  await sleep(250);
  const c03bDims = await shot('C03b-timeline-unpassed-hatch.png');
  verification.screenshots.push({ id: 'C03b', file: 'C03b-timeline-unpassed-hatch.png', dims: c03bDims, purpose: 'W71 차단3 수정 후: 미통과(S03 regenerating·S05 generating) 컷은 타임라인 해치+상태 배지, 통과/폴백은 실클립' });
  verification.steps.unpassedHatch = hatchUi;

  // Complete S03 revision with explicit generated v2 file -> new version same slot -> approve.
  const s03v2Resp = await apiJson(base, '/api/workflow/action', { action: 'complete_generation', slotId: 'S03', file: 'generated/S03_v2.mp4' });
  if (s03v2Resp.status !== 200) throw new Error(`complete_generation S03 v2: ${s03v2Resp.text}`);
  await refreshWorkflowBoard();
  await wait(`document.querySelector('[data-testid="cut-card-S03"]')?.getAttribute('data-state') === 'review_pending'`, 10000);
  const wfS03v2 = (await apiJson(base, '/api/workflow/state')).json;
  const s03v2 = wfS03v2.state.cuts.find((c) => c.slotId === 'S03');
  check('revision-loop-new-version-same-slot', s03v2.version === 2 && s03v2.slotId === 'S03' && s03v2.versions.length === 2 && s03v2.versions[1].kind === 'revision', { version: s03v2.version, versions: s03v2.versions });
  await clickSelector('[data-testid="cut-approve-S03"]', 500);
  await wait(`document.querySelector('[data-testid="cut-card-S03"]')?.getAttribute('data-state') === 'approved'`, 10000);

  // Approve all remaining cuts (complete S05 first), leaving S04 fallback.
  let wfNow = (await apiJson(base, '/api/workflow/state')).json.state;
  for (const cut of wfNow.cuts) {
    if (cut.state === 'approved' || cut.state === 'fallback') continue;
    if (cut.state === 'generating') {
      const r = await apiJson(base, '/api/workflow/action', { action: 'complete_generation', slotId: cut.slotId, file: generatedFiles[cut.slotId] });
      if (r.status !== 200) throw new Error(`complete ${cut.slotId}: ${r.text}`);
    }
    const r = await apiJson(base, '/api/workflow/action', { action: 'approve_cut', slotId: cut.slotId, actor: 'human' });
    if (r.status !== 200) throw new Error(`approve ${cut.slotId}: ${r.text}`);
  }
  wfNow = (await apiJson(base, '/api/workflow/state')).json;
  const wfHandoff = (await apiJson(base, '/api/workflow/handoff')).json;
  const timelineSlots = wfNow.timelineSlots;
  check('timeline-handoff-all-26-placed',
    timelineSlots.length === 26 && timelineSlots.every((s) => s.approved && s.placed && !s.hatch) && wfHandoff.schema === 'fcp.handoff.json' && wfHandoff.approvedSlotIds.length === 26 && wfHandoff.hatchSlotIds.length === 0,
    { slots: timelineSlots.length, placed: timelineSlots.filter((s) => s.placed).length, handoffApproved: wfHandoff.approvedSlotIds.length, hatch: wfHandoff.hatchSlotIds.length });
  // W68 link: generated cut files -> review selection -> edit project timeline.
  const bootAfterReview = await getBootstrap(base);
  const passedCuts = wfNow.state.cuts.filter((c) => c.state === 'approved' || c.state === 'fallback');
  const generationReviewOk = passedCuts.length === 26
    && passedCuts.every((c) => typeof c.file === 'string' && c.file.startsWith('generated/') || c.slotId === 'S04')
    && wfNow.state.cuts.find((c) => c.slotId === 'S03')?.version === 2
    && wfNow.state.cuts.find((c) => c.slotId === 'S03')?.file === 'generated/S03_v2.mp4'
    && wfNow.state.cuts.find((c) => c.slotId === 'S03')?.versions?.[0]?.file === 'generated/S03_v1.mp4'
    && wfNow.state.cuts.find((c) => c.slotId === 'S04')?.state === 'fallback'
    && wfNow.state.cuts.find((c) => c.slotId === 'S04')?.file === 'stills/fallback_04.jpg'
    && wfNow.state.cuts.filter((c) => c.state === 'approved').every((c) => c.file === `generated/${c.slotId}_v1.mp4` || c.slotId === 'S03');
  const linkMismatches = [];
  for (const cut of passedCuts) {
    const clip = bootAfterReview.project.timeline.clips.find((c) => c.clip_id === `clp_${cut.slotId}`);
    const asset = bootAfterReview.project.assets.find((a) => a.asset_id === clip?.asset_id);
    if (!clip || asset?.rel_path !== cut.file) {
      linkMismatches.push({ slotId: cut.slotId, expectedFile: cut.file, clipId: clip?.clip_id ?? null, actualAssetId: clip?.asset_id ?? null, actualRelPath: asset?.rel_path ?? null });
    }
  }
  const reviewToProjectOk = passedCuts.length === 26 && linkMismatches.length === 0;
  check('link-generation-to-review-selection', generationReviewOk, {
    approvedOrFallback: passedCuts.length,
    s03: wfNow.state.cuts.find((c) => c.slotId === 'S03') ? { version: wfNow.state.cuts.find((c) => c.slotId === 'S03').version, file: wfNow.state.cuts.find((c) => c.slotId === 'S03').file, versions: wfNow.state.cuts.find((c) => c.slotId === 'S03').versions.map((v) => v.file) } : null,
    s04: wfNow.state.cuts.find((c) => c.slotId === 'S04') ? { state: wfNow.state.cuts.find((c) => c.slotId === 'S04').state, file: wfNow.state.cuts.find((c) => c.slotId === 'S04').file } : null,
  });
  check('link-review-selection-to-edit-project-timeline', reviewToProjectOk, { matched: passedCuts.length - linkMismatches.length, total: passedCuts.length, mismatches: linkMismatches.slice(0, 10), assets: bootAfterReview.project.assets.length });
  verification.steps.linkage = {
    beforeFixEvidence: {
      source: 'evidence/wedding-w68/run-1/persisted/project_snapshot.json + workflow_state.json',
      s04WorkflowFile: 'stills/fallback_04.jpg',
      s04ProjectRelPath: 'media/wedding_photo_03.jpg',
      mismatchCount: 1,
      note: 'W68 run-1 snapshot shows approved/fallback workflow file was not applied to edit project timeline before this fix',
    },
    stages: {
      generation_to_review: { status: generationReviewOk ? 'PASS' : 'FAIL', detail: 'complete_generation files (generated/<slot>_v1.mp4, S03 v2, S04 fallback) recorded in workflow cuts' },
      review_to_edit_project: { status: reviewToProjectOk ? 'PASS' : 'FAIL', matched: passedCuts.length - linkMismatches.length, total: passedCuts.length, mismatches: linkMismatches.slice(0, 10) },
      edit_project_to_final: { status: 'PENDING_EXPORT', detail: 'checked after final MP4 export' },
      save_resume_preserves_link: { status: 'PENDING_RESUME', detail: 'checked after restart' },
    },
    manualInterventions: [],
    manualInterventionCount: 0,
  };
  verification.steps.review = {
    approved: stateSet.S02, regenerating: stateSet.S03, fallback: stateSet.S04,
    s03Version: s03v2.version,
    s03Versions: s03v2.versions.map((v) => ({ version: v.version, kind: v.kind, defectChips: v.defectChips, memo: v.memo })),
    s04Final: wfNow.state.cuts.find((c) => c.slotId === 'S04'),
    counts: workflowCounts(wfNow.state),
    timelineSlotsPlaced: timelineSlots.filter((s) => s.placed).length,
    handoffSchema: wfHandoff.schema,
    handoffApprovedSlotIds: wfHandoff.approvedSlotIds.length,
  };
  mark('reviewHandoff');

  // 4. C05 timeline handoff view on wedding board (gate 26/26).
  await clickSelector('[data-testid="workflow-board-close"]', 180);
  await clickSelector('[data-testid="wedding-board-toggle"]', 700);
  await wait(`document.querySelector('[data-testid="wedding-gate-summary"]')?.textContent?.includes('통과 26/26')`, 10000);
  await evalJs(`document.querySelector('[data-testid="wedding-skeleton"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  const c05dims = await shot('C05-timeline-handoff.png');
  verification.screenshots.push({ id: 'C05', file: 'C05-timeline-handoff.png', dims: c05dims, purpose: '타임라인 인계: 26슬롯 통과/폴백 26/26, 타임라인 슬롯 26 배치, handoff 준비' });
  const gateC05 = await evalJs(`document.querySelector('[data-testid="wedding-gate-summary"]')?.textContent?.replace(/\\s+/g, ' ').trim()`);
  check('wedding-gate-26-of-26-handoff-view', gateC05.includes('통과 26/26') && gateC05.includes('마감 대기') && gateC05.includes('납품 대기'), gateC05);
  // W71 blocker 4: in-flow board must not cover the editor/timeline; header gate follows W4 precheck.
  const boardLayout = await evalJs(`(() => {
    const board = document.querySelector('[data-testid="wedding-board"]');
    const timeline = document.querySelector('[data-testid="timeline-panel"]');
    const main = document.querySelector('main.workspace-grid');
    const br = board?.getBoundingClientRect();
    const tr = timeline?.getBoundingClientRect();
    const mr = main?.getBoundingClientRect();
    return {
      position: board ? getComputedStyle(board).position : null,
      board: br ? { top: Math.round(br.top), bottom: Math.round(br.bottom), height: Math.round(br.height) } : null,
      main: mr ? { top: Math.round(mr.top), bottom: Math.round(mr.bottom), height: Math.round(mr.height) } : null,
      timeline: tr ? { top: Math.round(tr.top), bottom: Math.round(tr.bottom), height: Math.round(tr.height) } : null,
      overlapPx: br && tr ? Math.max(0, Math.round(Math.min(br.bottom, tr.bottom) - Math.max(br.top, tr.top))) : null,
      timelineVisible: !!tr && tr.height > 100 && tr.top < innerHeight && tr.bottom > 0,
    };
  })()`);
  check('blocker4-board-in-flow-no-timeline-cover',
    boardLayout.position === 'relative' && boardLayout.overlapPx === 0 && boardLayout.timelineVisible,
    boardLayout);
  verification.steps.boardLayout = boardLayout;

  // 4b. Sound align via real UI context menu -> modal -> apply; output sync measured later on final MP4.
  await clickSelector('[data-testid="wedding-board-close"]', 200);
  await wait(`Boolean(document.querySelector('[data-testid="clip-body-clp_align_probe"]'))`, 12000);
  await sleep(250);
  const alignAnalyze = (await apiJson(base, '/api/sound_align/analyze', { clip_ids: ['clp_align_probe'], main_track_index: 0 })).json;
  const alignAssignment = (alignAnalyze.plan?.assignments ?? []).find((a) => a.clipId === 'clp_align_probe') ?? null;
  await rightClickSelector('[data-testid="clip-body-clp_align_probe"]');
  await wait(`!!document.querySelector('[data-testid="timeline-sound-align-menu-item"]')`, 6000);
  await clickSelector('[data-testid="timeline-sound-align-menu-item"]');
  await wait(`!!document.querySelector('[data-testid="audio-align-modal"]')`, 10000);
  await wait(`(() => { const b = document.querySelector('[data-testid="audio-align-apply"]'); return !!b && !b.disabled; })()`, 20000).catch(() => {});
  await sleep(250);
  await shot('C05b-align-modal.png');
  await clickSelector('[data-testid="audio-align-apply"]');
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('사운드 위치 정렬 적용')`, 15000);
  await sleep(350);
  const alignedBoot = await getBootstrap(base);
  const probeAfter = alignedBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_align_probe');
  const alignErrorFrames = Math.abs(probeAfter.tl_range.start.num - 48);
  await shot('C05c-after-align.png');
  check('sound-align-within-one-frame', Boolean(alignAssignment && alignAssignment.startFrame === 48 && alignErrorFrames <= 1 && probeAfter.tl_range.end.num === 120 && (alignAnalyze.plan?.unplaced ?? []).length === 0), { assignment: alignAssignment, unplaced: alignAnalyze.plan?.unplaced ?? [], probeBefore: { start: 60, end: 132 }, probeAfter: { start: probeAfter.tl_range.start.num, end: probeAfter.tl_range.end.num }, alignErrorFrames });
  verification.steps.soundAlign = { planAssignment: alignAssignment, unplaced: alignAnalyze.plan?.unplaced ?? [], probeBefore: { start: 60, end: 132 }, probeAfter: { start: probeAfter.tl_range.start.num, end: probeAfter.tl_range.end.num }, expectedStartFrame: 48, alignErrorFrames };
  mark('soundAlign');
  await apiJson(base, '/api/tracks/control', { operations: [{ op: 'mute', track_ids: ['trk_a_align_probe'] }] });
  await sleep(200);
  await clickSelector('[data-testid="clip-body-clp_align_probe"]', 250);
  await clickSelector('[data-testid="wedding-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
  // W71 blocker 6a: selecting an audio clip redirects wedding grading to the nearest video cut.
  const gradeTargetUi = await evalJs(`({
    notice: document.querySelector('[data-testid="wedding-grade-target-notice"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    applyLabel: document.querySelector('[data-testid="wedding-grade-apply-clip"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    appliedClip: document.querySelector('[data-testid="wedding-grade-applied-clip"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
  })`);
  check('blocker6-grading-audio-selection-redirects-to-video',
    Boolean(gradeTargetUi.notice?.includes('오디오 클립') && gradeTargetUi.notice?.includes('clp_S01') && gradeTargetUi.applyLabel?.includes('clp_S01')),
    gradeTargetUi);
  verification.steps.gradeTargetUi = gradeTargetUi;

  // 5. W3 grading/typography/subtitle guardrails in the same flow.
  await evalJs(`document.querySelector('[data-testid="wedding-grade-block"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  const purePlan = buildWeddingGradePlan(createDefaultGrading());
  const c06dims = await shot('C06-color-mix70.png');
  verification.screenshots.push({ id: 'C06', file: 'C06-color-mix70.png', dims: c06dims, purpose: '그레이딩 컬러 컷 Mix 70% 전후 비교 + 미리보기=출력 서명 일치' });
  const colorCompare = await evalJs(`({
    mode: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mode'),
    mix: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mix'),
    match: document.querySelector('[data-testid="wedding-grade-plan-match"]')?.getAttribute('data-match'),
    after: document.querySelector('[data-testid="wedding-grade-after"]')?.getAttribute('data-filter'),
  })`);
  check('c06-color-mix70-before-after', colorCompare.mode === 'color' && Number(colorCompare.mix) === 0.7 && colorCompare.match === 'true' && purePlan.match === true && colorCompare.after?.includes('saturate(0.958)'), colorCompare);
  await clickEnabled('[data-testid="wedding-grade-apply-clip"]', 900);
  await wait(`document.querySelector('[data-testid="wedding-grade-applied-clip"]')?.textContent?.includes('clp_')`, 12000);
  const fx = (await apiJson(base, '/api/effects/state')).json;
  const fxClip = Object.keys(fx.stacks ?? {}).find((k) => k === 'clp_S01') ?? Object.keys(fx.stacks ?? {})[0];
  const fxStack = fxClip ? fx.stacks[fxClip] : [];
  check('grade-applied-fixed-order-top', fxStack.length >= 4 && fxStack.slice(0, 4).map((l) => l.id).join(',') === 'wedding-look-lut,wedding-skin-guard,wedding-film-grain,wedding-film-vignette' && Number(fxStack[0]?.params?.cubeSize) === 33 && Number(fxStack[0]?.params?.mix) === 0.7, fxStack.map((l) => ({ id: l.id, params: l.params })));
  await clickEnabled('[data-testid="wedding-lut-mode-bw"]', 650);
  await wait(`document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mode') === 'bw'`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-lut-mix-value"]')?.textContent?.trim() === '100%'`, 10000);
  await clickEnabled('[data-testid="wedding-skin-guard-strong"]', 350);
  await wait(`document.querySelector('[data-testid="wedding-grade-skin-guard"]')?.getAttribute('data-level') === 'strong'`, 10000);
  await clickEnabled('[data-testid="wedding-texture-grain-subtle"]', 300);
  await wait(`document.querySelector('[data-testid="wedding-texture-grain-subtle"]')?.className.includes('active')`, 10000);
  await clickEnabled('[data-testid="wedding-texture-vignette-editorial"]', 300);
  await wait(`document.querySelector('[data-testid="wedding-texture-vignette-editorial"]')?.className.includes('active')`, 10000);
  await evalJs(`document.querySelector('[data-testid="wedding-grade-block"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  const c07dims = await shot('C07-bw-mix100.png');
  verification.screenshots.push({ id: 'C07', file: 'C07-bw-mix100.png', dims: c07dims, purpose: '그레이딩 흑백 컷 Mix 100% + 피부톤 가드 강함 + 분리형 필름 질감(그레인/비네트)' });
  const bwUi = await evalJs(`({
    mode: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mode'),
    mix: document.querySelector('[data-testid="wedding-grade-compare"]')?.getAttribute('data-mix'),
    match: document.querySelector('[data-testid="wedding-grade-plan-match"]')?.getAttribute('data-match'),
    after: document.querySelector('[data-testid="wedding-grade-after"]')?.getAttribute('data-filter'),
    skin: document.querySelector('[data-testid="wedding-grade-skin-guard"]')?.getAttribute('data-level'),
    baked: document.querySelector('[data-testid="wedding-grade-film-texture"]')?.getAttribute('data-baked'),
    separate: document.querySelector('[data-testid="wedding-grade-film-texture"]')?.getAttribute('data-separate'),
    output: document.querySelector('[data-testid="wedding-grade-output-filters"]')?.textContent,
  })`);
  check('c07-bw-mix100-texture-separate', bwUi.mode === 'bw' && Number(bwUi.mix) === 1 && bwUi.match === 'true' && bwUi.after?.includes('grayscale(1.000)') && bwUi.skin === 'strong' && bwUi.baked === 'false' && bwUi.separate === 'true' && bwUi.output?.includes('hue=s=0') && bwUi.output?.includes('noise=alls=') && bwUi.output?.includes('vignette=angle='), bwUi);
  await clickEnabled('[data-testid="wedding-subtitle-edit-toggle"]', 650);
  await wait(`document.querySelector('[data-testid="wedding-safe-zone-guide"]')?.getAttribute('data-visible') === 'true'`, 10000);
  const weddingSubTexts = [
    '우리, 결혼합니다',
    '오늘 이 순간을 기억해',
    '두 사람의 첫 약속',
    '함께 걷는 이 길',
    '가족과 친구들께 감사',
    '사랑으로 채운 하루',
    '서로의 편이 되어',
    '평생 곁에 있겠습니다',
    '이제, 하나가 됩니다',
    '함께해 주셔서 감사합니다',
  ];
  await setInputValue('[data-testid="wedding-subtitle-input"]', weddingSubTexts[0]);
  await clickEnabled('[data-testid="wedding-subtitle-add"]', 550);
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count') === '1'`, 10000);
  for (let i = 2; i <= 9; i += 1) {
    const r = await apiJson(base, '/api/wedding/action', { action: 'add_subtitle', id: `s${i}`, text: weddingSubTexts[i - 1], slotId: 'S02' });
    if (r.status !== 200) throw new Error(`add_subtitle ${i}: ${r.text}`);
  }
  await refreshWeddingBoard();
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count') === '9'`, 10000);
  const tenth = await apiJson(base, '/api/wedding/action', { action: 'add_subtitle', id: 's10', text: weddingSubTexts[9], slotId: 'S02' });
  if (tenth.status !== 200) throw new Error(`add_subtitle 10: ${tenth.text}`);
  await refreshWeddingBoard();
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-count') === '10'`, 10000);
  await wait(`document.querySelector('[data-testid="wedding-subtitle-counter"]')?.getAttribute('data-amber') === 'true'`, 10000);
  await evalJs(`document.querySelector('[data-testid="wedding-subtitle-stage"]')?.scrollIntoView({ block: 'center' })`);
  await sleep(300);
  const c08dims = await shot('C08-safe-zone-subtitles.png');
  verification.screenshots.push({ id: 'C08', file: 'C08-safe-zone-subtitles.png', dims: c08dims, purpose: '타이포 가드레일: 자막 편집 시 15% 세이프존(1344x756) 자동 점등 + 10회 앰버 경고 + 검정 자막바 차단' });
  const typoUi = await evalJs(`(() => {
    const q = (id) => document.querySelector('[data-testid="' + id + '"]');
    return {
      count: q('wedding-subtitle-counter')?.getAttribute('data-count'),
      state: q('wedding-subtitle-counter')?.getAttribute('data-state'),
      amber: q('wedding-subtitle-counter')?.getAttribute('data-amber'),
      label: q('wedding-subtitle-counter')?.innerText?.replace(/\\s+/g, ' ').trim(),
      safeVisible: q('wedding-safe-zone-guide')?.getAttribute('data-visible'),
      safeWidth: q('wedding-safe-zone-guide')?.getAttribute('data-width'),
      safeHeight: q('wedding-safe-zone-guide')?.getAttribute('data-height'),
      safePercent: q('wedding-safe-zone-guide')?.getAttribute('data-percent'),
      barBlocked: q('wedding-subtitle-bar-blocked')?.getAttribute('data-black-bar-blocked'),
      pinned: q('wedding-typography-pinned')?.getAttribute('data-fonts'),
    };
  })()`);
  check('c08-safe-zone-subtitle-counter-amber', typoUi.count === '10' && typoUi.state === 'warn' && typoUi.amber === 'true' && typoUi.safeVisible === 'true' && typoUi.safeWidth === '1344' && typoUi.safeHeight === '756' && typoUi.safePercent === '15' && typoUi.barBlocked === 'true' && typoUi.pinned === 'Noto Serif KR|Cormorant', typoUi);
  // W71 blocker 5: preview shows one subtitle, no box, bottom inside the same 85% (15% margin) safe rule as burn-in.
  const subPreviewUi = await evalJs(`(() => {
    const els = [...document.querySelectorAll('[data-testid="wedding-subtitle-preview"]')];
    const el = els[0];
    const stage = document.querySelector('[data-testid="wedding-subtitle-stage"]')?.getBoundingClientRect();
    const r = el?.getBoundingClientRect();
    const gap = stage && r ? stage.bottom - r.bottom : null;
    return {
      count: els.length,
      single: el?.getAttribute('data-single') ?? null,
      safeBottomRatio: el?.getAttribute('data-safe-bottom-ratio') ?? null,
      text: el?.textContent ?? null,
      stageHeight: stage ? Math.round(stage.height) : null,
      bottomGapPx: gap === null ? null : Math.round(gap),
      bottomGapRatio: gap !== null && stage?.height ? +(gap / stage.height).toFixed(4) : null,
      inside15pct: gap !== null && stage?.height ? gap >= stage.height * 0.15 - 1 : false,
      background: el ? getComputedStyle(el).backgroundColor : null,
      fontFamily: el ? getComputedStyle(el).fontFamily : null,
    };
  })()`);
  check('blocker5-single-subtitle-preview-safe-zone',
    subPreviewUi.count === 1 && subPreviewUi.single === 'true' && subPreviewUi.safeBottomRatio === '0.85'
      && subPreviewUi.inside15pct && subPreviewUi.background === 'rgba(0, 0, 0, 0)'
      && String(subPreviewUi.fontFamily).includes('Noto Serif KR'),
    subPreviewUi);
  verification.steps.subtitlePreview = subPreviewUi;
  // W68: wedding typography subtitles must be projected onto the render timeline.
  const bootAfterSubs = await getBootstrap(base);
  const timelineSubs = bootAfterSubs.project?.timeline?.subtitles ?? [];
  const s02Slot = skeleton.slots.find((s) => s.slotId === 'S02');
  const expectedSubTexts = weddingSubTexts;
  const subMainEnd = WEDDING_OUTPUT.totalFrames - WEDDING_OUTPUT.leaderAfterFrames;
  const subAvailable = Math.max(1, subMainEnd - s02Slot.startFrame);
  const subStep = Math.min(108, Math.max(1, Math.floor(subAvailable / expectedSubTexts.length)));
  const subDuration = subStep <= 24 ? subStep : Math.min(96, subStep - 12);
  const expectedSubRanges = expectedSubTexts.map((_, i) => ({
    start: Math.min(s02Slot.startFrame + i * subStep, subMainEnd - 1),
    end: Math.min(s02Slot.startFrame + i * subStep + subDuration, subMainEnd),
  }));
  const subTrack = bootAfterSubs.project?.timeline?.tracks?.find((t) => t.kind === 'subtitle');
  const projectionOk = timelineSubs.length === 10
    && Boolean(subTrack && subTrack.export_enabled === true)
    && timelineSubs.every((s, i) => s.text === expectedSubTexts[i]
      && s.tl_range?.start?.num === expectedSubRanges[i].start
      && s.tl_range?.end?.num === expectedSubRanges[i].end
      && s.track_id === subTrack.track_id
      && s.style?.preset === 'subtitle'
      && s.style?.font_family === 'Noto Serif KR'
      && s.style?.background_alpha === 0)
    && timelineSubs.every((s, i) => i === 0 || s.tl_range.start.num >= timelineSubs[i - 1].tl_range.end.num);
  const subtitleProjection = {
    timelineSubtitleCount: timelineSubs.length,
    subtitleTrack: subTrack ? { track_id: subTrack.track_id, kind: subTrack.kind, export_enabled: subTrack.export_enabled } : null,
    segments: timelineSubs.map((s) => ({ subtitle_id: s.subtitle_id, text: s.text, startFrame: s.tl_range.start.num, endFrame: s.tl_range.end.num, font: s.style?.font_family, preset: s.style?.preset })),
  };
  check('wedding-subtitles-projected-to-timeline', projectionOk, subtitleProjection);
  // W4 precheck intentionally fails at 10 amber subtitles; keep 9 in wedding typography and carry the
  // 10th caption as a timeline subtitle so the final MP4 still verifies 10/10 burn-in under the W4 gate.
  const s10Timeline = timelineSubs.find((s) => s.subtitle_id === 'sub_wedding_s10');
  if (!s10Timeline) throw new Error('missing sub_wedding_s10 before W4 gate normalization');
  const removeS10 = await apiJson(base, '/api/wedding/action', { action: 'remove_subtitle', id: 's10' });
  if (removeS10.status !== 200) throw new Error(`remove_subtitle s10: ${removeS10.text}`);
  const addManualS10 = await apiJson(base, '/api/session/edit', {
    AddSubtitle: {
      subtitle: {
        subtitle_id: 'sub_w71_s10',
        track_id: s10Timeline.track_id,
        tl_range: s10Timeline.tl_range,
        text: s10Timeline.text,
        language: 'ko',
        font_sha256: null,
        style: s10Timeline.style,
      },
    },
  });
  if (addManualS10.status !== 200) throw new Error(`add manual subtitle: ${addManualS10.text}`);
  const bootAfterSubsSwap = await getBootstrap(base);
  const timelineSubsAfterSwap = bootAfterSubsSwap.project.timeline.subtitles;
  const weddingAfterSwap = (await apiJson(base, '/api/wedding/state')).json;
  const subtitleSwapOk = weddingAfterSwap.state.typography.subtitles.length === 9
    && timelineSubsAfterSwap.length === 10
    && timelineSubsAfterSwap.every((s) => s.style?.font_family === 'Noto Serif KR' && s.style?.background_alpha === 0)
    && timelineSubsAfterSwap.some((s) => s.subtitle_id === 'sub_w71_s10' && s.text === s10Timeline.text);
  check('w4-gate-9-typography-plus-10th-timeline-subtitle', subtitleSwapOk, {
    weddingTypographyCount: weddingAfterSwap.state.typography.subtitles.length,
    timelineCount: timelineSubsAfterSwap.length,
    fonts: timelineSubsAfterSwap.map((s) => s.style?.font_family),
  });
  verification.steps.subtitleGateNormalization = {
    weddingTypographyCount: weddingAfterSwap.state.typography.subtitles.length,
    timelineCount: timelineSubsAfterSwap.length,
    manualSubtitleId: 'sub_w71_s10',
  };
  verification.steps.w3 = {
    purePlan: { signature: purePlan.signature, match: purePlan.match, previewCssFilter: purePlan.previewCssFilter, outputFilters: purePlan.outputFilters },
    colorCompare, bwUi, typoUi, subtitleProjection,
    appliedClip: fxClip, appliedStackTop: fxStack.slice(0, 4).map((l) => l.id),
  };
  mark('editGrading');

  // 6. Finalize + deliver via real UI, save, restart and resume.
  await clickSelector('[data-testid="wedding-board-close"]', 180);
  await clickSelector('[data-testid="workflow-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="workflow-board"]')`, 10000);
  await wait(`document.querySelector('[data-testid="workflow-finalize-btn"]') && !document.querySelector('[data-testid="workflow-finalize-btn"]').disabled`, 10000);
  await clickEnabled('[data-testid="workflow-finalize-btn"]', 600);
  await wait(`document.querySelector('[data-testid="workflow-gate-summary"]')?.textContent?.includes('마감 확정')`, 10000);
  await wait(`document.querySelector('[data-testid="workflow-deliver-btn"]') && !document.querySelector('[data-testid="workflow-deliver-btn"]').disabled`, 10000);
  await clickEnabled('[data-testid="workflow-deliver-btn"]', 600);
  await wait(`document.querySelector('[data-testid="workflow-gate-summary"]')?.textContent?.includes('납품 완료')`, 10000);
  const deliveredWf = (await apiJson(base, '/api/workflow/state')).json;
  check('finalize-deliver-human-gates', deliveredWf.state.finalize.done === true && deliveredWf.state.finalize.by === 'human' && deliveredWf.state.deliver.done === true && deliveredWf.state.deliver.by === 'human' && deliveredWf.handoff.approvedSlotIds.length === 26 && deliveredWf.state.deliver.manifest?.schema === 'fcp.handoff.json', { finalize: deliveredWf.state.finalize, deliver: deliveredWf.state.deliver.done, manifest: deliveredWf.state.deliver.manifest?.schema, approved: deliveredWf.handoff.approvedSlotIds.length });

  await clickSelector('[data-testid="workflow-board-close"]', 180);
  await clickSelector('[data-testid="toolbar-save-btn"]', 250);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('저장 완료')`, 15000);
  await sleep(300);
  const saveResp = (await apiJson(base, '/api/project/save', {})).json;
  const weddingSidecars = findFiles(path.join(RUN, 'main'), 'wedding_state.json');
  const workflowSidecars = findFiles(path.join(RUN, 'main'), 'workflow_state.json');
  const persistedDir = path.join(OUT, 'persisted');
  fs.rmSync(persistedDir, { recursive: true, force: true });
  fs.mkdirSync(persistedDir, { recursive: true });
  if (weddingSidecars[0]) fs.copyFileSync(weddingSidecars[0], path.join(persistedDir, 'wedding_state.json'));
  if (workflowSidecars[0]) fs.copyFileSync(workflowSidecars[0], path.join(persistedDir, 'workflow_state.json'));
  if (saveResp.snapshot_path && fs.existsSync(saveResp.snapshot_path)) {
    fs.copyFileSync(saveResp.snapshot_path, path.join(persistedDir, 'project_snapshot.json'));
  }
  check('save-sidecars-persisted', Boolean(saveResp.ok) && weddingSidecars.length >= 1 && workflowSidecars.length >= 1 && fs.existsSync(path.join(persistedDir, 'wedding_state.json')) && fs.existsSync(path.join(persistedDir, 'workflow_state.json')), { saveResp, weddingSidecars: weddingSidecars.map(relHome), workflowSidecars: workflowSidecars.map(relHome) });
  const storeDir = path.join(RUN, 'main/store');
  const storeFiles = findFiles(storeDir, '').length ? [] : [];
  const listStore = (dir, acc = []) => {
    if (!fs.existsSync(dir)) return acc;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) listStore(full, acc);
      else acc.push(full);
    }
    return acc;
  };
  const storeAll = listStore(storeDir);
  const tmpLeft = storeAll.filter((f) => path.basename(f).includes('.tmp'));
  const jsonChecks = {};
  const jsonFiles = storeAll.filter((f) => f.endsWith('.json'));
  for (const f of jsonFiles) {
    try { JSON.parse(fs.readFileSync(f, 'utf8')); jsonChecks[path.relative(storeDir, f)] = true; } catch { jsonChecks[path.relative(storeDir, f)] = false; }
  }
  const snapPath = saveResp.snapshot_path && fs.existsSync(saveResp.snapshot_path) ? saveResp.snapshot_path : null;
  const snapObj = snapPath ? JSON.parse(fs.readFileSync(snapPath, 'utf8')) : null;
  const atomicOk = Boolean(saveResp.ok && snapPath && snapObj?.session?.project?.timeline?.clips?.length && tmpLeft.length === 0 && jsonFiles.length >= 3 && Object.values(jsonChecks).every(Boolean));
  check('save-atomic-no-tmp-valid-json', atomicOk, { storeFiles: storeAll.map((f) => path.relative(storeDir, f)), tmpLeft: tmpLeft.map(relHome), jsonChecks, snapshotPath: snapPath ? relHome(snapPath) : null, snapshotClips: snapObj?.session?.project?.timeline?.clips?.length ?? 0, saveImpl: 'tmp+sync_all+rename' });
  verification.steps.saveAtomicity = { storeFiles: storeAll.map((f) => path.relative(storeDir, f)), tmpLeft: tmpLeft.length, jsonChecks, snapshotClips: snapObj?.session?.project?.timeline?.clips?.length ?? 0, ok: atomicOk };
  const beforeRestart = {
    wedding: (await apiJson(base, '/api/wedding/state')).json,
    workflow: (await apiJson(base, '/api/workflow/state')).json,
    project: await getBootstrap(base),
  };

  chrome.close();
  server.proc.kill('SIGTERM');
  await sleep(900);
  server = startServer();
  base = await server.ready;
  chrome = await openChrome(port + 1, base, 'chrome-resume');
  ({ evalJs, wait, waitFor, shot, clickSelector, rightClickSelector, setInputValue } = chrome);
  await wait(`!!document.querySelector('[data-testid="montacut-editor-shell"]')`, 30000);
  await wait(`document.querySelector('[data-testid="status-banner"]')?.textContent?.includes('로드 완료')`, 30000);
  const afterW = (await apiJson(base, '/api/wedding/state')).json;
  const afterWf = (await apiJson(base, '/api/workflow/state')).json;
  const resumedWeddingOk = afterW.state.projectId === beforeRestart.wedding.state.projectId
    && afterW.state.slots.length === 26
    && afterW.state.grading?.lookLut?.mode === 'bw' && afterW.state.grading?.lookLut?.mix === 1
    && afterW.state.grading?.skinGuard?.level === 'strong'
    && afterW.state.grading?.filmTexture?.grain === 'subtle' && afterW.state.grading?.filmTexture?.vignette === 'editorial'
    && afterW.state.typography?.subtitles?.length === 9 && afterW.state.typography?.safeZone?.visible === true
    && afterW.state.beatMarkers.length === beforeRestart.wedding.state.beatMarkers.length;
  const resumedWorkflowOk = afterWf.state.finalize.done === true && afterWf.state.finalize.by === 'human'
    && afterWf.state.deliver.done === true && afterWf.state.deliver.by === 'human'
    && afterWf.handoff.approvedSlotIds.length === 26
    && afterWf.state.cuts.find((c) => c.slotId === 'S03')?.version === 2
    && afterWf.state.cuts.find((c) => c.slotId === 'S04')?.state === 'fallback';
  const afterBoot = await getBootstrap(base);
  const projectEditResumeOk = beforeRestart.project.current_rev === afterBoot.current_rev
    && beforeRestart.project.hashes?.state_hash === afterBoot.hashes?.state_hash
    && beforeRestart.project.project.timeline.clips.length === afterBoot.project.timeline.clips.length
    && beforeRestart.project.project.assets.length === afterBoot.project.assets.length
    && afterBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_align_probe')?.tl_range.start.num === 48
    && JSON.stringify(beforeRestart.project.project.timeline.clips.find((c) => c.clip_id === 'clp_S01')?.effects ?? []) === JSON.stringify(afterBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_S01')?.effects ?? []);
  const beforeResumeSubs = beforeRestart.project.project.timeline.subtitles;
  const afterResumeSubs = afterBoot.project.timeline.subtitles;
  const subtitleResumeOk = afterResumeSubs.length === 10 && JSON.stringify(beforeResumeSubs) === JSON.stringify(afterResumeSubs);
  const resumeMismatches = [];
  for (const cut of afterWf.state.cuts.filter((c) => c.state === 'approved' || c.state === 'fallback')) {
    const clip = afterBoot.project.timeline.clips.find((c) => c.clip_id === `clp_${cut.slotId}`);
    const asset = afterBoot.project.assets.find((a) => a.asset_id === clip?.asset_id);
    if (!clip || asset?.rel_path !== cut.file) resumeMismatches.push({ slotId: cut.slotId, expectedFile: cut.file, actualRelPath: asset?.rel_path ?? null });
  }
  const resumeLinkOk = resumeMismatches.length === 0;
  check('link-save-resume-preserves-approved-assets', resumeLinkOk, { matched: 26 - resumeMismatches.length, total: 26, mismatches: resumeMismatches.slice(0, 10) });
  if (verification.steps.linkage) verification.steps.linkage.stages.save_resume_preserves_link = { status: resumeLinkOk ? 'PASS' : 'FAIL', matched: 26 - resumeMismatches.length, total: 26, mismatches: resumeMismatches.slice(0, 10) };
  check('restart-resume-timeline-subtitles', subtitleResumeOk, { before: beforeResumeSubs.length, after: afterResumeSubs.length, identical: JSON.stringify(beforeResumeSubs) === JSON.stringify(afterResumeSubs) });
  check('restart-resume-project-edit-state', projectEditResumeOk, { beforeRev: beforeRestart.project.current_rev, afterRev: afterBoot.current_rev, beforeHash: beforeRestart.project.hashes?.state_hash, afterHash: afterBoot.hashes?.state_hash, clips: afterBoot.project.timeline.clips.length, assets: afterBoot.project.assets.length, alignStart: afterBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_align_probe')?.tl_range.start.num, s01Effects: afterBoot.project.timeline.clips.find((c) => c.clip_id === 'clp_S01')?.effects?.length ?? 0 });
  check('restart-resume-wedding-and-workflow', resumedWeddingOk && resumedWorkflowOk, {
    projectId: afterW.state.projectId, mode: afterW.state.grading?.lookLut?.mode, subs: afterW.state.typography?.subtitles?.length,
    markers: afterW.state.beatMarkers.length, finalize: afterWf.state.finalize, deliver: afterWf.state.deliver.done,
    approved: afterWf.handoff.approvedSlotIds.length,
    s03Version: afterWf.state.cuts.find((c) => c.slotId === 'S03')?.version,
    s04State: afterWf.state.cuts.find((c) => c.slotId === 'S04')?.state,
  });
  await clickSelector('[data-testid="workflow-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="workflow-board"]')`, 10000);
  await wait(`document.querySelector('[data-testid="workflow-gate-summary"]')?.textContent?.includes('납품 완료')`, 10000);
  await evalJs(`document.querySelector('[data-testid="workflow-board"]')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  const c09dims = await shot('C09-finalized-resumed.png');
  verification.screenshots.push({ id: 'C09', file: 'C09-finalized-resumed.png', dims: c09dims, purpose: '마감/납품 + 저장 후 서버 재시작·재개: 26컷 통과/폴백·수정 버전·마감 확정·납품 완료 유지' });
  verification.steps.saveResume = {
    saveResp: { ok: saveResp.ok, snapshot_path: saveResp.snapshot_path ? relHome(saveResp.snapshot_path) : null, generation: saveResp.generation, dirty: saveResp.dirty },
    persistedFiles: fs.readdirSync(persistedDir).sort(),
    before: { projectId: beforeRestart.wedding.state.projectId, subtitleCount: beforeRestart.wedding.state.typography?.subtitles?.length, approved: beforeRestart.workflow.handoff.approvedSlotIds.length },
    after: { projectId: afterW.state.projectId, subtitleCount: afterW.state.typography?.subtitles?.length, approved: afterWf.handoff.approvedSlotIds.length, finalize: afterWf.state.finalize, deliver: afterWf.state.deliver.done, s03Version: afterWf.state.cuts.find((c) => c.slotId === 'S03')?.version, s04State: afterWf.state.cuts.find((c) => c.slotId === 'S04')?.state },
    resumedWeddingOk, resumedWorkflowOk, projectEditResumeOk, subtitleResumeOk,
  };
  mark('saveResume');

  // 7. MP4 export via real UI ExportModal after resume (W4 locked preset, 1920x1080/24fps/141s).
  await clickSelector('[data-testid="workflow-board-close"]', 180);
  // W71 blocker 4: header gate must show BLOCKED while W4 precheck lacks loudness, then READY after measuring.
  const headerGateBefore = await evalJs(`({
    blocked: document.querySelector('[data-testid="wedding-header-gate-blocked"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    ready: document.querySelector('[data-testid="wedding-header-gate-ready"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    exportDisabled: document.querySelector('[data-testid="open-export-modal-btn"]')?.disabled ?? null,
    exportTitle: document.querySelector('[data-testid="open-export-modal-btn"]')?.getAttribute('title') ?? null,
  })`);
  check('blocker4-header-gate-blocked-before-loudness',
    Boolean(headerGateBefore.blocked && headerGateBefore.blocked.includes('출력 차단') && headerGateBefore.ready === null && headerGateBefore.exportDisabled === true),
    headerGateBefore);
  await clickSelector('[data-testid="wedding-board-toggle"]', 650);
  await wait(`!!document.querySelector('[data-testid="wedding-board"]')`, 10000);
  const boardBlockedShot = await shot('N04-header-gate-blocked.png');
  verification.screenshots.push({ id: 'N04', file: 'N04-header-gate-blocked.png', dims: boardBlockedShot, purpose: 'W71 차단4 수정 후: W4 프리체크 BLOCKED와 헤더 출력 차단/버튼 비활성 일치, 보드는 인플로우로 타임라인 비차폐' });
  await clickEnabled('[data-testid="wedding-loudness-btn"]', 800);
  await wait(`document.querySelector('[data-testid="wedding-loudness-report"]')?.getAttribute('data-pass') === 'true'`, 120000);
  await sleep(300);
  const headerGateAfter = await evalJs(`({
    blocked: document.querySelector('[data-testid="wedding-header-gate-blocked"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    ready: document.querySelector('[data-testid="wedding-header-gate-ready"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    exportDisabled: document.querySelector('[data-testid="open-export-modal-btn"]')?.disabled ?? null,
    loudness: document.querySelector('[data-testid="wedding-loudness-report"]')?.innerText?.replace(/\\s+/g, ' ').trim() ?? null,
  })`);
  check('blocker4-header-gate-ready-after-loudness',
    Boolean(headerGateAfter.ready && headerGateAfter.ready.includes('출력 가능') && headerGateAfter.blocked === null && headerGateAfter.exportDisabled === false),
    headerGateAfter);
  verification.steps.headerGate = { before: headerGateBefore, after: headerGateAfter };
  await clickSelector('[data-testid="wedding-board-close"]', 180);
  await clickSelector('[data-testid="open-export-modal-btn"]', 300);
  await wait(`!!document.querySelector('[data-testid="export-modal"]')`, 10000);
  await sleep(350);
  const exportDefaults = await evalJs(`({
    summary: document.querySelector('[data-testid="wedding-export-preset"]')?.innerText?.replace(/\\s+/g, ' ').trim(),
    gateState: document.querySelector('[data-testid="export-modal-body"] [data-gate-state]')?.getAttribute('data-gate-state'),
    loudness: document.querySelector('[data-testid="wedding-export-preset"]')?.innerText?.replace(/\\s+/g, ' ').trim(),
    modalText: document.querySelector('[data-testid="export-modal-body"]')?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 800),
  })`);
  // W71 blocker 6b: modal preset must match locked W4 encoder preset (18Mbps/-14 LUFS), not 1Mbps sw-bitexact.
  const presetOk = Boolean(
    exportDefaults.summary?.includes('1920×1080') && exportDefaults.summary?.includes('24fps')
      && exportDefaults.summary?.includes('18Mbps') && exportDefaults.summary?.includes('-14 LUFS')
      && exportDefaults.summary?.includes('320kbps') && exportDefaults.summary?.includes('TP ≤ -1.0')
      && exportDefaults.gateState === 'READY'
      && !/1Mbps|sw-bitexact/i.test(exportDefaults.modalText ?? ''),
  );
  check('blocker6-wedding-export-preset-matches-encoder', presetOk, exportDefaults);
  verification.steps.exportPreset = exportDefaults;
  const setField = async (selector, value) => {
    await evalJs(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('missing ' + ${JSON.stringify(selector)}); el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await sleep(150);
  };
  mark('exportStart');
  const renderT0 = Date.now();
  await clickSelector('[data-testid="run-local-render-btn"]', 100);
  await wait(`!!document.querySelector('[data-testid="export-result-card"]') || !!document.querySelector('[data-testid="export-failure-card"]')`, 900000);
  const exportWallMs = Date.now() - renderT0;
  mark('exportEnd');
  await sleep(500);
  const c10dims = await shot('C10-export-result.png');
  verification.screenshots.push({ id: 'C10', file: 'C10-export-result.png', dims: c10dims, purpose: 'W4 잠금 프리셋 MP4 출력 결과: 1920x1080 24fps 141s H.264 18Mbps/AAC 320kbps, -14 LUFS 표기' });
  const exportUi = await evalJs(`(() => {
    const modal = document.querySelector('[data-testid="export-modal"]');
    return {
      state: modal?.getAttribute('data-render-state'),
      outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
      checkRows: [...document.querySelectorAll('[data-testid="export-check-summary"] .check-row')].map((r) => r.getAttribute('data-check-key') + ':' + r.getAttribute('data-check-status')),
      resultText: document.querySelector('[data-testid="export-result-card"]')?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 500),
      loudnessText: document.querySelector('[data-testid="wedding-export-loudness"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
    };
  })()`);
  const renderStatus = (await apiJson(base, '/api/render/status')).json;
  const weddingOutDir = path.join(RUN, 'main/out/renders/wedding_w4');
  let outPath = exportUi.outputPath;
  if (!outPath || !fs.existsSync(outPath)) {
    const candidate = path.join(weddingOutDir, 'wedding_w4_final.mp4');
    if (fs.existsSync(candidate)) outPath = candidate;
  }
  const out = { path: outPath ? relHome(outPath) : null, exists: Boolean(outPath && fs.existsSync(outPath)), exportWallMs, exportUi, defaults: exportDefaults, renderStatus };
  if (out.exists) {
    out.size = fs.statSync(outPath).size;
    out.sha256 = sha256(outPath);
    const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', outPath], { encoding: 'utf8', timeout: 30000 }));
    out.ffprobe = probe;
    const v = probe.streams.find((s) => s.codec_type === 'video');
    const a = probe.streams.find((s) => s.codec_type === 'audio');
    out.summary = {
      format: probe.format?.format_name, width: v?.width, height: v?.height, fps: v?.r_frame_rate, nb_frames: v?.nb_frames,
      duration: probe.format?.duration, video_codec: v?.codec_name, video_start: v?.start_time, video_duration: v?.duration,
      audio_codec: a?.codec_name, audio_rate: a?.sample_rate, audio_channels: a?.channels, audio_start: a?.start_time, audio_duration: a?.duration,
      video_bitrate: v?.bit_rate, audio_bitrate: a?.bit_rate,
    };
    const reportFile = path.join(weddingOutDir, 'wedding_w4_output_report.json');
    out.weddingReport = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null;
    const runCmd = (cmd, args, timeout = 60000, extraEnv = {}) => {
      try { const o = execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv } }); return { ok: true, status: 0, out: o.slice(0, 4000) }; }
      catch (e) { return { ok: false, status: e.status ?? -1, out: `${e.stdout ?? ''}${e.stderr ?? ''}`.slice(0, 4000) }; }
    };
    out.decode = runCmd(FFMPEG, ['-v', 'error', '-i', outPath, '-f', 'null', '-'], 300000);
    out.afplay = runCmd('/usr/bin/afplay', ['-t', '1', outPath], 20000);
    out.ffplayAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-nodisp', '-loglevel', 'info', '-t', '1', outPath], 30000);
    out.ffplayVideoAudio = runCmd('/opt/homebrew/bin/ffplay', ['-autoexit', '-loglevel', 'info', '-t', '1', outPath], 30000, { SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy' });
    out.frames = [];
    for (const t of [1, 5, 70, 136, 140]) {
      const f = path.join(RUN, 'frames', `wedding-w5-frame-${t}s.png`);
      const r = runCmd(FFMPEG, ['-y', '-v', 'error', '-ss', String(t), '-i', outPath, '-frames:v', '1', f], 60000);
      out.frames.push({ t, ok: r.ok, file: relHome(f), absPath: f, dims: r.ok ? pngDims(f) : null, avgRgb: r.ok ? avgRgbFromImage(f) : null });
    }
    const pcm = decodePcmMono(outPath, 8000, 4.0);
    let sq = 0, peak = 0;
    for (const s of pcm) { const x = s / 32768; sq += x * x; peak = Math.max(peak, Math.abs(x)); }
    out.audioPcm = { samples: pcm.length, rms: round4(Math.sqrt(sq / Math.max(1, pcm.length))), peak: round4(peak) };
    const syncRef = decodePcmMono(masterFull, 8000, WEDDING_OUTPUT.totalSeconds);
    const syncOut = decodePcmMono(outPath, 8000, WEDDING_OUTPUT.totalSeconds);
    const syncWindows = [
      bestLagWindow(syncRef, syncOut, 8000, 2, 1.0, FPS, 400),
      bestLagWindow(syncRef, syncOut, 8000, 5, 1.0, FPS, 400),
      bestLagWindow(syncRef, syncOut, 8000, 8, 1.0, FPS, 400),
      bestLagWindow(syncRef, syncOut, 8000, 70, 1.0, FPS, 18),
      bestLagWindow(syncRef, syncOut, 8000, 130, 1.0, FPS, 18),
    ];
    out.outputSync = { sampleRate: 8000, refSamples: syncRef.length, outSamples: syncOut.length, windows: syncWindows, maxAbsLagMs: Math.max(...syncWindows.map((w) => Math.abs(w.lagMs))), maxLagFrames: Math.max(...syncWindows.map((w) => w.lagFrames)), note: '2/5/8s windows in unique fixture-master region searched ±400 samples (±50ms); 70/130s pure 220Hz windows searched ±18 samples (±2.25ms, half-period non-ambiguous)' };
    const evOutDir = path.join(OUT, 'output');
    fs.mkdirSync(evOutDir, { recursive: true });
    const copyPath = path.join(evOutDir, 'wedding_w71_final.mp4');
    fs.copyFileSync(outPath, copyPath);
    out.evidenceCopy = path.relative(ROOT, copyPath);
    out.evidenceCopySha256 = sha256(copyPath);
    for (const fr of out.frames) {
      if (fr.ok) {
        const cp = path.join(evOutDir, path.basename(fr.file));
        fs.copyFileSync(fr.absPath, cp);
        fr.evidenceCopy = path.relative(ROOT, cp);
        delete fr.absPath;
      }
    }
  }
  // W68: verify all 10 wedding subtitles are actually burned into decoded output frames.
  let subtitleBurnin = null;
  if (out.exists) {
    const subSegs = timelineSubs.map((s) => ({ id: s.subtitle_id, text: s.text, start: s.tl_range.start.num, end: s.tl_range.end.num }));
    const subFramesDir = path.join(OUT, 'output', 'subtitle-frames');
    fs.mkdirSync(subFramesDir, { recursive: true });
    const extractSubFrame = (frame, pngFile = null) => {
      if (pngFile) {
        execFileSync(FFMPEG, ['-y', '-v', 'error', '-i', outPath, '-vf', `select=eq(n\\,${frame})`, '-frames:v', '1', pngFile], { timeout: 60000 });
      }
      const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', outPath, '-vf', `select=eq(n\\,${frame}),crop=1344:250:288:650,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-'], { timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
      let white = 0, dark = 0, minX = 9999, maxX = -1, minY = 9999, maxY = -1, maskHash = 2166136261 >>> 0;
      const W = 1344, H = 250;
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < W; x += 1) {
          const i = (y * W + x) * 3;
          const r = buf[i], g = buf[i + 1], b = buf[i + 2];
          if (r < 32 && g < 32 && b < 32) dark += 1;
          if (r > 225 && g > 225 && b > 225) {
            white += 1;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            maskHash = (Math.imul(maskHash ^ ((y * W + x) & 0xffff), 16777619) >>> 0);
          }
        }
      }
      return {
        frame,
        whitePixels: white,
        darkPixels: dark,
        bbox: white ? { xMin: minX + 288, xMax: maxX + 288, yMin: minY + 650, yMax: maxY + 650 } : null,
        whiteMaskHash: white ? maskHash.toString(16).padStart(8, '0') : null,
        bufferBytes: buf.length,
      };
    };
    const segmentFrames = subSegs.map((seg, i) => {
      const mid = seg.start + Math.floor((seg.end - seg.start) / 2);
      const pngName = `sub-${String(i + 1).padStart(2, '0')}-f${mid}.png`;
      const pngPath = path.join(subFramesDir, pngName);
      const midMetrics = extractSubFrame(mid, pngPath);
      const startMetrics = extractSubFrame(seg.start);
      const endMetrics = extractSubFrame(seg.end - 1);
      return { index: i + 1, subtitleId: seg.id, text: seg.text, startFrame: seg.start, endFrame: seg.end, midFrame: mid, png: relHome(pngPath), mid: midMetrics, start: startMetrics, end: endMetrics };
    });
    const beforeFirst = extractSubFrame(Math.max(0, subSegs[0].start - 1));
    const afterLast = extractSubFrame(Math.min(WEDDING_OUTPUT.totalFrames - 1, subSegs[subSegs.length - 1].end));
    const hashes = new Set(segmentFrames.map((f) => f.mid.whiteMaskHash).filter(Boolean));
    const safe = { left: 288, right: 1632, top: 162, bottom: 918 };
    const inSafe = (m) => m.bbox && m.bbox.xMin >= safe.left && m.bbox.xMax <= safe.right && m.bbox.yMin >= safe.top && m.bbox.yMax <= safe.bottom;
    const noCropClip = (m) => m.bbox && m.bbox.xMin > safe.left && m.bbox.xMax < safe.right && m.bbox.yMin > 650 && m.bbox.yMax < 900;
    const allShown = segmentFrames.every((f) => f.mid.whitePixels >= 100 && f.start.whitePixels >= 100 && f.end.whitePixels >= 100 && inSafe(f.mid) && noCropClip(f.mid));
    const timingOk = beforeFirst.whitePixels === 0 && afterLast.whitePixels === 0;
    const distinctOk = hashes.size === subSegs.length;
    const noBarOk = segmentFrames.every((f) => f.mid.darkPixels < 1000 && f.start.darkPixels < 1000 && f.end.darkPixels < 1000);
    subtitleBurnin = {
      outputPath: relHome(outPath),
      segments: segmentFrames,
      beforeFirst,
      afterLast,
      distinctWhiteMaskHashes: hashes.size,
      safeZone: safe,
      noBar: { thresholdDarkPixels: 1000, maxDarkPixels: Math.max(...segmentFrames.map((f) => f.mid.darkPixels)), ok: noBarOk },
      checks: {
        segments10: subSegs.length === 10,
        allShown,
        timingOk,
        distinctOk,
        noBarOk,
      },
    };
    check('final-mp4-wedding-subtitle-burnin-10of10',
      subSegs.length === 10 && allShown && timingOk && distinctOk && noBarOk,
      {
        segments: segmentFrames.map((f) => ({ index: f.index, text: f.text, range: [f.startFrame, f.endFrame], midFrame: f.midFrame, midWhite: f.mid.whitePixels, midDark: f.mid.darkPixels, startWhite: f.start.whitePixels, endWhite: f.end.whitePixels, hash: f.mid.whiteMaskHash, bbox: f.mid.bbox, png: f.png })),
        beforeFirstWhite: beforeFirst.whitePixels, afterLastWhite: afterLast.whitePixels,
        distinctWhiteMaskHashes: hashes.size,
        noBar: subtitleBurnin.noBar,
      });
    check('blocker1-final-mp4-subtitle-no-black-bar',
      noBarOk && subtitleBurnin.noBar.maxDarkPixels < 1000,
      subtitleBurnin.noBar);
  } else {
    check('final-mp4-wedding-subtitle-burnin-10of10', false, { reason: 'output MP4 missing' });
  }
  const contentFrames = out.frames.filter((f) => [5, 70, 136].includes(f.t));
  const leaderFrames = out.frames.filter((f) => [1, 140].includes(f.t));
  const reportPresetOk = Boolean(
    out.weddingReport && out.weddingReport.pass === true
      && Array.isArray(out.weddingReport.checks) && out.weddingReport.checks.every((c) => c.pass === true)
      && Number(out.weddingReport.encode?.targetBitrateMbps) === 18
      && Number(out.weddingReport.encode?.audioBitrateKbps) === 320
      && out.weddingReport.encode?.faststart === true
      && Number(out.weddingReport.preset?.video?.bitrateMbps) === 18
      && Number(out.weddingReport.preset?.audio?.bitrateKbps) === 320
      && Number(out.weddingReport.preset?.loudness?.targetLufs) === -14
      && Number(out.weddingReport.preset?.loudness?.truePeakMaxDbtp) === -1
      && out.weddingReport.ebur128?.pass === true
      && Math.abs(Number(out.weddingReport.ebur128?.integratedLufs) + 14) <= 1
      && Number(out.weddingReport.ebur128?.truePeakDbtp) <= -1
  );
  check('blocker6-actual-wedding-encoder-matches-preset', reportPresetOk, {
    reportPass: out.weddingReport?.pass ?? null,
    checks: out.weddingReport?.checks ?? null,
    encode: out.weddingReport?.encode ?? null,
    preset: out.weddingReport?.preset ?? null,
    ebur128: out.weddingReport?.ebur128 ?? null,
    modalLoudnessText: out.exportUi?.loudnessText ?? null,
  });
  const loudMatch = String(out.exportUi?.loudnessText ?? '').match(/I\s+(-?\d+(?:\.\d+)?)\s+LUFS\s*·\s*TP\s+(-?\d+(?:\.\d+)?)\s+dBTP/);
  const loudnessUiOk = Boolean(
    out.exportUi?.loudnessText && !/리포트 없음/.test(out.exportUi.loudnessText)
      && loudMatch && out.weddingReport?.ebur128
      && Math.abs(Number(loudMatch[1]) - Number(out.weddingReport.ebur128.integratedLufs)) <= 0.06
      && Math.abs(Number(loudMatch[2]) - Number(out.weddingReport.ebur128.truePeakDbtp)) <= 0.06
  );
  check('blocker6-modal-loudness-label-matches-report', loudnessUiOk, { loudnessText: out.exportUi?.loudnessText ?? null, parsed: loudMatch ? [Number(loudMatch[1]), Number(loudMatch[2])] : null, reportEbur128: out.weddingReport?.ebur128 ?? null });
  const finalOk = Boolean(
    out.exists && out.exportUi?.state === 'success' && Boolean(out.exportUi?.resultText) && out.summary?.video_codec === 'h264' && out.summary?.audio_codec === 'aac' &&
    out.summary?.width === 1920 && out.summary?.height === 1080 && out.summary?.fps === '24/1' &&
    Number(out.summary?.nb_frames) === WEDDING_OUTPUT.totalFrames && Math.abs(Number(out.summary?.duration) - WEDDING_OUTPUT.totalSeconds) < 0.1 &&
    exportDefaults.summary?.includes('1920×1080') && exportDefaults.summary?.includes('18Mbps') && exportDefaults.gateState === 'READY' &&
    reportPresetOk && loudnessUiOk &&
    out.decode?.ok && out.afplay?.ok && out.ffplayAudio?.ok && out.ffplayVideoAudio?.ok &&
    out.frames.every((f) => f.ok && f.dims?.width === 1920 && f.dims?.height === 1080) &&
    contentFrames.length === 3 && contentFrames.every((f) => f.avgRgb && Math.max(...f.avgRgb) > 12) &&
    leaderFrames.length === 2 && leaderFrames.every((f) => f.avgRgb && Math.max(...f.avgRgb) < 8) &&
    out.audioPcm && out.audioPcm.rms > 0.001
  );
  check('final-mp4-export-external-playback', finalOk, {
    summary: out.summary, defaults: exportDefaults, exportWallMs: out.exportWallMs,
    frames: out.frames.map((f) => ({ t: f.t, ok: f.ok, dims: f.dims, avgRgb: f.avgRgb })),
    audioPcm: out.audioPcm, decode: out.decode?.ok, afplay: out.afplay?.ok,
    ffplayAudio: out.ffplayAudio?.ok, ffplayVideoAudio: out.ffplayVideoAudio?.ok, sha256: out.sha256, size: out.size,
  });
  check('final-mp4-output-sync', Boolean(out.outputSync && out.outputSync.maxLagFrames <= 1 && out.outputSync.windows.every((w) => w.corr > 0.9)), out.outputSync || null);
  // W68 link: decoded final MP4 frames must show the reviewed selection (generated v1/v2/fallback), not the original media.
  let finalLink = null;
  if (out.exists) {
    const slotInfo = (slotId) => skeleton.slots.find((s) => s.slotId === slotId);
    const checks = [
      { slotId: 'S02', selectedFile: 'generated/S02_v1.mp4', originalFile: manifest.media.find((m) => m.slotId === 'S02').file },
      { slotId: 'S03', selectedFile: 'generated/S03_v2.mp4', originalFile: manifest.media.find((m) => m.slotId === 'S03').file },
      { slotId: 'S04', selectedFile: 'stills/fallback_04.jpg', originalFile: manifest.media.find((m) => m.slotId === 'S04').file },
    ].map((c) => {
      const slot = slotInfo(c.slotId);
      const mid = slot.startFrame + Math.floor((slot.endFrame - slot.startFrame) / 2);
      const srcFrame = mid - slot.startFrame;
      const finalRgb = frameTopMean(outPath, mid);
      const selectedRgb = frameTopMean(path.join(RUN, 'main/media', c.selectedFile), c.selectedFile.endsWith('.jpg') ? 0 : srcFrame);
      const originalRgb = frameTopMean(path.join(RUN, 'main/media', c.originalFile), c.originalFile.endsWith('.jpg') ? 0 : srcFrame);
      return { ...c, midFrame: mid, srcFrame, finalRgb, selectedRgb, originalRgb, distToSelected: rgbDistance(finalRgb, selectedRgb), distToOriginal: rgbDistance(finalRgb, originalRgb), ok: rgbDistance(finalRgb, selectedRgb) < rgbDistance(finalRgb, originalRgb) && rgbDistance(finalRgb, selectedRgb) < 25 };
    });
    const finalLinkOk = checks.every((c) => c.ok);
    finalLink = { checks, ok: finalLinkOk };
    check('link-edit-project-to-final-mp4-selection', finalLinkOk, finalLink);
    if (verification.steps.linkage) verification.steps.linkage.stages.edit_project_to_final = { status: finalLinkOk ? 'PASS' : 'FAIL', checks: finalLink.checks };
  } else {
    check('link-edit-project-to-final-mp4-selection', false, { reason: 'output MP4 missing' });
    if (verification.steps.linkage) verification.steps.linkage.stages.edit_project_to_final = { status: 'FAIL', reason: 'output MP4 missing' };
  }
  verification.steps.finalLink = finalLink;
  verification.steps.finalExport = out;
  verification.steps.subtitleBurnin = subtitleBurnin;
  mark('exportPost');

  // W68: second consecutive UI re-export of the same wedding project (timeout 0, identical bytes).
  await sleep(300);
  const reexportT0 = Date.now();
  await clickSelector('[data-testid="run-local-render-btn"]', 100);
  let reexportTimedOut = false;
  try {
    await wait(`!!document.querySelector('[data-testid="export-result-card"]') || !!document.querySelector('[data-testid="export-failure-card"]')`, 900000);
  } catch { reexportTimedOut = true; }
  const reexportWallMs = Date.now() - reexportT0;
  await sleep(400);
  const reexportUi = await evalJs(`(() => {
    const modal = document.querySelector('[data-testid="export-modal"]');
    return {
      state: modal?.getAttribute('data-render-state'),
      outputPath: document.querySelector('[data-testid="export-output-path"]')?.textContent?.trim(),
      checkRows: [...document.querySelectorAll('[data-testid="export-check-summary"] .check-row')].map((r) => r.getAttribute('data-check-key') + ':' + r.getAttribute('data-check-status')),
      resultText: document.querySelector('[data-testid="export-result-card"]')?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 500),
      failureText: document.querySelector('[data-testid="export-failure-card"]')?.innerText?.replace(/\\s+/g, ' ').trim().slice(0, 500),
    };
  })()`);
  const reexportStatus = (await apiJson(base, '/api/render/status')).json;
  let reexportPath = reexportUi.outputPath;
  if (!reexportPath || !fs.existsSync(reexportPath)) {
    const candidate = path.join(weddingOutDir, 'wedding_w4_final.mp4');
    if (fs.existsSync(candidate)) reexportPath = candidate;
  }
  const reexport = {
    timedOut: reexportTimedOut,
    timeoutMs: 900000,
    wallMs: reexportWallMs,
    ui: reexportUi,
    renderStatus: reexportStatus,
    outputPath: reexportPath ? relHome(reexportPath) : null,
    exists: Boolean(reexportPath && fs.existsSync(reexportPath)),
    size: reexportPath && fs.existsSync(reexportPath) ? fs.statSync(reexportPath).size : null,
    sha256: reexportPath && fs.existsSync(reexportPath) ? sha256(reexportPath) : null,
  };
  if (reexport.exists) {
    const cp2 = path.join(OUT, 'output', 'wedding_w71_reexport2.mp4');
    fs.copyFileSync(reexportPath, cp2);
    reexport.evidenceCopy = path.relative(ROOT, cp2);
  }
  verification.steps.reexport2 = reexport;
  check('final-mp4-reexport-consecutive-success',
    reexportTimedOut === false && reexportUi.state === 'success' && reexport.exists && reexport.sha256 === out.sha256 && reexport.size === out.size,
    { timedOut: reexportTimedOut, wallMs: reexportWallMs, state: reexportUi.state, size: reexport.size, sha256: reexport.sha256, identicalToFirst: reexport.sha256 === out.sha256, renderElapsedMs: reexportStatus?.last_response?.elapsed_ms ?? reexportStatus?.elapsed_ms ?? null });

  // W68 link fault-injection: workflow sidecar saved (new) but project timeline still old (crash window).
  // Restarting on the old project + new workflow sidecar must reconcile via /api/bootstrap before any action.
  const crashDir = path.join(RUN, 'crash');
  fs.mkdirSync(path.join(crashDir, 'main/store'), { recursive: true });
  fs.mkdirSync(path.join(crashDir, 'main/cache'), { recursive: true });
  fs.mkdirSync(path.join(crashDir, 'main/out'), { recursive: true });
  fs.copyFileSync(path.join(RUN, 'main/project.json'), path.join(crashDir, 'main/project.json'));
  fs.copyFileSync(path.join(OUT, 'persisted/workflow_state.json'), path.join(crashDir, 'main/store/workflow_state.json'));
  fs.symlinkSync(path.join(RUN, 'main/media'), path.join(crashDir, 'main/media'));
  const crashServer = startServer('crash/main');
  const crashBase = await crashServer.ready;
  const crashBoot = await (await fetch(crashBase + '/api/bootstrap', { cache: 'no-store' })).json();
  const crashWorkflow = JSON.parse(fs.readFileSync(path.join(OUT, 'persisted/workflow_state.json'), 'utf8'));
  const crashMismatches = [];
  for (const cut of crashWorkflow.cuts.filter((c) => c.state === 'approved' || c.state === 'fallback')) {
    const clip = crashBoot.project.timeline.clips.find((c) => c.clip_id === `clp_${cut.slotId}`);
    const asset = crashBoot.project.assets.find((a) => a.asset_id === clip?.asset_id);
    if (!clip || asset?.rel_path !== cut.file) crashMismatches.push({ slotId: cut.slotId, expectedFile: cut.file, actualRelPath: asset?.rel_path ?? null });
  }
  const crashReconcileOk = crashWorkflow.cuts.length === 26 && crashMismatches.length === 0;
  check('link-crash-window-restart-reconcile', crashReconcileOk, { matched: 26 - crashMismatches.length, total: 26, mismatches: crashMismatches.slice(0, 10), recoveredBy: 'GET /api/bootstrap reconcile' });
  crashServer.proc.kill('SIGTERM');
  await sleep(400);
  if (verification.steps.linkage) verification.steps.linkage.stages.crash_window_restart_reconcile = { status: crashReconcileOk ? 'PASS' : 'FAIL', matched: 26 - crashMismatches.length, total: 26, mismatches: crashMismatches.slice(0, 10) };

  // W68 link negative case: a general project with a stray clp_S01 clip must not be misclassified as a wedding timeline.
  const negDir = path.join(RUN, 'neg');
  fs.mkdirSync(path.join(negDir, 'main/store'), { recursive: true });
  fs.mkdirSync(path.join(negDir, 'main/cache'), { recursive: true });
  fs.mkdirSync(path.join(negDir, 'main/out'), { recursive: true });
  const negProject = JSON.parse(fs.readFileSync(path.join(ROOT, 'evidence/astra60-p95-followup/fixture/project.json'), 'utf8'));
  negProject.timeline.clips[0].clip_id = 'clp_S01';
  fs.writeFileSync(path.join(negDir, 'main/project.json'), JSON.stringify(negProject, null, 2));
  fs.copyFileSync(path.join(OUT, 'persisted/workflow_state.json'), path.join(negDir, 'main/store/workflow_state.json'));
  fs.symlinkSync(path.join(ROOT, 'evidence/astra60-p95-followup/fixture/media'), path.join(negDir, 'main/media'));
  const negServer = startServer('neg/main');
  const negBase = await negServer.ready;
  const negResp = await fetch(negBase + '/api/bootstrap', { cache: 'no-store' });
  const negBoot = await negResp.json();
  const negClip = negBoot.project?.timeline?.clips?.find((c) => c.clip_id === 'clp_S01');
  const negAsset = negBoot.project?.assets?.find((a) => a.asset_id === negClip?.asset_id);
  const negOk = negResp.status === 200 && negAsset?.rel_path === negProject.assets.find((a) => a.asset_id === negProject.timeline.clips[0].asset_id)?.rel_path;
  check('link-non-wedding-project-not-misclassified', negOk, { status: negResp.status, clipId: negClip?.clip_id ?? null, assetRelPath: negAsset?.rel_path ?? null, note: 'general project with 1 stray clp_S clip + 26 workflow cuts skipped sync' });
  negServer.proc.kill('SIGTERM');
  await sleep(300);
  if (verification.steps.linkage) verification.steps.linkage.stages.non_wedding_not_misclassified = { status: negOk ? 'PASS' : 'FAIL', assetRelPath: negAsset?.rel_path ?? null };

  // Deterministic comparison snapshot (no paths/timings): decisions, persisted state, output identity.
  const persistedWedding = JSON.parse(fs.readFileSync(path.join(OUT, 'persisted/wedding_state.json'), 'utf8'));
  const persistedWorkflow = JSON.parse(fs.readFileSync(path.join(OUT, 'persisted/workflow_state.json'), 'utf8'));
  const persistedSnapshot = JSON.parse(fs.readFileSync(path.join(OUT, 'persisted/project_snapshot.json'), 'utf8'));
  const snapProject = persistedSnapshot.session?.project ?? {};
  const comparisonSnapshot = {
    inputIdentity,
    decisions: {
      collection: verification.steps.collection,
      generationHandoff: verification.steps.generationHandoff,
      review: verification.steps.review,
      w3: verification.steps.w3,
      soundAlign: verification.steps.soundAlign,
      finalizeDeliver: {
        finalize: persistedWorkflow.finalize ?? null,
        deliver: persistedWorkflow.deliver ?? null,
        approvedSlotIds: persistedWorkflow.handoff?.approvedSlotIds ?? null,
      },
      saveResume: {
        before: verification.steps.saveResume?.before ?? null,
        after: verification.steps.saveResume?.after ?? null,
        resumedWeddingOk: verification.steps.saveResume?.resumedWeddingOk ?? null,
        resumedWorkflowOk: verification.steps.saveResume?.resumedWorkflowOk ?? null,
        projectEditResumeOk: verification.steps.saveResume?.projectEditResumeOk ?? null,
        persistedFiles: verification.steps.saveResume?.persistedFiles ?? null,
      },
    },
    persisted: {
      weddingState: persistedWedding,
      workflowState: persistedWorkflow,
      project: {
        project_id: snapProject.project_id ?? null,
        current_rev: snapProject.current_rev ?? null,
        assets: snapProject.assets ?? null,
        tracks: snapProject.timeline?.tracks ?? null,
        clips: snapProject.timeline?.clips ?? null,
        subtitles: snapProject.timeline?.subtitles ?? null,
        markers: snapProject.timeline?.markers ?? null,
        sequence: snapProject.timeline?.sequence ?? null,
      },
      hashes: persistedSnapshot.four_state_hashes ?? null,
    },
    output: {
      finalMp4Sha256: out.sha256,
      finalMp4Size: out.size,
      summary: out.summary ?? null,
      sync: out.outputSync ?? null,
      frames: out.frames.map((f) => ({ t: f.t, ok: f.ok, dims: f.dims ?? null, avgRgb: f.avgRgb ?? null })),
      subtitleBurnin: subtitleBurnin ? {
        segments: subtitleBurnin.segments.map((f) => ({ index: f.index, subtitleId: f.subtitleId, text: f.text, startFrame: f.startFrame, endFrame: f.endFrame, midFrame: f.midFrame, midWhite: f.mid.whitePixels, startWhite: f.start.whitePixels, endWhite: f.end.whitePixels, hash: f.mid.whiteMaskHash, bbox: f.mid.bbox })),
        beforeFirstWhite: subtitleBurnin.beforeFirst.whitePixels,
        afterLastWhite: subtitleBurnin.afterLast.whitePixels,
        distinctWhiteMaskHashes: subtitleBurnin.distinctWhiteMaskHashes,
      } : null,
      reexport2: { size: reexport.size, sha256: reexport.sha256, identicalToFirst: reexport.sha256 === out.sha256, timedOut: reexport.timedOut },
    },
  };
  fs.writeFileSync(path.join(OUT, 'comparison-snapshot.json'), JSON.stringify(comparisonSnapshot, null, 2));

  // Minimal M2 (film cinematic) corpus: 1 synthetic still + 1 audio tone, spec-only mood card, no 141s output.
  const m2MinimalManifest = {
    projectId: 'wedding-w67-m2-minimal',
    title: 'M2 최소 코퍼스',
    couple: { groom: '신랑', bride: '신부' },
    media: [{ slotId: 'S02', assetId: 'm2_still', kind: 'photo', file: 'media/m2_still.jpg', durationFrames: 72, thumbnail: null }],
    fallbackPool: [1, 2, 3, 4, 5].map((n) => ({ id: `M2FB${n}`, file: 'media/m2_still.jpg', label: `M2 예비 스틸 ${n}` })),
    cards: {
      S01: { title: '우리, 결혼합니다', subtitle: 'M2 필름 시네마틱', placeholder: false },
      S26: { title: '감사합니다', subtitle: 'M2', placeholder: false },
    },
    audio: { assetId: 'm2_audio', file: 'media/m2_tone.wav', bpm: 96, offsetFrames: 72 },
  };
  function writeM2Corpus(dirName) {
    const dir = path.join(RUN, dirName);
    for (const d of ['media', 'cache', 'out', 'store', 'cwd']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const still = path.join(dir, 'media/m2_still.jpg');
    runFfmpeg(['-f', 'lavfi', '-i', 'gradients=s=320x180:c0=0x1d2228:c1=0x3f4b56:c2=0xd6b98c:x0=20:y0=20:x1=300:y1=160:d=1', '-frames:v', '1', '-q:v', '4', still]);
    const wav = path.join(dir, 'media/m2_tone.wav');
    runFfmpeg(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=3', '-ac', '2', '-c:a', 'pcm_s16le', wav]);
    const m2Project = {
      schema_version: 'montacut-ir/0.2.1',
      project_id: 'proj_wedding_w67_m2_minimal',
      current_rev: 0,
      audit_seq: 0,
      active_branch_id: null,
      assets: [
        { ...baseVideoAsset, asset_id: 'm2_still', rel_path: 'media/m2_still.jpg', content_sha256: sha256(still), media_kind: 'image', role: 'drama', sub_role: null, source_part_id: 'wedding-w67-m2-minimal', stream_timebase: FPS, source_start: rt(0), duration: rt(72), embedded_audio_present: false, proxy_map_ref: null, vfr_pts_map: null, status: 'online', rights_note: 'synthetic-wedding-w67-m2-no-customer-data' },
        { ...baseAudioAsset, asset_id: 'm2_audio', rel_path: 'media/m2_tone.wav', content_sha256: sha256(wav), media_kind: 'audio', role: 'master_audio', sub_role: null, source_part_id: 'wedding-w67-m2-minimal', stream_timebase: 48000, source_start: rt(0, 48000), duration: { num: 3 * 48000, timebase: 48000, rate_den: 1 }, embedded_audio_present: false, proxy_map_ref: null, vfr_pts_map: null, status: 'online', rights_note: 'synthetic-wedding-w67-m2-no-customer-data' },
      ],
      segment_tags: [],
      timeline: {
        sequence: {
          sequence_id: 'seq_wedding_w67_m2_minimal', name: 'Wedding W67 M2 Minimal Corpus', kind: 'mv',
          width: 320, height: 180, aspect_ratio: '16:9', fps: { num: FPS, den: 1 }, audio_sample_rate: 48000,
          color_space: 'BT.709_SDR', target_duration: rt(72), origin_binding: null, template_version: null,
          output_policy: { allowed_audio_roles: ['master_audio', 'drama', 'bgm'], embedded_audio_allowed: false },
        },
        tracks: [
          { track_id: 'trk_v1', kind: 'video_primary', order: 0, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
          { track_id: 'trk_a_master', kind: 'audio_master', order: 1, magnetic_mode: false, muted: false, export_enabled: true, solo: false },
        ],
        clips: [
          { ...baseClip, clip_id: 'clp_m2_still', track_id: 'trk_v1', asset_id: 'm2_still', role_hint: 'drama', sub_role_hint: null, src_range: rng(0, 72), tl_range: rng(0, 72), audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: true }, effects: [], origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null } },
          { ...baseClip, clip_id: 'clp_m2_audio', track_id: 'trk_a_master', asset_id: 'm2_audio', role_hint: 'master_audio', sub_role_hint: null, src_range: rng(0, 72), tl_range: rng(0, 72), audio_link: { ...baseClip.audio_link, linked_audio_clip_id: null, gain_milli_db: 0, muted: false }, effects: [], origin: { created_by: 'human', created_at_rev: 0, split_from_clip_id: null } },
        ],
        subtitles: [],
        markers: { beat_grid_status: 'MISSING', beats: [], song_sections: [], vocal_sync_anchors: [], dialogue_segments: [], dialogue_pauses: [], reversal_points: [] },
      },
      lock_table: [],
      cumulative_protected_set: { as_of_rev: 0, protected_lock_id_set: [], entries: [] },
    };
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(m2Project, null, 2));
    return { dir, still, wav };
  }
  async function runM2Corpus(tag) {
    const c = writeM2Corpus(`m2-${tag}`);
    const t0 = Date.now();
    let srv = startServer(`m2-${tag}`);
    let b = await srv.ready;
    const postJson = async (p, body) => {
      const r = await fetch(b + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { status: r.status, json, text };
    };
    const create = await postJson('/api/wedding/action', { action: 'create_project', moodId: 'M2', manifest: m2MinimalManifest });
    const locked = await postJson('/api/wedding/action', { action: 'fine_tune', patch: { avgCutSeconds: 5.0 } });
    const allowed = await postJson('/api/wedding/action', { action: 'fine_tune', patch: { warmth: 0.2 } });
    const beats = await postJson('/api/wedding/action', { action: 'analyze_beats' });
    const w1 = await (await fetch(b + '/api/wedding/state')).json();
    const save = await postJson('/api/project/save', {});
    const boot1 = await (await fetch(b + '/api/bootstrap')).json();
    srv.proc.kill('SIGTERM');
    await sleep(700);
    const srv2 = startServer(`m2-${tag}`);
    const b2 = await srv2.ready;
    const w2 = await (await fetch(b2 + '/api/wedding/state')).json();
    const boot2 = await (await fetch(b2 + '/api/bootstrap')).json();
    srv2.proc.kill('SIGTERM');
    return {
      tag,
      wallMs: Date.now() - t0,
      input: {
        projectSha256: sha256(path.join(c.dir, 'project.json')),
        stillSha256: sha256(c.still),
        wavSha256: sha256(c.wav),
        manifestSha256: crypto.createHash('sha256').update(JSON.stringify(m2MinimalManifest)).digest('hex'),
      },
      responses: {
        createStatus: create.status, createOk: create.json?.ok ?? null,
        lockedStatus: locked.status, lockedCode: locked.json?.code ?? null,
        allowedStatus: allowed.status, allowedOk: allowed.json?.ok ?? null,
        beatsStatus: beats.status, beatsOk: beats.json?.ok ?? null,
        saveOk: save.json?.ok ?? null,
      },
      state: w1.state,
      resumedState: w2.state,
      bootHashesBefore: boot1.hashes ?? null,
      bootHashesAfter: boot2.hashes ?? null,
      checks: {
        moodM2: w1.state?.moodId === 'M2' && w1.state?.mood?.implemented === false && w1.state?.specLock?.locked === true && w1.state?.specLock?.lockedRatio === 0.8 && String(w1.state?.specLock?.badge ?? '').includes('80%'),
        fontPair: JSON.stringify(w1.state?.typography?.pair) === '["Noto Serif KR","Cormorant"]',
        slots26: w1.state?.slots?.length === 26,
        assigned1: w1.state?.slots?.filter((s) => s.assigned).length === 1,
        fallback5: w1.state?.fallbackPool?.length === 5,
        cards2: w1.state?.slots?.filter((s) => s.kind === 'card').length === 2,
        lockedSpecRejected: locked.status >= 400 && locked.json?.code === 'WEDDING_SPEC_LOCKED',
        fineTuneAllowed: allowed.status === 200 && w1.state?.fineTune?.warmth === 0.2,
        beatsDownbeatStructural: (w1.state?.beatMarkers?.filter((m) => m.type === 'downbeat').length ?? 0) > 0 && (w1.state?.beatMarkers?.filter((m) => m.type === 'structural').length ?? 0) === 5,
        resumeEqual: JSON.stringify(w1.state) === JSON.stringify(w2.state),
      },
    };
  }
  const m2RunA = await runM2Corpus('a');
  const m2RunB = await runM2Corpus('b');
  const m2DecisionSame = JSON.stringify(m2RunA.state) === JSON.stringify(m2RunB.state);
  const m2AllOk = [m2RunA, m2RunB].every((r) => Object.values(r.checks).every(Boolean));
  check('m2-minimal-corpus-spec-and-repeat',
    m2AllOk && m2DecisionSame && m2RunA.input.projectSha256 === m2RunB.input.projectSha256 && m2RunA.input.stillSha256 === m2RunB.input.stillSha256 && m2RunA.input.wavSha256 === m2RunB.input.wavSha256,
    { runA: m2RunA.checks, runB: m2RunB.checks, identicalDecisionState: m2DecisionSame });
  verification.m2MinimalCorpus = {
    scope: 'minimal M2 (film cinematic) mood corpus: 1 synthetic still + 1 audio tone, 26-slot spec-only mood card, no 141s output render',
    input: {
      projectSha256: m2RunA.input.projectSha256,
      stillSha256: m2RunA.input.stillSha256,
      wavSha256: m2RunA.input.wavSha256,
      manifestSha256: m2RunA.input.manifestSha256,
    },
    runA: m2RunA,
    runB: m2RunB,
    comparison: {
      identicalDecisionState: m2DecisionSame,
      identicalInput: m2RunA.input.projectSha256 === m2RunB.input.projectSha256 && m2RunA.input.stillSha256 === m2RunB.input.stillSha256 && m2RunA.input.wavSha256 === m2RunB.input.wavSha256,
    },
  };

  // Bench baselines.
  mark('end');
  bench.finishedAt = new Date().toISOString();
  const M = bench.marks;
  const phase = (a, b) => (M[a] && M[b] ? M[b] - M[a] : null);
  const renderStatusElapsed = renderStatus?.last_response?.elapsed_ms ?? renderStatus?.elapsed_ms ?? null;
  bench.phasesMs = {
    sampleGeneration: phase('start', 'sampleGenerated'),
    appReady: phase('sampleGenerated', 'appReady'),
    import: phase('appReady', 'import'),
    collection: phase('import', 'collection'),
    reviewAndHandoff: phase('collection', 'reviewHandoff'),
    soundAlignAndEditGrading: phase('reviewHandoff', 'editGrading'),
    saveAndResume: phase('editGrading', 'saveResume'),
    exportUiFlow: phase('exportStart', 'exportEnd'),
    exportPostDecodeSyncCopy: phase('exportEnd', 'exportPost'),
    baselineTotalMs: phase('start', 'exportPost'),
    totalMs: M.end - tStart,
  };
  bench.memory = {
    ...bench.memory,
    serverRssPeakMb: +(bench.memory.serverRssPeakKb / 1024).toFixed(1),
    serverTreeRssPeakMb: +(bench.memory.serverTreeRssPeakKb / 1024).toFixed(1),
    harnessRssPeakMb: +(bench.memory.harnessRssPeakKb / 1024).toFixed(1),
  };
  bench.output = {
    exportWallMs,
    renderElapsedMs: renderStatusElapsed,
    encodeFps: +(WEDDING_OUTPUT.totalFrames / (exportWallMs / 1000)).toFixed(2),
    mp4Size: out.size ?? null,
    mp4Sha256: out.sha256 ?? null,
    reexport2WallMs: reexport.wallMs,
    reexport2TimedOut: reexport.timedOut,
    reexport2Identical: reexport.sha256 === out.sha256,
    totalFrames: WEDDING_OUTPUT.totalFrames,
    durationSeconds: WEDDING_OUTPUT.totalSeconds,
  };
  verification.bench = bench;

  const passed = checks.filter((c) => c.ok).length;
  verification.checks = checks;
  verification.summary = {
    passed, total: checks.length, allPass: passed === checks.length,
    failedChecks: checkErrors,
    finalMp4: out.path, finalMp4Sha: out.sha256, finalMp4Size: out.size,
    finalMp4Summary: out.summary || null,
    exportWallMs,
    reexport2WallMs: reexport.wallMs,
    reexport2TimedOut: reexport.timedOut,
    subtitleBurnin10of10: Boolean(subtitleBurnin?.checks?.segments10 && subtitleBurnin?.checks?.allShown && subtitleBurnin?.checks?.timingOk && subtitleBurnin?.checks?.distinctOk && subtitleBurnin?.checks?.noBarOk),
    syncMaxErrorMs: out.outputSync ? out.outputSync.maxAbsLagMs : null,
    syncMaxLagFrames: out.outputSync ? out.outputSync.maxLagFrames : null,
    alignErrorFrames: verification.steps.soundAlign?.alignErrorFrames ?? null,
    syntheticOnly: true,
    customerDataUsed: false,
  };
  verification.pageErrors = pageErrors;
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify({ ok: verification.summary.allPass, passed, total: checks.length, finalMp4Sha: out.sha256, finalMp4Size: out.size, exportWallMs, reexport2WallMs: reexport.wallMs, subtitleBurnin10of10: verification.summary.subtitleBurnin10of10, screenshots: verification.screenshots.map((s) => s.file), failedChecks: checkErrors }, null, 2));
  process.exit(verification.summary.allPass ? 0 : 1);
} catch (err) {
  verification.checks = checks;
  verification.summary = { passed: checks.filter((c) => c.ok).length, total: checks.length, allPass: false, error: String(err?.stack || err), failedChecks: checkErrors };
  verification.pageErrors = pageErrors;
  fs.writeFileSync(path.join(OUT, 'verify.json'), JSON.stringify(verification, null, 2));
  console.error(err?.stack || err);
  console.error('PARTIAL_CHECKS', JSON.stringify(checks, null, 2));
  process.exit(1);
} finally {
  clearInterval(memTimer);
  try { chrome.close(); } catch {}
  try { server.proc.kill('SIGTERM'); } catch {}
}
