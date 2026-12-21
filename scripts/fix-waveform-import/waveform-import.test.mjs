import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
function findRepoRoot() {
  const candidates = [
    process.env.MONTACUT_REPO,
    path.join(HERE, 'repo'),
    path.resolve(HERE, '..'),
    path.resolve(HERE, '..', '..'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'desktop', 'Cargo.toml'))) return c;
  }
  return path.join(HERE, 'repo');
}
const REPO = findRepoRoot();
const DESKTOP_BIN =
  process.env.MONTACUT_DESKTOP_BIN ||
  path.join(REPO, 'desktop', 'target', 'debug', 'montacut_desktop');

function resolveFfmpeg() {
  const explicit = process.env.MONTACUT_FFMPEG_BIN;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const probe = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
  if (probe.status === 0) return 'ffmpeg';
  for (const p of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('ffmpeg not found (set MONTACUT_FFMPEG_BIN)');
}

const FFMPEG = resolveFfmpeg();
const FFMPEG_DIR = path.dirname(FFMPEG === 'ffmpeg' ? '/usr/bin/ffmpeg' : FFMPEG);

function writeStereoWav(filePath, left, right, sampleRate = 48000) {
  const frames = left.length;
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    buf.writeInt16LE(left[i], off);
    buf.writeInt16LE(right[i], off + 2);
    off += 4;
  }
  fs.writeFileSync(filePath, buf);
}

function makeMasterSamples(seconds = 4, sampleRate = 48000) {
  const n = seconds * sampleRate;
  const left = new Int16Array(n);
  const right = new Int16Array(n);
  const block = Math.round(sampleRate * 0.05); // 50ms envelope blocks
  let seed = 0x1234567;
  const amps = [];
  for (let b = 0; b < Math.ceil(n / block); b++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    amps.push(0.12 + ((seed >>> 8) % 880) / 1000);
  }
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const amp = amps[Math.floor(i / block)];
    const tone = Math.sin(2 * Math.PI * 440 * t) + 0.35 * Math.sin(2 * Math.PI * 1230 * t);
    const l = Math.max(-1, Math.min(1, 0.55 * amp * tone));
    const r = Math.max(-1, Math.min(1, 0.55 * amp * Math.sin(2 * Math.PI * 660 * t + 0.4)));
    left[i] = Math.round(l * 32767);
    right[i] = Math.round(r * 32767);
  }
  return { left, right, sampleRate };
}

function excerpt(master, startSec, durSec) {
  const s = Math.round(startSec * master.sampleRate);
  const e = s + Math.round(durSec * master.sampleRate);
  return {
    left: master.left.slice(s, e),
    right: master.right.slice(s, e),
    sampleRate: master.sampleRate,
  };
}

function writeProjectFixture(dir) {
  const fixture = path.join(REPO, 'fixtures/synthetic/exchange/mv_v0.project.json');
  const project = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  project.project_id = 'proj_waveform_import_test';
  project.current_rev = 0;
  project.audit_seq = 0;
  project.active_branch_id = null;
  // Keep fixture assets + VideoPrimary clips (0..900 coverage) so manual edits
  // pass the continuous-video coverage invariant; clear audio clips for our test.
  const audioTrackIds = new Set(
    project.timeline.tracks
      .filter((t) => t.kind.startsWith('audio'))
      .map((t) => t.track_id)
  );
  project.timeline.clips = project.timeline.clips.filter(
    (c) => !audioTrackIds.has(c.track_id)
  );
  project.lock_table = [];
  project.cumulative_protected_set = {
    as_of_rev: 0,
    protected_lock_id_set: [],
    entries: [],
  };
  const p = path.join(dir, 'project.json');
  fs.writeFileSync(p, JSON.stringify(project, null, 2));
  return p;
}

async function waitForServer(child, timeoutMs = 20000) {
  let stdout = '';
  let stderr = '';
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`server start timeout\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d.toString();
      const m = stdout.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1].replace(/\/$/, ''));
      }
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early code=${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`));
    });
  });
}

async function postJson(base, url, body) {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

async function waitForWaveformFiles(cacheDir, assetId, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = waveformFilesFor(cacheDir, assetId);
    if (files.length >= 1 && fs.existsSync(files[0].peaks)) return files;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return waveformFilesFor(cacheDir, assetId);
}

function waveformFilesFor(cacheDir, assetId) {
  const wfDir = path.join(cacheDir, 'waveforms');
  if (!fs.existsSync(wfDir)) return [];
  return fs
    .readdirSync(wfDir)
    .filter((n) => n.endsWith('.wfidx.json'))
    .map((n) => path.join(wfDir, n))
    .filter((p) => {
      try {
        return JSON.parse(fs.readFileSync(p, 'utf8')).asset_id === assetId;
      } catch {
        return false;
      }
    })
    .map((idxPath) => ({
      idx: idxPath,
      peaks: idxPath.replace(/\.wfidx\.json$/, '.wfpeaks'),
    }));
}

test('real wav/mp4 import generates waveforms, /api/waveform responds, and sound align API uses them', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'montacut-wf-import-'));
  const mediaRoot = path.join(tmp, 'media');
  const cacheDir = path.join(tmp, 'cache');
  fs.mkdirSync(mediaRoot, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  const projectPath = writeProjectFixture(tmp);

  const master = makeMasterSamples(4.0);
  const masterPath = path.join(tmp, 'src_master.wav');
  const clipWavPath = path.join(tmp, 'src_clip.wav');
  const clipMp4Path = path.join(tmp, 'src_clip.mp4');
  const mp4AudioWav = path.join(tmp, 'mp4_audio.wav');
  writeStereoWav(masterPath, master.left, master.right, master.sampleRate);
  const wavExcerpt = excerpt(master, 1.5, 1.0);
  writeStereoWav(clipWavPath, wavExcerpt.left, wavExcerpt.right, master.sampleRate);
  const mp4Excerpt = excerpt(master, 2.5, 1.0);
  writeStereoWav(mp4AudioWav, mp4Excerpt.left, mp4Excerpt.right, master.sampleRate);

  const ff = spawnSync(
    FFMPEG,
    [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=1',
      '-i', mp4AudioWav,
      '-c:v', 'mpeg4', '-q:v', '5',
      '-c:a', 'aac', '-b:a', '192k',
      '-shortest', clipMp4Path,
    ],
    { encoding: 'utf8' }
  );
  assert.equal(ff.status, 0, `ffmpeg mp4 create failed: ${ff.stderr}`);

  const child = spawn(
    DESKTOP_BIN,
    [
      '--headless-server',
      '--project', projectPath,
      '--media-root', mediaRoot,
      '--cache-dir', cacheDir,
      '--dist-dir', path.join(REPO, 'dist', 'web'),
    ],
    {
      cwd: REPO,
      env: {
        ...process.env,
        PATH: `${FFMPEG_DIR}:${process.env.PATH || ''}`,
        MONTACUT_FFMPEG_BIN: FFMPEG,
        MONTACUT_FFPROBE_BIN: FFMPEG.replace(/ffmpeg$/, 'ffprobe'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  t.after(() => {
    child.kill('SIGTERM');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const base = await waitForServer(child);
  t.diagnostic(`headless server: ${base}`);

  // 1) Import 3 real assets (master wav, excerpt wav, mp4 with embedded audio).
  const imp = await postJson(base, '/api/media/import', {
    paths: [masterPath, clipWavPath, clipMp4Path],
  });
  assert.equal(imp.status, 200, imp.text);
  assert.equal(imp.json.ok, true);
  assert.deepEqual(imp.json.rejected, []);
  assert.equal(imp.json.assets.length, 3);

  const byName = new Map(
    imp.json.assets.map((a) => [path.basename(a.rel_path), a])
  );
  const masterAsset = byName.get('src_master.wav');
  const clipWavAsset = byName.get('src_clip.wav');
  const clipMp4Asset = byName.get('src_clip.mp4');
  assert.ok(masterAsset && clipWavAsset && clipMp4Asset, 'all 3 assets imported');

  // 2) Import-time waveform files exist + linked by index asset_id.
  const fileEvidence = {};
  for (const asset of [masterAsset, clipWavAsset, clipMp4Asset]) {
    // Import returns before background waveform/proxy generation finishes.
    const files = await waitForWaveformFiles(cacheDir, asset.asset_id);
    assert.equal(files.length, 1, `waveform files generated for ${asset.asset_id}`);
    assert.ok(fs.existsSync(files[0].peaks), `wfpeaks exists for ${asset.asset_id}`);
    const idx = JSON.parse(fs.readFileSync(files[0].idx, 'utf8'));
    assert.equal(idx.asset_id, asset.asset_id);
    assert.equal(idx.channels, 2);
    assert.equal(idx.sample_rate, 48000);
    assert.ok(idx.total_samples > 0);
    assert.ok(idx.lods.some((l) => l.samples_per_bin === 1024));
    fileEvidence[asset.asset_id] = {
      idx: path.relative(tmp, files[0].idx),
      peaks: path.relative(tmp, files[0].peaks),
      total_samples: idx.total_samples,
    };
  }

  // 3) /api/waveform responds 200 with non-empty non-zero bins for wav + mp4.
  const waveformEvidence = {};
  for (const asset of [clipWavAsset, clipMp4Asset]) {
    const res = await fetch(
      `${base}/api/waveform?asset_id=${encodeURIComponent(asset.asset_id)}&lod=1024&start_bin=0&count=48`
    );
    const text = await res.text();
    assert.equal(res.status, 200, `waveform 200 for ${asset.asset_id}: ${text}`);
    const json = JSON.parse(text);
    assert.equal(json.asset_id, asset.asset_id);
    assert.equal(json.lod, 1024);
    assert.ok(json.bins.length > 0, `bins non-empty for ${asset.asset_id}`);
    const peak = json.bins.reduce((m, [mn, mx]) => Math.max(m, Math.abs(mn), Math.abs(mx)), 0);
    assert.ok(peak > 0, `non-zero waveform peak for ${asset.asset_id}`);
    waveformEvidence[asset.asset_id] = {
      status: res.status,
      bins_returned: json.bins.length,
      peak_abs: peak,
      first_3_bins: json.bins.slice(0, 3),
    };
  }

  // 4) Lazy backfill: remove master's waveform files before its first fetch;
  // /api/waveform regenerates from the imported source file.
  const masterWf = waveformFilesFor(cacheDir, masterAsset.asset_id)[0];
  fs.rmSync(masterWf.idx, { force: true });
  fs.rmSync(masterWf.peaks, { force: true });
  const lazyRes = await fetch(
    `${base}/api/waveform?asset_id=${encodeURIComponent(masterAsset.asset_id)}&lod=1024&start_bin=0&count=48`
  );
  const lazyText = await lazyRes.text();
  assert.equal(lazyRes.status, 200, lazyText);
  const lazyJson = JSON.parse(lazyText);
  assert.ok(lazyJson.bins.length > 0);
  const lazyPeak = lazyJson.bins.reduce((m, [mn, mx]) => Math.max(m, Math.abs(mn), Math.abs(mx)), 0);
  assert.ok(lazyPeak > 0);
  waveformEvidence[masterAsset.asset_id] = {
    status: lazyRes.status,
    lazy_backfilled: true,
    bins_returned: lazyJson.bins.length,
    peak_abs: lazyPeak,
    first_3_bins: lazyJson.bins.slice(0, 3),
  };
  assert.equal(waveformFilesFor(cacheDir, masterAsset.asset_id).length, 1, 'lazy waveform regenerated');

  // 5) Insert master + two target clips and call the dedicated sound-align API.
  const fps = { num: 30, den: 1 };
  const rt = (frame) => ({ num: frame, timebase: fps.num, rate_den: fps.den });
  const tr = (start, end) => ({ start: rt(start), end: rt(end) });

  async function insertClip(trackId, asset, clipId) {
    const res = await postJson(base, '/api/session/edit', {
      InsertClip: {
        track_id: trackId,
        at_time: rt(0),
        asset_id: asset.asset_id,
        src_range: tr(0, 30),
        new_clip_id: clipId,
        role_hint: asset.role,
        ripple_override: false,
      },
    });
    assert.equal(res.status, 200, res.text);
    const clip = res.json.project.timeline.clips.find((c) => c.clip_id === clipId);
    assert.ok(clip, `clip ${clipId} inserted (outcome=${JSON.stringify(res.json.outcome)})`);
  }

  // Master is 4s (120 frames at 30fps); targets are 1s excerpts.
  const masterRes = await postJson(base, '/api/session/edit', {
    InsertClip: {
      track_id: 'trk_a_master',
      at_time: rt(0),
      asset_id: masterAsset.asset_id,
      src_range: tr(0, 120),
      new_clip_id: 'clp_master_test',
      role_hint: masterAsset.role,
      ripple_override: false,
    },
  });
  assert.equal(masterRes.status, 200, masterRes.text);
  assert.ok(masterRes.json.project.timeline.clips.some((c) => c.clip_id === 'clp_master_test'), JSON.stringify(masterRes.json.outcome));
  await insertClip('trk_a_mr_guide', clipWavAsset, 'clp_target_wav');
  await insertClip('trk_a_vocal_guide', clipMp4Asset, 'clp_target_mp4');

  const align = await postJson(base, '/api/sound_align/analyze', {
    clip_ids: ['clp_target_wav', 'clp_target_mp4'],
    main_track_index: 0,
  });
  assert.equal(align.status, 200, align.text);
  assert.equal(align.json.ok, true);
  assert.equal(align.json.main_clip_id, 'clp_master_test');
  assert.equal(align.json.clips.length, 2);
  for (const c of align.json.clips) {
    assert.ok(c.envelope.length > 0, `envelope non-empty for ${c.clip_id}`);
    assert.ok(c.envelope.some((v) => v > 0), `envelope non-zero for ${c.clip_id}`);
  }
  assert.equal(align.json.plan.unplaced.length, 0, JSON.stringify(align.json.plan.unplaced));
  assert.equal(align.json.plan.assignments.length, 2);
  const wavAssign = align.json.plan.assignments.find((a) => a.clipId === 'clp_target_wav');
  const mp4Assign = align.json.plan.assignments.find((a) => a.clipId === 'clp_target_mp4');
  assert.ok(wavAssign && mp4Assign);
  assert.equal(wavAssign.startFrame, 45, 'wav excerpt placed at 1.5s = 45f');
  assert.ok(
    Math.abs(mp4Assign.startFrame - 75) <= 2,
    `mp4 excerpt placed near 2.5s = 75f (got ${mp4Assign.startFrame})`
  );
  assert.ok(align.json.plan.undo.every((u) => u.fromFrame === 0));

  const evidence = {
    timestamp: new Date().toISOString(),
    repo: REPO,
    desktop_bin: DESKTOP_BIN,
    ffmpeg: FFMPEG,
    imported_assets: imp.json.assets.map((a) => ({
      asset_id: a.asset_id,
      rel_path: a.rel_path,
      media_kind: a.media_kind,
      embedded_audio_present: a.embedded_audio_present,
    })),
    waveform_files: fileEvidence,
    waveform_responses: waveformEvidence,
    lazy_backfill_status: lazyRes.status,
    sound_align: {
      status: align.status,
      main_clip_id: align.json.main_clip_id,
      clip_envelope_lengths: align.json.clips.map((c) => ({
        clip_id: c.clip_id,
        length: c.envelope.length,
        start_bin: c.start_bin,
        count: c.count,
      })),
      assignments: align.json.plan.assignments,
      unplaced: align.json.plan.unplaced,
      recipe: align.json.plan.recipe,
    },
  };
  const evidenceOut = process.env.WAVEFORM_EVIDENCE_OUT || path.join(HERE, 'waveform-evidence.json');
  fs.writeFileSync(evidenceOut, JSON.stringify(evidence, null, 2));
  t.diagnostic(`waveform evidence written: ${evidenceOut}`);
});
