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

const REAL_FFMPEG = resolveTool('ffmpeg');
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

function rt(num, timebase) {
  return { num, timebase, rate_den: 1 };
}
function range(start, end, timebase) {
  return { start: rt(start, timebase), end: rt(end, timebase) };
}

const TIMELINE_FRAMES = 900; // 30s @ 30fps
const TIMELINE_SAMPLES = 30 * 48000;
const ASSET_FRAMES_AT_30 = 198; // 6.6s on the 30fps sequence grid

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
  // Two clips give compare_preview_vs_output_cuts an internal cut boundary, which is
  // what invokes ffmpeg frame extraction and used to pass the removed `-vsync 0`.
  const videoClips = [
    { id: 'clp_a', tlStart: 0, tlEnd: 176, srcStart: 22, srcEnd: 198 },
    { id: 'clp_b', tlStart: 176, tlEnd: 198, srcStart: 0, srcEnd: 22 },
  ].map(({ id, tlStart, tlEnd, srcStart, srcEnd }) => ({
    clip_id: id,
    track_id: 'trk_v1',
    asset_id: 'ast_scene01',
    role_hint: 'dance',
    sub_role_hint: null,
    src_range: range(srcStart, srcEnd, 30),
    tl_range: range(tlStart, tlEnd, 30),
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
  }));
  return {
    schema_version: 'montacut-ir/0.2.1',
    project_id: 'proj_ffmpeg_vsync_test',
    current_rev: 0,
    audit_seq: 0,
    active_branch_id: null,
    assets: [
      {
        asset_id: 'ast_scene01',
        content_sha256: videoSha,
        duration: rt(ASSET_FRAMES_AT_30, 30),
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
        duration: rt(TIMELINE_SAMPLES, 48000),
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
        sequence_id: 'seq_ffmpeg_vsync',
        name: 'FFmpeg VSync E2E',
        kind: 'mv',
        width: 320,
        height: 180,
        aspect_ratio: '16:9',
        fps: { num: 30, den: 1 },
        audio_sample_rate: 48000,
        color_space: 'BT.709_SDR',
        target_duration: rt(TIMELINE_FRAMES, 30),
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
        ...videoClips,
        {
          clip_id: 'clp_master_audio',
          track_id: 'trk_a_master',
          asset_id: 'ast_master_audio',
          role_hint: 'master_audio',
          sub_role_hint: null,
          src_range: range(0, TIMELINE_SAMPLES, 48000),
          tl_range: range(0, TIMELINE_FRAMES, 30),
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

function shellQuote(s) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function writeWrapper(dir, name, { rejectFlag, logPath }) {
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, name);
  // Node wrapper: log original args, reject the simulated-missing flag, and
  // when simulating legacy ffmpeg (no -fps_mode) translate the fallback
  // `-vsync 0` to `-fps_mode passthrough` before exec, because the real
  // ffmpeg on this machine may be v9+ where -vsync itself was removed.
  // Without translation the legacy simulation fails on ffmpeg 9 hosts even
  // though a real legacy ffmpeg would accept -vsync 0.
  const body = [
    `#!${process.execPath}`,
    "const { spawnSync } = require('node:child_process');",
    "const fs = require('node:fs');",
    `const rejectFlag = ${JSON.stringify(rejectFlag)};`,
    `const real = ${JSON.stringify(REAL_FFMPEG)};`,
    'let args = process.argv.slice(2);',
    "if (process.env.MONTACUT_TEST_FFMPEG_LOG) fs.appendFileSync(process.env.MONTACUT_TEST_FFMPEG_LOG, args.join(' ') + '\\n');",
    "if (args.includes(rejectFlag)) { console.error(`Unrecognized option '${rejectFlag.replace(/^-/, '')}'.`); process.exit(1); }",
    "if (rejectFlag === '-fps_mode') { const out = []; for (let i = 0; i < args.length; i++) { if (args[i] === '-vsync') { out.push('-fps_mode', 'passthrough'); i++; } else out.push(args[i]); } args = out; }",
    "const r = spawnSync(real, args, { stdio: 'inherit' });",
    'process.exit(r.status ?? 1);',
    '',
  ].join('\n');
  fs.writeFileSync(script, body);
  fs.chmodSync(script, 0o755);
  return { script, logPath };
}

async function startServer(root, projectPath, mediaRoot, ffmpegBin, logPath) {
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
    ],
    {
      cwd: REPO,
      env: {
        ...process.env,
        MONTACUT_FFMPEG_BIN: ffmpegBin,
        MONTACUT_FFPROBE_BIN: FFPROBE,
        MONTACUT_TEST_FFMPEG_LOG: logPath,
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
  const videoRel = 'src/scene24_6_6s.mp4';
  const audioRel = 'src/master_30s_24bit.wav';
  const videoAbs = path.join(media, videoRel);
  const audioAbs = path.join(media, audioRel);

  run(REAL_FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24',
    '-t', '6.6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    videoAbs,
  ]);
  run(REAL_FFMPEG, [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=30',
    '-ac', '2', '-c:a', 'pcm_s24le', audioAbs,
  ]);

  const videoProbe = JSON.parse(
    run(FFPROBE, [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=time_base,nb_frames,r_frame_rate',
      '-of', 'json', videoAbs,
    ])
  );
  const videoTb = Number(videoProbe.streams[0].time_base.split('/')[1]);
  assert.equal(videoProbe.streams[0].r_frame_rate, '24/1', 'fixture video must be 24fps');
  assert.equal(Number(videoProbe.streams[0].nb_frames), 158, '6.6s @24fps fixture is 158 frames');
  return {
    media,
    videoAbs,
    audioAbs,
    videoRel,
    audioRel,
    videoTb,
    videoSha: sha256Hex(videoAbs),
    audioSha: sha256Hex(audioAbs),
  };
}

async function renderCase(fixture, root, name, wrapper) {
  const caseRoot = path.join(root, name);
  fs.mkdirSync(caseRoot, { recursive: true });
  const projectPath = path.join(caseRoot, 'project.json');
  fs.writeFileSync(
    projectPath,
    JSON.stringify(
      buildProject({
        videoRel: fixture.videoRel,
        audioRel: fixture.audioRel,
        videoTb: fixture.videoTb,
        videoSha: fixture.videoSha,
        audioSha: fixture.audioSha,
      }),
      null,
      2
    )
  );
  const { child, url } = await startServer(
    caseRoot,
    projectPath,
    fixture.media,
    wrapper.script,
    wrapper.logPath
  );
  const base = url.replace(/\/$/, '');
  try {
    const res = await fetch(base + '/api/render/local', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ compare_mode: 'sw-bitexact', preset: 'veryfast' }),
    });
    const json = await res.json();
    return { status: res.status, json };
  } finally {
    await stopServer(child);
  }
}

test('render compare_preview works on ffmpeg 9 (no -vsync) and falls back for legacy ffmpeg (no -fps_mode)', async () => {
  assert.ok(
    fs.existsSync(DESKTOP_BIN),
    `desktop binary missing: ${DESKTOP_BIN} (build with cargo build --release --bin montacut_desktop)`
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'monta-ffmpeg-vsync-'));
  try {
    const fixture = { ...makeFixtures(root), root };

    // FFmpeg 9 removed -vsync: the wrapper fails any call that still passes -vsync.
    const modernLog = path.join(root, 'modern-ffmpeg.log');
    const modernWrapper = writeWrapper(path.join(root, 'ffmpeg9'), 'ffmpeg', {
      rejectFlag: '-vsync',
      logPath: modernLog,
    });
    const modern = await renderCase(fixture, root, 'modern_ffmpeg9', modernWrapper);
    assert.equal(
      modern.status,
      200,
      `ffmpeg9 render failed: ${JSON.stringify(modern.json).slice(0, 20000)}`
    );
    assert.equal(modern.json.ok, true);
    assert.equal(modern.json.error, null);
    assert.equal(modern.json.nb_frames, TIMELINE_FRAMES);
    assert.equal(modern.json.verify_report?.passed, true);
    assert.equal(modern.json.preview_vs_output?.all_zero_frame_aligned, true);
    assert.equal(modern.json.master_pcm_max_abs_diff, 0);
    const modernCalls = fs.readFileSync(modernLog, 'utf8').trim().split('\n');
    assert.ok(
      modernCalls.some((line) => line.includes('-fps_mode passthrough')),
      `expected -fps_mode passthrough frame extract, got:\n${modernCalls.join('\n')}`
    );
    assert.ok(
      modernCalls.every((line) => !line.split(/\s+/).includes('-vsync')),
      `no call should use removed -vsync, got:\n${modernCalls.join('\n')}`
    );

    // Legacy FFmpeg (<5.1) has no -fps_mode: the wrapper fails -fps_mode and only
    // succeeds after the binary retries frame extraction with -vsync 0.
    const legacyLog = path.join(root, 'legacy-ffmpeg.log');
    const legacyWrapper = writeWrapper(path.join(root, 'ffmpeg-legacy'), 'ffmpeg', {
      rejectFlag: '-fps_mode',
      logPath: legacyLog,
    });
    const legacy = await renderCase(fixture, root, 'legacy_ffmpeg', legacyWrapper);
    assert.equal(
      legacy.status,
      200,
      `legacy render failed: ${JSON.stringify(legacy.json).slice(0, 2000)}`
    );
    assert.equal(legacy.json.ok, true);
    assert.equal(legacy.json.error, null);
    assert.equal(legacy.json.nb_frames, TIMELINE_FRAMES);
    assert.equal(legacy.json.verify_report?.passed, true);
    assert.equal(legacy.json.preview_vs_output?.all_zero_frame_aligned, true);
    assert.equal(legacy.json.master_pcm_max_abs_diff, 0);
    const legacyCalls = fs.readFileSync(legacyLog, 'utf8').trim().split('\n');
    assert.ok(
      legacyCalls.some((line) => line.includes('-fps_mode passthrough')),
      `expected first attempt with -fps_mode, got:\n${legacyCalls.join('\n')}`
    );
    assert.ok(
      legacyCalls.some((line) => line.includes('-vsync 0')),
      `expected fallback retry with -vsync 0, got:\n${legacyCalls.join('\n')}`
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
