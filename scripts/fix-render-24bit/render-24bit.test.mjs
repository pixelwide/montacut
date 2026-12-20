import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function findRepoRoot() {
  const candidates = [
    process.env.MONTACUT_REPO,
    path.resolve(HERE, '..', '..'),
    path.resolve(HERE, '..'),
    path.resolve(HERE, '..', '..', 'repo'),
    path.join(HERE, 'repo'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'desktop', 'Cargo.toml'))) return c;
  }
  throw new Error('montacut repo root not found (set MONTACUT_REPO)');
}

const REPO = findRepoRoot();
const DESKTOP_BIN =
  process.env.MONTACUT_DESKTOP_BIN ||
  path.join(REPO, 'desktop', 'target', 'release', 'montacut_desktop');

function resolveTool(name) {
  const envKey = name === 'ffmpeg' ? 'MONTACUT_FFMPEG_BIN' : 'MONTACUT_FFPROBE_BIN';
  const explicit = process.env[envKey];
  if (explicit && fs.existsSync(explicit)) return explicit;
  const probe = spawnSync(name, ['-version'], { encoding: 'utf8' });
  if (probe.status === 0) return name;
  for (const p of [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`]) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(`${name} not found (set ${envKey})`);
}

const FFMPEG = resolveTool('ffmpeg');
const FFPROBE = resolveTool('ffprobe');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  assert.equal(
    r.status,
    0,
    `${cmd} ${args.join(' ')} failed (${r.status})\n--- stderr ---\n${r.stderr}`
  );
  return r.stdout;
}

function sha256Hex(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function readWavInfo(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'RIFF');
  assert.equal(buf.subarray(8, 12).toString('latin1'), 'WAVE');
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.subarray(pos, pos + 4).toString('latin1');
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ') {
      return {
        fmtTag: buf.readUInt16LE(pos + 8),
        channels: buf.readUInt16LE(pos + 10),
        sampleRate: buf.readUInt32LE(pos + 12),
        bitsPerSample: buf.readUInt16LE(pos + 8 + 14),
      };
    }
    pos += 8 + size + (size % 2);
  }
  throw new Error(`fmt chunk not found in ${filePath}`);
}

function rt(num, timebase) {
  return { num, timebase, rate_den: 1 };
}
function range(start, end, timebase) {
  return { start: rt(start, timebase), end: rt(end, timebase) };
}

function buildProject({ videoRel, audioRel, videoTb, videoSha, audioSha }) {
  const transform = {
    x_micro: 0,
    y_micro: 0,
    scale_x_micro: 1000000,
    scale_y_micro: 1000000,
    crop: { top_micro: 0, right_micro: 0, bottom_micro: 0, left_micro: 0 },
    opacity_micro: 1000000,
    keyframes: [],
  };
  const audioLink = {
    audio_tail_range: null,
    gain_milli_db: 0,
    l_cut_offset: rt(0, 30),
    linked_audio_clip_id: null,
    muted: true,
  };
  const syncParent = { offset: rt(0, 30), parent_clip_id: null };
  const origin = { created_by: 'human', created_at_rev: 0, split_from_clip_id: null };
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_render_verify_24bit_test',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [
      {
        asset_id: 'ast_scene01',
        content_sha256: videoSha,
        duration: rt(30, 30),
        embedded_audio_present: false,
        media_kind: 'video',
        pool_status: 'active_valid',
        proxy_map_ref: null,
        quarantine_reason: null,
        rel_path: videoRel,
        rights_note: 'e2e_generated',
        role: 'dance',
        source_part_id: null,
        source_start: rt(0, 30),
        status: 'online',
        stream_timebase: videoTb,
        sub_role: null,
        vfr_pts_map: null,
      },
      {
        asset_id: 'ast_master_audio',
        content_sha256: audioSha,
        duration: rt(48000, 48000),
        embedded_audio_present: false,
        media_kind: 'audio',
        pool_status: 'active_valid',
        proxy_map_ref: null,
        quarantine_reason: null,
        rel_path: audioRel,
        rights_note: 'e2e_generated',
        role: 'master_audio',
        source_part_id: null,
        source_start: rt(0, 48000),
        status: 'online',
        stream_timebase: 48000,
        sub_role: null,
        vfr_pts_map: null,
      },
    ],
    segment_tags: [],
    timeline: {
      sequence: {
        sequence_id: 'seq_render_verify_24bit',
        name: 'Render Verify 24-bit E2E',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(30, 30),
        origin_binding: null,
        template_version: null,
        output_policy: {
          allowed_audio_roles: ['master_audio'],
          embedded_audio_allowed: false,
        },
      },
      tracks: [
        {
          track_id: 'trk_a_master',
          kind: 'audio_master',
          order: 0,
          magnetic_mode: false,
          muted: false,
          export_enabled: true,
        },
        {
          track_id: 'trk_v1',
          kind: 'video_primary',
          order: 1,
          magnetic_mode: false,
          muted: false,
          export_enabled: true,
        },
      ],
      clips: [
        {
          clip_id: 'clp_scene01',
          track_id: 'trk_v1',
          asset_id: 'ast_scene01',
          role_hint: 'dance',
          sub_role_hint: null,
          src_range: range(0, 30, 30),
          tl_range: range(0, 30, 30),
          speed: { num: 1, den: 1 },
          speed_approved: false,
          freeze_pad_frames: 0,
          freeze_pad_approved: false,
          transform,
          audio_link: audioLink,
          sync_parent: syncParent,
          transition_in: null,
          transition_out: null,
          speed_ramp: null,
          origin,
        },
        {
          clip_id: 'clp_master_audio',
          track_id: 'trk_a_master',
          asset_id: 'ast_master_audio',
          role_hint: 'master_audio',
          sub_role_hint: null,
          src_range: range(0, 48000, 48000),
          tl_range: range(0, 30, 30),
          speed: { num: 1, den: 1 },
          speed_approved: false,
          freeze_pad_frames: 0,
          freeze_pad_approved: false,
          transform,
          audio_link: audioLink,
          sync_parent: syncParent,
          transition_in: null,
          transition_out: null,
          speed_ramp: null,
          origin,
        },
      ],
      subtitles: [],
      markers: {
        beat_grid_status: 'MISSING',
        beats: [],
        song_sections: [],
        vocal_sync_anchors: [],
        dialogue_segments: [],
        dialogue_pauses: [],
        reversal_points: [],
      },
    },
    lock_table: [],
    cumulative_protected_set: {
      as_of_rev: 0,
      protected_lock_id_set: [],
      entries: [],
    },
  };
}

// Wraps ffmpeg so every 16-bit `-f wav <out>` output is rewritten from fmt=1 to
// WAVE_FORMAT_EXTENSIBLE (fmt=65534), matching the Mac1 render output header.
function createFfmpegWrapper(root) {
  const helperPath = path.join(root, 'wav-extensible-helper.mjs');
  const wrapperPath = path.join(root, 'ffmpeg-wrapper.sh');
  fs.writeFileSync(
    helperPath,
    `import fs from 'node:fs';
const args = process.argv.slice(2);
let out = null;
for (let i = 0; i < args.length - 1; i++) {
  if (args[i] === '-f' && args[i + 1] === 'wav') out = args[args.length - 1];
}
if (!out || !fs.existsSync(out)) process.exit(0);
const buf = fs.readFileSync(out);
if (buf.length < 44 || buf.subarray(0, 4).toString('latin1') !== 'RIFF' || buf.subarray(8, 12).toString('latin1') !== 'WAVE') {
  throw new Error('not RIFF/WAVE: ' + out);
}
const chunks = [];
let pos = 12;
while (pos + 8 <= buf.length) {
  const id = buf.subarray(pos, pos + 4).toString('latin1');
  const size = buf.readUInt32LE(pos + 4);
  const start = pos + 8;
  const end = start + size;
  if (end > buf.length) break;
  chunks.push({ id, data: buf.subarray(start, end) });
  pos = end + (size % 2);
}
const fmtChunk = chunks.find((c) => c.id === 'fmt ');
if (!fmtChunk) throw new Error('missing fmt chunk: ' + out);
const fmt = fmtChunk.data;
if (fmt.readUInt16LE(0) !== 1 || fmt.readUInt16LE(14) !== 16) process.exit(0);
const channels = fmt.readUInt16LE(2);
const sampleRate = fmt.readUInt32LE(4);
const byteRate = fmt.readUInt32LE(8);
const blockAlign = fmt.readUInt16LE(12);
const bits = fmt.readUInt16LE(14);
const ext = Buffer.alloc(40);
ext.writeUInt16LE(0xfffe, 0);
ext.writeUInt16LE(channels, 2);
ext.writeUInt32LE(sampleRate, 4);
ext.writeUInt32LE(byteRate, 8);
ext.writeUInt16LE(blockAlign, 12);
ext.writeUInt16LE(bits, 14);
ext.writeUInt16LE(22, 16);
ext.writeUInt16LE(bits, 18);
ext.writeUInt32LE(channels === 2 ? 3 : channels === 1 ? 4 : 0, 20);
Buffer.from([0x01, 0, 0, 0, 0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71]).copy(ext, 24);
const parts = [];
for (const c of chunks) {
  const data = c.id === 'fmt ' ? ext : c.data;
  const hdr = Buffer.alloc(8);
  hdr.write(c.id, 0, 'latin1');
  hdr.writeUInt32LE(data.length, 4);
  parts.push(hdr, data);
  if (data.length % 2) parts.push(Buffer.from([0]));
}
const body = Buffer.concat(parts);
const outBuf = Buffer.alloc(12 + body.length);
outBuf.write('RIFF', 0, 'latin1');
outBuf.writeUInt32LE(4 + body.length, 4);
outBuf.write('WAVE', 8, 'latin1');
body.copy(outBuf, 12);
fs.writeFileSync(out, outBuf);
`
  );
  fs.writeFileSync(
    wrapperPath,
    `#!/bin/sh
"${FFMPEG}" "$@"
status=$?
if [ "$status" -eq 0 ]; then
  "${process.execPath}" "${helperPath}" "$@" || exit 1
fi
exit "$status"
`
  );
  fs.chmodSync(wrapperPath, 0o755);
  return wrapperPath;
}

async function startServer(root, projectPath, mediaRoot, ffmpegBin, extraArgs = []) {
  const child = spawn(
    DESKTOP_BIN,
    [
      '--headless-server',
      '--project',
      projectPath,
      '--media-root',
      mediaRoot,
      '--cache-dir',
      path.join(root, 'cache'),
      '--out-dir',
      path.join(root, 'out'),
      '--dist-dir',
      path.join(REPO, 'dist', 'web'),
      ...extraArgs,
    ],
    {
      cwd: REPO,
      env: {
        ...process.env,
        PATH: `${path.dirname(ffmpegBin)}:${process.env.PATH ?? ''}`,
        MONTACUT_FFMPEG_BIN: ffmpegBin,
        MONTACUT_FFPROBE_BIN: FFPROBE,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let logs = '';
  child.stdout.on('data', (d) => (logs += d));
  child.stderr.on('data', (d) => (logs += d));
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`headless server start timeout\n${logs}`)),
      30_000
    );
    const check = () => {
      const m = logs.match(/MONTACUT_HEADLESS_SERVER_READY (http:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    child.stdout.on('data', check);
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`headless server exited early (${code})\n${logs}`));
    });
  });
  return { child, url };
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 2000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function makeFixtures(root) {
  const media = path.join(root, 'media');
  const srcDir = path.join(media, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  const videoRel = 'src/scene01.mp4';
  const audioRel = 'src/master_24bit.wav';
  const videoAbs = path.join(media, videoRel);
  const audioAbs = path.join(media, audioRel);

  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=1',
    '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', videoAbs,
  ]);
  // 24-bit master WAV (FFmpeg writes WAVE_FORMAT_EXTENSIBLE fmt=65534, bits=24).
  run(FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-ac', '2', '-c:a', 'pcm_s24le', audioAbs,
  ]);
  const audioInfo = readWavInfo(audioAbs);
  assert.equal(audioInfo.bitsPerSample, 24, 'fixture master WAV must be 24-bit');

  const videoSha = sha256Hex(videoAbs);
  const audioSha = sha256Hex(audioAbs);
  const probe = JSON.parse(
    run(FFPROBE, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=time_base,nb_frames',
      '-of', 'json', videoAbs,
    ])
  );
  const videoTb = Number(probe.streams[0].time_base.split('/')[1]);

  const projectPath = path.join(root, 'project.json');
  fs.writeFileSync(
    projectPath,
    JSON.stringify(
      buildProject({ videoRel, audioRel, videoTb, videoSha, audioSha }),
      null,
      2
    )
  );
  return { media, projectPath, videoAbs, audioAbs, audioInfo };
}

test('render verify accepts 24-bit PCM master WAV and fmt=65534 16-bit render output', async () => {
  assert.ok(
    fs.existsSync(DESKTOP_BIN),
    `desktop binary missing: ${DESKTOP_BIN} (build with cargo build --release --bin montacut_desktop)`
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-render-24bit-'));
  const { media, projectPath, audioInfo } = makeFixtures(root);
  const wrapper = createFfmpegWrapper(root);
  const { child, url } = await startServer(root, projectPath, media, wrapper);
  const base = url.replace(/\/$/, '');
  async function api(route, opts) {
    const res = await fetch(base + route, opts);
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }

  try {
    const rendered = await api('/api/render/local', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ compare_mode: 'sw-bitexact', preset: 'veryfast' }),
    });
    assert.equal(
      rendered.status,
      200,
      `render failed: ${JSON.stringify(rendered.json).slice(0, 2000)}`
    );
    assert.equal(rendered.json.ok, true);
    assert.equal(rendered.json.blocked, false);
    assert.equal(rendered.json.error, null);
    assert.equal(rendered.json.nb_frames, 30);
    assert.equal(rendered.json.wav_sample_count, 48000);
    assert.equal(rendered.json.master_pcm_max_abs_diff, 0);
    assert.ok(rendered.json.verify_report?.passed, 'verify_report.passed');
    assert.equal(rendered.json.verify_report.raw_pcm_equal, true);
    assert.equal(rendered.json.verify_report.wav_bytes_equal, true);
    assert.deepEqual(rendered.json.verify_report.failure_reasons, []);

    const outWavInfo = readWavInfo(rendered.json.run_a_wav);
    assert.equal(outWavInfo.fmtTag, 65534);
    assert.equal(outWavInfo.bitsPerSample, 16);
    assert.ok(fs.statSync(rendered.json.run_a_mp4).size > 0);

    const evidence = {
      ok: true,
      project_id: 'proj_render_verify_24bit_test',
      master_wav: audioInfo,
      render_wav: outWavInfo,
      render: {
        status: rendered.status,
        ok: rendered.json.ok,
        error: rendered.json.error,
        nb_frames: rendered.json.nb_frames,
        wav_sample_count: rendered.json.wav_sample_count,
        mp4_bytes: fs.statSync(rendered.json.run_a_mp4).size,
        mp4_sha256: rendered.json.mp4_sha256,
        wav_sha256: rendered.json.wav_sha256,
        master_pcm_max_abs_diff: rendered.json.master_pcm_max_abs_diff,
      },
      verify_report: {
        passed: rendered.json.verify_report.passed,
        raw_pcm_equal: rendered.json.verify_report.raw_pcm_equal,
        wav_bytes_equal: rendered.json.verify_report.wav_bytes_equal,
        decoded_video_framemd5_equal:
          rendered.json.verify_report.decoded_video_framemd5_equal,
        decoded_audio_pcm_equal: rendered.json.verify_report.decoded_audio_pcm_equal,
        meta_equal: rendered.json.verify_report.meta_equal,
        failure_reasons: rendered.json.verify_report.failure_reasons,
      },
    };
    const evidencePath = process.env.MONTA_RENDER_24BIT_EVIDENCE;
    if (evidencePath) {
      const outCopy = path.join(
        path.dirname(evidencePath),
        'render-24bit-output.mp4'
      );
      fs.copyFileSync(rendered.json.run_a_mp4, outCopy);
      evidence.render.output_copy = outCopy;
      fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    }
    console.log('RENDER_24BIT_EVIDENCE', JSON.stringify(evidence));
  } finally {
    await stopServer(child);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('default store (no --store-dir) save and process restart restores edited state', async () => {
  assert.ok(
    fs.existsSync(DESKTOP_BIN),
    `desktop binary missing: ${DESKTOP_BIN} (build with cargo build --release --bin montacut_desktop)`
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-default-store-'));
  const { media, projectPath } = makeFixtures(root);
  let first = await startServer(root, projectPath, media, FFMPEG);
  const base1 = first.url.replace(/\/$/, '');
  const api1 = async (route, opts) => {
    const res = await fetch(base1 + route, opts);
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  };
  const post1 = (route, body) =>
    api1(route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });

  let savedRev;
  let savedGeneration;
  let savedStateHash;
  let savedFrameMapHash;
  try {
    const boot = await api1('/api/bootstrap');
    assert.equal(boot.status, 200);
    const initialTrack = boot.json.project.timeline.tracks.find(
      (t) => t.track_id === 'trk_v1'
    );
    assert.equal(initialTrack.magnetic_mode, false);

    // Edit: enable magnetic mode on the video track (committed manual edit).
    const edited = await post1('/api/session/edit', {
      SetTrackMagneticMode: {
        track_id: 'trk_v1',
        enabled: true,
      },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.json));
    const editedTrack = edited.json.project.timeline.tracks.find(
      (t) => t.track_id === 'trk_v1'
    );
    assert.equal(editedTrack.magnetic_mode, true);
    savedRev = edited.json.project.current_rev;
    savedStateHash = edited.json.hashes.state_hash;
    savedFrameMapHash = edited.json.hashes.frame_map_hash;
    assert.ok(savedRev > 0, 'edit advances revision');

    const saved = await post1('/api/project/save');
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.ok, true);
    assert.ok(saved.json.generation >= 1);
    savedGeneration = saved.json.generation;

    // Default managed store is cache/stores/active even without --store-dir.
    assert.ok(
      fs.existsSync(path.join(root, 'cache', 'stores', 'active', 'CURRENT')),
      'default managed store CURRENT exists'
    );
  } finally {
    await stopServer(first.child);
  }

  const second = await startServer(root, projectPath, media, FFMPEG);
  const base2 = second.url.replace(/\/$/, '');
  try {
    const res = await fetch(base2 + '/api/bootstrap');
    assert.equal(res.status, 200);
    const boot = await res.json();
    const track = boot.project.timeline.tracks.find((t) => t.track_id === 'trk_v1');
    assert.equal(track.magnetic_mode, true, 'edited magnetic mode restored after restart');
    assert.equal(boot.project.current_rev, savedRev, 'revision restored after restart');
    assert.equal(boot.hashes.state_hash, savedStateHash, 'state_hash restored');
    assert.equal(boot.hashes.frame_map_hash, savedFrameMapHash, 'frame_map_hash restored');
    assert.equal(boot.dirty, false, 'restored project is clean');

    const render = await fetch(base2 + '/api/render/local', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ compare_mode: 'sw-bitexact', preset: 'veryfast' }),
    });
    const rendered = await render.json();
    assert.equal(render.status, 200, JSON.stringify(rendered).slice(0, 2000));
    assert.equal(rendered.ok, true);
    assert.equal(rendered.verify_report.passed, true);

    const evidence = {
      ok: true,
      store_dir_arg: null,
      default_store_path: path.join(root, 'cache', 'stores', 'active'),
      saved_generation: savedGeneration,
      first_process: {
        current_rev: savedRev,
        state_hash: savedStateHash,
        frame_map_hash: savedFrameMapHash,
        magnetic_mode: true,
      },
      after_restart: {
        current_rev: boot.project.current_rev,
        state_hash: boot.hashes.state_hash,
        frame_map_hash: boot.hashes.frame_map_hash,
        magnetic_mode: track.magnetic_mode,
        dirty: boot.dirty,
        render_ok: rendered.ok,
        verify_passed: rendered.verify_report.passed,
      },
    };
    const evidencePath = process.env.MONTA_DEFAULT_STORE_EVIDENCE;
    if (evidencePath) {
      fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
    }
    console.log('DEFAULT_STORE_EVIDENCE', JSON.stringify(evidence));
  } finally {
    await stopServer(second.child);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
